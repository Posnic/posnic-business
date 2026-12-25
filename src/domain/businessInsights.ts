import { z } from "zod";
import { type BusinessContext } from "./contracts";
import { type ReportRange, validDay } from "./reportPeriod";
import { branchDay } from "./preparedOverview";
const amount = z.number().int().safe(),
  positive = amount.nonnegative();
export const item = z.object({
  itemId: z.string(),
  name: z.string().max(300),
  billedSalesMinor: positive,
  refundsMinor: positive,
  salesAfterReturnsMinor: amount,
  quantities: z
    .array(
      z.object({
        unit: z.string().max(32),
        soldMilli: positive,
        returnedMilli: positive,
      }),
    )
    .max(16),
});

const customerRow = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(300),
    bills: positive,
    billedSalesMinor: positive,
    refundsMinor: positive,
    salesAfterReturnsMinor: amount,
    items: z.array(item).max(20),
    itemCount: positive,
  })
  .strict();
const customers = z
  .object({
    customerCount: positive,
    itemOffset: positive.optional(),
    rows: z.array(customerRow).max(20),
    walkIn: customerRow.nullable(),
  })
  .strict();
export type CustomerSales = z.infer<typeof customers>;
export function validCustomerOffset(offset: number) {
  return (
    Number.isSafeInteger(offset) &&
    offset >= 0 &&
    offset <= 9980 &&
    offset % 20 === 0
  );
}
export function canReadCustomerSales(context: BusinessContext) {
  return (
    context.capabilities.includes("overview.read") &&
    context.capabilities.includes("items.read") &&
    context.capabilities.includes("reporting.manage")
  );
}
const table = z.object({
  id: z.string().max(254),
  name: z.string().max(100),
  bills: positive,
  billedSalesMinor: positive,
  refundsMinor: positive,
  salesAfterReturnsMinor: amount,
});
export const insightsSchema = z.object({
  schemaVersion: z.literal(1),
  businessId: z.string(),
  branchId: z.string(),
  from: z.string().nullable(),
  to: z.string(),
  currency: z.string(),
  currencyDigits: z.number().int().min(0).max(3),
  timezone: z.string(),
  billedSalesMinor: positive,
  refundsMinor: positive,
  salesAfterReturnsMinor: amount,
  bills: positive,
  checkedAt: z.string().datetime(),
  complete: z.literal(false),
  items: z
    .object({
      itemCount: positive.max(10000).optional(),
      rankingOffset: positive.max(9980).optional(),
      bySales: z.array(item).max(20),
      byQuantity: z
        .array(
          z.object({
            unit: z.string(),
            itemCount: positive.max(10000).optional(),
            items: z.array(item).max(20),
          }),
        )
        .max(16),
    })
    .nullable(),
  customers: customers.nullish(),
  staff: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        billedSalesMinor: positive,
        refundsMinor: positive,
        salesAfterReturnsMinor: amount,
      }),
    )
    .max(20)
    .nullable(),
  hours: z
    .array(
      z.object({
        hour: z.number().int().min(0).max(23),
        billedSalesMinor: positive,
        bills: positive,
      }),
    )
    .length(24),
  discounts: z.object({ amountMinor: positive, bills: positive }).nullable(),
  returns: z.object({ amountMinor: positive, transactions: positive }),
  payments: z
    .object({
      basis: z.literal("invoice-date"),
      receivedMinor: positive,
      outstandingMinor: positive,
      methods: z
        .array(z.object({ name: z.string().max(80), amountMinor: positive }))
        .max(100),
    })
    .nullable(),
  restaurant: z
    .object({
      basis: z.literal("recorded-bill-table"),
      bySales: z.array(table).max(20),
      byBills: z.array(table).max(20),
      tableCount: positive,
      withoutTable: table.nullable(),
    })
    .nullable()
    .optional(),
  details: z
    .array(
      z.object({
        id: z.string(),
        number: z.string(),
        date: z.string().datetime(),
        billedSalesMinor: positive,
        refundsMinor: positive,
      }),
    )
    .max(50),
});
export type BusinessInsights = z.infer<typeof insightsSchema>;
export function validateInsights(
  input: unknown,
  context: BusinessContext,
  branchId: string,
  range: ReportRange | null,
  customerOffset?: number,
  itemOffset = 0,
  rankingOffset?: number,
) {
  const value = insightsSchema.parse(input),
    branch = context.branches.find((b) => b.id === branchId);
  if (
    !branch ||
    !context.capabilities.includes("overview.read") ||
    value.businessId !== context.businessId ||
    value.branchId !== branchId ||
    value.currency !== branch.currency ||
    value.currencyDigits !== branch.currencyDigits ||
    value.timezone !== branch.timezone ||
    (range && (value.from !== range.from || value.to !== range.to)) ||
    value.salesAfterReturnsMinor !==
      value.billedSalesMinor - value.refundsMinor ||
    value.returns.amountMinor !== value.refundsMinor
  )
    throw Error("Invalid insight scope");
  if (
    !validDay(value.to) ||
    (value.from !== null && (!validDay(value.from) || value.from > value.to)) ||
    (!range && value.to !== branchDay(branch.timezone)) ||
    Date.parse(value.checkedAt) > Date.now() + 300000 ||
    Date.parse(value.checkedAt) < Date.now() - 900000
  )
    throw Error("Invalid insight dates");
  if (
    (value.items && !context.capabilities.includes("items.read")) ||
    (value.staff && !context.capabilities.includes("reporting.manage")) ||
    (value.payments && !context.capabilities.includes("tenders.read"))
  )
    throw Error("Unexpected report permission");
  if (value.items && rankingOffset !== undefined) {
    if (
      customerOffset !== undefined ||
      !validCustomerOffset(rankingOffset) ||
      value.items.rankingOffset !== rankingOffset
    )
      throw Error("Unexpected ranking");
    checkRankedItems(value.items, rankingOffset);
    if (!rankingOffset) checkSalesTotals(value);
  } else if (
    value.items &&
    (value.items.rankingOffset !== undefined ||
      value.items.itemCount !== undefined ||
      value.items.byQuantity.some((g) => g.itemCount !== undefined))
  )
    throw Error("Unrequested ranking");
  const sum = (rows: number[]) => rows.reduce((a, b) => a + BigInt(b), 0n);

  if (value.customers) {
    if (
      customerOffset === undefined ||
      !canReadCustomerSales(context) ||
      !validCustomerOffset(customerOffset) ||
      !validCustomerOffset(itemOffset) ||
      (value.customers.itemOffset ?? 0) !== itemOffset
    )
      throw Error("Unexpected customer report");
    const { customerCount, rows, walkIn } = value.customers;
    if (
      (customerOffset > 0 && customerOffset >= customerCount) ||
      rows.length !==
        Math.min(20, Math.max(0, customerCount - customerOffset)) ||
      new Set(rows.map((r) => r.id)).size !== rows.length ||
      rows.some(
        (r) =>
          !/^[a-f0-9]{24}$/.test(r.id) || /@|(?:\d[\s()+.-]*){7}/.test(r.name),
      ) ||
      (walkIn && walkIn.id !== "walk-in")
    )
      throw Error("Invalid customer page");
    const included = walkIn ? [...rows, walkIn] : rows;
    for (const row of included) {
      if (
        row.salesAfterReturnsMinor !==
          row.billedSalesMinor - row.refundsMinor ||
        row.items.length !==
          Math.min(20, Math.max(0, row.itemCount - itemOffset)) ||
        new Set(row.items.map((i) => i.itemId)).size !== row.items.length ||
        row.items.some(
          (i) =>
            !i.itemId ||
            i.salesAfterReturnsMinor !== i.billedSalesMinor - i.refundsMinor,
        )
      )
        throw Error("Invalid customer breakdown");
      for (const field of ["billedSalesMinor", "refundsMinor"] as const) {
        const total = sum(row.items.map((i) => i[field]));
        if (
          total > BigInt(row[field]) ||
          (itemOffset === 0 &&
            row.itemCount <= 20 &&
            total !== BigInt(row[field]))
        )
          throw Error("Invalid customer item totals");
      }
    }
    for (const field of [
      "bills",
      "billedSalesMinor",
      "refundsMinor",
    ] as const) {
      const total = sum(included.map((r) => r[field]));
      if (
        total > BigInt(value[field]) ||
        (customerOffset === 0 &&
          customerCount <= 20 &&
          total !== BigInt(value[field]))
      )
        throw Error("Invalid customer totals");
    }
  }
  if (value.restaurant) {
    for (const ranking of [
      value.restaurant.bySales,
      value.restaurant.byBills,
    ]) {
      if (
        ranking.length !== Math.min(20, value.restaurant.tableCount) ||
        new Set(ranking.map((r) => r.id)).size !== ranking.length
      )
        throw Error("Invalid table ranking");
      const rows = [
        ...ranking,
        ...(value.restaurant.withoutTable
          ? [value.restaurant.withoutTable]
          : []),
      ];
      for (const field of [
        "billedSalesMinor",
        "refundsMinor",
        "bills",
      ] as const) {
        const total = sum(rows.map((r) => r[field]));
        if (
          total > BigInt(value[field]) ||
          (value.restaurant.tableCount <= 20 && total !== BigInt(value[field]))
        )
          throw Error("Invalid table totals");
      }
    }
  }
  if (
    new Set(value.hours.map((h) => h.hour)).size !== 24 ||
    sum(value.hours.map((h) => h.billedSalesMinor)) !==
      BigInt(value.billedSalesMinor) ||
    sum(value.hours.map((h) => h.bills)) !== BigInt(value.bills)
  )
    throw Error("Invalid hourly totals");
  if (
    value.payments &&
    (sum(value.payments.methods.map((m) => m.amountMinor)) !==
      BigInt(value.payments.receivedMinor) ||
      BigInt(value.payments.receivedMinor) +
        BigInt(value.payments.outstandingMinor) !==
        BigInt(value.billedSalesMinor))
  )
    throw Error("Invalid payment reconciliation");
  for (const row of [
    ...(value.items?.bySales || []),
    ...(value.items?.byQuantity.flatMap((g) => g.items) || []),
    ...(value.staff || []),
    ...(value.restaurant?.bySales || []),
    ...(value.restaurant?.byBills || []),
    ...(value.restaurant?.withoutTable ? [value.restaurant.withoutTable] : []),
  ])
    if (row.salesAfterReturnsMinor !== row.billedSalesMinor - row.refundsMinor)
      throw Error("Invalid ranking totals");
  return value;
}

