import test from "node:test";
import assert from "node:assert/strict";
import {
  discountStats,
  offerEstimate,
  serviceWindows,
  compareOffer,
  discountLimit,
} from "../src/domain/ownerReports";

test("service windows partition all branch-local invoice hours even if returned out of order", () => {
  const rows = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    bills: 1,
    billedSalesMinor: hour * 100,
  })).reverse();
  const periods = serviceWindows(rows);
  assert.deepEqual(
    periods.map((w) => w.bills),
    [6, 5, 4, 3, 6],
  );
  assert.equal(
    periods.reduce((sum, w) => sum + w.billed, 0),
    27600,
  );
  assert.equal(periods[2]!.billed, 5000);
  assert.equal(
    serviceWindows([]).every((w) => w.bills === 0),
    true,
  );
});
test("offer preview rounds the discount once and uses the branch precision", () => {
  assert.deepEqual(offerEstimate("100", "70", "10", 2), {
    profit: 2000,
    discounted: 9000,
    units: 15,
  });
  assert.deepEqual(offerEstimate("100", "70", "30", 0), {
    profit: 0,
    discounted: 70,
    units: null,
  });
  assert.deepEqual(offerEstimate("1,005", "0.500", "10", 3), {
    profit: 404,
    discounted: 904,
    units: 13,
  });
  assert.equal(offerEstimate("10", "11", "100", 2)?.units, null);
});
test("offer preview rejects missing, negative, excessive precision and unsafe values", () => {
  for (const value of [
    "",
    "0",
    "-2",
    "1,002",
    "1e4",
    "NaN",
    "9,3.4",
    "12345678912345",
  ])
    assert.equal(offerEstimate(value, "1", "10", 2), null);
  for (const value of ["0", "101", "20.5", "-1", ""])
    assert.equal(offerEstimate("100", "1", value, 2), null);
  assert.equal(offerEstimate("100", "0.1", "20", 0), null);
});

test("offer scenarios compare equal periods with per-unit rounding and no assumed demand", () => {
  assert.deepEqual(compareOffer("100", "70", "10", 2, "20", "30"), {
    normal: 60000,
    projected: 60000,
    change: 0,
    revenue: 270000,
    match: 30,
  });
  assert.deepEqual(compareOffer("100", "70", "30", 0, "10", "15"), {
    normal: 300,
    projected: 0,
    change: -300,
    revenue: 1050,
    match: null,
  });
  assert.equal(
    compareOffer("1,005", "0.500", "10", 3, "10", "13")?.change,
    202,
  );
  assert.equal(compareOffer("100", "110", "10", 2, "10", "0")?.match, null);
  for (const n of ["-1", "1.5", "1e4", "1000000", ""])
    assert.equal(compareOffer("100", "70", "10", 2, n, "12"), null);
  assert.equal(
    compareOffer("9999999999", "1", "20", 3, "999999", "999999"),
    null,
  );
});

test("discount limit keeps baseline profit after currency rounding and requires a real saving", () => {
  assert.equal(
    discountLimit("9999999999", "9000000000", 3, "1", "999999"),
    undefined,
  );
  assert.deepEqual(discountLimit("100", "70", 2, "10", "15"), {
    percent: 10,
    price: 9000,
  });
  assert.deepEqual(discountLimit("100", "70", 3, "10", "20"), {
    percent: 15,
    price: 85000,
  });
  assert.deepEqual(discountLimit("3", "1", 0, "1", "2"), {
    percent: 49,
    price: 2,
  });
  for (const [sell, cost, usual, units] of [
    ["1", "0", "1", "100"],
    ["100", "100", "1", "2"],
    ["100", "110", "1", "3"],
    ["100", "70", "10", "10"],
    ["100", "70", "10", "0"],
    ["100", "70", "0", "1"],
    ["100", "70", "1", "2.5"],
  ] as const)
    assert.equal(discountLimit(sell, cost, 0, usual, units), null);
});
test("discount limit agrees with the highest profitable rounded scenario", () => {
  for (const digits of [0, 2, 3])
    for (const price of ["2", "17", "157"])
      for (const expected of ["5", "10", "11", "20", "500"]) {
        const best = discountLimit(price, "1", digits, "10", expected);
        let found = 0;
        for (let n = 1; n <= 100; n++) {
          const row = compareOffer(
            price,
            "1",
            String(n),
            digits,
            "10",
            expected,
          )!;
          if (
            row.change >= 0 &&
            row.revenue < Number(price) * 10 ** digits * Number(expected)
          )
            found = n;
        }
        assert.equal(best?.percent ?? 0, found);
      }
});

test("discount spend counts invoices, rounds minor units once and keeps missing data distinct", () => {
  const read = (bills: number, n: number, amountMinor: number) =>
    discountStats({ bills, discounts: { bills: n, amountMinor } });
  assert.deepEqual(read(8, 2, 401), {
    bills: 8,
    discounted: 2,
    spend: 401,
    share: 0.25,
    average: 201,
  });
  assert.equal(read(2, 2, Number.MAX_SAFE_INTEGER)?.average, 4503599627370496);
  assert.equal(read(0, 0, 0)?.share, null);
  assert.equal(read(4, 0, 0)?.share, 0);
  assert.equal(read(4, 0, 0)?.average, null);
  assert.equal(read(4, 5, 100), null);
  assert.equal(read(4, 0, 10), null);
  assert.equal(read(4, 2, 0), null);
  assert.equal(discountStats({ bills: 4, discounts: null }), null);
});
