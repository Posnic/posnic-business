import test from "node:test";
import assert from "node:assert/strict";
import { validateInsightTranslations, insightText } from "../src/i18n/insights";
import { translator } from "../src/i18n";
import {
  appendCustomerItems,
  appendRankedItems,
  validateInsights,
} from "../src/domain/businessInsights";
import { type BusinessContext } from "../src/domain/contracts";
test("new reporting and security labels exist for all bundled languages", () => {
  assert.equal(validateInsightTranslations().length, 17);
  for (const locale of ["ta", "ar", "fr"]) {
    translator.setLocale(locale);
    assert.notEqual(insightText("Last week"), "Last week");
    assert.notEqual(insightText("Disable PIN"), "Disable PIN");
  }
  translator.setLocale("en");
});
test("report contract binds the requested scope and reconciles hourly and tender totals", () => {
  const context: BusinessContext = {
    accountId: "a",
    businessId: "b",
    businessName: "Shop",
    capabilities: ["overview.read", "tenders.read"],
    branches: [
      {
        id: "c",
        name: "Main",
        currency: "INR",
        currencyDigits: 2,
        timezone: "UTC",
      },
    ],
  };
  const range = { from: "2026-10-01", to: "2026-10-02" };
  const value = {
    schemaVersion: 1,
    businessId: "b",
    branchId: "c",
    ...range,
    currency: "INR",
    currencyDigits: 2,
    timezone: "UTC",
    billedSalesMinor: 100,
    refundsMinor: 0,
    salesAfterReturnsMinor: 100,
    bills: 1,
    checkedAt: new Date().toISOString(),
    complete: false,
    items: null,
    staff: null,
    hours: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      billedSalesMinor: hour === 12 ? 100 : 0,
      bills: hour === 12 ? 1 : 0,
    })),
    discounts: { amountMinor: 0, bills: 0 },
    returns: { amountMinor: 0, transactions: 0 },
    payments: {
      basis: "invoice-date",
      receivedMinor: 80,
      outstandingMinor: 20,
      methods: [{ name: "Cash", amountMinor: 80 }],
    },
    details: [],
  };
  assert.equal(validateInsights(value, context, "c", range).bills, 1);
  const itemReader: BusinessContext = {
    ...context,
    capabilities: [...context.capabilities, "items.read"],
  };
  const rankedRows = Array.from({ length: 21 }, (_, n) => ({
    itemId: String(n),
    name: "Product " + n,
    billedSalesMinor: n < 20 ? 5 : 0,
    refundsMinor: 0,
    salesAfterReturnsMinor: n < 20 ? 5 : 0,
    quantities: [{ unit: "box", soldMilli: 1000, returnedMilli: 0 }],
  }));
  const ranked = (
    start: number,
    rows = rankedRows.slice(start, start + 20),
  ) => ({
    ...value,
    items: {
      rankingOffset: start,
      itemCount: 21,
      bySales: rows,
      byQuantity: [{ unit: "box", itemCount: 21, items: rows }],
    },
  });
  const validatePage = (raw: unknown, start: number) =>
    validateInsights(raw, itemReader, "c", range, undefined, 0, start);
  const firstRank = validatePage(ranked(0), 0),
    lastRank = validatePage(ranked(20), 20);
  assert.equal(appendRankedItems(firstRank, lastRank).bySales.length, 21);
  assert.equal(
    appendRankedItems(firstRank, lastRank).byQuantity[0]?.items.length,
    21,
  );
  assert.throws(() => validatePage(ranked(20), 0));
  assert.throws(() => validatePage(ranked(20, []), 20));
  assert.throws(() =>
    validateInsights(ranked(0), context, "c", range, undefined, 0, 0),
  );
  assert.throws(() =>
    appendRankedItems(
      firstRank,
      validatePage(ranked(20, [rankedRows[0]!]), 20),
    ),
  );
  assert.throws(() =>
    appendRankedItems(firstRank, { ...lastRank, branchId: "other" }),
  );
  assert.throws(() =>
    appendRankedItems(
      firstRank,
      validatePage(
        ranked(20, [
          {
            ...rankedRows[20]!,
            billedSalesMinor: 1,
            salesAfterReturnsMinor: 1,
          },
        ]),
        20,
      ),
    ),
  );
  const table = {
    id: "8",
    name: "Table 8",
    bills: 1,
    billedSalesMinor: 100,
    refundsMinor: 0,
    salesAfterReturnsMinor: 100,
  };

  const manager: BusinessContext = {
    ...context,
    capabilities: ["overview.read", "items.read", "reporting.manage"],
  };
  const buyer = {
    ...table,
    id: "a".repeat(24),
    name: "Market",
    itemCount: 1,
    items: [
      {
        itemId: "tea",
        name: "Tea",
        billedSalesMinor: 100,
        refundsMinor: 0,
        salesAfterReturnsMinor: 100,
        quantities: [{ unit: "box", soldMilli: 1000, returnedMilli: 0 }],
      },
    ],
  };
  const customers = { customerCount: 1, rows: [buyer], walkIn: null };
  const customerReport = { ...value, payments: null, customers };
  assert.equal(
    validateInsights(customerReport, manager, "c", range, 0).customers?.rows[0]
      ?.items[0]?.name,
    "Tea",
  );
  assert.throws(() => validateInsights(customerReport, manager, "c", range));
  for (const permission of manager.capabilities)
    assert.throws(() =>
      validateInsights(
        customerReport,
        {
          ...manager,
          capabilities: manager.capabilities.filter((p) => p !== permission),
        },
        "c",
        range,
        0,
      ),
    );
  for (const bad of [
    { ...customers, rows: [{ ...buyer, bills: 2 }] },
    { ...customers, rows: [{ ...buyer, phone: "unexpected" }] },
    {
      ...customers,
      rows: [{ ...buyer, items: [{ ...buyer.items[0], refundsMinor: 10 }] }],
    },
    { ...customers, rows: [buyer, buyer], customerCount: 2 },
    { ...customers, walkIn: buyer },
    { ...customers, customerCount: 21 },
  ])
    assert.throws(() =>
      validateInsights(
        { ...customerReport, customers: bad },
        manager,
        "c",
        range,
        0,
      ),
    );
  assert.equal(
    validateInsights(
      { ...customerReport, customers: { ...customers, customerCount: 21 } },
      manager,
      "c",
      range,
      20,
    ).customers?.rows.length,
    1,
  );
  assert.throws(() =>
    validateInsights(customerReport, manager, "c", range, -20),
  );
  const extra = Array.from({ length: 20 }, (_, i) => ({
    ...buyer.items[0]!,
    itemId: String(i),
    billedSalesMinor: 0,
    salesAfterReturnsMinor: 0,
  }));
  const initial = {
    ...buyer,
    itemCount: 21,
    items: [...buyer.items, ...extra.slice(0, 19)],
  };
  const first = { ...customers, rows: [initial] };
  const tail = { ...buyer, itemCount: 21, items: extra.slice(19) };
  const page = { ...customers, itemOffset: 20, rows: [tail] };
  const next = { ...customerReport, customers: page };
  const checked = validateInsights(next, manager, "c", range, 0, 20).customers!;
  assert.throws(() => validateInsights(next, manager, "c", range, 0));
  assert.throws(() =>
    validateInsights(customerReport, manager, "c", range, 0, 20),
  );
  assert.equal(
    appendCustomerItems(first, checked, buyer.id).rows[0]!.items.length,
    21,
  );
  assert.equal(first.rows[0]!.items.length, 20);
  for (const wrong of [
    { ...tail, id: "b".repeat(24) },
    { ...tail, bills: 99 },
    { ...tail, items: extra.slice(0, 1) },
    {
      ...tail,
      items: [
        { ...extra[19]!, billedSalesMinor: 1, salesAfterReturnsMinor: 1 },
      ],
    },
  ])
    assert.throws(() =>
      appendCustomerItems(first, { ...page, rows: [wrong] }, buyer.id),
    );
  const walk = "walk-in";
  assert.equal(
    appendCustomerItems(
      { ...first, walkIn: { ...initial, id: walk } },
      { ...page, walkIn: { ...tail, id: walk } },
      walk,
    ).walkIn?.items.length,
    21,
  );
  const restaurant = {
    basis: "recorded-bill-table",
    tableCount: 1,
    bySales: [table],
    byBills: [table],
    withoutTable: null,
  };
  assert.equal(
    validateInsights({ ...value, restaurant }, context, "c", range).restaurant
      ?.tableCount,
    1,
  );
  assert.throws(() =>
    validateInsights(
      {
        ...value,
        restaurant: { ...restaurant, bySales: [{ ...table, bills: 2 }] },
      },
      context,
      "c",
      range,
    ),
  );
  assert.throws(() =>
    validateInsights(
      {
        ...value,
        restaurant: { ...restaurant, tableCount: 2, bySales: [table, table] },
      },
      context,
      "c",
      range,
    ),
  );
  assert.throws(() =>
    validateInsights({ ...value, branchId: "other" }, context, "c", range),
  );
  assert.throws(() =>
    validateInsights({ ...value, to: "2026-10-03" }, context, "c", range),
  );
  assert.throws(() =>
    validateInsights(
      { ...value, payments: { ...value.payments, receivedMinor: 70 } },
      context,
      "c",
      range,
    ),
  );
  assert.throws(() =>
    validateInsights({ ...value, staff: [] }, context, "c", range),
  );
});
