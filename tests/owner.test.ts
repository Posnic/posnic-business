import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fixture from "./owner-v1.json";
import { type BusinessContext } from "../src/domain/contracts";
import {
  validateSummary,
  totals,
  operation,
  transfer,
  permits,
  shortRef,
  endpoints,
  movements,
} from "../src/domain/owner";
import { ownerClient } from "../src/services/owner";
import { ConnectionError } from "../src/services/businessConnection";
const context: BusinessContext = {
  businessId: "qa",
  businessName: "QA",
  accountId: "owner",
  capabilities: ["overview.read", "tenders.read", "stock.read"],
  branches: fixture.rows.map((r) => ({
    id: r.branchId,
    name: r.name,
    timezone: r.zone,
    currency: r.currency,
    currencyDigits: r.precision,
  })),
};
const data = validateSummary(fixture, context);
test("shared day balances and separated access", () => {
  assert.equal(totals(data.rows)[0]?.net, 14000);
  assert.deepEqual(
    totals(data.rows.map((r, i) => (i ? r : { ...r, currency: "EUR" }))).map(
      (group) => group.count,
    ),
    [1, 2],
  );
  assert.equal(
    totals(data.rows.filter((r) => r.companyId === "A"))[0]?.net,
    11000,
  );
  assert.equal(data.rows[0]?.cashVarianceMinor, -300);
  assert.equal(
    validateSummary(fixture, { ...context, capabilities: ["overview.read"] })
      .rows[0]?.cashVarianceMinor,
    undefined,
  );
  assert.throws(() =>
    validateSummary(fixture, {
      ...context,
      branches: context.branches.slice(1),
    }),
  );
  assert.throws(() => validateSummary({ ...fixture, version: 2 }, context));
  assert.throws(() =>
    validateSummary(
      { ...fixture, rows: [...fixture.rows, fixture.rows[0]] },
      context,
    ),
  );
  assert.equal(
    totals(data.rows.map((r, i) => (i ? r : { ...r, currency: "EUR" }))).length,
    2,
  );
  for (const coverage of ["missing", "stale", "partial"] as const)
    assert.equal(
      totals(data.rows.map((r, i) => (i ? r : { ...r, coverage })))[0]?.net,
      null,
    );
  assert.throws(() => endpoints(data, "north", "central"));
  assert.throws(() => endpoints(data, "north", "north"));
  assert.equal(permits(data, "north", "south", "receive"), false);
});
const detail = transfer.parse({
  id: "shipment",
  version: 3,
  from: "north",
  to: "south",
  status: "transit",
  actions: ["receive"],
  timeline: [],
  lines: [
    {
      sku: "X",
      unit: "each",
      variantId: null,
      sourceItem: "a",
      destinationItem: "b",
      quantity: 6,
      received: 0,
      damaged: 0,
    },
  ],
});
test("counted units, quarantine, over-receipt and forbidden actions", () => {
  const op = randomUUID();
  assert.deepEqual(
    operation(detail, "receive", op, { X: { quantity: 4, damaged: 1 } }),
    {
      operationId: op,
      version: 3,
      lines: [{ sku: "X", quantity: 4, damaged: 1 }],
    },
  );
  for (const quantity of [-1, 0, 0.5, 7])
    assert.throws(() =>
      operation(detail, "receive", op, { X: { quantity, damaged: 0 } }),
    );
  assert.throws(() => operation(detail, "dispatch", op, {}));
  assert.throws(() =>
    movements.parse({
      movements: [
        {
          id: "1",
          before: 3,
          after: 9,
          delta: 4,
          at: new Date().toISOString(),
          reference: "x",
        },
      ],
    }),
  );
});
const credential = {
  origin: "https://qa.example.org",
  token: "pb1_" + "q".repeat(43),
  expiresAt: "2099-01-01T00:00:00.000Z",
};
test("lost response checks operation once without posting again", async () => {
  const now = Date.now(),
    at = (d: number) => new Date(now + d).toISOString();
  const current = validateSummary(
    {
      ...fixture,
      rows: fixture.rows.map((r) => ({
        ...r,
        observedAt: at(-1000),
        start: at(-10000),
        end: at(10000),
        actions: ["stock", "summary", "transfers", "receive"],
      })),
    },
    context,
  );
  const calls: string[] = [],
    op = randomUUID();
  const api = ownerClient(credential, context, {
    fetcher: async (url, opts) => {
      calls.push(String(url).split("/owner/v1")[1]!);
      if (opts?.method === "POST") {
        assert.equal(JSON.parse(opts.body as string).operationId, op);
        throw Error("lost");
      }
      return Response.json({
        ...detail,
        version: 4,
        lines: [{ ...detail.lines[0], received: 4 }],
      });
    },
  });
  await assert.rejects(
    api.act(current, detail, "receive", op, { X: { quantity: 4, damaged: 0 } }),
    ConnectionError,
  );
  const actual = await api.lookup(current, op);
  assert.equal(actual.lines[0]?.received, 4);
  assert.throws(() =>
    operation(actual, "receive", randomUUID(), {
      X: { quantity: 3, damaged: 0 },
    }),
  );
  current.rows[1]!.actions = ["summary", "stock", "transfers"];
  await assert.rejects(
    api.act(current, actual, "receive", randomUUID(), {
      X: { quantity: 2, damaged: 0 },
    }),
  );
  assert.deepEqual(calls, ["/transfers/shipment/receive", "/operations/" + op]);
});
test("no owner route without opt-in and no website bearer", async () => {
  let calls = 0;
  for (const origin of [credential.origin, "https://www.posnic.com"]) {
    const api = ownerClient({ ...credential, origin }, context, {
      fetcher: async (url, opts) => {
        calls++;
        assert.equal(
          String(url),
          credential.origin + "/api/business/v1/discovery?owner=1",
        );
        assert.equal(new Headers(opts?.headers).has("Authorization"), false);
        return Response.json({
          product: "posnic-business",
          apiVersion: 1,
          issuer: origin,
          authorization: "business-pkce-v1",
          audience: "posnic-business",
          reporting: "bounded-summary-v2",
        });
      },
    });
    await assert.rejects(api.summary(), ConnectionError);
  }
  assert.equal(calls, 1);
});

