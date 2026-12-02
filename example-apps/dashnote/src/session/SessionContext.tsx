import { toast } from "sonner";
import {
  createContext,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  clearStoredContractId,
  loadStoredContractId,
  refreshContractCache,
  saveContractId,
} from "../dash/contract";
import { lookupDpnsName } from "../dash/resolveDpnsName";
import type { DashKeyManager, DashSdk } from "../dash/types";
import { detectSecretShape } from "../lib/detectSecretShape";
import {
  ACTIVITY_LOG_LIMIT,
  errorMessage,
  normalizeLogOptions,
  type LogEntry,
  type Logger,
} from "../lib/logger";
import { clearCachedNotes } from "../lib/notesCache";
import {
  clearRememberedIdentity,
  loadRememberedIdentity,
  saveRememberedIdentity,
} from "../lib/rememberedIdentity";
import { keyManagerFromKey } from "./keyManagerFromKey";

// The SDK + IdentityKeyManager pull in @dashevo/evo-sdk (and its ~8MB WASM
// bundle), so we load them lazily on first use to keep the app shell off
// the critical path. Cached after first call.
type SdkModule = typeof import("../../../../setupDashClient-core.mjs");
let sdkModulePromise: Promise<SdkModule> | null = null;
function loadSdkModule(): Promise<SdkModule> {
  if (!sdkModulePromise) {
    sdkModulePromise = import("../../../../setupDashClient-core.mjs").catch(
      (err) => {
        // Clear the cache on failure so a subsequent connect/login retry
        // can re-attempt the import (e.g., after a transient chunk fetch
        // failure). Without this, every retry would await the same
        // rejected promise and fail immediately.
        sdkModulePromise = null;
        throw err;
      },
    );
  }
  return sdkModulePromise;
}

export type SessionStatus =
  | "idle"
  | "connecting"
  | "readonly"
  | "browsing"
  | "authenticated"
  | "error";

export interface LoginOptions {
  identityIndex?: number;
  rememberMe?: boolean;
  expectedIdentityId?: string;
}

export interface SessionValue {
  status: SessionStatus;
  error: string | null;
  sdk: DashSdk | null;
  keyManager: DashKeyManager | null;
  identityId: string | null;
  contractId: string | null;
  rememberedIdentityId: string | null;
  dpnsName: string | null;
  setContractId: (id: string | null) => void;
  log: Logger;
  activityLog: LogEntry[];
  clearActivityLog: () => void;
  login: (secret: string, options?: LoginOptions) => Promise<void>;
  enterReadOnly: () => Promise<void>;
  viewAsRemembered: () => Promise<void>;
  forgetIdentity: () => void;
  logout: () => void;
}

class SupersededLogin extends Error {
  constructor() {
    super("Sign-in was cancelled by another session change.");
    this.name = "SupersededLogin";
  }
}

const SessionContext = createContext<SessionValue | null>(null);
export { SessionContext };

