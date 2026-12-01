/** Resolves DPNS names and shares the results across mounted forms. */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { normalizeDpnsName, resolveDpnsName } from "../dash/resolveRecipient";
import { classifyRecipientInput } from "../dash/classifyRecipientInput";
import type { DashSdk } from "../dash/types";

export type ResolvedRecipient =
  | { status: "idle" }
  | { status: "resolving" }
  | { status: "resolved"; identityId: string }
  | { status: "not-found" }
  | { status: "gone" };

const GONE = Symbol("gone");
const cache = new Map<
  string,
  string | null | typeof GONE | Promise<string | null>
>();
const subscribers = new Set<(key: string) => void>();

function notify(key: string) {
  for (const subscriber of subscribers) subscriber(key);
}

/** Replace a cached lookup with the result of a transfer recheck. */
export function primeResolvedRecipient(name: string, id: string | null) {
  const key = normalizeDpnsName(name);
  cache.set(key, id ?? GONE);
  notify(key);
}

export function useResolvedRecipient(
  sdk: DashSdk | null | undefined,
  input: string | null | undefined,
): ResolvedRecipient {
  const trimmed = input?.trim() ?? "";
  const key =
    sdk && classifyRecipientInput(trimmed) !== "invalid"
      ? normalizeDpnsName(trimmed)
      : null;
  const subscribe = useCallback(
    (onChange: () => void) => {
      const subscriber = (changedKey: string) => {
        if (key === changedKey) onChange();
      };
      subscribers.add(subscriber);
      return () => {
        subscribers.delete(subscriber);
      };
    },
    [key],
  );
  const cached = useSyncExternalStore(subscribe, () =>
    key ? cache.get(key) : undefined,
  );

  useEffect(() => {
    if (!sdk || !key || cache.has(key)) return;

    const promise = resolveDpnsName(sdk, key);
    cache.set(key, promise);
    promise.then(
      (id) => {
        if (cache.get(key) !== promise) return;
        cache.set(key, id);
        notify(key);
      },
      () => {
        if (cache.get(key) !== promise) return;
        cache.delete(key);
        notify(key);
      },
    );
  }, [sdk, key]);

  if (!key) return { status: "idle" };
  if (cached === undefined || cached instanceof Promise) {
    return { status: "resolving" };
  }
  if (cached === GONE) return { status: "gone" };
  if (cached === null) return { status: "not-found" };
  return { status: "resolved", identityId: cached };
}
