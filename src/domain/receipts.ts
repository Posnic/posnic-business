import { z } from "zod";
import { insightsSchema, item } from "./businessInsights";
import { type BusinessContext } from "./contracts";
import { type ReportRange } from "./reportPeriod";
import { branchDay } from "./preparedOverview";

const receipt = insightsSchema.shape.details.element
  .extend({
    id: z.string().regex(/^[a-f0-9]{24}$/),
    number: z.string().min(1).max(128),
  })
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
const detail = common
  .extend({
    receipt,
    items: z.array(item).nullable(),
    ...insightsSchema.pick({
      discounts: true,
      payments: true,
      returns: true,
      salesAfterReturnsMinor: true,
    }).shape,
  })
  .strict();
export type Receipt = z.infer<typeof receipt>;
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
) {
  const result = id ? detail.parse(input) : page.parse(input);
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
  const rows = "rows" in result ? result.rows : [result.receipt];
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
      row.refundsMinor > row.billedSalesMinor ||
      (i && !follows(row, rows[i - 1]!))
    )
      throw Error("Invalid receipt");
  });
  if ("receipt" in result) {
    const { receipt: r, items, payments, returns } = result;
    if (
      r.id !== id ||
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
