import test from "node:test";
import assert from "node:assert/strict";
import {
  matchesCommand,
  offerCommand,
  offerResponses,
  offerTerms,
} from "../src/domain/offers";
import {
  createReportingClient,
  ConnectionError,
} from "../src/services/businessConnection";
import { sampleContext } from "../src/data/sample";

const offer = {
  id: "9".repeat(24),
  code: "TEA15",
  type: "percent" as const,
  amount: 1500,
  minimum: 1000,
  cap: 400,
  active: false,
  used: 0,
  revision: "a".repeat(64),
};
const scope = {
  schemaVersion: 1,
  businessId: "b",
  branchId: "s",
  currency: "INR",
};
test("offer terms keep decimal precision and require positive, bounded discounts", () => {
  assert.deepEqual(offerTerms("percent", "15,25", "10", "4"), {
    type: "percent",
    amount: 1525,
    minimum: 1000,
    cap: 400,
  });
  assert.deepEqual(offerTerms("fixed", "1.25", "", "4"), {
    type: "fixed",
    amount: 125,
    minimum: 0,
    cap: 0,
  });
  for (const value of ["0", "-1", "100.01", "1.234", "1e3", "  "])
    assert.equal(offerTerms("percent", value, "", ""), null);
  assert.equal(
    offerCommand.safeParse({
      action: "activate",
      id: offer.id,
      revision: offer.revision,
      code: "wrong",
    }).success,
    false,
  );
});
test("offer pages enforce scope, currency, strict fields and descending pagination", () => {
  const schema = offerResponses("b", "s", "INR"),
    page = { ...scope, rows: [offer], nextCursor: null };
  schema.page.parse(page);
  for (const invalid of [
    { branchId: "foreign" },
    { currency: "USD" },
    { businessId: "other" },
    { nextCursor: offer.id },
    { rows: [offer, offer] },
    { rows: [{ ...offer, customer_id: "private" }] },
  ])
    assert.equal(schema.page.safeParse({ ...page, ...invalid }).success, false);
  const action = {
    action: "activate" as const,
    id: offer.id,
    revision: offer.revision,
  };
  assert.equal(matchesCommand({ ...offer, active: true }, action), false);
  assert.equal(
    matchesCommand(
      { ...offer, active: true, revision: "b".repeat(64) },
      action,
    ),
    true,
  );
});
test("offer writes require discovery and exact scope, with no retry on conflict", async () => {
  const origin = "https://shop.example.com",
    context = sampleContext("manager");
  context.capabilities.push("reporting.manage");
  const branch = context.branches[0]!;
  branch.currencyDigits = 2;
  let enabled = false,
    writes = 0;
  const api = createReportingClient(origin, "pb1_" + "a".repeat(43), {
    fetcher: async (url, options) => {
      if (String(url).includes("/discovery")) {
        assert.equal(new Headers(options?.headers).has("authorization"), false);
        return Response.json({
          product: "posnic-business",
          issuer: origin,
          apiVersion: 1,
          audience: "posnic-business",
          reporting: "bounded-summary-v2",
          authorization: "business-pkce-v1",
          ...(enabled ? { offers: "branch-offers-v1" } : {}),
        });
      }
      assert.equal(url, origin + "/api/business/v1/offers");
      assert.equal(options?.method, "POST");
      assert.equal(options?.credentials, "omit");
      assert.equal(options?.redirect, "error");
      assert.equal(JSON.parse(String(options?.body)).branchId, branch.id);
      writes++;
      return Response.json(
        { error: { code: "offer_changed" } },
        { status: 409 },
      );
    },
  });
  const save = (id: string) =>
    api.saveOffer(context, id, {
      action: "activate",
      id: offer.id,
      revision: offer.revision,
    });
  const problem = (name: string) => (e: unknown) =>
    e instanceof ConnectionError && e.problem === name;
  await assert.rejects(save(branch.id), problem("unsupported"));
  enabled = true;
  await assert.rejects(save("foreign"), problem("accessChanged"));
  await assert.rejects(save(branch.id), problem("conflict"));
  assert.equal(writes, 1);
});
