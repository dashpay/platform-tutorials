import { useEffect, type FormEvent } from "react";
import { transferCard } from "../dash/transferCard";
import type { Card } from "../dash/queries";
import { useSession } from "../session/useSession";
import { truncateId } from "../lib/format";
import type { ResolvedRecipient } from "../hooks/useResolvedRecipient";
import { useTransferRecipient } from "../hooks/useTransferRecipient";
import {
  isRawIdentityId,
  type RecipientMode,
} from "../dash/classifyRecipientInput";
import { normalizeDpnsName } from "../dash/resolveRecipient";
import { Modal } from "./Modal";
import { CardSummary } from "./CardSummary";
import { IdentityLink } from "./IdentityLink";
import { OperationResultNotice } from "./OperationResultNotice";

export interface TransferModalProps {
  card: Card | null;
  onClose: () => void;
  onTransferred?: () => void;
}

const SUCCESS_CLOSE_DELAY_MS = 700;

export function TransferModal({
  card,
  onClose,
  onTransferred,
}: TransferModalProps) {
  const session = useSession();
  const {
    recipient,
    setRecipient,
    mode,
    resolved,
    reverseName,
    trimmed: trimmedRecipient,
    canSubmit,
    confirming,
    submitting,
    result,
    setResult,
    send,
  } = useTransferRecipient(session, session.contractId, card?.id ?? null);

  useEffect(() => {
    if (result?.kind !== "success") return;
    const timer = window.setTimeout(() => {
      onTransferred?.();
      onClose();
    }, SUCCESS_CLOSE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [result, onTransferred, onClose]);

  function close() {
    setRecipient("");
    onClose();
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const { sdk, keyManager, contractId, log } = session;
    if (!card || !sdk || !keyManager || !contractId || !canSubmit) return;

    void send(
      (recipientId, verifyRecipient) =>
        transferCard({
          sdk,
          keyManager,
          contractId,
          cardId: card.id,
          recipientId,
          verifyRecipient,
          log,
        }),
      () =>
        setResult({
          kind: "success",
          message: "Card transferred successfully.",
        }),
      () => onTransferred?.(),
    );
  }

  return (
    <Modal open={!!card} title="Transfer card" onClose={close}>
      {card && (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <CardSummary card={card}>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-4">
                Recipient identity or DPNS name
              </span>
              <input
                type="text"
                required
                value={recipient}
                disabled={submitting || result?.kind === "success"}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder="alice.dash or identity ID"
                className="rounded-md border border-line bg-bg px-3 py-2 font-mono text-[13px] text-ink outline-none transition focus:border-accent-dim"
              />
              <RecipientHint
                mode={mode}
                resolved={resolved}
                reverseName={reverseName}
                trimmed={trimmedRecipient}
              />
            </label>

            {trimmedRecipient && mode !== "invalid" && (
              <p className="mt-2 text-[11px] text-ink-3">
                Transferring &ldquo;
                <span className="text-ink">{card.data.name}</span>&rdquo; to{" "}
                <TransferTarget
                  mode={mode}
                  resolved={resolved}
                  reverseName={reverseName}
                  trimmed={trimmedRecipient}
                />
              </p>
            )}

            {result && <OperationResultNotice result={result} />}

            <div className="mt-3 flex gap-2">
              <button
                type="submit"
                disabled={
                  submitting || result?.kind === "success" || !canSubmit
                }
                className="flex-1 rounded-md bg-accent px-4 py-2 text-[13px] font-semibold text-bg transition hover:bg-accent-dim disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-4"
              >
                {submitting
                  ? "Transferring…"
                  : confirming
                    ? "Send to new identity"
                    : "Transfer"}
              </button>
              <button
                type="button"
                onClick={close}
                disabled={submitting || result?.kind === "success"}
                className="flex-1 rounded-md border border-line bg-transparent px-4 py-2 text-[13px] font-medium text-ink-3 transition hover:border-line-2 hover:text-ink-2"
              >
                Cancel
              </button>
            </div>
          </CardSummary>
        </form>
      )}
    </Modal>
  );
}

interface HintProps {
  mode: RecipientMode;
  resolved: ResolvedRecipient;
  reverseName: string | null;
  trimmed: string;
}

function RecipientHint({ mode, resolved, reverseName, trimmed }: HintProps) {
  if (!trimmed) return null;

  if (mode === "invalid") {
    return (
      <span className="text-[10px] text-rose-400">
        Enter an identity ID or DPNS name (letters, digits, and hyphens only).
      </span>
    );
  }

  if (resolved.status === "resolving") {
    return <span className="text-[10px] text-ink-4">Resolving…</span>;
  }

  if (resolved.status === "resolved") {
    return (
      <span className="text-[10px] text-ink-4">
        ✓ <IdentityLink identityId={resolved.identityId} />
      </span>
    );
  }

  if (
    resolved.status === "gone" ||
    (resolved.status === "not-found" && !isRawIdentityId(trimmed))
  ) {
    return (
      <span className="text-[10px] text-rose-400">
        No identity found for &ldquo;{normalizeDpnsName(trimmed)}&rdquo;.
      </span>
    );
  }

  if (reverseName) {
    return <span className="text-[10px] text-ink-4">✓ {reverseName}.dash</span>;
  }

  return null;
}

function TransferTarget({ mode, resolved, reverseName, trimmed }: HintProps) {
  // Prefer the name → id direction: show "alice.dash (truncatedId)".
  if (resolved.status === "resolved") {
    return (
      <span className="text-accent">
        {normalizeDpnsName(trimmed)}{" "}
        <span className="text-ink-4">
          (<IdentityLink identityId={resolved.identityId} />)
        </span>
      </span>
    );
  }

  // ID mode via ambiguous fallback with a reverse-lookup name.
  if (mode === "ambiguous" && reverseName) {
    return (
      <span className="text-accent">
        {reverseName}.dash{" "}
        <span className="text-ink-4">
          (<IdentityLink identityId={trimmed} />)
        </span>
      </span>
    );
  }

  if (resolved.status === "not-found" && isRawIdentityId(trimmed)) {
    return (
      <span className="text-accent">
        <IdentityLink identityId={trimmed} />
      </span>
    );
  }

  return <span className="text-accent">{truncateId(trimmed)}</span>;
}
