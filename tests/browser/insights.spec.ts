import { test, expect } from "@playwright/test";
test("connected insights preserve dates across drilldowns and retain Inbox and More", async ({
  page,
  context,
}) => {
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
  let denial = 0;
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
        insightReporting: "bounded-insights-v1",
        ...(customerEnabled && url.searchParams.has("customers")
          ? { customerReporting: "customer-sales-v1" }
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
    else if (path.endsWith("/context")) result = account;
    else if (path.endsWith("/insights")) {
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
                rows: [
                  {
                    id: "a".repeat(24),
                    name: "River Market",
                    bills: 3,
                    billedSalesMinor: billed - 5000,
                    refundsMinor: 0,
                    salesAfterReturnsMinor: billed - 5000,
                    itemCount: 1,
                    items: [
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
                  items: [
                    {
                      itemId: "fish",
                      name: "Fish",
                      billedSalesMinor: 5000,
                      refundsMinor: 0,
                      salesAfterReturnsMinor: 5000,
                      quantities: [
                        { unit: "plate", soldMilli: 1000, returnedMilli: 0 },
                      ],
                    },
                  ],
                },
              },
            }
          : {}),
        restaurant:
          from === to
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
        discounts: { amountMinor: 1000, bills: 1 },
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
  await page.getByRole("button", { name: "Connect your own server" }).click();
  await page
    .getByRole("textbox", { name: "HTTPS server address" })
    .fill(origin);
  const popup = context.waitForEvent("page");
  await page
    .getByRole("button", { name: "Sign in securely", exact: true })
    .click();
  await popup;
  await expect(page.getByRole("heading", { name: "Insight Test" })).toBeVisible(
    { timeout: 15000 },
  );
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
  await report.getByRole("button", { name: "Today", exact: true }).click();
  await expect(
    report.getByRole("button", { name: /Fish.*500.*4 plate/ }),
  ).toBeVisible();
  await expect(
    report.getByRole("button", { name: "kg", exact: true }),
  ).toHaveCount(0);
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
      .getByRole("button", { name: "Yesterday", exact: true })
      .click();
    await expect(report.getByRole("alert")).toContainText(
      "Customer sales are unavailable",
    );
    await expect(report.getByText(/River Market/)).toHaveCount(0);
    expect(customerRequests).toHaveLength(7);
    await report.getByRole("button", { name: "Back to sales" }).click();
    await expect(report.getByRole("button", { name: /Fish/ })).toBeVisible();
  } else await expect(customers).toHaveCount(0);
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
});
