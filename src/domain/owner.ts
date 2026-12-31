import { z } from "zod";
import type { BusinessContext } from "./contracts";
const id = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => v === v.trim());
const instant = z.string().datetime({ offset: true });
const minor = z.number().int().safe();
const count = minor.nonnegative();
const row = z.strictObject({
  businessDate: z.string().date().optional(),
  billedMinor: minor.optional(),
  refundsMinor: minor.optional(),
  completedSales: count.optional(),
  lastRecordAt: instant.nullish(),
  closes: z
    .array(
      z
        .strictObject({
          id,
          name: id.optional(),
          at: instant,
          expected: minor.optional(),
          counted: minor.optional(),
          variance: minor.optional(),
        })
        .refine(
          (c) =>
            c.variance === undefined ||
            (c.counted != null &&
              c.expected != null &&
              c.counted - c.expected === c.variance),
        ),
    )
    .max(100)
    .optional(),
  approvals: z.array(z.strictObject({ id, expiresAt: instant })).optional(),
  stockCoverage: z
    .strictObject({ verified: count, unavailable: count })
    .optional(),
  lowStock: z
    .strictObject({
      count,
      at: instant,
      state: z.enum(["delayed", "partial"]),
      items: z
        .array(
          z.strictObject({
            name: z.string(),
            unit: id,
            availableMilli: minor,
            thresholdMilli: count,
          }),
        )
        .max(100),
    })
    .nullish(),
  companyId: id,
  actions: z
    .array(
      z.enum([
        "report",
        "export",
        "cash",
        "cost",
        "approvals",
        "hold",
        "writeoff",
        "summary",
        "stock",
        "transfers",
        "request",
        "approve",
        "dispatch",
        "receive",
        "cancel",
      ]),
    )
    .optional(),
  branchId: id,
  name: z.string().min(1),
  zone: id,
  start: instant,
  end: instant,
  observedAt: instant.nullable(),
  coverage: z.enum(["complete", "partial", "stale", "missing"]),
  currency: z.string().regex(/^[A-Z]{3}$/),
  precision: count.max(3),
  netMinor: minor.nullish(),
  cashVarianceMinor: minor.nullish(),
});
const summary = z.strictObject({
  version: z.literal(1),
  capabilities: z.array(id),
  rows: z.array(row).max(100),
});
export type Summary = z.infer<typeof summary>;
export type Location = Summary["rows"][number];
export function validateSummary(input: unknown, context: BusinessContext) {
  const data = summary.parse(input);
  if (
    !context.capabilities.includes("overview.read") ||
    !data.capabilities.includes("summary") ||
    new Set(data.rows.map((r) => r.branchId)).size !== data.rows.length
  )
    throw Error("Invalid access");
  for (const r of data.rows) {
    const branch = context.branches.find((b) => b.id === r.branchId);
    if (
      !branch ||
      (r.actions && !r.actions.includes("summary")) ||
      branch.timezone !== r.zone ||
      branch.currency !== r.currency ||
      branch.currencyDigits !== r.precision ||
      Date.parse(r.start) >= Date.parse(r.end) ||
      (r.coverage === "complete" && !r.observedAt)
    )
      throw Error("Invalid scope");
    if (
      r.billedMinor != null &&
      r.refundsMinor != null &&
      r.netMinor !== r.billedMinor - r.refundsMinor
    )
      throw Error("Totals mismatch");
    if (
      !context.capabilities.includes("tenders.read") ||
      (r.actions && !r.actions.includes("cash"))
    ) {
      delete r.cashVarianceMinor;
      delete r.closes;
    }
    if (
      !context.capabilities.includes("approvals.read") ||
      !r.actions?.includes("approvals")
    )
      delete r.approvals;
    if (
      !context.capabilities.includes("stock.read") ||
      !r.actions?.includes("stock")
    ) {
      delete r.stockCoverage;
      delete r.lowStock;
    } else if (r.stockCoverage) {
      // Unknown quantities cannot establish that a branch has no low stock.
      const { verified, unavailable } = r.stockCoverage;
      if (
        (!verified && unavailable > 0) ||
        (r.lowStock && r.lowStock.count > verified)
      )
        r.lowStock = null;
    }
    if (r.coverage === "missing") {
      delete r.billedMinor;
      delete r.refundsMinor;
      delete r.completedSales;
      delete r.netMinor;
      delete r.cashVarianceMinor;
    }
  }
  return data;
}
export function totals(rows: Location[]) {
  const groups = new Map<
    string,
    {
      row: Location;
      count: number;
      net: number | null;
      provisional: number | null;
    }
  >();
  for (const r of rows) {
    const key = JSON.stringify([r.start, r.end, r.currency, r.precision]);
    const prior = groups.get(key);
    const amount = (prior?.provisional ?? 0) + (r.netMinor ?? 0);
    groups.set(key, {
      row: r,
      count: (prior?.count ?? 0) + 1,
      provisional:
        prior?.provisional === null ||
        r.netMinor == null ||
        r.coverage === "missing" ||
        r.coverage === "stale" ||
        !Number.isSafeInteger(amount)
          ? null
          : amount,
      net:
        prior?.net === null ||
        r.netMinor == null ||
        r.coverage !== "complete" ||
        !Number.isSafeInteger(amount)
          ? null
          : amount,
    });
  }
  return [...groups.values()];
}
const quantity = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^-?\d+(?:\.\d+)?$/)
      .transform(Number),
  ])
  .pipe(z.number().finite());
