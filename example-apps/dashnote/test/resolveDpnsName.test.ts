import { describe, expect, it, vi } from "vitest";

import { lookupDpnsName, resolveDpnsName } from "../src/dash/resolveDpnsName";
import type { DashSdk } from "../src/dash/types";

function makeSdk(username: ReturnType<typeof vi.fn>): DashSdk {
  return { dpns: { username } } as unknown as DashSdk;
}

describe("resolveDpnsName", () => {
  it("strips the .dash TLD suffix", async () => {
    const sdk = makeSdk(vi.fn().mockResolvedValue("alice.dash"));
    expect(await resolveDpnsName(sdk, "id-1")).toBe("alice");
  });

  it("returns the value unchanged when there is no .dash suffix", async () => {
    const sdk = makeSdk(vi.fn().mockResolvedValue("alice"));
    expect(await resolveDpnsName(sdk, "id-1")).toBe("alice");
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a number", 0],
    ["an object", {}],
  ])("returns null when the SDK resolves to %s", async (_label, value) => {
    const sdk = makeSdk(vi.fn().mockResolvedValue(value));
    expect(await resolveDpnsName(sdk, "id-1")).toBeNull();
  });

  it("returns null when the SDK resolves to an empty string", async () => {
    const sdk = makeSdk(vi.fn().mockResolvedValue(""));
    expect(await resolveDpnsName(sdk, "id-1")).toBeNull();
  });

  it("returns null when the SDK call throws", async () => {
    const sdk = makeSdk(vi.fn().mockRejectedValue(new Error("network")));
    expect(await resolveDpnsName(sdk, "id-1")).toBeNull();
  });
});

describe("lookupDpnsName", () => {
  it("returns the name without the .dash suffix", async () => {
    const username = vi.fn().mockResolvedValue("alice.dash");
    expect(await lookupDpnsName(makeSdk(username), "id-1")).toBe("alice");
    expect(username).toHaveBeenCalledWith("id-1");
  });

  it("returns null when there is no name", async () => {
    const sdk = makeSdk(vi.fn().mockResolvedValue(null));
    expect(await lookupDpnsName(sdk, "id-1")).toBeNull();
  });

  it("propagates lookup failures", async () => {
    const error = new Error("network");
    const sdk = makeSdk(vi.fn().mockRejectedValue(error));
    await expect(lookupDpnsName(sdk, "id-1")).rejects.toBe(error);
  });
});
