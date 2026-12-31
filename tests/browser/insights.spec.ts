import { test, expect } from "@playwright/test";
test("connected insights preserve dates across drilldowns and retain Inbox and More", async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  const origin = "https://insights.example.com",
    branchId = "a".repeat(24),
    businessId = "b".repeat(24);
  const account = {
    accountId: "c".repeat(24),
    businessId,
    businessName: "Insight Test",
    capabilities: [
      "overview.read",
      "items.read",
      "reporting.manage",
      "tenders.read",
      "approvals.read",
    ],
    branches: [
      {
        id: branchId,
        name: "Main",
        currency: "INR",
        currencyDigits: 2,
        timezone: "Asia/Kolkata",
      },
    ],
  };
  const pilot = process.env.EXPO_PUBLIC_OWNER_PILOT === "1";
  const requests: string[] = [];
  let customerEnabled = true;
  let restaurantToday = false;
  let orderState = "pending",
    writes = 0;
  let fulfilment = "delivery";
  let denial = 0;
  let priorDiscounts: "normal" | "missing" | "lower" = "normal";
  let coupon: { active: boolean; revision: string } | undefined;
  const customerRequests: string[] = [];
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
        ...(url.searchParams.has("offers")
          ? { offers: "branch-offers-v1" }
          : {}),
        ...(url.searchParams.has("sales")
          ? {
              salesReporting: "receipt-history-v1",
              ...(url.searchParams.get("receiptFacts") === "1"
                ? { receiptFacts: "receipt-facts-v1" }
                : {}),
              ...(url.searchParams.get("orders") === "1"
                ? {
                    onlineOrders: "online-orders-v1",
                    ...(url.searchParams.has("decisions")
                      ? { orderDecisions: "order-decisions-v1" }
                      : {}),
                  }
                : {}),
            }
          : {}),
        insightReporting: "bounded-insights-v1",
        ...(customerEnabled && url.searchParams.has("customers")
          ? {
              customerReporting: "customer-sales-v1",
              ...(url.searchParams.get("customerItems") === "1"
                ? { customerItemPaging: "customer-items-v1" }
                : {}),
            }
          : {}),
      };
    else if (path.endsWith("/requests"))
      result = {
        request: "r".repeat(43),
        authorizationUrl:
          origin + "/api/business/v1/authorize?request=" + "r".repeat(43),
        expiresIn: 600,
        interval: 5,
      };
    else if (path.endsWith("/authorize")) {
      await route.fulfill({
        contentType: "text/html",
        body: "<h1>Consent fixture</h1>",
      });
      return;
    } else if (path.endsWith("/token"))
      result = {
        token: "pb1_" + "s".repeat(43),
        expiresAt: "2099-01-01T00:00:00.000Z",
        context: account,
      };
    else if (path.endsWith("/offers")) {
      const scope = { schemaVersion: 1, branchId, businessId, currency: "INR" };
      const offer = () => ({
        id: "9".repeat(24),
        code: "TEA15",
        type: "percent",
        amount: 1500,
        minimum: 0,
        cap: 0,
        used: 0,
        ...coupon,
      });
      if (route.request().method() === "GET") {
        expect(url.searchParams.get("branchId")).toBe(branchId);
        result = { ...scope, rows: coupon ? [offer()] : [], nextCursor: null };
      } else {
        const body = route.request().postDataJSON();
        if (body.action === "create") {
          expect(body).toEqual({
            branchId,
            action: "create",
            code: "TEA15",
            type: "percent",
            amount: 1500,
            minimum: 0,
            cap: 0,
          });
          coupon = { active: false, revision: "a".repeat(64) };
        } else {
          expect(body).toEqual({
            branchId,
            action: "activate",
            id: "9".repeat(24),
            revision: "a".repeat(64),
          });
          coupon = { active: true, revision: "b".repeat(64) };
        }
        result = { ...scope, offer: offer() };
      }
    } else if (path.endsWith("/context")) result = account;
    else if (path.endsWith("/approval")) {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({
        branchId,
        decision: "accepted",
        revision: "1".repeat(64),
      });
      writes++;
      orderState = "accepted";
      result = {
        schemaVersion: 1,
        businessId,
        branchId,
        id: "a".repeat(24),
        state: orderState,
      };
    } else if (path.includes("/sales")) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const now = new Date().toISOString();
      const to =
        url.searchParams.get("to") ||
        new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(
          new Date(),
        );
      const base = {
        schemaVersion: 1,
        businessId,
        branchId,
        from: url.searchParams.get("from"),
        to,
        currency: "INR",
        currencyDigits: 2,
        timezone: "Asia/Kolkata",
        checkedAt: now,
      };
      const online = {
        channel: "online",
        fulfilment,
        payment: "unpaid",
        state: orderState,
      };
      const order = {
        id: "a".repeat(24),
        number: "Q-7",
        date: to + "T02:00:00.000Z",
        online,
        orderTotalMinor: 12300,
      };
      const make = (i: number) => ({
        id: String(i).padStart(24, "0"),
        number: "T-" + i,
        ...(i === 21 && url.searchParams.get("orders") === "include"
          ? { online: { ...online, payment: "paid", state: "accepted" } }
          : {}),
        date: to + "T03:00:00.000Z",
        billedSalesMinor: 50000,
        refundsMinor: 10000,
      });
      result =
        url.searchParams.get("orders") === "only"
          ? path.endsWith("/sales")
            ? { ...base, rows: [order], nextCursor: null }
            : {
                ...base,
                order,
                ...(url.searchParams.has("decisions") &&
                orderState === "pending"
                  ? { decision: { revision: "1".repeat(64) } }
                  : {}),
                lines: [{ name: "Black tea", quantity: 2, unit: "box" }],
              }
          : path.endsWith("/sales")
            ? url.searchParams.get("cursor") === "older"
              ? { ...base, rows: [make(1)], nextCursor: null }
              : {
                  ...base,
                  rows: Array.from({ length: 20 }, (_, i) =>
                    i === 1 ? { ...make(20), refundsMinor: 0 } : make(21 - i),
                  ),
                  nextCursor: "older",
                }
            : {
                ...base,
                receipt: make(Number(path.split("/").pop())),
                ...(url.searchParams.get("receiptFacts") === "1"
                  ? {
                      facts: {
                        customer: "Sample buyer",
                        staff: "Sample staff",
                        lines: null,
                      },
                    }
                  : {}),
                discounts: null,
                payments: null,
                returns: { amountMinor: 10000, transactions: 1 },
                salesAfterReturnsMinor: 40000,
                items: [
                  {
                    itemId: "tea",
                    name: "Green tea",
                    quantities: [
                      { unit: "box", soldMilli: 5000, returnedMilli: 1000 },
                    ],
                    billedSalesMinor: 50000,
                    refundsMinor: 10000,
                    salesAfterReturnsMinor: 40000,
                  },
                ],
              };
    } else if (path.endsWith("/insights")) {
      if (url.searchParams.has("customers")) {
        customerRequests.push(url.search);
        if (denial)
          return route.fulfill({
            status: denial,
            json: { error: "unavailable" },
          });
      } else requests.push(url.search);
      const from = url.searchParams.get("from") || "2026-01-01",
        to = url.searchParams.get("to") || "2026-10-14";
      const billed = from === to ? 50000 : 210000;
      const more = url.searchParams.get("customerItemOffset") === "20";
      const bonus = (n: number) => ({
        itemId: "extra" + n,
        name: "Bonus " + n,
        billedSalesMinor: 0,
        refundsMinor: 0,
        salesAfterReturnsMinor: 0,
        quantities: [{ unit: "box", soldMilli: 1000, returnedMilli: 0 }],
      });
      result = {
        schemaVersion: 1,
        businessId,
        branchId,
        from,
        to,
        currency: "INR",
        currencyDigits: 2,
        timezone: "Asia/Kolkata",
        billedSalesMinor: billed,
        refundsMinor: 0,
        salesAfterReturnsMinor: billed,
        bills: 4,
        checkedAt: new Date().toISOString(),
        complete: false,
        items: {
          bySales: [
            {
              itemId: "fish",
              name: "Fish",
              billedSalesMinor: billed,
              refundsMinor: 0,
              salesAfterReturnsMinor: billed,
              quantities: [
                { unit: "plate", soldMilli: 4000, returnedMilli: 0 },
              ],
            },
          ],
          byQuantity: [
            ...(from === to
              ? []
              : [
                  {
                    unit: "kg",
                    items: [
                      {
                        itemId: "rice",
                        name: "Rice",
                        billedSalesMinor: 75000,
                        refundsMinor: 0,
                        salesAfterReturnsMinor: 75000,
                        quantities: [
                          { unit: "kg", soldMilli: 2500, returnedMilli: 0 },
                        ],
                      },
                    ],
                  },
                ]),
            {
              unit: "plate",
              items: [
                {
                  itemId: "fish",
                  name: "Fish",
                  billedSalesMinor: billed,
                  refundsMinor: 0,
                  salesAfterReturnsMinor: billed,
                  quantities: [
                    { unit: "plate", soldMilli: 4000, returnedMilli: 0 },
                  ],
                },
              ],
            },
          ],
        },
        ...(url.searchParams.get("customers") === "1"
          ? {
              customers: {
                customerCount: 1,
                ...(more ? { itemOffset: 20 } : {}),
                rows: [
                  {
                    id: "a".repeat(24),
                    name: "River Market",
                    bills: 3,
                    billedSalesMinor: billed - 5000,
                    refundsMinor: 0,
                    salesAfterReturnsMinor: billed - 5000,
                    itemCount: 21,
                    items: more
                      ? [bonus(21)]
                      : [
                          {
                            itemId: "tea",
                            name: "Green tea",
                            billedSalesMinor: billed - 5000,
                            refundsMinor: 0,
                            salesAfterReturnsMinor: billed - 5000,
                            quantities: [
                              { unit: "kg", soldMilli: 2500, returnedMilli: 0 },
                            ],
                          },
                          ...Array.from({ length: 19 }, (_, i) => bonus(i + 2)),
                        ],
                  },
                ],
                walkIn: {
                  id: "walk-in",
                  name: "Walk-in",
                  bills: 1,
                  billedSalesMinor: 5000,
                  refundsMinor: 0,
                  salesAfterReturnsMinor: 5000,
                  itemCount: 1,
                  items: more
                    ? []
                    : [
                        {
                          itemId: "fish",
                          name: "Fish",
                          billedSalesMinor: 5000,
                          refundsMinor: 0,
                          salesAfterReturnsMinor: 5000,
                          quantities: [
                            {
                              unit: "plate",
                              soldMilli: 1000,
                              returnedMilli: 0,
                            },
                          ],
                        },
                      ],
                },
              },
            }
          : {}),
        restaurant:
          from === to && !restaurantToday
            ? null
            : {
                basis: "recorded-bill-table",
                tableCount: 1,
                withoutTable: null,
                bySales: [
                  {
                    id: "8",
                    name: "Table 8",
                    bills: 4,
                    billedSalesMinor: billed,
                    refundsMinor: 0,
                    salesAfterReturnsMinor: billed,
                  },
                ],
                byBills: [
                  {
                    id: "8",
                    name: "Table 8",
                    bills: 4,
                    billedSalesMinor: billed,
                    refundsMinor: 0,
                    salesAfterReturnsMinor: billed,
                  },
                ],
              },
        staff: [
          {
            id: "priya",
            name: "Priya",
            billedSalesMinor: billed,
            refundsMinor: 0,
            salesAfterReturnsMinor: billed,
          },
        ],
        hours: Array.from({ length: 24 }, (_, hour) => ({
          hour,
          billedSalesMinor: hour === 12 ? billed : 0,
          bills: hour === 12 ? 4 : 0,
        })),
        discounts:
          priorDiscounts === "missing"
            ? null
            : {
                amountMinor: priorDiscounts === "lower" ? 500 : 1000,
                bills: 1,
              },
        returns: { amountMinor: 0, transactions: 0 },
        payments: {
          basis: "invoice-date",
          receivedMinor: billed,
          outstandingMinor: 0,
          methods: [{ name: "UPI", amountMinor: billed }],
        },
        details: [],
      };
    } else {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: "{}",
      });
      return;
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(result),
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Connect a shop or server" }).click();
  await page
    .getByRole("textbox", { name: "Shop name or HTTPS server address" })
    .fill(origin);
  const popup = context.waitForEvent("page");
  await page
    .getByRole("button", { name: "Sign in securely", exact: true })
    .click();
  await popup;
  await expect(page.getByRole("heading", { name: "Insight Test" })).toBeVisible(
    { timeout: 15000 },
  );
  if (pilot) {
    const activity = page.getByTestId("today-activity");
    await expect(activity.getByText("Today’s sales activity")).toBeVisible();
    await expect(activity.getByText("12:00–13:00")).toBeVisible();
    await expect(activity.getByText("Top item · net sales")).toBeVisible();
    await expect(activity.getByText("Today’s service")).toHaveCount(0);
    await activity.screenshot({
      path: test.info().outputPath("retail-home.png"),
    });
    expect(customerRequests).toHaveLength(0);
    requests.length = 0;
  }
  if (pilot)
    await page
      .getByRole("button", { name: "Sales reports", exact: true })
      .click();
  else await page.getByRole("tab", { name: "Insights", exact: true }).click();
  const report = page.getByTestId("business-insights");
  await expect(report.getByRole("button", { name: /Fish/ })).toBeVisible();
  await expect(
    report.getByRole("button", { name: /Fish.*500.*4 plate/ }),
  ).toBeVisible();
  if (pilot) {
    const click = async (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    await click("Day-end report");
    await expect(
      page.getByText("Day in progress.", { exact: false }),
    ).toBeVisible();
    await expect(page.getByText("Refunds on this day (0)")).toBeVisible();
    await click("Back to overview");
    await click("Online orders");
    await expect(page.getByText("Awaiting approval · Unpaid")).toBeVisible();
    const filterLayout = async () =>
      Promise.all(
        ["All types", "Awaiting approval", "Delivery", "Pickup"].map((name) =>
          page.getByRole("button", { name, exact: true }).boundingBox(),
        ),
      );
    const initialLayout = await filterLayout();
    expect(initialLayout.every(Boolean)).toBe(true);
    await click("Pickup");
    await expect(
      page.getByRole("button", { name: "Pickup", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("No matches in loaded orders.")).toBeVisible();
    await expect(page.getByText(/0 awaiting approval/)).toBeVisible();
    expect(await filterLayout()).toEqual(initialLayout);
    await click("Delivery");
    expect(await filterLayout()).toEqual(initialLayout);
    await expect(page.getByText("Order Q-7", { exact: true })).toBeVisible();
    await click("Use report dates");
    await page.getByText("Order Q-7", { exact: true }).click();
    await expect(page.getByText("2 box × Black tea")).toBeVisible();
    await click("Reject order");
    await click("Go back without deciding");
    expect(writes).toBe(0);
    await click("Accept order");
    await click("Confirm acceptance");
    await expect(page.getByText("Accepted · Unpaid")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Accept order" }),
    ).toHaveCount(0);
    expect(writes).toBe(1);
    await click("Back to orders");
    await expect(page.getByText("Accepted · Unpaid")).toBeVisible();
    await click("Close orders");
    await click("All sales");
    await expect(page.getByText("Accepted · Paid")).toBeVisible();
    await expect(page.getByText("Bill T-21", { exact: true })).toBeVisible();
    await click("Use report dates");
    await expect(page.getByText("Bill T-21", { exact: true })).toBeVisible();
    await page.getByText("Bill T-21", { exact: true }).click();
    await expect(page.getByText("5 box sold · 1 returned")).toBeVisible();
    await click("Back to sales");
    await page.getByText("Bill T-21", { exact: true }).hover();
    // Scroll across multiple virtualized windows as the list measures rows.
    for (let step = 0; step < 6; step++) await page.mouse.wheel(0, 550);
    await expect(page.getByText("End of sales", { exact: true })).toBeVisible();
    await page.getByText("Bill T-1", { exact: true }).click();
    await expect(page.getByText("Green tea", { exact: true })).toBeVisible();
    await click("Back to sales");
    await click("Close sales");
  }
  await report
    .getByRole("button", { name: "By quantity", exact: true })
    .click();
  await expect(
    report.getByRole("button", { name: /Fish.*500.*4 plate/ }),
  ).toBeVisible();
  await expect(
    report.getByRole("button", { name: "plate", exact: true }),
  ).toHaveCount(0);
  await expect(
    report.getByRole("heading", { name: "Table performance", exact: true }),
  ).toHaveCount(0);
  await expect(
    report.getByRole("heading", { name: "Peak hours", exact: true }),
  ).toBeVisible();
  await expect(
    report.getByRole("heading", { name: "Payment breakdown", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/implemented-insights.png",
    fullPage: true,
  });
  await expect(report.getByTestId("restaurant-service")).toHaveCount(0);
  if (pilot)
    await report
      .getByRole("button", { name: "More dates", exact: true })
      .click();
  await report.getByRole("button", { name: "Last week", exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  const query = requests[1];
  await expect(
    report.getByRole("heading", { name: "Table performance", exact: true }),
  ).toBeVisible();
  await report
    .getByRole("button", { name: "By bill count", exact: true })
    .click();
  await expect(report.getByText("Table 8", { exact: true })).toBeVisible();
  await report
    .getByRole("heading", { name: "Table performance", exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/restaurant-insights.png" });
  if (pilot) {
    await expect(
      report.getByRole("heading", { name: "Menu sales" }),
    ).toBeVisible();
    const service = report.getByTestId("restaurant-service");
    await expect(service.getByText("Lunch · 4 bills")).toBeVisible();
    await service.getByRole("button", { name: "Lunch", exact: true }).click();
    await expect(service.getByText(/Lunch · 11:00–15:00/)).toBeVisible();
    await service.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/restaurant-service.png" });
  }
  await report.getByRole("button", { name: "plate", exact: true }).click();
  await report.getByRole("button", { name: /Fish/ }).click();
  await expect(
    report.getByRole("heading", { name: "Fish", exact: true }),
  ).toBeVisible();
  expect(requests[1]).toBe(query);
  await report.getByRole("button", { name: "Back to overview" }).click();
  await report.getByRole("button", { name: "kg", exact: true }).click();
  await expect(
    report.getByRole("button", { name: /Rice.*750.*2.5 kg/ }),
  ).toBeVisible();
  if (pilot) {
    const search = report.getByLabel("Find a ranked item");
    await search.fill("iCe");
    await expect(
      report.getByRole("button", { name: /^Rice.*2.5 kg.*Rank 1$/ }),
    ).toBeVisible();
    await search.fill("");
    await report
      .getByRole("button", { name: "More dates", exact: true })
      .click();
  }
  await report.getByRole("button", { name: "Today", exact: true }).click();
  await expect(
    report.getByRole("button", { name: /Fish.*500.*4 plate/ }),
  ).toBeVisible();
  await expect(
    report.getByRole("button", { name: "kg", exact: true }),
  ).toHaveCount(0);
  await expect(report.getByTestId("restaurant-service")).toHaveCount(0);
  for (const label of [
    "Payments & unpaid bills",
    "Discounts & returns",
    "Busy hours",
  ]) {
    await report.getByRole("button", { name: label, exact: true }).click();
    await expect(
      report.getByRole("button", { name: "Back to overview" }),
    ).toBeVisible();
    await report.getByRole("button", { name: "Back to overview" }).click();
  }
  const customers = report.getByRole("button", {
    name: "Sales by customer",
    exact: true,
  });
  expect(customerRequests).toHaveLength(0);
  if (pilot) {
    const find = report.getByRole("textbox", { name: "Find a ranked item" });
    await find.fill("nothing");
    await expect(
      report.getByText("No matching items in this ranking."),
    ).toBeVisible();
    await find.fill("FISH");
    await report.getByRole("button", { name: /Fish/ }).click();
    await expect(report.getByText("Quantity returned")).toBeVisible();
    await report.getByRole("button", { name: "Back to overview" }).click();
    await customers.click();
    await expect(
      report.getByRole("button", { name: /Walk-in sales/ }),
    ).toBeVisible();
    const search = report.getByRole("textbox", { name: /Search customers/ });
    await search.fill("tea");
    await expect(
      report.getByRole("button", { name: /Walk-in sales/ }),
    ).toHaveCount(0);
    await report.getByRole("button", { name: /River Market.*450/ }).click();
    await expect(report.getByText(/Green tea.*450/)).toBeVisible();
    await expect(report.getByText(/Sold 2.5 kg/)).toBeVisible();
    expect(customerRequests).toHaveLength(1);
    expect(customerRequests[0]).toContain("customers=1");
    expect(customerRequests[0]).not.toMatch(/tea|River/);
    await report
      .getByRole("heading", { name: "River Market" })
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("customer.png") });
    const loadPurchases = report.getByRole("button", {
      name: "Load more purchases",
    });
    await loadPurchases.click();
    await expect(report.getByText(/Bonus 21 ·/)).toBeVisible();
    await expect(loadPurchases).toHaveCount(0);
    expect(customerRequests[1]).toContain("customerItemOffset=20");
    expect(customerRequests[1]).not.toMatch(/River|tea|Bonus|a{24}.*a{24}/);
    await report.getByRole("button", { name: "Back to customers" }).click();
    await expect(search).toHaveValue("tea");
    for (denial of [403, 404, 503]) {
      await report
        .getByRole("button", { name: "Refresh", exact: true })
        .click();
      await expect(report.getByRole("alert")).toContainText(
        "Customer sales are unavailable",
      );
      await expect(report.getByText(/River Market/)).toHaveCount(0);
      await report.getByRole("button", { name: "Back to sales" }).click();
      await expect(customers).toBeVisible();
      denial = 0;
      await customers.click();
      await expect(
        report.getByRole("button", { name: /River Market/ }),
      ).toBeVisible();
    }
    customerEnabled = false;
    await report
      .getByRole("button", { name: "More dates", exact: true })
      .click();
    await report
      .getByRole("button", { name: "Yesterday", exact: true })
      .click();
    await expect(report.getByRole("alert")).toContainText(
      "Customer sales are unavailable",
    );
    await expect(report.getByText(/River Market/)).toHaveCount(0);
    expect(customerRequests).toHaveLength(8);
    await report.getByRole("button", { name: "Back to sales" }).click();
    await expect(report.getByRole("button", { name: /Fish/ })).toBeVisible();
  } else await expect(customers).toHaveCount(0);
  if (pilot) {
    const tab = async (name: string) =>
      page.getByRole("tab", { name, exact: true }).click();
    const press = async (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    const activity = page.getByTestId("today-activity");
    restaurantToday = true;
    await tab("Home");
    await expect(activity.getByText("Today’s service")).toBeVisible();
    await expect(activity.getByText("Lunch · 4 bills")).toBeVisible();
    await expect(activity.getByText("Table 8")).toBeVisible();
    await activity.screenshot({
      path: test.info().outputPath("service-home.png"),
    });
    await activity.getByText("Table 8").click();
    await expect(report.getByTestId("restaurant-service")).toBeVisible();
    await expect(
      report.getByRole("heading", { name: "Menu sales" }),
    ).toHaveCount(0);
    await tab("Home");
    await activity.getByText("Fish", { exact: true }).click();
    await expect(
      report.getByRole("heading", { name: "Menu sales" }),
    ).toBeVisible();
    await expect(report.getByTestId("restaurant-service")).toHaveCount(0);
    restaurantToday = false;
    await tab("Home");
    await expect(activity.getByText("Today’s sales activity")).toBeVisible();
    await expect(activity.getByText("Table 8")).toHaveCount(0);
    await activity.getByText("Highest billed hour").click();
    await expect(
      report.getByRole("heading", { name: "Peak hours" }),
    ).toBeVisible();
    await tab("Sales");
    await expect(page.getByText("Bill T-21", { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("sales.png") });
    await press("With refunds");
    await expect(page.getByText("Showing 19 of 20 loaded bills")).toBeVisible();
    await expect(page.getByText("Bill T-20", { exact: true })).toHaveCount(0);
    const findBill = page.getByLabel("Search loaded bills", {
      exact: true,
    });
    await findBill.fill("t-20");
    await expect(page.getByText("No matches in loaded bills.")).toBeVisible();
    await press("All bills");
    await expect(page.getByText("Bill T-20", { exact: true })).toBeVisible();
    await findBill.fill("");
    await press("With refunds");
    await page.getByText("Bill T-21", { exact: true }).click();
    await expect(page.getByText("Customer · Sample buyer")).toBeVisible();
    await expect(page.getByText("Sales staff · Sample staff")).toBeVisible();
    await expect(page.getByText("Original bill lines")).toHaveCount(0);
    await expect(page.getByText("5 box sold · 1 returned")).toBeVisible();
    await press("Back to sales");
    await expect(page.getByText("Showing 19 of 20 loaded bills")).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath("sales-refunds.png"),
    });
    await press("All bills");
    await press("All dates");
    await page.getByLabel("From date").fill("2026-02-30");
    await press("Apply dates");
    await expect(page.getByRole("alert")).toContainText("valid dates");
    await press("Today");
    await expect(page.getByText("Bill T-21", { exact: true })).toBeVisible();
    await page.getByText("Bill T-21", { exact: true }).click();
    await expect(page.getByText("5 box sold · 1 returned")).toBeVisible();
    await press("Back to sales");
    fulfilment = "dine_in";
    await press("Online orders");
    await press("Dine-in");
    await expect(page.getByText("Order Q-7", { exact: true })).toBeVisible();
    fulfilment = "delivery";
    await press("Refresh orders");
    await expect(page.getByText("No matches in loaded orders.")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Dine-in", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await press("All types");
    await expect(
      page.getByRole("button", { name: "Dine-in", exact: true }),
    ).toHaveCount(0);
    await page.getByText("Order Q-7", { exact: true }).click();
    await expect(page.getByText("2 box × Black tea")).toBeVisible();
    // At double text size, the detail header must scroll away with the
    // content. Wide labels must not leave a one-line reading area.
    const originalSize = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(() => {
      for (const node of document.querySelectorAll<HTMLElement>(
        '[dir="auto"]',
      )) {
        const style = getComputedStyle(node),
          size = parseFloat(style.fontSize),
          line = parseFloat(style.lineHeight);
        node.dataset.previousStyle = node.style.cssText;
        node.style.fontSize = size * 2 + "px";
        if (Number.isFinite(line)) node.style.lineHeight = line * 2 + "px";
      }
    });
    const salesTab = page.getByRole("tab", { name: "Sales", exact: true });
    await expect(salesTab).toBeVisible();
    await expect
      .poll(async () => (await salesTab.boundingBox())!.height)
      .toBeLessThan(90);
    const item = page.getByText("2 box × Black tea");
    await item.scrollIntoViewIfNeeded();
    await expect(item).toBeInViewport({ ratio: 0.9 });
    await expect(
      page.getByRole("tab", { name: "Reports", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("large-order.png") });
    await page.evaluate(() => {
      for (const node of document.querySelectorAll<HTMLElement>(
        "[data-previous-style]",
      )) {
        node.style.cssText = node.dataset.previousStyle!;
        delete node.dataset.previousStyle;
      }
    });
    await page.setViewportSize(originalSize);
    await press("Back to orders");
    await tab("Reports");
    const input = page.getByLabel("Search reports");
    await expect(input).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("reports.png") });
    await press("Pin Item sales");
    await expect(
      page.getByRole("button", { name: "Unpin Item sales", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Pinned for this session")).toBeVisible();
    await tab("Sales");
    await tab("Reports");
    await expect(
      page.getByRole("button", { name: "Unpin Item sales", exact: true }),
    ).toBeVisible();
    await input.fill("TeM sa");
    await expect(
      page.getByRole("button", { name: "Day-end report" }),
    ).toHaveCount(0);
    await press("Item sales");
    await expect(
      report.getByRole("heading", { name: "Item sales", exact: true }),
    ).toBeVisible();
    await expect(report.getByRole("button", { name: /Fish/ })).toBeVisible();
    await expect(
      report.getByRole("button", { name: "Last week", exact: true }),
    ).toHaveCount(0);
    await page.screenshot({
      path: test.info().outputPath("compact-items.png"),
    });
    await press("More dates");
    await press("Cancel");
    await expect(
      report.getByRole("heading", { name: "Item sales", exact: true }),
    ).toBeVisible();
    await report.getByRole("button", { name: /Fish/ }).click();
    await press("Back to item sales");
    await expect(report.getByRole("button", { name: /Fish/ })).toBeVisible();
    await press("‹ All reports");
    await input.fill("");
    await press("Unpin Item sales");
    await expect(page.getByText("Pinned for this session")).toHaveCount(0);
    await press("Discounts and returns");
    const discounts = report.getByTestId("discount-report");
    await expect(discounts).toContainText("Discounted bills · 1 of 4 · 25%");
    await expect(
      discounts.getByText(/Average per discounted bill .*10.00/),
    ).toBeVisible();
    priorDiscounts = "missing";
    await press("Compare previous period");
    await expect(discounts).toContainText("Previous discounts unavailable");
    priorDiscounts = "lower";
    await press("Compare previous period");
    await expect(discounts).toContainText("5.00 more spent on discounts");
    await page.screenshot({
      path: test.info().outputPath("discount-comparison.png"),
    });
    priorDiscounts = "normal";
    await press("Back to reports");
    await press("Discounts and returns");
    await expect(discounts).not.toContainText("5.00 more spent");
    await press("Back to reports");
    await press("Pin Day-end report");
    await press("More dates");
    await press("This week");
    await expect(
      page.getByRole("button", { name: "Unpin Day-end report" }),
    ).toHaveCount(0);
    await press("Restaurant performance");
    await expect(
      report.getByText("Table performance", { exact: true }),
    ).toBeVisible();
    await press("‹ All reports");
    await press("More dates");
    await press("Today");
    await press("Day-end report");
    await expect(
      report.getByText("Day in progress.", { exact: false }),
    ).toBeVisible();
    await press("Back to reports");
  }
  await page.getByRole("tab", { name: "Inbox", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Approvals", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "More", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Account & server", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Language", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/implemented-insights-more.png" });
  if (pilot) {
    await page.getByRole("button", { name: "Offers", exact: true }).click();
    for (const [key, v] of [
      ["Selling price", "100"],
      ["Cost per unit", "70"],
      ["Discount %", "10"],
    ] as const)
      await page.getByLabel(key, { exact: true }).fill(v);
    await expect(page.getByText(/Sell 15 units/)).toBeVisible();
    const comparison = page.getByTestId("offer-comparison");
    await expect(comparison.getByText(/Profit falls by .*100/)).toBeVisible();
    await page.getByLabel("Expected units on offer").fill("15");
    await expect(comparison.getByText("Same gross profit")).toBeVisible();
    await page.getByRole("button", { name: "5%", exact: true }).click();
    await expect(
      comparison.getByText(/Profit increases by .*75/),
    ).toBeVisible();
    await expect(comparison.getByText(/Up to 10% off .*90/)).toBeVisible();
    await comparison
      .getByRole("button", { name: "Preview 10% discount" })
      .click();
    await expect(page.getByLabel("Discount %", { exact: true })).toHaveValue(
      "10",
    );
    await expect(comparison.getByText("Same gross profit")).toBeVisible();
    await comparison.screenshot({
      path: test.info().outputPath("offer-volume.png"),
    });
    await page.screenshot({ path: "test-results/offer-preview.png" });
    await page.getByLabel("Discount %", { exact: true }).fill("30");
    await expect(
      page.getByText("No positive gross profit remains."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Clear amounts" }).click();
    await expect(page.getByLabel("Selling price", { exact: true })).toHaveValue(
      "",
    );
    const offersButton = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await offersButton("Manage offers").click();
    await offersButton("New offer").click();
    await page.getByLabel("Offer code", { exact: true }).fill("tea15");
    await page.getByLabel("Discount (%)", { exact: true }).fill("105");
    await expect(offersButton("Save paused offer")).toBeDisabled();
    await page.getByLabel("Discount (%)", { exact: true }).fill("15");
    await offersButton("Save paused offer").click();
    await expect(
      page.getByText("TEA15 · Paused", { exact: true }),
    ).toBeVisible();
    await offersButton("Activate TEA15").click();
    await offersButton("Cancel").click();
    await expect(
      page.getByText("TEA15 · Paused", { exact: true }),
    ).toBeVisible();
    await offersButton("Activate TEA15").click();
    await offersButton("Confirm activation").click();
    await expect(
      page.getByText("TEA15 · Active", { exact: true }),
    ).toBeVisible();
  }
});
