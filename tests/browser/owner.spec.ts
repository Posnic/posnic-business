import { test, expect } from "@playwright/test";
import messages from "../../src/i18n/en.json";
import fixture from "../owner-v1.json";
test("owner scope, stock and receipt with synthetic tenant", async ({
  page,
  context,
}) => {
  test.skip(process.env.EXPO_PUBLIC_OWNER_PILOT !== "1", "pilot build only");
  await page.setViewportSize({ width: 320, height: 780 });
  const origin = "https://owner.example.org",
    token = "pb1_" + "s".repeat(43),
    request = "r".repeat(43);
  const account = {
    businessId: "test",
    businessName: "Independent businesses",
    accountId: "operator",
    capabilities: ["overview.read", "stock.read", "tenders.read"],
    branches: fixture.rows.map((r) => ({
      id: r.branchId,
      name: r.name,
      timezone: r.zone,
      currency: r.currency,
      currencyDigits: r.precision,
    })),
  };
  let received = 0,
    posts = 0;
  const detail = () => ({
    id: "move",
    from: "north",
    to: "south",
    status: received === 6 ? "received" : "transit",
    actions: received === 6 ? [] : ["receive"],
    version: 3 + posts,
    lines: [
      {
        sku: "BOX",
        quantity: 6,
        received,
        damaged: 0,
        unit: "each",
        sourceItem: "a",
        destinationItem: "b",
        variantId: null,
      },
    ],
    timeline: [],
  });

  await context.route(origin + "/api/business/v1/**", async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname;
    let result: unknown;
    if (path.endsWith("/discovery"))
      result = {
        product: "posnic-business",
        apiVersion: 1,
        issuer: origin,
        authorization: "business-pkce-v1",
        audience: "posnic-business",
        reporting: "bounded-summary-v2",
        ...(url.searchParams.has("owner") ? { owner: "owner-v1" } : {}),
        ...(url.searchParams.get("stock") === "1"
          ? { stockReporting: "bounded-stock-v1" }
          : {}),
      };
    else if (path.endsWith("/requests"))
      result = {
        request,
        authorizationUrl:
          origin + "/api/business/v1/authorize?request=" + request,
        expiresIn: 600,
        interval: 5,
      };
    else if (path.endsWith("/authorize")) {
      await route.fulfill({
        contentType: "text/html",
        body: "<h1>Synthetic consent</h1>",
      });
      return;
    } else if (path.endsWith("/token"))
      result = {
        token,
        expiresAt: "2099-01-01T00:00:00.000Z",
        context: account,
      };
    else if (path.endsWith("/context")) result = account;
    else if (path.endsWith("/owner/v1/summary")) {
      const date = (ms: number) => new Date(Date.now() + ms).toISOString();
      result = {
        ...fixture,
        rows: fixture.rows.map((r) => ({
          ...r,
          start: new Date(
            Math.floor(Date.now() / 86400000) * 86400000,
          ).toISOString(),
          end: new Date(
            (Math.floor(Date.now() / 86400000) + 1) * 86400000,
          ).toISOString(),
          observedAt: date(-1000),
          actions: ["summary", "cash", "stock", "transfers", "receive"],
        })),
      };
    } else if (path.endsWith("/owner/v1/stock"))
      result = {
        items: [
          {
            name: "Packing box",
            sku: "BOX",
            itemId: "box",
            unit: "each",
            barcode: "123",
            onHand: 14,
            incoming: 0,
            threshold: 15,
            observedAt: new Date().toISOString(),
          },
        ],
        truncated: false,
      };
    else if (path.endsWith("/movements"))
      result = {
        movements: [
          {
            id: "one",
            at: new Date().toISOString(),
            delta: -6,
            before: 20,
            after: 14,
            reference: "move",
          },
        ],
      };
    else if (path.endsWith("/transfers/move")) result = detail();
    else if (path.endsWith("/move/receive")) {
      const body = route.request().postDataJSON();
      expect(body.version).toBe(3 + posts);
      received += body.lines[0].quantity;
      posts++;
      if (posts === 1) {
        await route.abort("failed");
        return;
      }
      result = detail();
    } else if (path.includes("/operations/")) result = detail();
    else {
      await route.fulfill({ status: 404, json: {} });
      return;
    }
    await route.fulfill({ json: result });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: messages.community, exact: true })
    .click();
  await page
    .getByRole("textbox", { name: messages.serverAddress })
    .fill(origin);
  const popupReady = context.waitForEvent("page");
  await page
    .getByRole("button", { name: messages.secureSignIn, exact: true })
    .click();
  await (await popupReady).waitForLoadState();
  await page.bringToFront();
  await expect(
    page.getByRole("heading", { name: account.businessName }),
  ).toBeVisible({ timeout: 12000 });
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByText(/140\.00/)).toBeVisible();
  await click("Company A");
  await expect(page.getByText(/110\.00/)).toBeVisible();
  await expect(page.getByText(/Central/)).toHaveCount(0);
  await click("Open North · north");
  await expect(page.getByRole("tab")).toHaveCount(4);
  await expect(
    page.getByRole("tab", { name: "Sales", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Stock", exact: true }).click();
  await expect(page.getByText("Movements and transfers · North")).toBeVisible();
  await page.getByLabel("Item, SKU or barcode").fill("123");
  await click("Search stock at North");
  await click("Movements · BOX");
  await expect(page.getByText(/20 → 14/)).toBeVisible();
  await page.getByRole("tab", { name: "Today", exact: true }).click();
  await page.getByLabel("Item, SKU or barcode").fill("123");
  await click("Search stock at North");
  await click("Movements · BOX");
  await expect(page.getByText(/20 → 14/)).toBeVisible();
  await page.getByLabel("Transfer reference").fill("move");
  await click("Check transfer");
  for (const amount of [4, 2]) {
    await page.getByLabel("BOX · accept").fill(String(amount));
    await click("Review receive");
    await click("Confirm receive");
    if (amount === 4) {
      await expect(page.getByText(/Outcome unknown/)).toBeVisible();
      await click("Refresh locations");
      await click("Check operation");
    }
    await expect(
      page.getByText(new RegExp("outstanding " + (amount === 4 ? 2 : 0))),
    ).toBeVisible();
  }
  expect(posts).toBe(2);
  expect(received).toBe(6);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