export const stock = z.strictObject({
  items: z
    .array(
      z.strictObject({
        itemId: id,
        sku: id,
        name: z.string().min(1),
        barcode: z.string().nullish(),
        variantId: id.nullish(),
        basis: z.literal("approved standard").optional(),
        valueMinor: minor.optional(),
        low: z.boolean().optional(),
        unit: id,
        onHand: quantity.nullable(),
        incoming: quantity.nullish(),
        threshold: quantity.nullish(),
        unitCostMinor: minor.nullish(),
        observedAt: instant.nullable(),
      }),
    )
    .max(100),
  nextCursor: z.string().max(1024).nullish(),
  truncated: z.boolean().optional(),
});
export const movements = z.strictObject({
  movements: z
    .array(
      z
        .strictObject({
          id,
          at: instant,
          delta: quantity,
          before: quantity,
          after: quantity,
          reference: id.optional(),
        })
        .refine((m) => Math.abs(m.before + m.delta - m.after) < 1e-8),
    )
    .max(100),
  nextCursor: z.string().max(1024).nullish(),
  truncated: z.boolean().optional(),
});
export type MovementPage = z.infer<typeof movements>;
export function appendMovements(
  previous: MovementPage | undefined,
  page: MovementPage,
): MovementPage {
  const rows = [...(previous?.movements ?? []), ...page.movements];
  if (
    new Set(rows.map((r) => r.id)).size !== rows.length ||
    (page.nextCursor &&
      (!page.movements.length || page.nextCursor === previous?.nextCursor))
  )
    throw Error("Invalid movement continuation");
  return { ...page, movements: rows };
}
export const action = z.enum([
  "hold",
  "writeoff",
  "approve",
  "dispatch",
  "receive",
  "cancel",
]);
export type Action = z.infer<typeof action>;
const line = z
  .strictObject({
    sku: id,
    quantity: count.positive(),
    variantId: id.nullable(),
    unit: id,
    sourceItem: id,
    destinationItem: id,
    sourceBefore: count.optional(),
    destinationBefore: count.optional(),
    unitCostMinor: count.optional(),
    inTransit: count.optional(),
    received: count,
    damaged: count,
  })
  .refine((l) => l.received + l.damaged <= l.quantity);
export const transfer = z
  .strictObject({
    id: id.regex(/^[a-zA-Z0-9_-]+$/),
    version: count,
    from: id,
    to: id,
    reason: z.string().max(200).optional(),
    status: z.enum([
      "held",
      "written_off",
      "requested",
      "approved",
      "transit",
      "disputed",
      "received",
      "cancelled",
    ]),
    lines: z.array(line).min(1).max(100),
    actions: z.array(action),
    timeline: z
      .array(
        z.strictObject({
          action: id,
          at: instant,
          actor: id,
          operationId: id,
          reason: z.string().optional(),
          changes: z.array(
            z.strictObject({
              item: id.optional(),
              branch: id.optional(),
              before: count.optional(),
              after: count.optional(),
              sku: id,
              damaged: count.optional(),
              writtenOff: count.optional(),
            }),
          ),
        }),
      )
      .max(20),
  })
  .refine((t) => new Set(t.lines.map((l) => l.sku)).size === t.lines.length);
export type Transfer = z.infer<typeof transfer>;
export function endpoints(data: Summary, from: string, to: string) {
  const source = data.rows.find((r) => r.branchId === from),
    dest = data.rows.find((r) => r.branchId === to);
  if (
    !source ||
    !dest ||
    source === dest ||
    source.companyId !== dest.companyId ||
    source.currency !== dest.currency ||
    source.precision !== dest.precision
  )
    throw Error("Invalid endpoints");
  return [source, dest] as const;
}
export const requestLines = z
  .array(z.strictObject({ sku: id, quantity: count.positive() }))
  .min(1)
  .max(30)
  .refine((lines) => new Set(lines.map((l) => l.sku)).size === lines.length);

export function allowedStage(status: Transfer["status"], step: Action) {
  switch (step) {
    case "approve":
      return status === "requested";
    case "dispatch":
      return status === "approved";
    case "cancel":
      return status === "requested" || status === "approved";
    case "hold":
      return status === "transit";
    case "writeoff":
      return status === "disputed";
    case "receive":
      return status === "transit" || status === "held";
  }
}
export function operation(
  t: Transfer,
  step: Action,
  operationId: string,
  counts: Record<string, { quantity: number; damaged: number }>,
  reason?: string,
) {
  if (!allowedStage(t.status, step) || !t.actions.includes(step))
    throw Error("Denied");
  const base = {
    operationId: z.string().uuid().parse(operationId),
    version: t.version,
  };
  if (step === "hold" || step === "writeoff")
    return { ...base, reason: z.string().trim().min(1).max(200).parse(reason) };
  if (step !== "receive") return base;
  const lines = t.lines
    .map((l) => {
      const { quantity, damaged } = z
        .strictObject({ quantity: count, damaged: count })
        .parse(counts[l.sku] ?? { quantity: 0, damaged: 0 });
      if (quantity + damaged > l.quantity - l.received - l.damaged)
        throw Error("Excess receipt");
      return { sku: l.sku, quantity, damaged };
    })
    .filter((l) => l.quantity + l.damaged > 0);
  if (
    !lines.length ||
    Object.keys(counts).some((s) => !t.lines.some((l) => l.sku === s))
  )
    throw Error("Invalid receipt");
  return { ...base, lines };
}

export function permits(
  data: Summary,
  from: string,
  to: string,
  step: Action | "request" | "transfers",
) {
  return endpoints(data, from, to).every(
    (r) => r.actions?.includes("transfers") && r.actions.includes(step),
  );
}

/** Short display suffix only. Always submit the original opaque ID. */
export function shortRef(value: string, peers: string[]) {
  if (!/^[a-f0-9]{24}$/.test(value)) return value;
  let length = 6;
  while (
    length < value.length &&
    peers.some((p) => p !== value && p.endsWith(value.slice(-length)))
  )
    length += 2;
  return "…" + value.slice(-length);
}
