import test from "node:test";
import assert from "node:assert/strict";
import {
  groups,
  itemLeaders,
  score,
  preceding,
  transferReview,
  type Reading,
  type Balance,
} from "../src/domain/branchReports";
import type { Summary } from "../src/domain/owner";
import fixture from "./owner-v1.json";
const summary = structuredClone(fixture) as Summary;
function row(i: number, net: number): Reading {
  const b = summary.rows[i]!;
  return {
    branch: { id: b.branchId, name: b.name },
    report: {
      branchId: b.branchId,
      timezone: b.zone,
      currency: b.currency,
      currencyDigits: b.precision,
      from: "2024-03-01",
      to: "2024-03-01",
      salesAfterReturnsMinor: net,
      bills: 2,
      items: {
        bySales: [{ name: "Tea", itemId: "sku", salesAfterReturnsMinor: net }],
      },
    },
  } as Reading;
}
test("separate books and unmatched currency, date or timezone never combine", () => {
  const a = row(0, 7000),
    b = row(1, 4000),
    c = row(2, 3000);
  assert.deepEqual(groups([b, a, c], summary, "Net sales"), [[a, b], [c]]);
  assert.equal(groups([b, a, c], undefined, "Net sales").length, 3);
  for (const field of ["currency", "timezone", "to"] as const) {
    const other = row(1, 500);
    other.report[field] = "different";
    assert.equal(groups([a, other], summary, "Net sales").length, 2);
  }
  assert.equal(itemLeaders([a, b])[0]?.net, 11000);
  b.report.items!.bySales[0]!.itemId = "different";
  assert.equal(itemLeaders([a, b]).length, 2);
});
test("growth and average use meaningful denominators and equal calendar windows", () => {
  const r = row(0, 80);
  r.prior = row(0, 100).report;
  assert.equal(score(r, "Growth"), -20);
  assert.equal(score(r, "Average bill"), 40);
  r.report.bills = 0;
  r.prior.salesAfterReturnsMinor = 0;
  assert.equal(score(r, "Growth"), null);
  assert.equal(score(r, "Average bill"), null);
  assert.deepEqual(preceding({ from: "2024-03-01", to: "2024-03-07" }), {
    from: "2024-02-23",
    to: "2024-02-29",
  });
});
test("transfer review needs permission, fresh unambiguous same-company SKU, unit, variant and no incoming", () => {
  const data = structuredClone(summary);
  for (const r of data.rows) r.actions = ["stock", "transfers", "request"];
  const now = Date.now(),
    base = {
      sku: "tea",
      unit: "pack",
      observedAt: new Date(now).toISOString(),
      incoming: 0,
      threshold: 5,
      name: "Tea",
      itemId: "sku",
    };
  const dest: Balance = {
    ...base,
    branch: row(0, 1).branch,
    onHand: 3,
    low: true,
  };
  const src: Balance = {
    ...base,
    branch: row(1, 1).branch,
    onHand: 10,
    low: false,
  };
  const run = (s = src, d = dest) => transferReview(data, [s, d], d, now);
  assert.deepEqual(run(), [src]);
  for (const edit of [
    { branch: row(2, 1).branch },
    { observedAt: null },
    { observedAt: new Date(now - 900001).toISOString() },
    { unit: "kg" },
    { sku: "zzz" },
    { variantId: "v" },
    { onHand: 5 },
  ])
    assert.deepEqual(run({ ...src, ...edit }), []);
  for (const incoming of [null, -1, 2])
    assert.deepEqual(run(src, { ...dest, incoming }), []);
  assert.deepEqual(run({ ...src, threshold: -1 }), []);
  assert.deepEqual(transferReview(data, [src, src, dest], dest, now), []);
  data.rows[0]!.actions = ["stock"];
  assert.deepEqual(run(), []);
});