export function SessionProvider({ children }: { children: ReactNode }) {
  const initialRemembered = loadRememberedIdentity();
  const [status, setStatus] = useState<SessionStatus>(
    initialRemembered ? "browsing" : "idle",
  );
  const [error, setError] = useState<string | null>(null);
  const [sdk, setSdk] = useState<DashSdk | null>(null);
  const [keyManager, setKeyManager] = useState<DashKeyManager | null>(null);
  const [identityId, setIdentityId] = useState<string | null>(
    initialRemembered?.id ?? null,
  );
  const [contractId, setContractIdState] = useState<string | null>(() =>
    loadStoredContractId(),
  );
  const [rememberedIdentityId, setRememberedIdentityId] = useState<
    string | null
  >(initialRemembered?.id ?? null);
  const [dpnsName, setDpnsName] = useState<string | null>(
    initialRemembered?.name ?? null,
  );

  const [activityLog, setActivityLog] = useState<LogEntry[]>([]);
  // The same identity can leave and re-enter browsing while a lookup is pending.
  const sessionVersion = useRef(0);

  const log = useCallback<Logger>((message, levelOrOptions) => {
    const { level = "info", detail } = normalizeLogOptions(levelOrOptions);
    const method =
      level === "error" ? "error" : level === "success" ? "info" : "log";
    console[method](`[${level}] ${message}${detail ? ` (${detail})` : ""}`);
    const entry: LogEntry = {
      id:
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      level,
      message,
      detail,
      timestamp: Date.now(),
    };
    setActivityLog((prev) => {
      const next = [entry, ...prev];
      return next.length > ACTIVITY_LOG_LIMIT
        ? next.slice(0, ACTIVITY_LOG_LIMIT)
        : next;
    });
    if (level === "success") toast.success(message);
    if (level === "error") toast.error(message);
  }, []);

  const clearActivityLog = useCallback(() => setActivityLog([]), []);

  const setContractId = useCallback(
    (id: string | null) => {
      const trimmed = id?.trim() ?? "";
      // Evict the SDK's cached schema for the contract we're leaving so the
      // next query refetches against the new ID. queries.ts trusts the cache
      // for normal note operations; this is the one place it can become
      // stale (user pastes a different ID or registers a fresh contract).
      const previousId = contractId;
      if (sdk && previousId && previousId !== trimmed) {
        void refreshContractCache({ sdk, contractId: previousId });
      }
      if (trimmed) {
        saveContractId(trimmed);
        setContractIdState(trimmed);
        return;
      }
      clearStoredContractId();
      setContractIdState(loadStoredContractId());
    },
    [sdk, contractId],
  );

  const connect = useCallback(
    async (version: number) => {
      log("Connecting to Dash Platform testnet…", {
        level: "info",
        detail: 'createClient("testnet")',
      });
      const { createClient } = await loadSdkModule();
      const connected = (await createClient("testnet")) as unknown as DashSdk;
      if (sessionVersion.current === version) {
        setSdk(connected);
        log("Connected to Dash Platform testnet.", {
          level: "info",
          detail: "sdk.connect",
        });
      }
      return connected;
    },
    [log],
  );

  const revalidateRememberedName = useCallback(
    async (connected: DashSdk, id: string, version: number) => {
      const isCurrent = () =>
        sessionVersion.current === version &&
        loadRememberedIdentity()?.id === id;
      try {
        const name = await lookupDpnsName(connected, id);
        if (!isCurrent()) return;
        setDpnsName(name);
        saveRememberedIdentity({ id, name });
      } catch (err) {
        if (isCurrent())
          log(`DPNS lookup failed: ${errorMessage(err)}`, "info");
      }
    },
    [log],
  );

  const login = useCallback(
    async (secret: string, options: LoginOptions = {}) => {
      const {
        identityIndex = 0,
        rememberMe = false,
        expectedIdentityId,
      } = options;
      const trimmed = secret.trim();
      if (!trimmed) throw new Error("Secret is required.");
      const version = ++sessionVersion.current;
      // Snapshot session state so a failed login can restore the user's
      // prior context instead of clobbering it. Without this, mistyping a
      // key while in browsing/authenticated mode silently logs the user out.
      const priorStatus = status;
      const priorKeyManager = keyManager;
      const priorIdentityId = identityId;
      const priorDpnsName = dpnsName;
      setError(null);
      let connected = sdk;
      try {
        if (!connected) {
          setStatus("connecting");
          connected = await connect(version);
          if (sessionVersion.current !== version) throw new SupersededLogin();
        }

        // Detect whether the user pasted a mnemonic or a WIF private key
        // and dispatch accordingly. identityIndex only applies to mnemonic
        // input (DIP-13 derivation); a single WIF identifies one key
        // directly so the index is irrelevant in that path.
        const shape = detectSecretShape(trimmed);

        let resolvedKeyManager: DashKeyManager;
        if (shape === "mnemonic") {
          const { IdentityKeyManager } = await loadSdkModule();
          resolvedKeyManager = (await IdentityKeyManager.create({
            sdk: connected as never,
            mnemonic: trimmed,
            network: "testnet",
            identityIndex,
          })) as unknown as DashKeyManager;
        } else {
          // Dynamic import keeps loginWithPrivateKey (and its transitive
          // @dashevo/evo-sdk dependency) out of the app shell. The mnemonic
          // branch already pays the SDK fetch via loadSdkModule(); for WIF
          // we fetch this module on first use here.
          const { loginWithPrivateKey } =
            await import("../dash/loginWithPrivateKey");
          const auth = await loginWithPrivateKey(
            connected,
            trimmed,
            expectedIdentityId,
          );
          resolvedKeyManager = keyManagerFromKey(auth.identityId, auth);
        }

        if (sessionVersion.current !== version) throw new SupersededLogin();
        setKeyManager(resolvedKeyManager);
        const resolvedId = resolvedKeyManager.identityId ?? null;
        setIdentityId(resolvedId);
        setStatus("authenticated");
        log(`Identity resolved: ${resolvedId ?? "(unknown)"}`, {
          level: "success",
          detail:
            shape === "mnemonic"
              ? "IdentityKeyManager.create"
              : "loginWithPrivateKey",
        });

        // Keep the last known name for this identity while checking DPNS.
        const remembered = loadRememberedIdentity();
        const savedName =
          remembered?.id === resolvedId ? (remembered.name ?? null) : null;
        setDpnsName(savedName);
        if (rememberMe && resolvedId) {
          saveRememberedIdentity({ id: resolvedId, name: savedName });
          setRememberedIdentityId(resolvedId);
        } else {
          clearRememberedIdentity();
          setRememberedIdentityId(null);
        }
        if (resolvedId) {
          try {
            const name = await lookupDpnsName(connected, resolvedId);
            if (sessionVersion.current !== version) return;
            setDpnsName(name);
            if (rememberMe && loadRememberedIdentity()?.id === resolvedId) {
              saveRememberedIdentity({ id: resolvedId, name });
            }
          } catch (dpnsErr) {
            if (sessionVersion.current === version) {
              log(`DPNS lookup failed: ${errorMessage(dpnsErr)}`, "info");
            }
          }
        }
      } catch (err) {
        if (sessionVersion.current !== version) throw err;
        const message = errorMessage(err);
        setError(message);
        // Restore prior session state. If the user was already authenticated
        // (e.g. they opened Settings and pasted a bad secret), keep them
        // logged in — a typo shouldn't demote an active session. Otherwise,
        // prefer landing in browsing mode if a remembered identity exists,
        // so a failed key-swap still shows the remembered identity panel
        // instead of the logged-out form.
        const remembered = loadRememberedIdentity();
        if (priorStatus === "authenticated" && priorKeyManager) {
          setKeyManager(priorKeyManager);
          setIdentityId(priorIdentityId);
          setDpnsName(priorDpnsName);
          setStatus(priorStatus);
        } else if (remembered) {
          setKeyManager(null);
          setIdentityId(remembered.id);
          setRememberedIdentityId(remembered.id);
          setDpnsName(remembered.name ?? null);
          setStatus("browsing");
          if (connected) {
            void revalidateRememberedName(connected, remembered.id, version);
          }
        } else {
          setKeyManager(priorKeyManager);
          setIdentityId(priorIdentityId);
          setDpnsName(priorDpnsName);
          setStatus(priorStatus);
        }
        log(`Login failed: ${message}`, "error");
        throw err;
      }
    },
    [
      sdk,
      status,
      keyManager,
      identityId,
      dpnsName,
      connect,
      log,
      revalidateRememberedName,
    ],
  );

  const enterReadOnly = useCallback(async () => {
    const version = ++sessionVersion.current;
    setError(null);
    try {
      if (!sdk) {
        setStatus("connecting");
        await connect(version);
        if (sessionVersion.current !== version) return;
      }
      setKeyManager(null);
      setIdentityId(null);
      setDpnsName(null);
      setStatus("readonly");
      log("Read-only mode enabled.");
    } catch (err) {
      if (sessionVersion.current !== version) return;
      const message = errorMessage(err);
      setError(message);
      setStatus("error");
      log(`Connection failed: ${message}`, "error");
    }
  }, [sdk, connect, log]);

  const viewAsRemembered = useCallback(async () => {
    const remembered = loadRememberedIdentity();
    if (!remembered) {
      await enterReadOnly();
      return;
    }
    const version = ++sessionVersion.current;
    setError(null);
    setKeyManager(null);
    setIdentityId(remembered.id);
    setRememberedIdentityId(remembered.id);
    setDpnsName(remembered.name ?? null);
    setStatus("browsing");
    try {
      const connected = sdk ?? (await connect(version));
      if (sessionVersion.current !== version) return;
      log(`Browsing notes for ${remembered.id} (read-only).`);
      await revalidateRememberedName(connected, remembered.id, version);
    } catch (err) {
      if (sessionVersion.current !== version) return;
      const message = errorMessage(err);
      setError(message);
      setStatus("error");
      log(`Connection failed: ${message}`, "error");
    }
  }, [sdk, connect, enterReadOnly, log, revalidateRememberedName]);

  const forgetIdentity = useCallback(() => {
    ++sessionVersion.current;
    if (rememberedIdentityId) clearCachedNotes(rememberedIdentityId);
    clearRememberedIdentity();
    setRememberedIdentityId(null);
    setDpnsName(null);
    if (status === "browsing") {
      setKeyManager(null);
      setIdentityId(null);
      setStatus(sdk ? "readonly" : "idle");
    }
    log("Forgot remembered identity on this device.");
  }, [status, sdk, rememberedIdentityId, log]);

  const logout = useCallback(() => {
    if (loadRememberedIdentity()) {
      log("Logged out. Browsing remembered identity (read-only).");
      void viewAsRemembered();
      return;
    }
    ++sessionVersion.current;
    setKeyManager(null);
    setError(null);
    setIdentityId(null);
    setDpnsName(null);
    setStatus(sdk ? "readonly" : "idle");
    log("Logged out.");
  }, [sdk, viewAsRemembered, log]);

  const value = useMemo<SessionValue>(
    () => ({
      status,
      error,
      sdk,
      keyManager,
      identityId,
      contractId,
      rememberedIdentityId,
      dpnsName,
      setContractId,
      log,
      activityLog,
      clearActivityLog,
      login,
      enterReadOnly,
      viewAsRemembered,
      forgetIdentity,
      logout,
    }),
    [
      status,
      error,
      sdk,
      keyManager,
      identityId,
      contractId,
      rememberedIdentityId,
      dpnsName,
      setContractId,
      log,
      activityLog,
      clearActivityLog,
      login,
      enterReadOnly,
      viewAsRemembered,
      forgetIdentity,
      logout,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}
