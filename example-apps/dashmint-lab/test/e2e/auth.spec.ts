import { test, expect, HAS_MNEMONIC, loginViaModal } from "./fixtures";

test.describe("Authenticated flows (auth-gated)", () => {
  // Login modifies session state; keep this describe serial so it can't race
  // against any future write-tier specs sharing the same identity.
  test.describe.configure({ mode: "serial" });

  test.skip(
    !HAS_MNEMONIC,
    "PLATFORM_MNEMONIC not set — skipping auth-gated specs",
  );

  // ─── After-login UI states ────────────────────────────────────────────────

  test("Yours tab becomes visible and IdentityCard exposes identity details", async ({
    page,
  }) => {
    await loginViaModal(page);

    await expect(page.getByRole("button", { name: "Yours" })).toBeVisible();

    const aside = page.locator("aside");
    // DPNS reverse-lookup is async; wait up to 30s for the @username chip.
    await expect(aside.getByText(/^@\w+/).first()).toBeVisible({
      timeout: 30_000,
    });
    // truncateId(id, 6) → "<6chars>…<6chars>" in base58.
    await expect(
      aside.getByText(/[1-9A-HJ-NP-Za-km-z]{6}…[1-9A-HJ-NP-Za-km-z]{6}/),
    ).toBeVisible();
  });

  test("Mint tab no longer shows the unauthenticated overlay", async ({
    page,
  }) => {
    await loginViaModal(page);

    await page
      .getByRole("navigation")
      .getByRole("button", { name: /mint/i })
      .click();
    await expect(page.getByText(/login to burn dashmint tokens/i)).toBeHidden();
  });

  // ─── Modal smokes (open / inspect / cancel) ───────────────────────────────

  test("TransferModal mounts cleanly with card summary and recipient input", async ({
    page,
  }) => {
    await loginViaModal(page);

    await page.getByRole("button", { name: "Yours" }).click();
    await expect(page.getByText(/loading…/i)).toBeHidden({ timeout: 90_000 });

    const cards = page.locator("article");
    if ((await cards.count()) === 0) {
      test.skip(true, "Signed-in identity owns no cards.");
    }

    const firstCard = cards.first();
    await firstCard.getByRole("button", { name: /more actions/i }).click();
    await firstCard.getByRole("button", { name: /^transfer$/i }).click();

    const dialog = page.getByRole("dialog", { name: /transfer card/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("h3")).toBeVisible(); // card title
    await expect(
      dialog.getByPlaceholder("alice.dash or identity ID"),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: /^Transfer$/ }),
    ).toBeVisible();

    await dialog.getByRole("button", { name: /^Cancel$/ }).click();
    await expect(dialog).toBeHidden();
  });

  test("PurchaseModal opens for a marketplace listing owned by someone else", async ({
    page,
  }) => {
    await loginViaModal(page);

    await page.getByRole("button", { name: "Marketplace" }).click();
    await expect(page.getByText(/loading…/i)).toBeHidden({ timeout: 90_000 });

    const cards = page.locator("article");
    const count = await cards.count();
    if (count === 0) {
      test.skip(true, "Marketplace is empty.");
    }

    // A listing the test identity could purchase is exactly one rendered with
    // a "Buy" button — CardTile only shows it for non-owner listings (owned
    // listings get "Sell"/"Edit price" instead). Selecting by this button
    // sidesteps owner-chip string matching, which breaks when the test
    // identity has a DPNS name (the chip shows "@username", not the truncated
    // identity id we used to compare against).
    let target = -1;
    for (let i = 0; i < count; i += 1) {
      const buyBtn = cards.nth(i).getByRole("button", { name: /^buy$/i });
      if (await buyBtn.isVisible().catch(() => false)) {
        target = i;
        break;
      }
    }
    if (target === -1) {
      test.skip(
        true,
        "All marketplace listings are owned by the test identity.",
      );
    }

    const card = cards.nth(target);
    await card.getByRole("button", { name: /^buy$/i }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("h3")).toBeVisible(); // card title
    await expect(
      dialog.getByText(/\d[\d,]*\s*(cr|credits)/i).first(),
    ).toBeVisible();
    // The primary button is enabled "Buy" for an affordable listing, or
    // disabled "Insufficient credits" when the listing's price exceeds the
    // test identity's balance (PurchaseModal does the affordability check, not
    // CardTile). Either state confirms the modal mounted correctly.
    await expect(
      dialog.getByRole("button", { name: /^(Buy|Insufficient credits)$/ }),
    ).toBeVisible();

    await dialog.getByRole("button", { name: /^Cancel$/ }).click();
    await expect(dialog).toBeHidden();
  });

  test("BurnModal first click flips to confirm without burning the card", async ({
    page,
  }) => {
    await loginViaModal(page);

    await page.getByRole("button", { name: "Yours" }).click();
    await expect(page.getByText(/loading…/i)).toBeHidden({ timeout: 90_000 });

    const cards = page.locator("article");
    if ((await cards.count()) === 0) {
      test.skip(true, "Signed-in identity owns no cards.");
    }

    const firstCard = cards.first();
    const cardTitle = (
      await firstCard.locator("h3").first().textContent()
    )?.trim();
    expect(cardTitle).toBeTruthy();
    const countBefore = await cards.count();

    await firstCard.getByRole("button", { name: /more actions/i }).click();
    await firstCard.getByRole("button", { name: /burn card/i }).click();

    const dialog = page.getByRole("dialog", { name: /burn card/i });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(/this will permanently destroy the card/i),
    ).toBeVisible();

    // First click is a pure UI flip — setConfirmed(true). No SDK call.
    await dialog.getByRole("button", { name: /^Burn Card$/ }).click();

    await expect(
      dialog.getByRole("button", { name: /^Confirm Burn$/ }),
    ).toBeVisible();
    await expect(
      dialog.getByText(/are you sure\? this action is permanent/i),
    ).toBeVisible();
    // Success notice must NOT appear — that would mean delete actually ran.
    await expect(dialog.getByText(/card burned successfully/i)).toBeHidden();
    // Modal stays open.
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: /^Cancel$/ }).click();
    await expect(dialog).toBeHidden();

    // Grid count must be unchanged — if delete had fired, the card would be
    // gone after the next refetch and the count would drop by one. Title
    // alone is unreliable since multiple cards can share a starter-pool name.
    await expect(cards).toHaveCount(countBefore);
    await expect(
      page.locator("article", { hasText: cardTitle ?? "" }).first(),
    ).toBeVisible();
  });

  // ─── Settings (IdentityCard re-click) + Logout ────────────────────────────

  test("IdentityCard reopens LoginModal in Settings mode and Logout reverts session", async ({
    page,
  }) => {
    await loginViaModal(page);

    // Click the IdentityCard region. The whole card is a <button>; clicking
    // anywhere on it triggers onLoginClick → opens LoginModal in settings
    // variant (since session.status === "authenticated").
    await page.locator("aside").getByText("Signed in").click();

    const dialog = page.getByRole("dialog", { name: /^Settings$/ });
    await expect(dialog).toBeVisible();

    // Identity id is shown in full inside the Settings panel.
    await expect(
      dialog.getByText(/[1-9A-HJ-NP-Za-km-z]{40,}/).first(),
    ).toBeVisible();
    // Contract ID input + register/use buttons.
    await expect(
      dialog.getByPlaceholder(/contract id|register a new one/i),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: /^Use this ID$/ }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: /^Register new$/ }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: /^Logout$/ }),
    ).toBeVisible();

    // Logout reverts to browse mode.
    await dialog.getByRole("button", { name: /^Logout$/ }).click();
    await expect(dialog).toBeHidden();

    // Post-logout the session goes back to "browsing" (still connected).
    // IdentityCard hides "Signed in"; the sidebar nav shows its Login button.
    await expect(page.locator("aside").getByText("Signed in")).toBeHidden();
    await expect(
      page.getByRole("navigation").getByRole("button", { name: /login/i }),
    ).toBeVisible();
    // Yours sub-tab is hidden again post-logout.
    await expect(page.getByRole("button", { name: "Yours" })).toHaveCount(0);
  });

  // ─── TransferModal recipient: raw identity ID resolves ────────────────────

  test("TransferModal accepts a raw identity ID and enables submit", async ({
    page,
  }) => {
    await loginViaModal(page);

    // Pull the test identity's full id from the Settings panel (only place
    // it's rendered untruncated).
    await page.locator("aside").getByText("Signed in").click();
    const settings = page.getByRole("dialog", { name: /^Settings$/ });
    await expect(settings).toBeVisible();
    const myId = (
      await settings
        .getByText(/[1-9A-HJ-NP-Za-km-z]{40,}/)
        .first()
        .textContent()
    )?.trim();
    expect(myId && myId.length).toBeGreaterThanOrEqual(40);
    // Two elements have accessible name "Close" (header × icon button + bottom
    // Close button). Dismiss with Escape to sidestep the strict-mode collision.
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();

    await page.getByRole("button", { name: "Yours" }).click();
    await expect(page.getByText(/loading…/i)).toBeHidden({ timeout: 90_000 });
    const cards = page.locator("article");
    if ((await cards.count()) === 0) {
      test.skip(true, "Signed-in identity owns no cards.");
    }

    const firstCard = cards.first();
    await firstCard.getByRole("button", { name: /more actions/i }).click();
    await firstCard.getByRole("button", { name: /^transfer$/i }).click();

    const dialog = page.getByRole("dialog", { name: /transfer card/i });
    await expect(dialog).toBeVisible();
    const input = dialog.getByPlaceholder("alice.dash or identity ID");
    const submit = dialog.getByRole("button", { name: /^Transfer$/ });

    // Pasting a raw 44-char base58 id (no '.' and no '-/0/O/I/l') classifies
    // as "ambiguous" — resolveRecipient then verifies it as an identity id.
    await input.fill(myId ?? "");
    await expect(dialog.getByText(/✓/)).toBeVisible({ timeout: 30_000 });
    await expect(submit).toBeEnabled();

    await dialog.getByRole("button", { name: /^Cancel$/ }).click();
    await expect(dialog).toBeHidden();
  });

  // ─── Card listed at 0 (read-only) ─────────────────────────────────────────

  test("a card listed at 0 shows the owner a Set price action and a warning", async ({
    page,
  }) => {
    await loginViaModal(page);

    await page.getByRole("button", { name: "Yours" }).click();
    await expect(page.getByText(/loading…/i)).toBeHidden({ timeout: 90_000 });

    const card = page
      .locator("article")
      .filter({ has: page.getByRole("button", { name: /^set price$/i }) })
      .first();
    if ((await card.count()) === 0) {
      test.skip(true, "Signed-in identity owns no card listed at 0.");
    }

    await expect(card.getByText(/^0 cr$/)).toBeVisible();
    await card.getByRole("button", { name: /^set price$/i }).click();
    const dialog = page.getByRole("dialog", { name: /^set price$/i });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(/listed at 0 — platform won.t complete a purchase/i),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: /remove from sale/i }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: /^Set price$/ }),
    ).toBeDisabled();
    await dialog.getByRole("button", { name: /^Cancel$/ }).click();
    await expect(dialog).toBeHidden();
  });

  // ─── SetPrice round-trip (write-tier) ─────────────────────────────────────

  // This is the only auth-gated spec that mutates chain state. Platform can't
  // take a card off sale, so the spec reuses a card that is already listed and
  // moves it between two positive prices. Only when the identity has no
  // listed card does it list one, once. No funds move.
  const PRICE_A = { value: "12345", chip: /(?<![\d,])12,345\s*cr/ };
  const PRICE_B = { value: "54321", chip: /(?<![\d,])54,321\s*cr/ };

  test("SetPrice round-trip: update a listed card between two prices", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await loginViaModal(page);

    await page.getByRole("button", { name: "Yours" }).click();
    await expect(page.getByText(/loading…/i)).toBeHidden({ timeout: 90_000 });

    const cards = page.locator("article");
    if ((await cards.count()) === 0) {
      test.skip(true, "Signed-in identity owns no cards.");
    }

    const editable = cards.filter({
      has: page.getByRole("button", { name: /^edit price$/i }),
    });
    // Prefer a card this spec already uses, so other listings stay as they are.
    let card = editable.filter({ hasText: PRICE_A.chip }).first();
    if ((await card.count()) === 0) {
      card = editable.filter({ hasText: PRICE_B.chip }).first();
    }
    if ((await card.count()) === 0) card = editable.first();

    if ((await card.count()) === 0) {
      // No listed card yet: list the first unlisted one.
      const sellable = cards
        .filter({ has: page.getByRole("button", { name: /^sell$/i }) })
        .first();
      if ((await sellable.count()) === 0) {
        test.skip(true, "No owned card can be listed.");
      }
      const sellTitle = (await sellable.locator("h3").textContent())?.trim();
      await sellable.getByRole("button", { name: /^sell$/i }).click();
      const listDialog = page.getByRole("dialog", { name: /^set price$/i });
      await expect(listDialog).toBeVisible();
      await expect(
        listDialog.getByText(/once listed, a card can.t be taken off sale/i),
      ).toBeVisible();
      await listDialog
        .getByPlaceholder("Enter price (credits)")
        .fill(PRICE_A.value);
      await listDialog.getByRole("button", { name: /^List for sale$/ }).click();
      await expect(listDialog).toBeHidden({ timeout: 90_000 });
      card = cards
        .filter({ hasText: sellTitle ?? "" })
        .filter({ hasText: PRICE_A.chip })
        .first();
      await expect(card).toBeVisible({ timeout: 30_000 });
    }

    const title = (await card.locator("h3").textContent())?.trim();
    expect(title).toBeTruthy();
    const target = (await card.getByText(PRICE_A.chip).count())
      ? PRICE_B
      : PRICE_A;

    // ── Update price ────────────────────────────────────────────────────────
    await card.getByRole("button", { name: /^edit price$/i }).click();
    let dialog = page.getByRole("dialog", { name: /^change price$/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/currently listed at/i)).toBeVisible();
    await expect(
      dialog.getByText(/platform can.t take a card off sale/i),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: /remove from sale/i }),
    ).toHaveCount(0);
    await dialog.getByPlaceholder("Enter price (credits)").fill(target.value);
    await dialog.getByRole("button", { name: /^Update price$/ }).click();
    // Dialog auto-closes ~700ms after success. Treat its disappearance as
    // the success signal — if setPrice had thrown, the modal stays open
    // with an error notice. Allow generous time for the chain round-trip.
    await expect(dialog).toBeHidden({ timeout: 90_000 });

    // ── Verify updated ──────────────────────────────────────────────────────
    const updated = cards
      .filter({ hasText: title ?? "" })
      .filter({ hasText: target.chip })
      .first();
    await expect(updated).toBeVisible({ timeout: 30_000 });

    // Re-open the modal to confirm both surfaces (chip + modal) agree on the
    // new price.
    await updated.getByRole("button", { name: /^edit price$/i }).click();
    dialog = page.getByRole("dialog", { name: /^change price$/i });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        new RegExp(
          `currently listed at ${Number(target.value).toLocaleString("en-US")} credits`,
          "i",
        ),
      ),
    ).toBeVisible();
    await dialog.getByRole("button", { name: /^Cancel$/ }).click();
    await expect(dialog).toBeHidden();
  });

  // ─── Existing recipient-validation spec ───────────────────────────────────

  test("TransferModal recipient hints update the submit state", async ({
    page,
  }) => {
    await loginViaModal(page);

    await page.getByRole("button", { name: "Yours" }).click();
    await expect(page.getByText(/loading…/i)).toBeHidden({ timeout: 90_000 });

    const cards = page.locator("article");
    if ((await cards.count()) === 0) {
      test.skip(
        true,
        "Signed-in identity owns no cards; cannot open Transfer modal.",
      );
    }

    const dpnsHandle = await page
      .locator("aside")
      .getByText(/^@\w+/)
      .first()
      .textContent();
    const knownName = dpnsHandle?.replace(/^@/, "").trim();

    const firstCard = cards.first();
    await firstCard.getByRole("button", { name: /more actions/i }).click();
    await firstCard.getByRole("button", { name: /^transfer$/i }).click();

    const dialog = page.getByRole("dialog", { name: /transfer card/i });
    await expect(dialog).toBeVisible();

    const input = dialog.getByPlaceholder("alice.dash or identity ID");
    const submit = dialog.getByRole("button", { name: /^Transfer$/ });

    // Invalid characters → red hint, submit disabled.
    await input.fill("abc!@#");
    await expect(
      dialog.getByText(/letters, digits, and hyphens only/i),
    ).toBeVisible();
    await expect(submit).toBeDisabled();

    // Name that resolves to nothing → "no identity found" hint, still disabled.
    await input.fill("definitely-not-a-real-name-9876543210.dash");
    await expect(dialog.getByText(/no identity found/i)).toBeVisible({
      timeout: 30_000,
    });
    await expect(submit).toBeDisabled();

    if (knownName) {
      // Real DPNS name → ✓ confirmation, submit enabled.
      await input.fill(`${knownName}.dash`);
      await expect(dialog.getByText(/✓/)).toBeVisible({ timeout: 30_000 });
      await expect(submit).toBeEnabled();
    }

    await dialog.getByRole("button", { name: /^Cancel$/ }).click();
    await expect(dialog).toBeHidden();
  });

  // ─── Token transfer: recipient name is looked up again before sending ─────

  // Sends nothing: the recipient is our own name, so after the DPNS lookup
  // the self-transfer guard stops the transfer before signing. That guard
  // makes no network calls, so a getDocuments request after the click can
  // only be the lookup.
  test("Token transfer rechecks a DPNS recipient before sending", async ({
    page,
  }) => {
    await loginViaModal(page);

    const handle = page
      .locator("aside")
      .getByText(/^@[\w-]+/)
      .first();
    await expect(handle).toBeVisible();
    const myName = (await handle.textContent())?.replace(/^@/, "").trim();
    if (!myName) {
      test.skip(true, "Signed-in identity has no DPNS name.");
    }

    await page
      .getByRole("navigation")
      .getByRole("button", { name: /tokens/i })
      .click();
    const balance = page
      .getByText(/your dashmint balance/i)
      .locator("xpath=following-sibling::div[1]");
    // Shows "Unavailable" until the lookup returns, so wait for a number.
    await expect(balance).toHaveText(/^\d+$/);
    if ((await balance.textContent())?.trim() === "0") {
      test.skip(true, "Signed-in identity holds no DashMint tokens.");
    }

    await page.getByLabel("Amount").fill("1");
    await page
      .getByPlaceholder("alice.dash or identity ID")
      .fill(`${myName}.dash`);
    await expect(page.getByText(/^Resolved/)).toBeVisible();

    const lookup = page.waitForRequest(
      (req) => req.url().endsWith("/getDocuments"),
      { timeout: 30_000 },
    );
    await page.getByRole("button", { name: /^Transfer$/ }).click();
    await lookup;

    // The name still points to us, so no confirmation is asked for.
    await expect(page.getByRole("alert")).toHaveText(
      "Cannot transfer tokens to yourself.",
    );
    await expect(
      page.getByRole("button", { name: /^Transfer$/ }),
    ).toBeVisible();
  });
});
