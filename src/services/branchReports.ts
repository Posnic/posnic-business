import { type BusinessContext } from "../domain/contracts";
import {
  type Reading,
  type Balance,
  type Branch,
  preceding,
} from "../domain/branchReports";
import { reportRange } from "../domain/reportPeriod";
import { type Receipt, canReadReceipts } from "../domain/receipts";
import type { Summary } from "../domain/owner";
import { businessFetch } from "../platform/network";
import { ConnectionError, createReportingClient } from "./businessConnection";
import { ownerClient } from "./owner";
import type { Credential } from "./sessionVault";

export type Period =
  "today" | "yesterday" | "lastSeven" | "lastWeek" | "lastMonth";
export type Mode = "Sales" | "Online orders" | "Stock";
export type Snapshot = {
  summary?: Summary;
  readings: Reading[];
  balances: Balance[];
  orders: { branch: Branch; row: Receipt }[];
  missing: string[];
  limited: string[];
  at: number;
};
export async function compareBranches(
  context: BusinessContext,
  credential: Credential,
  mode: Mode,
  period: Period,
  q: string,
  signal: AbortSignal,
) {
  const options = { fetcher: businessFetch, signal };
  const client = createReportingClient(
    credential.origin,
    credential.token,
    options,
  );
  const owner = ownerClient(credential, context, options);
  const at = Date.now();
  const result: Snapshot = {
    at,
    readings: [],
    orders: [],
    balances: [],
    missing: [],
    limited: [],
  };
  const check = () => {
    if (signal.aborted) throw Error("Cancelled");
    if (Date.parse(credential.expiresAt) <= Date.now())
      throw new ConnectionError("accessChanged");
  };
  if (
    !context.capabilities.includes("overview.read") ||
    context.branches.length < 2 ||
    (mode === "Online orders" && !canReadReceipts(context)) ||
    (mode === "Stock" &&
      (!context.capabilities.includes("stock.read") || !q.trim()))
  )
    throw new ConnectionError("unsupported");
  check();
  if (mode !== "Online orders") {
    try {
      result.summary = await owner.summary();
    } catch (e) {
      if (
        mode === "Stock" ||
        !(e instanceof ConnectionError && e.problem === "unsupported")
      )
        throw e;
    }
  }
  let next = 0;
  async function worker() {
    while (next < context.branches.length) {
      check();
      const branch = context.branches[next++]!;
      try {
        const range = reportRange(
          period,
          branch.timezone,
          undefined,
          new Date(at),
        )!;
        if (mode === "Stock") {
          const summary = result.summary!;
          if (
            !summary.rows.some(
              (r) => r.branchId === branch.id && r.actions?.includes("stock"),
            )
          ) {
            result.missing.push(branch.name);
            continue;
          }
          const page = await owner.search(summary, branch.id, q.trim());
          if (page.truncated || page.nextCursor)
            result.limited.push(branch.name);
          result.balances.push(...page.items.map((i) => ({ ...i, branch })));
        } else if (mode === "Online orders") {
          const page = await client.receipts(context, branch.id, range, {
            orders: true,
          });
          if (!("rows" in page)) throw Error();
          if (page.nextCursor) result.limited.push(branch.name);
          for (const row of page.rows) result.orders.push({ branch, row });
        } else {
          const report = await client.insights(context, branch.id, range);
          const ids = report.items?.bySales.map((i) => i.itemId) ?? [];
          if (ids.some((id) => !id.trim()) || new Set(ids).size !== ids.length)
            throw Error("Invalid item list");
          const reading: Reading = { branch, report };
          result.readings.push(reading);
          if (period !== "today") {
            check();
            try {
              reading.prior = await client.insights(
                context,
                branch.id,
                preceding(range),
              );
            } catch (e) {
              if (
                e instanceof ConnectionError &&
                ["accessChanged", "signInRequired"].includes(e.problem)
              )
                throw e;
              result.limited.push(branch.name);
            }
          }
        }
      } catch (e) {
        if (
          e instanceof ConnectionError &&
          ["accessChanged", "signInRequired"].includes(e.problem)
        )
          throw e;
        result.missing.push(branch.name);
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  check();
  const ordered = context.branches.map((b) => b.id);
  result.readings.sort(
    (a, b) => ordered.indexOf(a.branch.id) - ordered.indexOf(b.branch.id),
  );
  result.balances.sort(
    (a, b) =>
      a.sku.localeCompare(b.sku) || a.branch.name.localeCompare(b.branch.name),
  );
  result.orders.sort((a, b) => Date.parse(b.row.date) - Date.parse(a.row.date));
  return result;
}
