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
  companyId: id,
  actions: z
    .array(
      z.enum([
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
    if (!context.capabilities.includes("tenders.read"))
      delete r.cashVarianceMinor;
    if (r.coverage === "missing") {
      delete r.netMinor;
      delete r.cashVarianceMinor;
    }
  }
  return data;
}
export function totals(rows: Location[]) {
  const groups = new Map<string, { row: Location; net: number | null }>();
  for (const r of rows) {
    const key = JSON.stringify([r.start, r.end, r.currency, r.precision]);
    const prior = groups.get(key);
    const amount = (prior?.net ?? 0) + (r.netMinor ?? 0);
    groups.set(key, {
      row: r,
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
const quantity = z.number().finite();
export const stock = z.strictObject({
  items: z
    .array(
      z.strictObject({
        itemId: id,
        sku: id,
        name: z.string().min(1),
        barcode: id.nullable(),
        unit: id,
        onHand: quantity.nullable(),
        incoming: quantity.nullish(),
        threshold: quantity.nullable(),
        unitCostMinor: minor.nullish(),
        observedAt: instant,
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
          reference: id,
        })
        .refine((m) => Math.abs(m.before + m.delta - m.after) < 1e-8),
    )
    .max(100),
  nextCursor: z.string().max(1024).nullish(),
  truncated: z.boolean().optional(),
});
export const action = z.enum(["approve", "dispatch", "receive", "cancel"]);
export type Action = z.infer<typeof action>;
const line = z
  .strictObject({
    sku: id,
    quantity: count.positive(),
    variantId: id.nullable(),
    unit: id,
    sourceItem: id,
    destinationItem: id,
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
    status: z.enum([
      "requested",
      "approved",
      "transit",
      "disputed",
      "received",
      "cancelled",
    ]),
    lines: z.array(line).min(1).max(100),
    actions: z.array(action),
    timeline: z.array(z.unknown()).max(500),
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
    source.companyId !== dest.companyId
  )
    throw Error("Invalid endpoints");
  return [source, dest] as const;
}
export const requestLines = z
  .array(z.strictObject({ sku: id, quantity: count.positive() }))
  .min(1)
  .max(100)
  .refine((lines) => new Set(lines.map((l) => l.sku)).size === lines.length);

export function allowedStage(status: Transfer["status"], step: Action) {
  switch (step) {
    case "approve":
      return status === "requested";
    case "dispatch":
      return status === "approved";
    case "cancel":
      return status === "requested" || status === "approved";
    case "receive":
      return status === "transit" || status === "disputed";
  }
}
export function operation(
  t: Transfer,
  step: Action,
  operationId: string,
  counts: Record<string, { quantity: number; damaged: number }>,
) {
  if (!allowedStage(t.status, step) || !t.actions.includes(step))
    throw Error("Denied");
  const base = {
    operationId: z.string().uuid().parse(operationId),
    version: t.version,
  };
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
