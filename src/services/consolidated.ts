import { branchRanges, consolidate } from "../domain/consolidated";
import type { BusinessContext } from "../domain/contracts";
import type { Period } from "./branchReports";
import type { Credential } from "./sessionVault";
import {
  ConnectionError,
  createReportingClient,
  discoverBusinessServer,
} from "./businessConnection";

export async function consolidatedSales(
  context: BusinessContext,
  credential: Credential,
  period: Period,
  signal: AbortSignal,
  fetcher: typeof fetch,
) {
  const at = Date.now();
  const check = () => {
    if (signal.aborted) throw Error("Cancelled");
    if (
      Date.parse(credential.expiresAt) <= Date.now() ||
      !context.capabilities.includes("overview.read")
    )
      throw new ConnectionError("accessChanged");
  };
  check();
  const options = { signal, fetcher };
  const client = createReportingClient(
    credential.origin,
    credential.token,
    options,
  );
  const rows = branchRanges(context, period, new Date(at));
  const useOverview =
    period === "today" &&
    (await discoverBusinessServer(credential.origin, options)).reporting ===
      "bounded-summary-v2";
  // Some gateways preserve only one repeated branchId. Validate each scope independently.
  let next = 0;
  async function worker() {
    while (next < rows.length) {
      check();
      const row = rows[next++]!;
      try {
        const r = useOverview
          ? await client.overview(context, [row.branch.id], row.range.from, 2)
          : await client.insights(context, row.branch.id, row.range);
        if (!("salesAfterReturnsMinor" in r)) throw Error("Missing sales");
        row.figures = {
          billedSalesMinor: r.billedSalesMinor,
          refundsMinor: r.refundsMinor,
          salesAfterReturnsMinor: r.salesAfterReturnsMinor,
          bills: "bills" in r ? r.bills : r.completedSales,
          delayed: "freshness" in r && r.freshness.state === "delayed",
        };
      } catch (error) {
        if (
          error instanceof ConnectionError &&
          ["accessChanged", "signInRequired"].includes(error.problem)
        )
          throw error;
        // An unavailable branch must never contribute a zero.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, rows.length) }, worker));
  check();
  return { at, groups: consolidate(rows) };
}
