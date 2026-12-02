import { describe, expect, it, vi } from "vitest";

import {
  normalizeDpnsName,
  recheckDpnsName,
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

describe("recheckDpnsName", () => {
  it("returns the identity the name points to now", async () => {
    const sdk = sdkWith(async () => "identity-id-new");
    await expect(recheckDpnsName(sdk, "Alice")).resolves.toBe(
      "identity-id-new",
    );
  });

  it("throws when the name is no longer registered", async () => {
    const sdk = sdkWith(async () => null);
    await expect(recheckDpnsName(sdk, "Alice")).rejects.toThrow(
      "alice.dash is no longer registered. Nothing was sent.",
    );
  });
});
