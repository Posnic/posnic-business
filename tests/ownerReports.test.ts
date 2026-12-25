import test from "node:test";
import assert from "node:assert/strict";
import {
  offerEstimate,
  serviceWindows,
  compareOffer,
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
