import { z } from "zod";
import { insightsSchema, item } from "./businessInsights";
import { type BusinessContext } from "./contracts";
import { type ReportRange } from "./reportPeriod";
import { branchDay } from "./preparedOverview";

const online = z
  .object({
    channel: z.enum(["online", "marketplace", "ecommerce"]),
    state: z.enum(["pending", "placed", "accepted", "cancelled", "rejected"]),
    fulfilment: z
      .enum(["dine_in", "pickup", "delivery", "takeaway"])
      .nullable(),
    payment: z.enum(["paid", "partial", "unpaid", "cancelled"]).nullable(),
  })
  .strict();
const receipt = insightsSchema.shape.details.element
  .extend({
    id: z.string().regex(/^[a-f0-9]{24}$/),
    online: online.optional(),
    number: z.string().min(1).max(128),
  })
  .strict();
const order = receipt
  .pick({ id: true, number: true, date: true })
  .extend({ online, orderTotalMinor: z.number().int().safe().nonnegative() })
  .strict();
const common = insightsSchema.pick({
  schemaVersion: true,
  businessId: true,
  branchId: true,
  from: true,
  to: true,
  timezone: true,
  currency: true,
  currencyDigits: true,
  checkedAt: true,
});
const page = common
  .extend({
    rows: z.array(receipt).max(20),
    nextCursor: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,512}$/)
      .nullable(),
  })
  .strict();
const recordedName = z
  .string()
  .trim()
  .min(1)
  .max(254)
  .refine((s) => !s.includes("@") && s.replace(/\D/g, "").length < 7);
const recordedAmount = z.number().int().safe().nonnegative().nullable();
const facts = z
  .object({
    customer: recordedName.nullable(),
    staff: recordedName.nullable(),
    lines: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(300),
            unit: z.string().trim().min(1).max(32),
            quantity: z
              .string()
              .max(30)
              .regex(/^\d+(?:\.\d{1,3})?$/)
              .refine((s) => Number(s) > 0),
            unitPriceMinor: recordedAmount,
            taxMinor: recordedAmount,
          })
          .strict(),
      )
      .min(1)
      .max(1000)
      .nullable(),
  })
  .strict();
const detail = common
  .extend({
    receipt,
    facts: facts.optional(),
    items: z.array(item).nullable(),
    ...insightsSchema.pick({
      discounts: true,
      payments: true,
      returns: true,
      salesAfterReturnsMinor: true,
    }).shape,
  })
  .strict();
const orderPage = page.extend({ rows: z.array(order).max(20) });
const orderDetail = common
  .extend({
    order,
    decision: z
      .object({ revision: z.string().regex(/^[0-9a-f]{64}$/) })
      .strict()
      .optional(),
    lines: z
      .array(
        z
          .object({
            name: z.string().min(1).max(180),
            unit: z.string().max(40),
            quantity: z.number().finite().positive(),
          })
          .strict(),
      )
      .nullable(),
  })
  .strict();
export type Receipt = z.infer<typeof receipt> | z.infer<typeof order>;
export type OrderDetail = z.infer<typeof orderDetail>;
export type SaleDetail = z.infer<typeof detail>;
export function canReadReceipts(context: BusinessContext) {
  return (
    context.capabilities.includes("overview.read") &&
    context.capabilities.includes("reporting.manage")
  );
}
export function follows(a: Receipt, b: Receipt) {
  return (
    Date.parse(a.date) < Date.parse(b.date) ||
    (Date.parse(a.date) === Date.parse(b.date) && a.id < b.id)
  );
}
export function validateReceipts(
  input: unknown,
  context: BusinessContext,
  branchId: string,
  range: ReportRange | null,
  id?: string,
  orders = false,
  requestedFacts = false,
  requestedDecision = false,
) {
  const result = orders
    ? id
      ? orderDetail.parse(input)
      : orderPage.parse(input)
    : id
      ? detail.parse(input)
      : page.parse(input);
  const b = context.branches.find((b) => b.id === branchId);
  if (
    !b ||
    !canReadReceipts(context) ||
    result.branchId !== branchId ||
    result.businessId !== context.businessId ||
    b.timezone !== result.timezone ||
    b.currency !== result.currency ||
    b.currencyDigits !== result.currencyDigits ||
    result.from !== (range?.from ?? null) ||
    result.to !== (range?.to ?? branchDay(b.timezone)) ||
    Math.abs(Date.now() - Date.parse(result.checkedAt)) > 300000
  )
    throw Error("Invalid receipt scope");
  if (
    "order" in result &&
    (result.order.id !== id ||
      (result.decision &&
        (!requestedDecision ||
          !result.lines?.length ||
          !context.capabilities.includes("tenders.read") ||
          result.order.online.state !== "pending" ||
          result.order.online.channel !== "online" ||
          result.order.online.payment !== "unpaid")) ||
      (result.lines && !context.capabilities.includes("items.read")))
  )
    throw Error("Invalid order scope");
  const rows: Receipt[] =
    "rows" in result
      ? result.rows
      : ["order" in result ? result.order : result.receipt];
  if (
    new Set(rows.map((r) => r.id)).size !== rows.length ||
    ("nextCursor" in result && result.nextCursor && rows.length !== 20)
  )
    throw Error("Invalid page");
  rows.forEach((row, i) => {
    const day = branchDay(b.timezone, new Date(row.date));
    if (
      (result.from && day < result.from) ||
      day > result.to ||
      ("refundsMinor" in row && row.refundsMinor > row.billedSalesMinor) ||
      (row.online?.payment && !context.capabilities.includes("tenders.read")) ||
      (i && !follows(row, rows[i - 1]!))
    )
      throw Error("Invalid receipt");
  });
  if ("receipt" in result) {
    const { receipt: r, items, payments, returns } = result;
    if (
      r.id !== id ||
      (result.facts &&
        (!requestedFacts ||
          ((result.facts.customer || result.facts.lines) &&
            !context.capabilities.includes("items.read")) ||
          (result.facts.lines && (!items?.length || r.refundsMinor > 0)))) ||
      returns.amountMinor !== r.refundsMinor ||
      result.salesAfterReturnsMinor !== r.billedSalesMinor - r.refundsMinor ||
      (items &&
        (!context.capabilities.includes("items.read") ||
          items.some(
            (i) =>
              i.billedSalesMinor - i.refundsMinor !== i.salesAfterReturnsMinor,
          ) ||
          items.reduce((n, i) => n + i.billedSalesMinor, 0) !==
            r.billedSalesMinor ||
          items.reduce((n, i) => n + i.refundsMinor, 0) !== r.refundsMinor)) ||
      (payments &&
        (!context.capabilities.includes("tenders.read") ||
          payments.receivedMinor + payments.outstandingMinor !==
            r.billedSalesMinor ||
          payments.methods.reduce((n, m) => n + m.amountMinor, 0) !==
            payments.receivedMinor))
    )
      throw Error("Inconsistent sale");
  }
  return result;
}
