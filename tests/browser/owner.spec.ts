import { test, expect } from "@playwright/test";
import messages from "../../src/i18n/en.json";
import fixture from "../owner-v1.json";
test("owner scope, stock and receipt with synthetic tenant", async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  test.skip(process.env.EXPO_PUBLIC_OWNER_PILOT !== "1", "pilot build only");
  await page.setViewportSize({ width: 320, height: 780 });
  const localDay = (offset: number) =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" }).format(
      new Date(Date.now() + offset * 86400000),
    );
  const origin = "https://owner.example.org",
    token = "pb1_" + "s".repeat(43),
    request = "r".repeat(43);
  const account = {
    businessId: "test",
    businessName: "Independent businesses",
    accountId: "operator",
    capabilities: [
      "overview.read",
      "stock.read",
      "tenders.read",
      "items.read",
      "reporting.manage",
    ],
    branches: fixture.rows.map((r) => ({
      id: r.branchId,
      name: r.name,
      timezone: r.zone,
      currency: r.currency,
      currencyDigits: r.precision,
    })),
  };
  let southAccepted = false;
  let branchSearch = false;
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

  for (let i = 0; i < 9; i++)
    account.branches.push({
      ...account.branches[0]!,
      id: "extra" + i,
      name: i < 2 ? "Warehouse West" : "Warehouse " + i,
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
        ...(url.searchParams.has("insights")
          ? { insightReporting: "bounded-insights-v1" }
          : {}),
        ...(url.searchParams.has("sales")
          ? {
              salesReporting: "receipt-history-v1",
              onlineOrders: "online-orders-v1",
              ...(url.searchParams.has("decisions")
                ? { orderDecisions: "order-decisions-v1" }
                : {}),
            }
          : {}),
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
    else if (path.endsWith("/approval")) {
      expect(route.request().postDataJSON()).toEqual({
        branchId: "south",
        revision: "1".repeat(64),
        decision: "accepted",
      });
      southAccepted = true;
      result = {
        schemaVersion: 1,
        businessId: "test",
        branchId: "south",
        state: "accepted",
        id: "a".repeat(24),
      };
    } else if (path.endsWith("/insights") || path.includes("/sales")) {
      const branchId = url.searchParams.get("branchId")!,
        from = url.searchParams.get("from")!,
        to = url.searchParams.get("to") ?? localDay(0);
      if (branchId.startsWith("extra")) {
        await route.fulfill({ status: 503, json: {} });
        return;
      }
      const b = account.branches.find((b) => b.id === branchId)!;
      const base = {
        businessId: "test",
        branchId,
        from,
        to,
        currency: b.currency,
        currencyDigits: b.currencyDigits,
        timezone: b.timezone,
        schemaVersion: 1,
        checkedAt: new Date().toISOString(),
      };
      const net =
        branchId === "north"
          ? from === localDay(-2)
            ? 8750
            : 7000
          : branchId === "south"
            ? 4000
            : 3000;
      const amounts = {
        billedSalesMinor: net,
        refundsMinor: 0,
        salesAfterReturnsMinor: net,
      };
      const order = {
        id: "a".repeat(24),
        number: "Web-" + branchId,
        date: to + "T01:00:00.000Z",
        online: {
          channel: "online",
          fulfilment: "delivery",
          payment: "unpaid",
          state: branchId === "south" && southAccepted ? "accepted" : "pending",
        },
        orderTotalMinor: net,
      };
      if (
        path.includes("/sales") &&
        url.searchParams.get("orders") !== "only"
      ) {
        const day = to ?? localDay(0);
        const scope = { ...base, to: day };
        const refund = branchId === "south" ? 1000 : 0;
        const receipt = {
          id: "b".repeat(24),
          number: "Issued-" + branchId,
          date: day + "T01:00:00.000Z",
          billedSalesMinor: net + refund,
          refundsMinor: refund,
        };
        await route.fulfill({
          json: path.endsWith("/sales")
            ? branchSearch && !url.searchParams.has("cursor")
              ? {
                  ...scope,
                  rows: Array.from({ length: 20 }, (_, i) => ({
                    ...receipt,
                    id: (255 - i).toString(16).padEnd(24, "0"),
                    number: "New-" + i,
                  })),
                  nextCursor: "older",
                }
              : { ...scope, rows: [receipt], nextCursor: null }
            : {
                ...scope,
                receipt,
                items: null,
                discounts: null,
                payments: null,
                returns: { amountMinor: refund, transactions: refund ? 1 : 0 },
                salesAfterReturnsMinor: net,
              },
        });
        return;
      }
      result = path.endsWith("/insights")
        ? {
            ...base,
            ...amounts,
            bills: 2,
            complete: false,
            items: {
              bySales: [
                { itemId: "tea", name: "Tea", quantities: [], ...amounts },
              ],
              byQuantity: [],
            },
            staff: null,
            hours: Array.from({ length: 24 }, (_, hour) => ({
              hour,
              bills: hour ? 0 : 2,
              billedSalesMinor: hour ? 0 : net,
            })),
            discounts: null,
            returns: { amountMinor: 0, transactions: 0 },
            payments: null,
            details: [],
          }
        : path.endsWith("/sales")
          ? { ...base, rows: [order], nextCursor: null }
          : {
              ...base,
              order,
              ...(branchId === "south" &&
              !southAccepted &&
              url.searchParams.has("decisions")
                ? { decision: { revision: "1".repeat(64) } }
                : {}),
              lines: [{ name: "Black tea", quantity: 2, unit: "box" }],
            };
    } else if (path.endsWith("/owner/v1/summary")) {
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
          stockCoverage: { verified: 5, unavailable: 2 },
          lowStock: {
            count: 1,
            state: "partial",
            at: date(-1000),
            items: [
              {
                name: "Packing box",
                unit: "each",
                availableMilli: -500,
                thresholdMilli: 3000,
              },
            ],
          },
          actions: [
            "summary",
            "cash",
            "stock",
            "transfers",
            "receive",
            "request",
          ],
        })),
      };
    } else if (path.endsWith("/owner/v1/stock"))
      result =
        url.searchParams.get("q") === "box"
          ? { items: [], truncated: false }
          : {
              items: [
                {
                  name: "Packing box",
                  sku: "BOX",
                  itemId: "box",
                  unit: "each",
                  barcode: "123",
                  onHand:
                    url.searchParams.get("q") === "EMPTY"
                      ? url.searchParams.get("branchId") === "north"
                        ? 0
                        : null
                      : url.searchParams.get("branchId") === "south"
                        ? 20
                        : 14,
                  low: url.searchParams.get("branchId") !== "south",
                  incoming: 0,
                  threshold: 15,
                  observedAt: new Date().toISOString(),
                },
              ],
              truncated: false,
            };
    else if (path.endsWith("/movements"))
      result =
        url.searchParams.get("cursor") === "older"
          ? {
              truncated: true,
              movements: [
                {
                  id: "two",
                  at: new Date(Date.now() - 5000).toISOString(),
                  delta: 8,
                  before: 12,
                  after: 20,
                  reference: "restock",
                },
              ],
            }
          : {
              nextCursor: "older",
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
    else if (path.endsWith("/transfers"))
      result = {
        transfers: Array.from({ length: 16 }, (_, i) => ({
          ...detail(),
          id: i === 15 ? "move" : "other" + i,
        })),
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
    else if (path.endsWith("/stock")) {
      await route.fulfill({
        status: 503,
        json: { error: "summary_unavailable" },
      });
      return;
    } else {
      await route.fulfill({ status: 404, json: {} });
      return;
    }
    await route.fulfill({ json: result });
  });
  // Simulate a phone cutout while the signed-in tabs scroll.
  const device = await context.newCDPSession(page);
  await device.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: 48 },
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
  await page.getByRole("tab", { name: "Sales", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "All sales", exact: true }),
  ).toBeVisible();
  await click("All sales");
  await expect(page.getByText(/Incomplete history/)).toBeVisible();
  await expect(page.getByText(/^Bill Issued-/)).toHaveCount(3);
  await click("All dates");
  await click("Yesterday");
  await expect(page.getByText(/^Bill Issued-/)).toHaveCount(3);
  await click("With refunds");
  await expect(page.getByText(/Refunds may be later/)).toBeVisible();
  await expect(page.getByText("Showing 1 of 3 loaded bills")).toBeVisible();
  await expect(page.getByText(/Incomplete history/)).toBeVisible();
  await expect(page.getByText(/Refunded .*10.00/)).toBeVisible();
  await page.getByLabel("Search loaded receipts").fill("nOr");
  await expect(page.getByText("No matches in loaded bills.")).toBeVisible();
  await page.getByLabel("Search loaded receipts").fill("oUt");
  await expect(page.getByText(/^Bill Issued-/)).toHaveCount(1);
  await page.getByText("Bill Issued-south", { exact: true }).click();
  await expect(page.getByText("Sale details", { exact: true })).toBeVisible();
  await expect(page.getByText(/40\.00/).first()).toBeVisible();
  await click("Back to sales");
  await expect(page.getByLabel("Search loaded receipts")).toHaveValue("oUt");
  await page.getByLabel("Search loaded receipts").fill("");
  await expect(page.getByText("Showing 1 of 3 loaded bills")).toBeVisible();
  await click("All bills");
  await expect(page.getByText(/^Bill Issued-/)).toHaveCount(3);
  await click("Back to Sales");
  await page.getByRole("tab", { name: "Reports", exact: true }).click();
  await expect(page.getByText(/Net sales .*110.*2 branches/)).toBeVisible();
  await click("Yesterday");
  await click("Growth");
  await expect(page.getByText(/Growth .*0.0%/)).toHaveCount(2);
  await expect(page.getByText(/Review decline .*-20.0%/)).toHaveCount(1);
  await expect(page.getByText(/1 .*South/)).toBeVisible();
  await click("Average bill");
  await expect(page.getByText(/1 .*North/)).toBeVisible();
  await click("Compare items");
  await expect(page.getByText(/Tea .*110.*2\/2/)).toBeVisible();
  const estimate = page.getByRole("button", {
    name: "Estimate profit",
    exact: true,
  });
  await estimate.scrollIntoViewIfNeeded();
  const scrollTop = await estimate.evaluate((button) => {
    for (let node = button.parentElement; node; node = node.parentElement) {
      if (
        ["auto", "scroll"].includes(getComputedStyle(node).overflowY) &&
        node.scrollHeight > node.clientHeight
      ) {
        node.scrollTop = node.scrollHeight;
        return node.getBoundingClientRect().top;
      }
    }
    return -1;
  });
  expect(scrollTop).toBeGreaterThanOrEqual(48);
  await click("Estimate profit");
  await page.getByLabel("Costs at North").fill("35");
  await expect(page.getByText(/Estimated profit .*35/)).toBeVisible();
  await click("Open North · north");
  await expect(page.getByTestId("business-insights")).toContainText(
    localDay(-1),
  );
  await click("North");
  await page
    .getByRole("button", { name: "All branches", exact: true })
    .last()
    .click();
  await expect(page.getByText(/Review decline .*-20.0%/)).toHaveCount(1);
  await expect(page.getByText(/Estimated profit .*35/)).toHaveCount(0);
  await click("Online orders");
  await click("Order Web-north · North");
  await expect(page.getByText(/Black tea/)).toBeVisible();
  await click("Back to orders");
  await click("Order Web-south · South");
  await click("Accept order");
  await click("Confirm acceptance");
  await expect(
    page.getByText("Accepted · Unpaid", { exact: true }),
  ).toBeVisible();
  await click("Back to orders");
  await expect(
    page.getByText("Accepted · Delivery · Unpaid", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByText("Awaiting approval · Delivery · Unpaid", { exact: true })
      .first(),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Inventory", exact: true }).click();
  await page.getByLabel("Item or SKU across branches").fill("box");
  await expect(page.getByText("Exact item name, SKU or barcode")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("stock-label.png") });
  await click("Compare stock levels");
  await click("Try BOX");
  await expect(page.getByText(/BOX .*on hand/)).toHaveCount(3);

  await expect(page.getByText(/Review transfer from South/)).toHaveCount(1);
  await click("Open North · north");
  await expect(page.getByLabel("Item, SKU or barcode")).toHaveValue("BOX");
  await expect(page.getByText(/On hand 14 each/)).toBeVisible();
  await page.getByLabel("Item, SKU or barcode").fill("box");
  await click("Search stock at North");
  await click("Try BOX");
  await expect(page.getByText(/On hand 14 each/)).toBeVisible();
  await click("North");
  await page
    .getByRole("button", { name: "All branches", exact: true })
    .last()
    .click();
  await expect(page.getByLabel("Item or SKU across branches")).toHaveValue("");
  await page.getByLabel("Item or SKU across branches").fill("EMPTY");
  await click("Compare stock levels");
  await expect(page.getByText(/BOX .*0 each on hand/)).toHaveCount(1);
  await expect(page.getByText(/On hand unavailable/)).toHaveCount(2);
  await expect(page.getByText(/Review transfer from/)).toHaveCount(0);

  await page.getByRole("tab", { name: "Home", exact: true }).click();
  await click("Last week");
  await expect(
    page.getByRole("button", { name: "Growth", exact: true }),
  ).toBeVisible();
  const shift = (new Date(localDay(0)).getUTCDay() + 6) % 7;
  await expect(
    page.getByText(localDay(-shift - 7) + " – " + localDay(-shift - 1), {
      exact: true,
    }),
  ).toHaveCount(2);
  await page.getByRole("tab", { name: "Home", exact: true }).click();
  await click("Yesterday");
  await expect(page.getByText(/Review decline .*-20.0%/)).toHaveCount(1);
  await page.getByRole("tab", { name: "Home", exact: true }).click();
  const total = page.getByTestId("location-total");
  await expect(total).toContainText("140.00");
  await expect(total).toContainText("3 branches · separate books");
  await expect(
    page.getByRole("button", { name: "Open North", exact: true }),
  ).toBeVisible();
  await click("Sort by sales");
  await expect(total).toContainText("140.00");
  await click("Company A");
  await expect(total).toContainText("Company A");
  await expect(total).toContainText("110.00");
  await expect(total).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath("home-company.png") });
  await expect(page.getByText(/110\.00/)).toBeVisible();
  await expect(page.getByText(/Central/)).toHaveCount(0);
  await click("All branches");
  const search = page.getByLabel("Find branch");
  await expect(
    page.getByRole("button", { name: "North", exact: true }),
  ).toBeVisible();
  await search.fill("absent");
  await expect(page.getByText(/No matching branches/)).toBeVisible();
  await search.press("Enter");
  await expect(search).toBeVisible();
  await search.fill("HoUsE");
  for (const id of ["extra0", "extra1"])
    await expect(
      page.getByRole("button", { name: "Warehouse West · " + id, exact: true }),
    ).toBeVisible();
  await expect(page.getByRole("button", { name: /Warehouse/ })).toHaveCount(9);
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await click("All branches");
  await search.fill("OrT");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page.getByRole("tab")).toHaveCount(5);
  await expect(page.getByText(/Cash difference/).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("home.png") });
  await expect(
    page.getByRole("tab", { name: "Sales", exact: true }),
  ).toBeVisible();
  branchSearch = true;
  await page.getByRole("tab", { name: "Sales", exact: true }).click();
  const billSearch = page.getByLabel("Search loaded bills");
  await billSearch.fill("SuEd-No");
  await expect(page.getByText("No matches in loaded bills.")).toBeVisible();
  await click("Load older sales");
  await expect(page.getByText("Showing 1 of 21 loaded bills")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("bill-find.png") });
  await page.getByText("Bill Issued-north", { exact: true }).click();
  await expect(page.getByText("Sale details", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Sales after returns", { exact: true }),
  ).toBeVisible();
  await click("Back to sales");
  await expect(billSearch).toHaveValue("SuEd-No");
  await click("Clear search");
  await expect(page.getByText("Bill New-0", { exact: true })).toBeVisible();
  await click("Online orders");
  const orderSearch = page.getByLabel("Search loaded orders");
  await expect(orderSearch).toHaveValue("");
  await orderSearch.fill("eb-No");
  await click("Delivery");
  await expect(
    page.getByText("Order Web-north", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Awaiting approval · Unpaid/)).toBeVisible();
  const state = await page
    .getByText(/Awaiting approval · Unpaid/)
    .boundingBox();
  const tabs = await page
    .getByRole("tab", { name: "Home", exact: true })
    .boundingBox();
  expect(state && tabs && state.y + state.height <= tabs.y).toBe(true);
  await page.screenshot({ path: test.info().outputPath("order-find.png") });
  await click("Pickup");
  await expect(page.getByText("No matches in loaded orders.")).toBeVisible();
  await click("All sales");
  await expect(billSearch).toHaveValue("");
  branchSearch = false;
  await page.getByRole("tab", { name: "Home", exact: true }).click();
  await click("View register summary");
  await click("Hide register summary");
  await page.getByRole("button", { name: /Low stock.*1/i }).click();
  await expect(
    page.getByText(/Available -0.5 each .*Threshold 3 each/),
  ).toBeVisible();
  await click("Open inventory");
  await expect(page.getByText("Movements and transfers · North")).toBeVisible();
  await expect(page.getByText(messages.stockSummaryUnavailable)).toBeVisible();
  await page.getByLabel("Item, SKU or barcode").fill("123");
  await click("Search stock at North");
  await click("Movements · BOX");
  await expect(page.getByText(/20 → 14/)).toBeVisible();
  const ledger = page.getByTestId("movement-history");
  await click("Stock in");
  await expect(
    ledger.getByText("No matches in loaded movements."),
  ).toBeVisible();
  await click("Load older movements");
  await expect(ledger.getByText(/12 → 20/)).toBeVisible();
  await expect(ledger.getByText(/20 → 14/)).toHaveCount(0);
  await expect(ledger.getByText(/History is incomplete/)).toBeVisible();
  await click("Stock out");
  await expect(ledger.getByText(/20 → 14/)).toBeVisible();
  await expect(ledger.getByText(/12 → 20/)).toHaveCount(0);
  await ledger.getByRole("button", { name: "All", exact: true }).click();
  await expect(ledger.getByText(/12 → 20/)).toBeVisible();
  await ledger.screenshot({ path: test.info().outputPath("movements.png") });
  await click("Close movements");
  await expect(ledger).toHaveCount(0);

  await page.getByRole("tab", { name: "Home", exact: true }).click();
  await expect(page.getByLabel("Item, SKU or barcode")).toHaveCount(0);
  await page.getByRole("tab", { name: "Inventory", exact: true }).click();
  await click("Transfers");
  await expect(page.getByLabel("Item, SKU or barcode")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("transfers.png") });
  await page.getByRole("button", { name: /move · In transit$/ }).click();
  await expect(
    page.getByRole("heading", { name: "North → South" }),
  ).toBeInViewport();
  await expect(
    page.getByRole("button", { name: /other0 · In transit/ }),
  ).toHaveCount(0);
  await click("Back to transfers");
  await expect(
    page.getByRole("button", { name: /other0 · In transit/ }),
  ).toBeVisible();
  await click("Find by reference");
  await page.getByLabel("Transfer reference").fill("move");
  await click("Check transfer");
  await page.setViewportSize({ width: 320, height: 580 });
  for (const amount of [4, 2]) {
    await expect(
      page.getByText(
        amount === 4
          ? "In transit · Revision 3"
          : "Partially received · Revision 4",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Review receipt", exact: true }),
    ).toBeDisabled();
    await page.getByLabel("BOX · accept").fill(String(amount));
    await click("Review receipt");
    await expect(page.getByText(/^Review receipt/)).toBeInViewport();
    await expect(
      page.getByText(
        new RegExp(
          "Accept " +
            amount +
            " · damaged 0 · remaining " +
            (amount === 4 ? 2 : 0),
        ),
      ),
    ).toBeInViewport();
    await expect(
      page.getByText(/Availability is checked at dispatch/),
    ).toHaveCount(0);
    await click("Confirm receipt");
    if (amount === 4) {
      await expect(page.getByText(/Outcome unknown/)).toBeVisible();
      await click("Refresh inventory");
      await click("Check operation");
    }
    await expect(
      page.getByText(new RegExp("outstanding " + (amount === 4 ? 2 : 0))),
    ).toBeVisible();
  }
  await expect(
    page.getByText("Received · Revision 5", { exact: true }),
  ).toBeVisible();
  await click("Back to transfers");
  await expect(
    page.getByRole("button", { name: /move · Received$/ }),
  ).toBeVisible();
  expect(posts).toBe(2);
  expect(received).toBe(6);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await click("North");
  await page
    .getByRole("button", { name: "All branches", exact: true })
    .last()
    .click();
  await page.getByRole("tab", { name: "More", exact: true }).click();
  await click("Offers");
  await click("Include North - north");
  await click("Include South - south");
  await expect(page.getByLabel("Selling price", { exact: true })).toHaveCount(
    2,
  );
  await click("Remove South - south");
  await expect(page.getByLabel("Selling price", { exact: true })).toHaveCount(
    1,
  );
});
