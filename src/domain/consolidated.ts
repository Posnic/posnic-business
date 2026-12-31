import type { BusinessContext } from "./contracts";
import { reportRange, type ReportRange } from "./reportPeriod";
import type { Period } from "../services/branchReports";
export type Figures = {
  billedSalesMinor: number;
  refundsMinor: number;
  salesAfterReturnsMinor: number;
  bills: number;
  delayed: boolean;
};
type Branch = BusinessContext["branches"][number];
export type BranchReading = {
  branch: Branch;
  range: ReportRange;
  figures?: Figures;
};
export function branchRanges(
  context: BusinessContext,
  period: Period,
  at: Date,
): BranchReading[] {
  return context.branches.map((branch) => ({
    branch,
    range: reportRange(period, branch.timezone, undefined, at)!,
  }));
}
export function consolidate(rows: BranchReading[]) {
  const sets = new Map<string, BranchReading[]>();
  const seen = new Set<string>();
  for (const row of rows) {
    const { branch: b, range: r } = row;
    if (seen.has(b.id)) throw Error("Duplicate branch");
    seen.add(b.id);
    const key = JSON.stringify([b.currency, b.currencyDigits, r.from, r.to]);
    const list = sets.get(key) ?? [];
    list.push(row);
    sets.set(key, list);
  }
  return [...sets].map(([key, list]) => {
    const sum: Figures = {
      billedSalesMinor: 0,
      refundsMinor: 0,
      salesAfterReturnsMinor: 0,
      bills: 0,
      delayed: false,
    };
    for (const { figures: f } of list) {
      if (!f) return { key, list, total: null };
      for (const metric of [
        "billedSalesMinor",
        "refundsMinor",
        "salesAfterReturnsMinor",
        "bills",
      ] as const) {
        sum[metric] += f[metric];
        if (!Number.isSafeInteger(sum[metric]))
          return { key, list, total: null };
      }
      sum.delayed ||= f.delayed;
    }
    return { key, list, total: sum };
  });
}
