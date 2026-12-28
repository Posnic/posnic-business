import assert from "node:assert/strict";
import test from "node:test";
import { appendMovements, movements } from "../src/domain/owner";
const issue = {
  id: "issued",
  before: 20,
  after: 14,
  delta: -6,
  at: "2026-12-12T12:00:00Z",
};
const receipt = {
  id: "received",
  before: 12,
  after: 20,
  delta: 8,
  at: "2026-12-11T12:00:00Z",
};
test("movement continuation keeps the first page and reports incomplete history", () => {
  const first = movements.parse({ movements: [issue], nextCursor: "older" });
  const merged = appendMovements(
    first,
    movements.parse({ movements: [receipt], truncated: true }),
  );
  assert.deepEqual(merged.movements, [issue, receipt]);
  assert.equal(merged.truncated, true);
  assert.equal(merged.nextCursor, undefined);
  assert.equal(first.movements.length, 1);
});
test("movement history refuses replayed rows, nonadvancing cursors and incorrect balances", () => {
  const first = { movements: [issue], nextCursor: "next" };
  assert.throws(() => appendMovements(first, { movements: [issue] }));
  assert.throws(() =>
    appendMovements(first, { movements: [receipt], nextCursor: "next" }),
  );
  assert.throws(() =>
    appendMovements(undefined, { movements: [], nextCursor: "next" }),
  );
  assert.throws(() =>
    movements.parse({ movements: [{ ...issue, after: 13 }] }),
  );
});