// Only extend the explicitly selected row. A changed ranking, changed totals or
// repeated item means the user must refresh the original report.
export function appendCustomerItems(
  current: CustomerSales,
  page: CustomerSales,
  id: string,
): CustomerSales {
  const walk = id === "walk-in";
  const index = current.rows.findIndex((r) => r.id === id);
  const row = walk ? current.walkIn : current.rows[index];
  const next = walk ? page.walkIn : page.rows[index];
  if (
    !row ||
    !next ||
    current.customerCount !== page.customerCount ||
    next.id !== row.id ||
    next.name !== row.name ||
    next.itemCount !== row.itemCount ||
    next.bills !== row.bills ||
    next.billedSalesMinor !== row.billedSalesMinor ||
    next.refundsMinor !== row.refundsMinor ||
    next.salesAfterReturnsMinor !== row.salesAfterReturnsMinor ||
    !next.items.length ||
    page.itemOffset !== row.items.length ||
    !validCustomerOffset(page.itemOffset) ||
    next.items.length !== Math.min(20, row.itemCount - row.items.length)
  )
    throw Error("Customer report changed");
  const items = [...row.items, ...next.items];
  if (new Set(items.map((i) => i.itemId)).size !== items.length)
    throw Error("Repeated customer items");
  for (const field of ["billedSalesMinor", "refundsMinor"] as const) {
    const sum = items.reduce((total, i) => total + BigInt(i[field]), 0n);
    if (
      sum > BigInt(row[field]) ||
      (items.length === row.itemCount && sum !== BigInt(row[field]))
    )
      throw Error("Customer item totals changed");
  }
  const merged = { ...row, items };
  return walk
    ? { ...current, walkIn: merged }
    : { ...current, rows: current.rows.map((r) => (r.id === id ? merged : r)) };
}

