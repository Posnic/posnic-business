import type { BusinessInsights as Report } from "./businessInsights";
import type { BusinessContext } from "./contracts";
import { permits, type Summary, type stock } from "./owner";
import { shiftDay, type ReportRange } from "./reportPeriod";
import type { z } from "zod";
export type Branch = BusinessContext["branches"][number];
export type Reading = { branch: Branch; report: Report; prior?: Report };
export type Balance = z.infer<typeof stock>["items"][number] & {
  branch: Branch;
};
export type Ranking = "Net sales" | "Growth" | "Average bill";
export function preceding(range: ReportRange) {
  const days = (Date.parse(range.to) - Date.parse(range.from)) / 86400000 + 1;
  return { from: shiftDay(range.from, -days), to: shiftDay(range.from, -1) };
}
export function score({ report, prior }: Reading, by: Ranking) {
  const net = report.salesAfterReturnsMinor;
  if (by === "Growth")
    return prior && prior.salesAfterReturnsMinor > 0
      ? ((net - prior.salesAfterReturnsMinor) / prior.salesAfterReturnsMinor) *
          100
      : null;
  if (by === "Average bill") return report.bills ? net / report.bills : null;
  return net;
}
export function groups(
  rows: Reading[],
  summary: Summary | undefined,
  by: Ranking,
) {
  const result = new Map<string, Reading[]>();
  for (const row of rows) {
    const r = row.report,
      company = summary?.rows.find((b) => b.branchId === r.branchId)?.companyId;
    const key = JSON.stringify([
      company ?? null,
      company ? null : r.branchId,
      r.currency,
      r.currencyDigits,
      r.timezone,
      r.from,
      r.to,
    ]);
    const group = result.get(key) ?? [];
    group.push(row);
    result.set(key, group);
  }
  return [...result.values()].map((list) =>
    list.sort(
      (a, b) =>
        (score(b, by) ?? -Infinity) - (score(a, by) ?? -Infinity) ||
        a.branch.name.localeCompare(b.branch.name),
    ),
  );
}
export function itemLeaders(rows: Reading[]) {
  const items = new Map<
    string,
    { name: string; net: number; branches: Set<string> }
  >();
  for (const { report: r } of rows)
    for (const item of r.items?.bySales ?? []) {
      if (!item.itemId.trim()) continue;
      const key = JSON.stringify([item.itemId, item.name]);
      const line = items.get(key) ?? {
        name: item.name,
        net: 0,
        branches: new Set<string>(),
      };
      if (line.branches.has(r.branchId)) throw Error("Repeated item");
      line.branches.add(r.branchId);
      line.net = Number.isSafeInteger(line.net + item.salesAfterReturnsMinor)
        ? line.net + item.salesAfterReturnsMinor
        : NaN;
      items.set(key, line);
    }
  return [...items.values()].sort((a, b) => b.net - a.net);
}
// Suggest review only. Incoming quantities, ambiguous matches and stale records
// must not turn into a promise of available stock.
export function transferReview(
  data: Summary,
  rows: Balance[],
  dest: Balance,
  now: number,
) {
  const fresh = (r: Balance) =>
    r.observedAt &&
    Date.parse(r.observedAt) <= now &&
    Date.parse(r.observedAt) >= now - 900000;
  const matches = rows.filter(
    (r) =>
      r.sku === dest.sku &&
      r.unit === dest.unit &&
      (r.variantId ?? null) === (dest.variantId ?? null),
  );
  const unique = (r: Balance) =>
    matches.filter((b) => b.branch.id === r.branch.id).length === 1;
  if (
    !unique(dest) ||
    !fresh(dest) ||
    !dest.low ||
    dest.threshold == null ||
    dest.threshold < 0 ||
    dest.onHand == null ||
    dest.onHand >= dest.threshold ||
    dest.incoming !== 0
  )
    return [];
  return matches.filter((r) => {
    if (
      !unique(r) ||
      r.branch.id === dest.branch.id ||
      !fresh(r) ||
      r.onHand == null ||
      r.threshold == null ||
      r.threshold < 0 ||
      r.low ||
      r.onHand <= r.threshold
    )
      return false;
    try {
      return permits(data, r.branch.id, dest.branch.id, "request");
    } catch {
      return false;
    }
  });
}
