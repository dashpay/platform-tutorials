// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { useContext, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCreateClient,
  mockKeyManagerCreate,
  mockRefreshContractCache,
  mockDpnsUsername,
  mockLoginWithPrivateKey,
  mockToastError,
  mockToastSuccess,
} = vi.hoisted(() => ({
  mockCreateClient: vi.fn(),
  mockKeyManagerCreate: vi.fn(),
  mockRefreshContractCache: vi.fn(),
  mockDpnsUsername: vi.fn(),
  mockLoginWithPrivateKey: vi.fn(),
  mockToastError: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock("../../../setupDashClient-core.mjs", () => ({
  createClient: mockCreateClient,
  IdentityKeyManager: {
    create: mockKeyManagerCreate,
  },
}));

vi.mock("../src/dash/loginWithPrivateKey", () => ({
  loginWithPrivateKey: mockLoginWithPrivateKey,
  UnknownIdentityError: class UnknownIdentityError extends Error {},
  WrongKeyPurposeError: class WrongKeyPurposeError extends Error {},
  KeyDisabledError: class KeyDisabledError extends Error {},
  InvalidPrivateKeyError: class InvalidPrivateKeyError extends Error {},
}));

vi.mock("../src/dash/contract", async () => {
  const actual = await vi.importActual<typeof import("../src/dash/contract")>(
    "../src/dash/contract",
  );
  return {
    ...actual,
    refreshContractCache: mockRefreshContractCache,
  };
});

vi.mock("sonner", () => ({
  toast: {
    success: mockToastSuccess,
    error: mockToastError,
  },
}));

import {
  SessionContext,
  SessionProvider,
  type SessionValue,
} from "../src/session/SessionContext";

const REMEMBERED_KEY = "dashnote.lastIdentity";

function Harness({ onValue }: { onValue: (value: SessionValue) => void }) {
  const value = useContext(SessionContext);
  if (value) onValue(value);
  return null;
}

function mountSession(): { current: SessionValue } {
  const ref = { current: null as unknown as SessionValue };
  const handler = (value: SessionValue) => {
    ref.current = value;
  };
  const ui: ReactNode = (
    <SessionProvider>
      <Harness onValue={handler} />
    </SessionProvider>
  );
  render(ui);
  return ref;
}

beforeEach(() => {
  localStorage.clear();
  mockCreateClient.mockReset();
  mockKeyManagerCreate.mockReset();
  mockRefreshContractCache.mockReset();
  mockDpnsUsername.mockReset();
  mockDpnsUsername.mockResolvedValue(null);
  mockCreateClient.mockResolvedValue({
    documents: {},
    dpns: { username: mockDpnsUsername },
  });
  mockToastError.mockReset();
  mockToastSuccess.mockReset();
  mockLoginWithPrivateKey.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SessionProvider", () => {
  it("loads the remembered identity ID from localStorage on mount and starts in browsing mode", () => {
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "stored-identity-id" }),
    );
    const ref = mountSession();
    expect(ref.current.rememberedIdentityId).toBe("stored-identity-id");
    expect(ref.current.status).toBe("browsing");
    expect(ref.current.identityId).toBe("stored-identity-id");
  });

  it("starts in idle mode when no identity is remembered", () => {
    const ref = mountSession();
    expect(ref.current.rememberedIdentityId).toBeNull();
    expect(ref.current.status).toBe("idle");
  });

  it("persists the identity ID on login when rememberMe is true", async () => {
    mockKeyManagerCreate.mockResolvedValue({
      identityId: "logged-in-identity-id",
    });
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: true });
    });

    expect(JSON.parse(localStorage.getItem(REMEMBERED_KEY) ?? "null")).toEqual({
      id: "logged-in-identity-id",
      name: null,
    });
    expect(ref.current.rememberedIdentityId).toBe("logged-in-identity-id");
    expect(ref.current.status).toBe("authenticated");
    expect(ref.current.identityId).toBe("logged-in-identity-id");
    expect(ref.current.dpnsName).toBeNull();
  });

  it("persists the resolved DPNS name alongside the identity on login", async () => {
    mockKeyManagerCreate.mockResolvedValue({
      identityId: "logged-in-identity-id",
    });
    mockDpnsUsername.mockResolvedValue("alice.dash");
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: true });
    });

    expect(JSON.parse(localStorage.getItem(REMEMBERED_KEY) ?? "null")).toEqual({
      id: "logged-in-identity-id",
      name: "alice",
    });
    expect(ref.current.dpnsName).toBe("alice");
  });

  it("does not persist on login when rememberMe is false", async () => {
    mockKeyManagerCreate.mockResolvedValue({
      identityId: "logged-in-identity-id",
    });
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("test mnemonic");
    });

    expect(localStorage.getItem(REMEMBERED_KEY)).toBeNull();
    expect(ref.current.rememberedIdentityId).toBeNull();
    expect(ref.current.status).toBe("authenticated");
  });

  it("clears a previously remembered identity when login uses rememberMe: false", async () => {
    // Pre-seed a remembered identity from an earlier session, then log in
    // with the box unchecked. The new identity must NOT be persisted, and
    // the previously-remembered identity must be wiped — otherwise logout
    // falls back to the wrong identity.
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "previously-remembered-id", name: "alice" }),
    );
    mockKeyManagerCreate.mockResolvedValue({
      identityId: "newly-logged-in-id",
    });
    const ref = mountSession();
    expect(ref.current.rememberedIdentityId).toBe("previously-remembered-id");

    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: false });
    });

    expect(localStorage.getItem(REMEMBERED_KEY)).toBeNull();
    expect(ref.current.rememberedIdentityId).toBeNull();
    expect(ref.current.status).toBe("authenticated");
    expect(ref.current.identityId).toBe("newly-logged-in-id");
  });

  it("completes login when DPNS resolution rejects (caption is optional)", async () => {
    mockKeyManagerCreate.mockResolvedValue({
      identityId: "logged-in-identity-id",
    });
    mockDpnsUsername.mockRejectedValue(new Error("DPNS service down"));
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: true });
    });

    expect(ref.current.status).toBe("authenticated");
    expect(ref.current.error).toBeNull();
    expect(ref.current.dpnsName).toBeNull();
    // Identity is still persisted — just without the optional name caption.
    expect(JSON.parse(localStorage.getItem(REMEMBERED_KEY) ?? "null")).toEqual({
      id: "logged-in-identity-id",
      name: null,
    });
    // No error toast: a missing name is not a session failure.
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it("retains the remembered name when DPNS rejects during login as that identity", async () => {
    const remembered = { id: "logged-in-identity-id", name: "alice" };
    localStorage.setItem(REMEMBERED_KEY, JSON.stringify(remembered));
    mockKeyManagerCreate.mockResolvedValue({ identityId: remembered.id });
    mockDpnsUsername.mockRejectedValueOnce(new Error("DPNS service down"));
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: true });
    });

    expect(ref.current.status).toBe("authenticated");
    expect(ref.current.dpnsName).toBe("alice");
    expect(localStorage.getItem(REMEMBERED_KEY)).toBe(
      JSON.stringify(remembered),
    );
  });

  it("hydrates dpnsName from the remembered identity record on mount", () => {
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "stored-identity-id", name: "alice" }),
    );
    const ref = mountSession();
    expect(ref.current.dpnsName).toBe("alice");
  });

  it.each([
    ["bob.dash", "bob"],
    [null, null],
  ])("replaces the saved name when DPNS returns %s", async (result, name) => {
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "stored-identity-id", name: "alice" }),
    );
    const lookup = Promise.withResolvers<string | null>();
    mockDpnsUsername.mockReturnValueOnce(lookup.promise);
    const ref = mountSession();
    let browsing: Promise<void>;

    await act(async () => {
      browsing = ref.current.viewAsRemembered();
    });
    expect(mockDpnsUsername).toHaveBeenCalledWith("stored-identity-id");
    expect(ref.current.dpnsName).toBe("alice");

    await act(async () => {
      lookup.resolve(result);
      await browsing;
    });

    expect(ref.current.dpnsName).toBe(name);
    expect(localStorage.getItem(REMEMBERED_KEY)).toBe(
      JSON.stringify({ id: "stored-identity-id", name }),
    );
  });

  it("retains the cached name and logs at info level when the lookup fails", async () => {
    const original = JSON.stringify({
      id: "stored-identity-id",
      name: "alice",
    });
    localStorage.setItem(REMEMBERED_KEY, original);
    mockDpnsUsername.mockRejectedValueOnce(new Error("DPNS service down"));
    const ref = mountSession();

    await act(async () => {
      await ref.current.viewAsRemembered();
    });

    expect(ref.current.dpnsName).toBe("alice");
    expect(localStorage.getItem(REMEMBERED_KEY)).toBe(original);
    expect(ref.current.activityLog[0]).toMatchObject({
      level: "info",
      message: "DPNS lookup failed: DPNS service down",
    });
  });

  it("ignores a pending result when the remembered identity changes", async () => {
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "stored-identity-id", name: "alice" }),
    );
    const lookup = Promise.withResolvers<string>();
    mockDpnsUsername.mockReturnValueOnce(lookup.promise);
    const ref = mountSession();
    let browsing: Promise<void>;

    await act(async () => {
      browsing = ref.current.viewAsRemembered();
    });

    const replacement = JSON.stringify({ id: "different-id", name: "bob" });
    localStorage.setItem(REMEMBERED_KEY, replacement);
    await act(async () => {
      lookup.resolve("stale.dash");
      await browsing;
    });

    expect(ref.current.dpnsName).toBe("alice");
    expect(localStorage.getItem(REMEMBERED_KEY)).toBe(replacement);
  });

  it("ignores a pending result when the active identity changes", async () => {
    const original = JSON.stringify({
      id: "stored-identity-id",
      name: "alice",
    });
    localStorage.setItem(REMEMBERED_KEY, original);
    const lookup = Promise.withResolvers<string>();
    mockDpnsUsername.mockReturnValueOnce(lookup.promise);
    const ref = mountSession();
    let browsing: Promise<void>;

    await act(async () => {
      browsing = ref.current.viewAsRemembered();
    });
    await act(async () => {
      await ref.current.enterReadOnly();
      lookup.resolve("stale.dash");
      await browsing;
    });

    expect(ref.current.identityId).toBeNull();
    expect(ref.current.dpnsName).toBeNull();
    expect(localStorage.getItem(REMEMBERED_KEY)).toBe(original);
  });

  it("viewAsRemembered resolves and persists the DPNS name when none is cached", async () => {
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "stored-identity-id" }),
    );
    mockDpnsUsername.mockResolvedValue("alice.dash");
    const ref = mountSession();

    await act(async () => {
      await ref.current.viewAsRemembered();
    });

    expect(mockDpnsUsername).toHaveBeenCalledWith("stored-identity-id");
    expect(ref.current.dpnsName).toBe("alice");
    expect(JSON.parse(localStorage.getItem(REMEMBERED_KEY) ?? "null")).toEqual({
      id: "stored-identity-id",
      name: "alice",
    });
  });

  it("viewAsRemembered enters browsing mode using the stored identity", async () => {
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "stored-identity-id" }),
    );
    const ref = mountSession();

    await act(async () => {
      await ref.current.viewAsRemembered();
    });

    expect(ref.current.status).toBe("browsing");
    expect(ref.current.identityId).toBe("stored-identity-id");
    expect(ref.current.keyManager).toBeNull();
  });

  it("viewAsRemembered falls back to read-only when nothing is stored", async () => {
    const ref = mountSession();

    await act(async () => {
      await ref.current.viewAsRemembered();
    });

    expect(ref.current.status).toBe("readonly");
    expect(ref.current.identityId).toBeNull();
  });

  it("forgetIdentity clears storage and drops browsing back to readonly", async () => {
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "stored-identity-id" }),
    );
    const ref = mountSession();

    await act(async () => {
      await ref.current.viewAsRemembered();
    });
    expect(ref.current.status).toBe("browsing");

    act(() => {
      ref.current.forgetIdentity();
    });

    expect(localStorage.getItem(REMEMBERED_KEY)).toBeNull();
    expect(ref.current.rememberedIdentityId).toBeNull();
    expect(ref.current.status).toBe("readonly");
    expect(ref.current.identityId).toBeNull();
  });

  it("forgetIdentity also evicts the remembered identity's note cache", async () => {
    const REMEMBERED_ID = "stored-identity-id";
    const NOTES_KEY = `dashnote.notes.${REMEMBERED_ID}.contract-1.testnet`;
    localStorage.setItem(REMEMBERED_KEY, JSON.stringify({ id: REMEMBERED_ID }));
    localStorage.setItem(
      NOTES_KEY,
      JSON.stringify({
        version: 1,
        identityId: REMEMBERED_ID,
        contractId: "contract-1",
        network: "testnet",
        cachedAt: Date.now(),
        notes: [],
      }),
    );

    const ref = mountSession();
    await act(async () => {
      await ref.current.viewAsRemembered();
    });

    act(() => {
      ref.current.forgetIdentity();
    });

    expect(localStorage.getItem(REMEMBERED_KEY)).toBeNull();
    expect(localStorage.getItem(NOTES_KEY)).toBeNull();
  });

  it("logout enters browsing and revalidates the remembered name", async () => {
    mockKeyManagerCreate.mockResolvedValue({
      identityId: "logged-in-identity-id",
    });
    mockDpnsUsername.mockResolvedValueOnce("alice.dash");
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: true });
    });

    const lookup = Promise.withResolvers<string>();
    mockDpnsUsername.mockReturnValueOnce(lookup.promise);
    act(() => {
      ref.current.logout();
    });

    expect(ref.current.status).toBe("browsing");
    expect(ref.current.identityId).toBe("logged-in-identity-id");
    expect(ref.current.keyManager).toBeNull();
    expect(ref.current.dpnsName).toBe("alice");
    expect(mockDpnsUsername).toHaveBeenCalledTimes(2);

    await act(async () => {
      lookup.resolve("bob.dash");
    });

    expect(ref.current.dpnsName).toBe("bob");
    expect(localStorage.getItem(REMEMBERED_KEY)).toBe(
      JSON.stringify({ id: "logged-in-identity-id", name: "bob" }),
    );
  });

  it("ignores an older logout lookup after signing in and out again as the same identity", async () => {
    mockKeyManagerCreate.mockResolvedValue({ identityId: "same-id" });
    const ref = mountSession();
    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: true });
    });

    const firstLogout = Promise.withResolvers<string>();
    mockDpnsUsername.mockReturnValueOnce(firstLogout.promise);
    act(() => {
      ref.current.logout();
    });

    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: true });
    });
    mockDpnsUsername.mockResolvedValueOnce("current.dash");
    await act(async () => {
      ref.current.logout();
    });
    expect(ref.current.dpnsName).toBe("current");

    await act(async () => {
      firstLogout.resolve("stale.dash");
    });

    expect(ref.current.status).toBe("browsing");
    expect(ref.current.dpnsName).toBe("current");
    expect(localStorage.getItem(REMEMBERED_KEY)).toBe(
      JSON.stringify({ id: "same-id", name: "current" }),
    );
  });

  it("setContractId evicts the previous contract from the SDK cache when the ID changes", async () => {
    localStorage.setItem("dashnote.contractId", "old-contract-id");
    const ref = mountSession();
    await act(async () => {
      await ref.current.viewAsRemembered();
    });
    mockRefreshContractCache.mockClear();

    act(() => {
      ref.current.setContractId("new-contract-id");
    });

    expect(mockRefreshContractCache).toHaveBeenCalledTimes(1);
    expect(mockRefreshContractCache).toHaveBeenCalledWith({
      sdk: expect.anything(),
      contractId: "old-contract-id",
    });
  });

  it("setContractId does not evict when the new ID equals the current ID", async () => {
    localStorage.setItem("dashnote.contractId", "same-contract-id");
    const ref = mountSession();
    await act(async () => {
      await ref.current.viewAsRemembered();
    });
    mockRefreshContractCache.mockClear();

    act(() => {
      ref.current.setContractId("same-contract-id");
    });

    expect(mockRefreshContractCache).not.toHaveBeenCalled();
  });

  it("logout falls back to readonly when no identity is remembered", async () => {
    mockKeyManagerCreate.mockResolvedValue({
      identityId: "logged-in-identity-id",
    });
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("test mnemonic");
    });

    act(() => {
      ref.current.logout();
    });

    expect(ref.current.status).toBe("readonly");
    expect(ref.current.identityId).toBeNull();
  });

  it("logout clears dpnsName when no identity is remembered", async () => {
    mockKeyManagerCreate.mockResolvedValue({
      identityId: "logged-in-identity-id",
    });
    mockDpnsUsername.mockResolvedValue("alice.dash");
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("test mnemonic");
    });
    expect(ref.current.dpnsName).toBe("alice");

    act(() => {
      ref.current.logout();
    });

    expect(ref.current.dpnsName).toBeNull();
  });

  it("forgetIdentity clears the cached dpnsName", async () => {
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "stored-identity-id", name: "alice" }),
    );
    const ref = mountSession();
    expect(ref.current.dpnsName).toBe("alice");

    act(() => {
      ref.current.forgetIdentity();
    });

    expect(ref.current.dpnsName).toBeNull();
  });

  it("enterReadOnly clears any prior dpnsName because readonly has no identity", async () => {
    mockKeyManagerCreate.mockResolvedValue({
      identityId: "logged-in-identity-id",
    });
    mockDpnsUsername.mockResolvedValue("alice.dash");
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("test mnemonic");
    });
    expect(ref.current.dpnsName).toBe("alice");

    await act(async () => {
      await ref.current.enterReadOnly();
    });

    expect(ref.current.dpnsName).toBeNull();
    expect(ref.current.identityId).toBeNull();
    expect(ref.current.status).toBe("readonly");
  });

  it("rejects a login that another session change superseded", async () => {
    const create = Promise.withResolvers<{ identityId: string }>();
    mockKeyManagerCreate.mockReturnValueOnce(create.promise);
    const ref = mountSession();

    let outcome!: Promise<unknown>;
    act(() => {
      outcome = ref.current.login("test mnemonic", { rememberMe: true }).then(
        () => null,
        (err: unknown) => err,
      );
    });
    await act(async () => {
      ref.current.enterReadOnly();
    });
    let err: unknown;
    await act(async () => {
      create.resolve({ identityId: "late-id" });
      err = await outcome;
    });

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/cancelled/i);

    expect(ref.current.status).toBe("readonly");
    expect(ref.current.keyManager).toBeNull();
    expect(localStorage.getItem(REMEMBERED_KEY)).toBeNull();
  });

  it("ignores a login-time name lookup after logging out", async () => {
    mockKeyManagerCreate.mockResolvedValue({ identityId: "same-id" });
    const ref = mountSession();
    const firstLookup = Promise.withResolvers<string>();
    mockDpnsUsername.mockReturnValueOnce(firstLookup.promise);

    let firstLogin!: Promise<void>;
    act(() => {
      firstLogin = ref.current.login("test mnemonic", { rememberMe: true });
    });
    await vi.waitFor(() => expect(mockDpnsUsername).toHaveBeenCalledTimes(1));

    mockDpnsUsername.mockResolvedValueOnce("current.dash");
    await act(async () => {
      ref.current.logout();
    });
    expect(ref.current.dpnsName).toBe("current");

    await act(async () => {
      firstLookup.resolve("stale.dash");
      await firstLogin;
    });

    expect(ref.current.dpnsName).toBe("current");
    expect(localStorage.getItem(REMEMBERED_KEY)).toBe(
      JSON.stringify({ id: "same-id", name: "current" }),
    );
  });

  it("dispatches a WIF input to loginWithPrivateKey, not IdentityKeyManager", async () => {
    mockLoginWithPrivateKey.mockResolvedValue({
      identityId: "wif-identity-id",
      identity: { id: "wif-identity-id" },
      identityKey: { mock: "key" },
      signer: { mock: "signer" },
    });
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("cVHcfvcWNc7DvqaPCwM6Z3", { rememberMe: true });
    });

    expect(mockLoginWithPrivateKey).toHaveBeenCalledTimes(1);
    expect(mockKeyManagerCreate).not.toHaveBeenCalled();
    expect(ref.current.status).toBe("authenticated");
    expect(ref.current.identityId).toBe("wif-identity-id");
    expect(ref.current.keyManager?.identityId).toBe("wif-identity-id");
  });

  it("passes the expected identity ID to WIF login", async () => {
    mockLoginWithPrivateKey.mockResolvedValue({
      identityId: "expected-id",
      identity: { id: "expected-id" },
      identityKey: { mock: "key" },
      signer: { mock: "signer" },
    });
    const ref = mountSession();

    await act(async () => {
      await ref.current.login("cVHcfvcWNc7DvqaPCwM6Z3", {
        expectedIdentityId: "expected-id",
      });
    });

    expect(mockLoginWithPrivateKey).toHaveBeenCalledWith(
      expect.anything(),
      "cVHcfvcWNc7DvqaPCwM6Z3",
      "expected-id",
    );
  });

  it("failed WIF login from idle returns to idle without clobbering identity state", async () => {
    mockLoginWithPrivateKey.mockRejectedValue(
      new Error("Found identity X, but this is a transfer key."),
    );
    const ref = mountSession();
    expect(ref.current.status).toBe("idle");

    await act(async () => {
      await ref.current.login("cVHcfvcWNc7DvqaPCwM6Z3").catch(() => undefined);
    });

    expect(ref.current.status).toBe("idle");
    expect(ref.current.keyManager).toBeNull();
    expect(ref.current.identityId).toBeNull();
    expect(ref.current.error).toMatch(/transfer key/);
    // Assert the precise message reaches the toast — guards against a
    // future refactor swallowing it into a generic "Login failed".
    expect(mockToastError).toHaveBeenCalledWith(
      expect.stringContaining("transfer key"),
    );
  });

  it("failed login from authenticated without rememberMe restores authenticated state", async () => {
    // Locks in the snapshot/restore branch for the case where no
    // remembered identity exists. Without the snapshot/restore, a failed
    // key-swap from an authenticated session would log the user out.
    mockKeyManagerCreate.mockResolvedValueOnce({
      identityId: "logged-in-id",
    });
    const ref = mountSession();
    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: false });
    });
    expect(ref.current.status).toBe("authenticated");
    const priorKeyManager = ref.current.keyManager;
    expect(priorKeyManager).not.toBeNull();
    expect(ref.current.rememberedIdentityId).toBeNull();

    mockLoginWithPrivateKey.mockRejectedValueOnce(
      new Error("Found identity Y, but this is a transfer key."),
    );
    await act(async () => {
      await ref.current.login("cVHcfvcWNc7DvqaPCwM6Z3").catch(() => undefined);
    });

    expect(ref.current.status).toBe("authenticated");
    expect(ref.current.identityId).toBe("logged-in-id");
    expect(ref.current.keyManager).toBe(priorKeyManager);
    expect(ref.current.rememberedIdentityId).toBeNull();
    expect(ref.current.error).toMatch(/transfer key/);
  });

  it("failed WIF login from browsing keeps the remembered identity panel intact", async () => {
    // Reproduces the screenshot bug: a wrong-purpose key while browsing
    // a remembered identity should NOT log the user out.
    localStorage.setItem(
      REMEMBERED_KEY,
      JSON.stringify({ id: "remembered-id", name: "alice" }),
    );
    mockLoginWithPrivateKey.mockRejectedValue(
      new Error("Found identity X, but this is a transfer key."),
    );
    const lookup = Promise.withResolvers<string>();
    mockDpnsUsername.mockReturnValueOnce(lookup.promise);
    const ref = mountSession();
    expect(ref.current.status).toBe("browsing");

    await act(async () => {
      await ref.current.login("cVHcfvcWNc7DvqaPCwM6Z3").catch(() => undefined);
    });

    expect(ref.current.status).toBe("browsing");
    expect(ref.current.identityId).toBe("remembered-id");
    expect(ref.current.dpnsName).toBe("alice");
    expect(ref.current.rememberedIdentityId).toBe("remembered-id");
    expect(ref.current.keyManager).toBeNull();
    expect(ref.current.error).toMatch(/transfer key/);
    expect(mockToastError).toHaveBeenCalledWith(
      expect.stringContaining("transfer key"),
    );
    expect(mockDpnsUsername).toHaveBeenCalledWith("remembered-id");
    await act(async () => {
      lookup.resolve("bob.dash");
    });
    expect(ref.current.dpnsName).toBe("bob");
  });

  it("failed switch-identity from authenticated keeps the active session", async () => {
    // First, authenticate so a real keyManager + remembered identity exist.
    mockKeyManagerCreate.mockResolvedValueOnce({
      identityId: "logged-in-id",
    });
    const ref = mountSession();
    await act(async () => {
      await ref.current.login("test mnemonic", { rememberMe: true });
    });
    expect(ref.current.status).toBe("authenticated");
    const priorKeyManager = ref.current.keyManager;
    expect(priorKeyManager).not.toBeNull();

    // Now attempt to switch with a wrong-purpose WIF. The active session
    // must NOT drop — typing a bad secret while signed in should never log
    // the user out, even if a remembered identity is present in storage.
    mockLoginWithPrivateKey.mockRejectedValueOnce(
      new Error("Found identity Y, but this is a transfer key."),
    );
    await act(async () => {
      await ref.current.login("cVHcfvcWNc7DvqaPCwM6Z3").catch(() => undefined);
    });

    expect(ref.current.status).toBe("authenticated");
    expect(ref.current.identityId).toBe("logged-in-id");
    expect(ref.current.keyManager).toBe(priorKeyManager);
    expect(ref.current.error).toMatch(/transfer key/);
    expect(mockToastError).toHaveBeenCalledWith(
      expect.stringContaining("transfer key"),
    );
  });

  it("failed mnemonic login from idle restores idle state (not just the WIF path)", async () => {
    mockKeyManagerCreate.mockRejectedValue(new Error("Bad mnemonic checksum."));
    const ref = mountSession();
    expect(ref.current.status).toBe("idle");

    await act(async () => {
      await ref.current
        .login("not a real mnemonic phrase")
        .catch(() => undefined);
    });

    expect(ref.current.status).toBe("idle");
    expect(ref.current.keyManager).toBeNull();
    expect(ref.current.identityId).toBeNull();
    expect(ref.current.error).toMatch(/checksum/);
    expect(mockToastError).toHaveBeenCalledWith(
      expect.stringContaining("checksum"),
    );
  });

  describe("activity log", () => {
    it("appends entries with default info level and a generated id", () => {
      const ref = mountSession();
      expect(ref.current.activityLog).toEqual([]);

      act(() => {
        ref.current.log("hello");
      });

      expect(ref.current.activityLog).toHaveLength(1);
      const [entry] = ref.current.activityLog;
      expect(entry.message).toBe("hello");
      expect(entry.level).toBe("info");
      expect(entry.detail).toBeUndefined();
      expect(typeof entry.id).toBe("string");
      expect(entry.id.length).toBeGreaterThan(0);
      expect(typeof entry.timestamp).toBe("number");
    });

    it("accepts the legacy string-level call shape", () => {
      const ref = mountSession();
      act(() => {
        ref.current.log("done", "success");
      });
      expect(ref.current.activityLog[0].level).toBe("success");
    });

    it("accepts the object-form call shape and carries detail", () => {
      const ref = mountSession();
      act(() => {
        ref.current.log("saving", { level: "info", detail: "documents.get" });
      });
      const [entry] = ref.current.activityLog;
      expect(entry.level).toBe("info");
      expect(entry.detail).toBe("documents.get");
    });

    it("prepends new entries so the newest is first", () => {
      const ref = mountSession();
      act(() => {
        ref.current.log("first");
      });
      act(() => {
        ref.current.log("second");
      });
      expect(ref.current.activityLog.map((e) => e.message)).toEqual([
        "second",
        "first",
      ]);
    });

    it("caps the log at ACTIVITY_LOG_LIMIT (200) entries", () => {
      const ref = mountSession();
      act(() => {
        for (let i = 0; i < 205; i += 1) ref.current.log(`msg-${i}`);
      });
      expect(ref.current.activityLog).toHaveLength(200);
      // Newest first; oldest five (msg-0..msg-4) should have been evicted.
      expect(ref.current.activityLog[0].message).toBe("msg-204");
      expect(
        ref.current.activityLog.find((e) => e.message === "msg-4"),
      ).toBeUndefined();
      expect(
        ref.current.activityLog.find((e) => e.message === "msg-5"),
      ).toBeDefined();
    });

    it("clearActivityLog empties the log", () => {
      const ref = mountSession();
      act(() => {
        ref.current.log("a");
        ref.current.log("b");
      });
      expect(ref.current.activityLog).toHaveLength(2);
      act(() => {
        ref.current.clearActivityLog();
      });
      expect(ref.current.activityLog).toEqual([]);
    });

    it("fires toast.success and toast.error matching the log level", () => {
      const ref = mountSession();
      act(() => {
        ref.current.log("ok", "success");
        ref.current.log("nope", "error");
        ref.current.log("info-line");
      });
      expect(mockToastSuccess).toHaveBeenCalledWith("ok");
      expect(mockToastError).toHaveBeenCalledWith("nope");
      expect(mockToastSuccess).toHaveBeenCalledTimes(1);
      expect(mockToastError).toHaveBeenCalledTimes(1);
    });
  });
});
