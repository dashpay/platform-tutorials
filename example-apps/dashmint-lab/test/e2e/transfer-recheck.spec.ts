import { expect, test } from "@playwright/test";

const OLD_ID = "5LmvdJbGAtnk2Z3y5bwa2YcX9hk5GhVePtkT21a2mxAn";
const NEW_ID = "5hK6SMfN4m2vU1t9qhvngUUQjsXeMNwr8MZdFeGBH8Aa";

// Mock the SDK before the app connects so no transfer can reach testnet.
const sdkModule = `
  const senderId = "test-sender";
  const document = {
    $id: "test-card", $ownerId: senderId, name: "Fire Dragon",
    attack: 9, defense: 8, revision: 1n,
  };
  const lookups = new Map();
  const sdk = {
    dpns: {
      username: async () => null,
      resolveName: async (name) => {
        const seen = lookups.has(name);
        lookups.set(name, true);
        return seen ? "${NEW_ID}" : "${OLD_ID}";
      },
    },
    contracts: { fetch: async () => ({ ownerId: senderId }) },
    identities: { balance: async () => 100n },
    documents: {
      query: async () => [document],
      get: async () => ({ ...document }),
      transfer: async ({ recipientId }) => window.recordTransfer("card", recipientId),
    },
    tokens: {
      calculateId: async () => "token-id",
      identityBalances: async () => new Map([["token-id", 10n]]),
      transfer: async ({ recipientId }) => window.recordTransfer("tokens", recipientId),
    },
  };
  const auth = { identity: { id: senderId }, identityKey: {}, signer: {} };
  export const createClient = async () => sdk;
  export const IdentityKeyManager = {
    create: async () => ({
      identityId: senderId,
      getAuth: async () => auth,
      getTransfer: async () => auth,
    }),
  };
`;

for (const layout of ["desktop", "mobile"] as const) {
  test(`card and token transfer confirm a changed recipient on ${layout}`, async ({
    page,
    baseURL,
  }) => {
    const transfers: string[][] = [];
    await page.setViewportSize(
      layout === "desktop"
        ? { width: 1280, height: 800 }
        : { width: 390, height: 844 },
    );
    await page.exposeFunction("recordTransfer", (kind: string, id: string) => {
      transfers.push([kind, id]);
    });
    const appOrigin = new URL(baseURL!).origin;
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === appOrigin
        ? route.continue()
        : route.abort(),
    );
    await page.route(/\/setupDashClient-core\.mjs(?:\?|$)/, (route) =>
      route.fulfill({ contentType: "text/javascript", body: sdkModule }),
    );
    const openNav = async () => {
      if (layout === "mobile")
        await page.getByRole("button", { name: "Open menu" }).click();
      return page.getByRole("navigation");
    };

    await page.goto("/");
    await (await openNav()).getByRole("button", { name: "Login" }).click();
    const login = page.getByRole("dialog", { name: "Login" });
    await login.getByPlaceholder("mnemonic phrase").fill("mocked mnemonic");
    await login.getByRole("button", { name: "Login" }).click();
    await expect(login).toBeHidden();
    await page.getByRole("button", { name: "Yours" }).click();

    const card = page.locator("article").filter({ hasText: "Fire Dragon" });
    await card.getByRole("button", { name: "More actions" }).click();
    await card.getByRole("button", { name: "Transfer", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Transfer card" });
    await dialog
      .getByLabel("Recipient identity or DPNS name")
      .fill("card-recipient.dash");
    await dialog.getByRole("button", { name: "Transfer", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "now points to a different identity",
    );
    expect(transfers).toEqual([]);
    await dialog.getByRole("button", { name: "Send to new identity" }).click();
    await expect(dialog).toBeHidden();
    expect(transfers).toEqual([["card", NEW_ID]]);

    await (await openNav()).getByRole("button", { name: "Tokens" }).click();
    await page.getByLabel("Amount").fill("1");
    await page
      .getByLabel("Recipient identity or DPNS name")
      .fill("token-recipient.dash");
    await page.getByRole("button", { name: "Transfer", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText(
      "now points to a different identity",
    );
    expect(transfers).toEqual([["card", NEW_ID]]);
    await page.getByRole("button", { name: "Send to new identity" }).click();
    await expect(
      page.getByText("DashMint tokens transferred successfully."),
    ).toBeVisible();
    expect(transfers).toEqual([
      ["card", NEW_ID],
      ["tokens", NEW_ID],
    ]);
  });
}