test("tenant partial coverage, closing variance and item movement encodings", () => {
  const rows = fixture.rows.map((r) => ({
    ...r,
    coverage: "partial",
    actions: [
      "summary",
      "cash",
      "report",
      "export",
      "stock",
      "cost",
      "transfers",
      "hold",
      "writeoff",
    ],
    closes: [
      {
        id: "close",
        name: "Test",
        at: r.observedAt,
        expected: 12000,
        counted: 11700,
        variance: -300,
      },
    ],
    lowStock: null,
  }));
  const parsed = validateSummary({ ...fixture, rows }, context);
  assert.equal(totals(parsed.rows)[0]?.net, null);
  assert.equal(totals(parsed.rows)[0]?.provisional, 14000);
  assert.equal(
    totals(parsed.rows.filter((r) => r.companyId === "A"))[0]?.provisional,
    11000,
  );
  assert.equal(
    validateSummary(
      { ...fixture, rows },
      { ...context, capabilities: ["overview.read"] },
    ).rows[0]?.closes,
    undefined,
  );
  assert.equal(
    movements.parse({
      movements: [
        {
          id: "row",
          at: rows[0]!.observedAt,
          before: "3",
          after: "7",
          delta: "4",
        },
      ],
    }).movements[0]?.after,
    7,
  );
  const issue = transfer.parse({
    ...detail,
    status: "disputed",
    actions: ["writeoff"],
    lines: [{ ...detail.lines[0], damaged: 2, received: 4, inTransit: 0 }],
  });
  assert.throws(() => operation(issue, "writeoff", randomUUID(), {}));
  assert.throws(() =>
    operation({ ...issue, actions: ["receive"] }, "receive", randomUUID(), {
      X: { quantity: 1, damaged: 0 },
    }),
  );
  assert.ok(
    operation(issue, "writeoff", randomUUID(), {}, "Verified breakage"),
  );
});

test("location labels expand when short references collide", () => {
  const ids = ["a".repeat(18) + "123456", "b".repeat(18) + "123456"];
  assert.notEqual(shortRef(ids[0]!, ids), shortRef(ids[1]!, ids));
});

test("optional owner denial requires a fresh unchanged context and no earlier grant", async () => {
  for (const [status, fresh, expected] of [
    [403, context, "unsupported"],
    [403, { ...context, branches: context.branches.slice(1) }, "accessChanged"],
    [403, { ...context, capabilities: ["overview.read"] }, "accessChanged"],
    [403, { ...context, accountId: "other" }, "accessChanged"],
    [403, null, "accessChanged"],
    [401, context, "signInRequired"],
    [200, context, "accessChanged"],
  ] as const) {
    let code: number = status,
      reads = 0;
    const session = { ...credential };
    const api = () =>
      ownerClient(session, context, {
        fetcher: async (url) => {
          const path = new URL(String(url)).pathname;
          if (path.endsWith("/discovery"))
            return Response.json({
              product: "posnic-business",
              apiVersion: 1,
              issuer: credential.origin,
              authorization: "business-pkce-v1",
              audience: "posnic-business",
              reporting: "bounded-summary-v2",
              owner: "owner-v1",
            });
          if (path.endsWith("/context")) {
            reads++;
            return Response.json(fresh, { status: fresh ? 200 : 404 });
          }
          assert.ok(path.endsWith("/owner/v1/summary"));
          return Response.json(code === 200 ? fixture : {}, { status: code });
        },
      });
    if (status === 200) {
      await api().summary();
      code = 403;
    }
    await assert.rejects(api().summary(), { problem: expected });
    assert.equal(reads, status === 403 ? 1 : 0);
  }
});

test("summary distinguishes incomplete stock counts and strips coverage without grants", () => {
  const lowStock = {
    count: 0,
    at: "2026-12-31T08:00:00Z",
    state: "partial",
    items: [],
  };
  const read = (
    stockCoverage: unknown,
    actions = ["summary", "stock"],
    scope = context,
  ) =>
    validateSummary(
      {
        ...fixture,
        rows: fixture.rows.map((row) => ({
          ...row,
          actions,
          lowStock,
          stockCoverage,
        })),
      },
      scope,
    ).rows[0]!;
  const partial = { verified: 4, unavailable: 2 };
  assert.deepEqual(read(partial).stockCoverage, partial);
  assert.equal(read(partial).lowStock?.count, 0);
  assert.equal(read({ verified: 0, unavailable: 2 }).lowStock, null);
  assert.equal(read(undefined).lowStock?.count, 0);
  for (const row of [
    read(partial, ["summary"]),
    read(partial, undefined, { ...context, capabilities: ["overview.read"] }),
  ]) {
    assert.equal(row.stockCoverage, undefined);
    assert.equal(row.lowStock, undefined);
  }
  assert.throws(() => read({ ...partial, verified: -1 }));
  assert.throws(() => read({ ...partial, unavailable: 0.5 }));
  assert.throws(() => read({ ...partial, extra: true }));
});
