// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TokenTransferScreen } from "../src/components/TokenTransferScreen";
import { TransferModal } from "../src/components/TransferModal";
import type { Card } from "../src/dash/queries";
import { useSession } from "../src/session/useSession";

vi.mock("../src/session/useSession");
const mockUseSession = vi.mocked(useSession);

const OLD_ID = "recipient-before-change";
const NEW_ID = "recipient-after-change";
const card: Card = {
  id: "card-id",
  ownerId: "sender",
  data: { name: "Fire Dragon" },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(kind: "card" | "tokens") {
  const resolveName = vi.fn<(name: string) => Promise<string | undefined>>();
  const sign = vi.fn().mockResolvedValue(undefined);
  const getDocument = vi.fn().mockResolvedValue({ revision: 1n });
  const auth = { identity: { id: "sender" }, identityKey: {}, signer: {} };
  const getAuth = vi.fn().mockResolvedValue(auth);
  const getTransfer = vi.fn().mockResolvedValue(auth);
  const sdk = {
    dpns: { resolveName, username: vi.fn() },
    documents: { get: getDocument, transfer: sign },
    tokens: { transfer: sign },
  };
  const session = {
    sdk,
    status: "authenticated",
    contractId: "contract",
    identityId: "sender",
    keyManager: { getAuth, getTransfer },
  } as unknown as ReturnType<typeof useSession>;
  mockUseSession.mockReturnValue(session);
  const onClose = vi.fn();
  const onTransferred = vi.fn();
  const view = () =>
    kind === "card" ? (
      <TransferModal
        card={card}
        onClose={onClose}
        onTransferred={onTransferred}
      />
    ) : (
      <TokenTransferScreen contractId="contract" />
    );

  const { rerender } = render(view());
  if (kind === "tokens")
    fireEvent.change(screen.getByLabelText("Amount"), {
      target: { value: "1" },
    });
  const input = screen.getByLabelText("Recipient identity or DPNS name");
  const enter = (value: string) =>
    fireEvent.change(input, { target: { value } });
  const button = (name = "Transfer") =>
    screen.getByRole<HTMLButtonElement>("button", { name, exact: true });
  const ready = () => waitFor(() => expect(button().disabled).toBe(false));
  return {
    sign,
    resolveName,
    enter,
    button,
    ready,
    input,
    view,
    rerender,
    session,
    preparation: kind === "card" ? getDocument : getTransfer,
    auth,
    onClose,
    onTransferred,
  };
}

afterEach(() => cleanup());

describe.each(["card", "tokens"] as const)(
  "%s transfer recipient recheck",
  (kind) => {
    it("rechecks after preparation and requires another submit for a changed identity", async () => {
      const { sign, resolveName, preparation, auth, enter, button, ready } =
        setup(kind);
      const prep = deferred<typeof auth | { revision: bigint }>();
      preparation.mockReturnValueOnce(prep.promise);
      resolveName.mockResolvedValueOnce(OLD_ID).mockResolvedValue(NEW_ID);
      enter(`${kind}-reassigned.dash`);
      await ready();

      fireEvent.click(button());
      await waitFor(() => expect(preparation).toHaveBeenCalledTimes(1));
      expect(resolveName).toHaveBeenCalledTimes(1);
      expect(sign).not.toHaveBeenCalled();
      prep.resolve(kind === "card" ? { revision: 1n } : auth);

      expect((await screen.findByRole("alert")).textContent).toContain(
        `${kind}-reassigned.dash now points to a different identity`,
      );
      expect(sign).not.toHaveBeenCalled();
      expect(
        screen
          .getAllByRole("link")
          .some((link) => link.getAttribute("href")?.endsWith(NEW_ID)),
      ).toBe(true);

      fireEvent.click(button("Send to new identity"));
      await waitFor(() =>
        expect(sign).toHaveBeenCalledWith(
          expect.objectContaining({ recipientId: NEW_ID }),
        ),
      );
      expect(sign).toHaveBeenCalledTimes(1);
      expect(resolveName).toHaveBeenCalledTimes(3);
    });

    it("blocks a disappeared name even if its spelling is also a valid identity ID", async () => {
      const { sign, resolveName, enter, button, ready, input } = setup(kind);
      resolveName.mockResolvedValueOnce(OLD_ID).mockResolvedValue(undefined);
      const validId = "1".repeat(31) + (kind === "card" ? "2" : "3");
      enter(validId);
      await ready();
      fireEvent.click(button());

      expect((await screen.findByRole("alert")).textContent).toContain(
        "is no longer registered; nothing was sent",
      );
      expect(button().disabled).toBe(true);
      fireEvent.submit(input.closest("form")!);
      enter("");
      enter(validId);
      expect(button().disabled).toBe(true);
      expect(sign).not.toHaveBeenCalled();
      expect(resolveName).toHaveBeenCalledTimes(2);
    });

    it("reports a lookup failure and sends nothing", async () => {
      const { sign, resolveName, enter, button, ready } = setup(kind);
      resolveName
        .mockResolvedValueOnce(OLD_ID)
        .mockRejectedValueOnce(new Error("DPNS unavailable"));
      enter(`${kind}-lookup-error.dash`);
      await ready();
      fireEvent.click(button());
      expect((await screen.findByRole("alert")).textContent).toContain(
        "DPNS unavailable",
      );
      expect(sign).not.toHaveBeenCalled();
    });

    it.each(["name", "raw ID"] as const)(
      "sends to an unchanged %s",
      async (intent) => {
        const { sign, resolveName, enter, button, ready } = setup(kind);
        const input =
          intent === "name"
            ? `${kind}-unchanged.dash`
            : "1".repeat(31) + (kind === "card" ? "4" : "5");
        resolveName.mockResolvedValue(intent === "name" ? OLD_ID : undefined);
        enter(input);
        await ready();
        fireEvent.click(button());
        await waitFor(() =>
          expect(sign).toHaveBeenCalledWith(
            expect.objectContaining({
              recipientId: intent === "name" ? OLD_ID : input,
            }),
          ),
        );
        expect(resolveName).toHaveBeenCalledTimes(2);
      },
    );

    it("requires confirmation when a name appears for a raw ID", async () => {
      const { sign, resolveName, enter, button, ready } = setup(kind);
      resolveName.mockResolvedValueOnce(undefined).mockResolvedValue(NEW_ID);
      enter("1".repeat(31) + (kind === "card" ? "6" : "7"));
      await ready();
      fireEvent.click(button());

      const confirm = await screen.findByRole("button", {
        name: "Send to new identity",
      });
      expect(sign).not.toHaveBeenCalled();
      fireEvent.click(confirm);
      await waitFor(() =>
        expect(sign).toHaveBeenCalledWith(
          expect.objectContaining({ recipientId: NEW_ID }),
        ),
      );
    });

    it("rejects a not-found Base58 string that does not decode to 32 bytes", async () => {
      const { resolveName, enter, button } = setup(kind);
      resolveName.mockResolvedValue(undefined);
      enter((kind === "card" ? "z" : "y").repeat(44));
      await screen.findByText(/no identity found/i);
      expect(button().disabled).toBe(true);
    });

    it("clears the confirmation when the recipient is edited", async () => {
      const { sign, resolveName, enter, button, ready } = setup(kind);
      const input = `${kind}-edit-confirmation.dash`;
      resolveName.mockResolvedValueOnce(OLD_ID).mockResolvedValue(NEW_ID);
      enter(input);
      await ready();
      fireEvent.click(button());
      await screen.findByRole("button", { name: "Send to new identity" });
      enter("");
      enter(input);
      expect(button().disabled).toBe(false);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(sign).not.toHaveBeenCalled();
    });

    it("ignores duplicate submits while the lookup is pending", async () => {
      const { sign, resolveName, enter, input, button, ready } = setup(kind);
      const lookup = deferred<string>();
      resolveName
        .mockResolvedValueOnce(OLD_ID)
        .mockReturnValueOnce(lookup.promise);
      enter(`${kind}-duplicate.dash`);
      await ready();
      fireEvent.click(button());
      await waitFor(() => expect(resolveName).toHaveBeenCalledTimes(2));
      fireEvent.submit(input.closest("form")!);
      expect(sign).not.toHaveBeenCalled();
      lookup.resolve(OLD_ID);
      await waitFor(() => expect(sign).toHaveBeenCalledTimes(1));
      expect(resolveName).toHaveBeenCalledTimes(2);
    });

    it("invalidates a pending check when the session changes", async () => {
      const {
        sign,
        resolveName,
        enter,
        button,
        ready,
        session,
        rerender,
        view,
      } = setup(kind);
      const lookup = deferred<string>();
      resolveName
        .mockResolvedValueOnce(OLD_ID)
        .mockReturnValueOnce(lookup.promise);
      enter(`${kind}-session-change.dash`);
      await ready();
      fireEvent.click(button());
      await waitFor(() => expect(resolveName).toHaveBeenCalledTimes(2));

      mockUseSession.mockReturnValue({
        ...session,
        identityId: "another-sender",
      });
      rerender(view());
      await act(async () => lookup.resolve(OLD_ID));
      expect(button().disabled).toBe(true);
      expect(sign).not.toHaveBeenCalled();
    });

    it("clears the confirmation when the session changes", async () => {
      const {
        sign,
        resolveName,
        enter,
        button,
        ready,
        session,
        rerender,
        view,
      } = setup(kind);
      const input = `${kind}-session-confirmation.dash`;
      resolveName.mockResolvedValueOnce(OLD_ID).mockResolvedValue(NEW_ID);
      enter(input);
      await ready();
      fireEvent.click(button());
      await screen.findByRole("button", { name: "Send to new identity" });

      mockUseSession.mockReturnValue({
        ...session,
        keyManager: { ...session.keyManager! },
      });
      rerender(view());
      expect(button().disabled).toBe(true);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(sign).not.toHaveBeenCalled();
    });
  },
);

it("clears the card confirmation when the modal closes", async () => {
  const { sign, resolveName, enter, button, ready, onClose } = setup("card");
  const input = "card-close-confirmation.dash";
  resolveName.mockResolvedValueOnce(OLD_ID).mockResolvedValue(NEW_ID);
  enter(input);
  await ready();
  fireEvent.click(button());
  await screen.findByRole("button", { name: "Send to new identity" });

  fireEvent.click(screen.getByRole("button", { name: "Close", exact: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
  enter(input);
  expect(button().disabled).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(sign).not.toHaveBeenCalled();
});

it("refreshes cards when the modal closes after the transfer was signed", async () => {
  const { sign, resolveName, enter, button, ready, onClose, onTransferred } =
    setup("card");
  const signed = deferred<undefined>();
  sign.mockReturnValueOnce(signed.promise);
  resolveName.mockResolvedValue(OLD_ID);
  enter("card-close-while-signing.dash");
  await ready();

  fireEvent.click(button());
  await waitFor(() => expect(sign).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "Close", exact: true }));
  expect(onClose).toHaveBeenCalledTimes(1);

  await act(async () => signed.resolve(undefined));
  expect(onTransferred).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).toBeNull();
});
