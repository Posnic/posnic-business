import test from "node:test";
import assert from "node:assert/strict";
import {
  hasMore,
  nextBills,
  type Feed,
  type Bill,
} from "../src/domain/combinedSales";
function feed(...names: string[]): Feed {
  return {
    entries: [],
    streams: names.map((id) => ({
      branch: {
        id,
        name: id,
        currency: id === "south" ? "USD" : "GBP",
        timezone: "UTC",
        currencyDigits: 2,
      },
      range: null,
      buffer: [],
    })),
  };
}
function bill(n: number): Bill {
  return {
    number: String(n),
    id: n.toString(16).padStart(24, "0"),
    date: new Date(n * 1000).toISOString(),
    billedSalesMinor: 400,
    refundsMinor: 20,
  };
}
const signal = new AbortController().signal;
test("branch continuation is fetched before surfacing older bills elsewhere", async () => {
  const first = await nextBills(
    feed("north", "south"),
    async (s) =>
      s.branch.id === "north"
        ? {
            rows: Array.from({ length: 20 }, (_, i) => bill(100 - i)),
            nextCursor: "next",
          }
        : { rows: [bill(8), bill(3)], nextCursor: null },
    signal,
  );
  assert.equal(first.entries.length, 20);
  assert.ok(hasMore(first));
  const second = await nextBills(
    first,
    async (s) => {
      assert.equal(s.branch.id, "north");
      assert.equal(s.cursor, "next");
      return { rows: [bill(79), bill(6)], nextCursor: null };
    },
    signal,
  );
  assert.deepEqual(
    second.entries.slice(-4).map((e) => e.bill.number),
    ["79", "8", "6", "3"],
  );
  assert.equal(hasMore(second), false);
  assert.equal(first.streams[1]!.buffer.length, 2);
  await assert.rejects(
    nextBills(
      first,
      async () => ({ rows: [bill(100)], nextCursor: null }),
      signal,
    ),
  );
  await assert.rejects(nextBills(first, async () => null, signal));
  await assert.rejects(
    nextBills(
      first,
      async () => ({ rows: [bill(50)], nextCursor: "next" }),
      signal,
    ),
  );
});
test("identical branch-local receipt IDs retain currency, ties and access gaps", async () => {
  const f = await nextBills(
    feed("north", "south", "offline"),
    async (s) =>
      s.branch.id === "offline" ? null : { rows: [bill(4)], nextCursor: null },
    signal,
  );
  assert.deepEqual(
    f.entries.map((e) => e.branch.currency),
    ["GBP", "USD"],
  );
  assert.equal(f.streams[2]?.missing, true);
  assert.equal(hasMore(f), false);
});
test("scope cancellation discards late pages and stops queued reads", async () => {
  const c = new AbortController();
  let calls = 0;
  await assert.rejects(
    nextBills(
      feed("1", "2", "3", "4"),
      async () => {
        calls++;
        c.abort();
        return { rows: [bill(1)], nextCursor: null };
      },
      c.signal,
    ),
  );
  assert.equal(calls, 1);
});
test("discovery is bounded and a revoked branch fails the whole read", async () => {
  let active = 0,
    peak = 0;
  const all = feed("1", "2", "3", "4", "5");
  await nextBills(
    all,
    async () => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return { rows: [], nextCursor: null };
    },
    signal,
  );
  assert.equal(peak, 3);
  await assert.rejects(
    nextBills(
      all,
      async () => {
        throw Error("accessChanged");
      },
      signal,
    ),
    /accessChanged/,
  );
  assert.equal(all.entries.length, 0);
});
