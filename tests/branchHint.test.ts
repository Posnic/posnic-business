import test from "node:test";
import assert from "node:assert/strict";
import { branchHint, restoredBranch } from "../src/domain/branchHint";
import type { BusinessContext } from "../src/domain/contracts";
const session = { origin: "https://example.invalid", token: "synthetic" };
const context = {
  accountId: "owner",
  businessId: "shop",
  capabilities: ["overview.read", "stock.read"],
  branches: [{ id: "north" }, { id: "south" }],
} as BusinessContext;
test("unlock restores only a granted location in the same account and session", () => {
  const hint = branchHint(session, context, "south");
  assert.match(hint!, /^[a-f0-9]{64}$/);
  assert.equal(
    restoredBranch(
      session,
      {
        ...context,
        branches: [...context.branches].reverse(),
        capabilities: [...context.capabilities].reverse(),
      },
      hint,
    ),
    "south",
  );
  for (const change of [
    { origin: "https://other.invalid" },
    { token: "rotated" },
  ])
    assert.equal(
      restoredBranch({ ...session, ...change }, context, hint),
      null,
    );
  for (const fresh of [
    { ...context, accountId: "other" },
    { ...context, businessId: "other" },
    { ...context, branches: context.branches.slice(0, 1) },
    { ...context, capabilities: context.capabilities.slice(0, 1) },
  ])
    assert.equal(restoredBranch(session, fresh, hint), null);
});
test("all branches and unknown identifiers create no selection", () => {
  assert.equal(branchHint(session, context, null), null);
  assert.equal(branchHint(session, context, "outside"), null);
  assert.equal(restoredBranch(session, context, null), null);
});
