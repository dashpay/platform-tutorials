/**
 * Review history query helper.
 *
 * SDK method:
 *   sdk.documents.history({ dataContractId, documentTypeName, documentId, startAtMs, limit })
 */
import type {
  DashHistoryEntryLike,
  DashReviewQueryJson,
  DashSdk,
} from "./types";

export const REVIEW_HISTORY_LIMIT = 10;

export interface ReviewHistoryEntry {
  blockTimeMs: number;
  revision: number;
  rating: number;
  reviewText: string;
}

export function normalizeHistory(history: {
  entries: DashHistoryEntryLike[];
}): ReviewHistoryEntry[] {
  return history.entries
    .map(({ timeMs, revision, document }) => {
      const json: DashReviewQueryJson =
        typeof document.toJSON === "function"
          ? (document.toJSON() as DashReviewQueryJson)
          : (document as DashReviewQueryJson);
      return {
        blockTimeMs: Number(timeMs),
        revision: Number(revision),
        rating: Number(json.rating ?? 0),
        reviewText: typeof json.reviewText === "string" ? json.reviewText : "",
      };
    })
    .sort(
      (left, right) =>
        right.blockTimeMs - left.blockTimeMs || right.revision - left.revision,
    );
}

export async function fetchReviewHistory({
  sdk,
  contractId,
  reviewId,
  startAtMs = 0,
  limit = REVIEW_HISTORY_LIMIT,
}: {
  sdk: DashSdk;
  contractId: string;
  reviewId: string;
  startAtMs?: number;
  limit?: number;
}): Promise<ReviewHistoryEntry[]> {
  const history = await sdk.documents.history({
    dataContractId: contractId,
    documentTypeName: "review",
    documentId: reviewId,
    startAtMs,
    limit: Math.min(Math.max(1, limit), REVIEW_HISTORY_LIMIT),
  });
  return normalizeHistory(history);
}
