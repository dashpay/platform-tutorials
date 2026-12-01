import { describe, expect, it, vi } from "vitest";

import {
  normalizeDpnsName,
  recheckRecipient,
  resolveDpnsName,
} from "../src/dash/resolveRecipient";
import type { DashSdk } from "../src/dash/types";

function sdkWith(resolve: (name: string) => Promise<string | null>): DashSdk {
  return {
    dpns: {
      resolveName: vi.fn(resolve),
      username: vi.fn(),
    },
  } as unknown as DashSdk;
}

describe("normalizeDpnsName", () => {
  it("lowercases and appends .dash if missing", () => {
    expect(normalizeDpnsName("Alice")).toBe("alice.dash");
    expect(normalizeDpnsName("ALICE.DASH")).toBe("alice.dash");
    expect(normalizeDpnsName("  alice.dash  ")).toBe("alice.dash");
    expect(normalizeDpnsName("alice.dash")).toBe("alice.dash");
  });
});

describe("resolveDpnsName", () => {
  it("passes the normalized full name to the SDK", async () => {
    const resolveName = vi
      .fn<(name: string) => Promise<string>>()
      .mockResolvedValue("identity-id-abc");
    const sdk = {
      dpns: { resolveName, username: vi.fn() },
    } as unknown as DashSdk;

    const id = await resolveDpnsName(sdk, "Alice");
    expect(resolveName).toHaveBeenCalledWith("alice.dash");
    expect(id).toBe("identity-id-abc");
  });

  it("also works when the caller already included .dash", async () => {
    const resolveName = vi
      .fn<(name: string) => Promise<string>>()
      .mockResolvedValue("identity-id-abc");
    const sdk = {
      dpns: { resolveName, username: vi.fn() },
    } as unknown as DashSdk;

    await resolveDpnsName(sdk, "Alice.DASH");
    expect(resolveName).toHaveBeenCalledWith("alice.dash");
  });

  it("returns null when the name has no record", async () => {
    const sdk = sdkWith(async () => null);
    await expect(resolveDpnsName(sdk, "nobody")).resolves.toBeNull();
  });

  it("returns null when the SDK returns a non-string (e.g. undefined)", async () => {
    const sdk = sdkWith(async () => undefined as unknown as string);
    await expect(resolveDpnsName(sdk, "nobody")).resolves.toBeNull();
  });

  it("propagates SDK errors instead of swallowing them", async () => {
    const sdk = sdkWith(async () => {
      throw new Error("network down");
    });
    await expect(resolveDpnsName(sdk, "alice")).rejects.toThrow("network down");
  });
});

describe("recheckRecipient", () => {
  it.each([
    ["identity-old", { status: "same" }],
    ["identity-new", { status: "changed", newId: "identity-new" }],
    [null, { status: "gone" }],
  ])("checks a fresh DPNS result of %s", async (id, expected) => {
    const sdk = sdkWith(async () => id);
    await expect(
      recheckRecipient(sdk, " Alice.DASH ", "identity-old"),
    ).resolves.toEqual(expected);
    expect(sdk.dpns.resolveName).toHaveBeenCalledWith("alice.dash");
  });

  it("propagates lookup errors", async () => {
    const sdk = sdkWith(async () => {
      throw new Error("network down");
    });
    await expect(
      recheckRecipient(sdk, "alice", "identity-old"),
    ).rejects.toThrow("network down");
  });
});
