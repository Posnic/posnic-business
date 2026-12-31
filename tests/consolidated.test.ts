import test from "node:test";
import assert from "node:assert/strict";
import { sampleContext } from "../src/data/sample";
import { branchRanges, consolidate } from "../src/domain/consolidated";
import { consolidatedSales } from "../src/services/consolidated";
const at = new Date("2026-01-01T04:00:00Z");
const figures = {
  billedSalesMinor: 100,
  refundsMinor: 30,
  salesAfterReturnsMinor: 70,
  bills: 1,
  delayed: false,
};
test("separate local dates, currencies and precisions never share a total", () => {
  for (const diff of [
    { currency: "EUR" },
    { currencyDigits: 3 },
    { timezone: "America/Los_Angeles" },
  ]) {
    const context = sampleContext("owner");
    Object.assign(context.branches[1]!, diff);
    const rows = branchRanges(context, "today", at);
    const groups = consolidate(rows.map((row) => ({ ...row, figures })));
    assert.deepEqual(
      groups.map((g) => g.total?.salesAfterReturnsMinor),
      [70, 70],
    );
  }
});
test("incomplete, duplicated and overflowing totals cannot look complete", () => {
  const rows = branchRanges(sampleContext("owner"), "today", at);
  rows[0]!.figures = figures;
  assert.equal(consolidate(rows)[0]?.total, null);
  assert.throws(() => consolidate([rows[0]!, rows[0]!]));
  rows[1]!.figures = { ...figures, billedSalesMinor: Number.MAX_SAFE_INTEGER };
  assert.equal(consolidate(rows)[0]?.total, null);
  rows[1]!.figures = {
    ...figures,
    billedSalesMinor: 0,
    salesAfterReturnsMinor: -30,
    delayed: true,
    bills: 0,
  };
  assert.deepEqual(consolidate(rows)[0]?.total, {
    ...figures,
    refundsMinor: 60,
    salesAfterReturnsMinor: 40,
    delayed: true,
  });
});
test("scope denial discards the whole request", async () => {
  const context = sampleContext("owner");
  const origin = "https://shop.example.org";
  const credential = {
    origin,
    token: "pb1_" + "t".repeat(43),
    expiresAt: "2099-01-01T00:00:00.000Z",
  };
  await assert.rejects(
    consolidatedSales(
      context,
      credential,
      "today",
      new AbortController().signal,
      async (url) =>
        String(url).includes("/discovery")
          ? Response.json({
              product: "posnic-business",
              apiVersion: 1,
              issuer: origin,
              authorization: "business-pkce-v1",
              audience: "posnic-business",
              reporting: "bounded-summary-v2",
            })
          : Response.json({}, { status: 403 }),
    ),
    { problem: "accessChanged" },
  );
});