type Rankings = NonNullable<BusinessInsights["items"]>;
function checkRankedItems(items: Rankings, start: number) {
  const { itemCount, bySales, byQuantity } = items;
  if (
    itemCount === undefined ||
    (start > 0 && start >= itemCount) ||
    new Set(byQuantity.map((g) => g.unit)).size !== byQuantity.length
  )
    throw Error("Invalid item count");
  function check(rows: Rankings["bySales"], total: number, unit?: string) {
    if (
      rows.length !== Math.max(0, Math.min(20, total - start)) ||
      new Set(rows.map((row) => row.itemId)).size !== rows.length
    )
      throw Error("Incomplete ranking");
    for (const row of rows) {
      if (
        !row.itemId ||
        !row.name.trim() ||
        !row.quantities.length ||
        new Set(row.quantities.map((q) => q.unit)).size !==
          row.quantities.length ||
        (unit !== undefined && !row.quantities.some((q) => q.unit === unit))
      )
        throw Error("Invalid ranked row");
    }
  }
  check(bySales, itemCount);
  for (const group of byQuantity) {
    if (
      group.itemCount === undefined ||
      !group.itemCount ||
      group.itemCount > itemCount
    )
      throw Error("Invalid unit count");
    check(group.items, group.itemCount, group.unit);
  }
}
function checkSalesTotals(report: BusinessInsights) {
  const items = report.items!;
  if (items.bySales.length !== items.itemCount) return;
  for (const field of ["billedSalesMinor", "refundsMinor"] as const) {
    if (
      items.bySales.reduce((sum, row) => sum + BigInt(row[field]), 0n) !==
      BigInt(report[field])
    )
      throw Error("Item totals changed");
  }
}
export function appendRankedItems(
  current: BusinessInsights,
  next: BusinessInsights,
): Rankings {
  const prior = current.items,
    page = next.items;
  if (
    !prior ||
    !page ||
    prior.rankingOffset !== 0 ||
    prior.itemCount === undefined ||
    page.rankingOffset !== prior.bySales.length ||
    !validCustomerOffset(page.rankingOffset) ||
    !page.rankingOffset ||
    prior.itemCount !== page.itemCount ||
    prior.byQuantity.length !== page.byQuantity.length ||
    (
      [
        "businessId",
        "branchId",
        "currency",
        "currencyDigits",
        "from",
        "to",
        "bills",
        "billedSalesMinor",
        "refundsMinor",
      ] as const
    ).some((k) => current[k] !== next[k])
  )
    throw Error("Ranking changed");
  checkRankedItems(page, page.rankingOffset);
  const join = (
    rows: Rankings["bySales"],
    extra: Rankings["bySales"],
    unit?: string,
  ) => {
    const result = rows.concat(extra);
    const score = (row: Rankings["bySales"][number]) => {
      if (unit === undefined) return row.salesAfterReturnsMinor;
      const q = row.quantities.find((x) => x.unit === unit)!;
      return q.soldMilli - q.returnedMilli;
    };
    if (
      new Set(result.map((i) => i.itemId)).size !== result.length ||
      result.some((row, i) => i > 0 && score(result[i - 1]!) < score(row))
    )
      throw Error("Duplicate or reordered items");
    return result;
  };
  const items = {
    ...prior,
    bySales: join(prior.bySales, page.bySales),
    byQuantity: prior.byQuantity.map((g, i) => {
      const n = page.byQuantity[i]!;
      if (g.unit !== n.unit || g.itemCount !== n.itemCount)
        throw Error("Ranking units changed");
      return { ...g, items: join(g.items, n.items, g.unit) };
    }),
  };
  checkSalesTotals({ ...current, items });
  return items;
}
