import test from "node:test";
import assert from "node:assert/strict";
import { validateReceipts } from "../src/domain/receipts";
import { type BusinessContext } from "../src/domain/contracts";
const context: BusinessContext = {
  businessId: "b",
  accountId: "a",
  businessName: "Shop",
  branches: [
    {
      id: "c",
      name: "South",
      currency: "GBP",
      currencyDigits: 2,
      timezone: "Europe/London",
    },
  ],
  capabilities: ["overview.read", "reporting.manage"],
};
const range = { from: "2026-07-10", to: "2026-07-10" };
const common = {
  schemaVersion: 1,
  businessId: "b",
  branchId: "c",
  timezone: "Europe/London",
  currency: "GBP",
  currencyDigits: 2,
  ...range,
  checkedAt: new Date().toISOString(),
};
const bill = {
  id: "b".repeat(24),
  number: "57",
  date: "2026-07-09T23:10:00.000Z",
  billedSalesMinor: 4000,
  refundsMinor: 1000,
};
test("history uses branch-local issue day, freshness, unique ordered ids and permission scope", () => {
  const page = {
    ...common,
    rows: [bill, { ...bill, id: "a".repeat(24) }],
    nextCursor: null,
  };
  const check = (value: unknown) =>
    validateReceipts(value, context, "c", range);
  check(page);
  for (const change of [
    { rows: [bill, bill] },
    { rows: [...page.rows].reverse() },
    { rows: [{ ...bill, date: "2026-07-09T22:59:00.000Z" }] },
    { branchId: "d" },
    { currency: "USD" },
    { checkedAt: "2020-01-01T00:00:00.000Z" },
    { nextCursor: "bad" },
  ])
    assert.throws(() => check({ ...page, ...change }));
  assert.throws(() =>
    validateReceipts(
      page,
      { ...context, capabilities: ["overview.read"] },
      "c",
      range,
    ),
  );
});
test("a receipt must reconcile and cannot include unauthorized items or payments", () => {
  const value = {
    ...common,
    receipt: bill,
    salesAfterReturnsMinor: 3000,
    returns: { amountMinor: 1000, transactions: 1 },
    discounts: null,
    items: null,
    payments: null,
  };
  const check = (data: unknown) =>
    validateReceipts(data, context, "c", range, bill.id);
  check(value);
  const facts = { customer: "Example", staff: "Sample", lines: null };
  const allowed: BusinessContext = {
    ...context,
    capabilities: [...context.capabilities, "items.read"],
  };
  const verify = (fields: unknown, ctx = allowed, optIn = true) =>
    validateReceipts(
      { ...value, facts: fields },
      ctx,
      "c",
      range,
      bill.id,
      false,
      optIn,
    );
  verify(facts);
  assert.throws(() => verify(facts, context));
  assert.throws(() => verify(facts, allowed, false));
  assert.throws(() =>
    verify({ ...facts, customer: "contact@example.invalid" }),
  );
  assert.throws(() => verify({ ...facts, email: "private" }));
  assert.throws(() =>
    verify({
      ...facts,
      lines: [
        {
          name: "Tea",
          quantity: "1",
          unit: "box",
          unitPriceMinor: 500,
          taxMinor: 0,
        },
      ],
    }),
  );
  for (const change of [
    { receipt: { ...bill, id: "a".repeat(24) } },
    { salesAfterReturnsMinor: 4000 },
    {
      payments: {
        basis: "invoice-date",
        receivedMinor: 4000,
        outstandingMinor: 0,
        methods: [{ name: "Card", amountMinor: 4000 }],
      },
    },
    {
      items: [
        {
          itemId: "tea",
          name: "Tea",
          billedSalesMinor: 4000,
          refundsMinor: 1000,
          salesAfterReturnsMinor: 3000,
          quantities: [],
        },
      ],
    },
  ])
    assert.throws(() => check({ ...value, ...change }));
});

test("orders are scoped independently from issued receipts and tender and item permissions", () => {
  const order = {
    id: bill.id,
    date: bill.date,
    number: "W1",
    orderTotalMinor: 4000,
    online: {
      state: "pending",
      payment: null,
      channel: "online",
      fulfilment: "pickup",
    },
  };
  const data = { ...common, order, lines: null };
  const check = (input: unknown) =>
    validateReceipts(input, context, "c", range, bill.id, true);
  check(data);
  for (const invalid of [
    { lines: [{ name: "Tea", quantity: 1, unit: "box" }] },
    { order: { ...order, online: { ...order.online, payment: "paid" } } },
    { order: { ...order, id: "a".repeat(24) } },
    { order: { ...order, token_id: "private" } },
    { branchId: "other" },
  ])
    assert.throws(() => check({ ...data, ...invalid }));
  assert.throws(() =>
    validateReceipts(
      { ...common, rows: [bill], nextCursor: null },
      context,
      "c",
      range,
      undefined,
      true,
    ),
  );
  assert.throws(() => validateReceipts(data, context, "c", range, bill.id));
});

test("order approval requires negotiated review of an unpaid pending online ticket", () => {
  const owner: BusinessContext = {
    ...context,
    capabilities: [...context.capabilities, "items.read", "tenders.read"],
  };
  const online = {
    state: "pending",
    payment: "unpaid",
    channel: "online",
    fulfilment: "delivery",
  };
  const order = {
    id: bill.id,
    date: bill.date,
    number: "Q7",
    orderTotalMinor: 4000,
    online,
  };
  const data = {
    ...common,
    order,
    lines: [{ name: "Tea", quantity: 2, unit: "box" }],
    decision: { revision: "a".repeat(64) },
  };
  const check = (input: unknown, opt = true) =>
    validateReceipts(input, owner, "c", range, bill.id, true, false, opt);
  check(data);
  assert.throws(() => check(data, false));
  for (const change of [
    { state: "accepted" },
    { payment: "paid" },
    { channel: "marketplace" },
  ])
    assert.throws(() =>
      check({ ...data, order: { ...order, online: { ...online, ...change } } }),
    );
  assert.throws(() => check({ ...data, lines: [] }));
  assert.throws(() => check({ ...data, decision: { revision: "short" } }));
});
