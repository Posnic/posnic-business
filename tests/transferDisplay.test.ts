import { locationLabels } from "../src/domain/locationLabels";
import assert from "node:assert/strict";
import test from "node:test";
import {
  transferChange,
  transferEvent,
  transferStatus,
} from "../src/domain/transferDisplay";

test("partial status spans lines and respects server decisions", () => {
  const line = {
    sku: "BOX",
    quantity: 2,
    unit: "ea",
    sourceItem: "a",
    destinationItem: "b",
    variantId: null,
    received: 0,
    damaged: 0,
  };
  const lines = [
    { ...line, damaged: 2 },
    { ...line, sku: "BAG" },
  ];
  assert.equal(
    transferStatus({ status: "transit", lines }),
    "Partially received",
  );
  assert.equal(transferStatus({ status: "held", lines }), "On hold");
  assert.equal(transferStatus({ status: "disputed", lines }), "Needs review");
  assert.equal(transferStatus({ status: "written_off", lines }), "Written off");
});
test("activity preserves real zeroes and omits unavailable fields", () => {
  assert.equal(transferChange({ sku: "BOX" }), "BOX");
  assert.equal(
    transferChange({ sku: "BOX", before: 0, after: 2 }),
    "BOX · 0 → 2",
  );
  assert.equal(transferChange({ sku: "BOX", damaged: 1 }), "BOX · damaged 1");
  assert.equal(
    transferChange({ sku: "BOX", writtenOff: 1 }),
    "BOX · written off 1",
  );
  assert.equal(transferEvent("receive"), "Receipt recorded");
  assert.equal(transferEvent("constructor"), "constructor");
});

test("unique branches stay compact while ambiguous branch names retain references", () => {
  const labels = locationLabels(
    [
      { name: "North", id: "one" },
      { name: " north ", id: "two" },
      { name: "South", id: "three" },
      { name: "All branches", id: "four" },
    ],
    "All branches",
  );
  assert.equal(labels.get("one"), "North · one");
  assert.equal(labels.get("three"), "South");
  assert.equal(labels.get("four"), "All branches · four");
});
