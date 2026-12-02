/**
 * Set the sale price on a card.
 *
 * Pricing a card adds a `$price` field to the document on-chain, which is
 * what the Marketplace tab filters by. A price of 0 doesn't take a card off
 * sale: it stays listed at 0 (dashpay/platform#4405), so prices below 1 are
 * rejected here. Only a purchase or a transfer clears `$price`. A transfer to
 * the card's own owner would clear it, but evo-sdk 5.1.1 refuses one
 * (dashpay/platform#6438); see CLAUDE.md.
 *
 * SDK method: sdk.documents.setPrice({ document, price, identityKey, signer })
 */
import type { Logger } from "./logger";
import type { DashKeyManager, DashSdk } from "./types";
import { withAuthedCard } from "./withAuthedCard";

export interface SetPriceParams {
  sdk: DashSdk;
  keyManager: DashKeyManager;
  contractId: string;
  cardId: string;
  /** Price in credits. Must be at least 1. */
  price: number | bigint;
  log?: Logger;
}

export async function setPrice({
  sdk,
  keyManager,
  contractId,
  cardId,
  price,
  log,
}: SetPriceParams): Promise<void> {
  const priceBig = typeof price === "bigint" ? price : BigInt(price);
  if (priceBig < 1n) {
    throw new Error(
      "Price must be at least 1 credit. A price of 0 keeps the card listed; change the price or transfer the card.",
    );
  }

  log?.(`Setting price ${priceBig} credits on card ${cardId}…`);

  await withAuthedCard(
    {
      sdk,
      keyManager,
      contractId,
      cardId,
      errorLabel: "Set price error",
      log,
    },
    async ({ doc, identityKey, signer }) => {
      await sdk.documents.setPrice({
        document: doc,
        price: priceBig,
        identityKey,
        signer,
      });
      log?.("Price set!", "success");
    },
  );
}
