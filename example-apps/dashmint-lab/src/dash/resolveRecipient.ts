/**
 * Resolves a DPNS name (e.g. "alice", "Alice.dash") to an identity ID.
 *
 * Lowercases the input and appends ".dash" if missing, since DPNS stores
 * normalized labels and `sdk.dpns.resolveName` expects the full name.
 * Returns null when the name has no record. Real SDK/network errors
 * propagate so callers can distinguish a confirmed "not found" from a
 * transient failure.
 *
 * SDK method: sdk.dpns.resolveName(name)
 */
import type { DashSdk } from "./types";

export async function resolveDpnsName(
  sdk: DashSdk,
  input: string,
): Promise<string | null> {
  const fullName = normalizeDpnsName(input);
  const id = await sdk.dpns.resolveName(fullName);
  if (typeof id !== "string" || !id) return null;
  return id;
}

export function normalizeDpnsName(input: string): string {
  const lower = input.trim().toLowerCase();
  return lower.endsWith(".dash") ? lower : `${lower}.dash`;
}

/**
 * Looks a DPNS name up again right before a transfer is signed. A name can
 * move to another identity after the form first resolved it, so the caller
 * compares the returned ID with the one the user was shown. Throws when the
 * name is no longer registered.
 */
export async function recheckDpnsName(
  sdk: DashSdk,
  input: string,
): Promise<string> {
  const id = await resolveDpnsName(sdk, input);
  if (id === null) {
    throw new Error(
      `${normalizeDpnsName(input)} is no longer registered. Nothing was sent.`,
    );
  }
  return id;
}
