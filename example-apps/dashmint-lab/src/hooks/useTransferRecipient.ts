import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OperationResult } from "../components/OperationResultNotice";
import {
  classifyRecipientInput,
  isRawIdentityId,
} from "../dash/classifyRecipientInput";
import { errorMessage } from "../dash/logger";
import {
  normalizeDpnsName,
  recheckRecipient,
  type RecipientRecheck,
} from "../dash/resolveRecipient";
import { truncateId } from "../lib/format";
import type { SessionValue } from "../session/SessionContext";
import { useDpnsName } from "./useDpnsName";
import {
  primeResolvedRecipient,
  useResolvedRecipient,
} from "./useResolvedRecipient";

interface RecipientChange {
  input: string;
  oldId: string;
  newId: string;
}

class RecipientRecheckError extends Error {
  outcome: Exclude<RecipientRecheck, { status: "same" }>;

  constructor(
    outcome: RecipientRecheckError["outcome"],
    input: string,
    oldId: string,
  ) {
    const name = normalizeDpnsName(input);
    super(
      outcome.status === "gone"
        ? `${name} is no longer registered; nothing was sent.`
        : `${name} now points to a different identity (new ${truncateId(outcome.newId)}, was ${truncateId(oldId)}).`,
    );
    this.outcome = outcome;
  }
}

export function useTransferRecipient(
  {
    sdk,
    keyManager,
    identityId,
    status,
  }: Pick<SessionValue, "sdk" | "keyManager" | "identityId" | "status">,
  contractId: string | null,
  cardId?: string | null,
) {
  const scope = useMemo(
    () => ({ sdk, keyManager, identityId, status, contractId, cardId }),
    [sdk, keyManager, identityId, status, contractId, cardId],
  );
  const [previousScope, setPreviousScope] = useState(scope);
  const [recipient, setRecipientInput] = useState("");
  const [confirmation, setConfirmation] = useState<RecipientChange | null>(
    null,
  );
  const [result, setResult] = useState<OperationResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const attempt = useRef<{ cancelled: boolean } | null>(null);

  if (scope !== previousScope) {
    setPreviousScope(scope);
    setRecipientInput("");
    setConfirmation(null);
    setResult(null);
  }

  useLayoutEffect(
    () => () => {
      if (attempt.current) attempt.current.cancelled = true;
    },
    [scope],
  );

  const trimmed = recipient.trim();
  const mode = classifyRecipientInput(trimmed);
  const cached = useResolvedRecipient(sdk, mode === "invalid" ? null : trimmed);
  const pending = confirmation?.input === trimmed ? confirmation : null;
  const resolved = pending
    ? ({ status: "resolved", identityId: pending.newId } as const)
    : cached;
  const raw =
    mode === "ambiguous" &&
    resolved.status === "not-found" &&
    isRawIdentityId(trimmed);
  const reverseName = useDpnsName(sdk, raw ? trimmed : null);
  const shownId =
    resolved.status === "resolved" ? resolved.identityId : raw ? trimmed : null;

  function clearNotice() {
    if (attempt.current) attempt.current.cancelled = true;
    setConfirmation(null);
    setResult(null);
  }

  function setRecipient(value: string) {
    clearNotice();
    setRecipientInput(value);
  }

  async function send(
    transfer: (
      recipientId: string,
      verifyRecipient: () => Promise<string>,
    ) => Promise<void>,
    onSuccess: () => void,
    onSentAfterCancel?: () => void,
  ) {
    if (
      !sdk ||
      mode === "invalid" ||
      !shownId ||
      attempt.current ||
      result?.kind === "success"
    )
      return;
    const current = { cancelled: false, verified: false };
    attempt.current = current;
    setSubmitting(true);
    setResult(null);
    try {
      await transfer(shownId, async () => {
        if (current.cancelled) throw new Error("Transfer cancelled.");
        const check = await recheckRecipient(sdk, trimmed, shownId);
        if (current.cancelled) throw new Error("Transfer cancelled.");
        if (check.status === "same") {
          if (raw) primeResolvedRecipient(trimmed, shownId);
          current.verified = true;
          return shownId;
        }
        if (check.status === "gone" && raw) {
          current.verified = true;
          return shownId;
        }
        throw new RecipientRecheckError(check, trimmed, shownId);
      });
      if (!current.cancelled) {
        setConfirmation(null);
        onSuccess();
      } else if (current.verified) {
        // The form was closed or edited after the transfer was signed.
        onSentAfterCancel?.();
      }
    } catch (err) {
      if (current.cancelled) return;
      if (err instanceof RecipientRecheckError) {
        const { outcome } = err;
        const newId = outcome.status === "changed" ? outcome.newId : null;
        primeResolvedRecipient(trimmed, newId);
        setConfirmation(
          newId ? { input: trimmed, oldId: shownId, newId } : null,
        );
      }
      setResult({ kind: "error", message: errorMessage(err) });
    } finally {
      attempt.current = null;
      setSubmitting(false);
    }
  }

  return {
    scope,
    recipient,
    setRecipient,
    clearNotice,
    mode,
    resolved,
    reverseName,
    trimmed,
    canSubmit: mode !== "invalid" && shownId !== null,
    confirming: pending !== null,
    submitting,
    result,
    setResult,
    send,
  };
}
