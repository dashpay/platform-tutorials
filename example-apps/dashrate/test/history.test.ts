import { describe, expect, it, vi } from "vitest";
import {
  REVIEW_HISTORY_LIMIT,
  fetchReviewHistory,
  normalizeHistory,
} from "../src/dash/history";
import type { DashSdk } from "../src/dash/types";

describe("DashRate history normalization", () => {
  it("sorts review history entries newest first", () => {
    const history = normalizeHistory({
      entries: [
        {
          timeMs: 1000n,
          revision: 1n,
          document: { toJSON: () => ({ rating: 3, reviewText: "Initial" }) },
        },
        {
          timeMs: 2000n,
          revision: 2n,
          document: { toJSON: () => ({ rating: 5, reviewText: "Updated" }) },
        },
      ],
    });

    expect(history).toEqual([
      {
        blockTimeMs: 2000,
        revision: 2,
        rating: 5,
        reviewText: "Updated",
      },
      {
        blockTimeMs: 1000,
        revision: 1,
        rating: 3,
        reviewText: "Initial",
      },
    ]);
  });

  it("orders same-block revisions newest first", () => {
    const entry = (revision: bigint) => ({
      timeMs: 1000n,
      revision,
      document: { toJSON: () => ({ rating: 4, reviewText: "Same block" }) },
    });
    const history = normalizeHistory({ entries: [entry(2n), entry(3n)] });

    expect(history.map((item) => item.revision)).toEqual([3, 2]);
  });
});

describe("fetchReviewHistory limit clamp", () => {
  function sdkCapturingLimit() {
    const historyMock = vi.fn().mockResolvedValue({ entries: [] });
    const sdk = { documents: { history: historyMock } } as unknown as DashSdk;
    return { sdk, historyMock };
  }

  it("clamps an oversized limit down to REVIEW_HISTORY_LIMIT", async () => {
    const { sdk, historyMock } = sdkCapturingLimit();
    await fetchReviewHistory({
      sdk,
      contractId: "c1",
      reviewId: "doc-1",
      limit: 999,
    });
    expect(historyMock.mock.calls[0][0].limit).toBe(REVIEW_HISTORY_LIMIT);
  });

  it.each([0, -1, -100])(
    "clamps a non-positive limit %p up to 1",
    async (limit) => {
      const { sdk, historyMock } = sdkCapturingLimit();
      await fetchReviewHistory({
        sdk,
        contractId: "c1",
        reviewId: "doc-1",
        limit,
      });
      expect(historyMock.mock.calls[0][0].limit).toBe(1);
    },
  );

  it("passes an in-range limit through unchanged", async () => {
    const { sdk, historyMock } = sdkCapturingLimit();
    await fetchReviewHistory({
      sdk,
      contractId: "c1",
      reviewId: "doc-1",
      limit: 5,
    });
    expect(historyMock.mock.calls[0][0].limit).toBe(5);
  });

  it("forwards the full history query shape (contract, type, id, startAtMs)", async () => {
    const { sdk, historyMock } = sdkCapturingLimit();
    await fetchReviewHistory({
      sdk,
      contractId: "c1",
      reviewId: "doc-1",
      startAtMs: 1234,
      limit: 5,
    });
    expect(historyMock).toHaveBeenCalledWith({
      dataContractId: "c1",
      documentTypeName: "review",
      documentId: "doc-1",
      startAtMs: 1234,
      limit: 5,
    });
  });

  it("defaults startAtMs to 0 when omitted", async () => {
    const { sdk, historyMock } = sdkCapturingLimit();
    await fetchReviewHistory({ sdk, contractId: "c1", reviewId: "doc-1" });
    expect(historyMock.mock.calls[0][0].startAtMs).toBe(0);
  });
});
