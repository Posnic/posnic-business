import { follows, type Receipt } from "./receipts";
import type { Branch } from "./branchReports";
import type { ReportRange } from "./reportPeriod";

export type Bill = Extract<Receipt, { billedSalesMinor: number }>;
export type Stream = {
  branch: Branch;
  range: ReportRange | null;
  buffer: Bill[];
  cursor?: string | null;
  last?: Bill;
  missing?: boolean;
};
export type Entry = Pick<Stream, "branch" | "range"> & { bill: Bill };
export type Feed = { streams: Stream[]; entries: Entry[] };
type Read = (
  s: Stream,
) => Promise<{ rows: Bill[]; nextCursor: string | null } | null>;
export const hasMore = (f: Feed) =>
  f.streams.some((s) => s.buffer.length || s.cursor !== null);

// A branch with an unknown next head could precede every other remaining bill.
// Refill that branch before choosing the next row, stopping at the page boundary.
export async function nextBills(
  feed: Feed,
  read: Read,
  signal: AbortSignal,
): Promise<Feed> {
  const streams = feed.streams.map((s) => ({ ...s, buffer: [...s.buffer] }));
  const entries = [...feed.entries];
  const queue = streams.filter((s) => !s.buffer.length && s.cursor !== null);
  async function worker() {
    while (queue.length && !signal.aborted) {
      const stream = queue.shift()!;
      const page = await read(stream);
      if (signal.aborted) return;
      if (!page) {
        if (stream.cursor) throw Error("Interrupted branch history");
        stream.cursor = null;
        stream.missing = true;
        continue;
      }
      const first = page.rows[0];
      if (
        stream.cursor &&
        (!first ||
          page.nextCursor === stream.cursor ||
          !stream.last ||
          !follows(first, stream.last))
      )
        throw Error("Invalid continuation");
      const seen = new Set(
        entries
          .filter((e) => e.branch.id === stream.branch.id)
          .map((e) => e.bill.id),
      );
      if (page.rows.some((r) => seen.has(r.id))) throw Error("Repeated bill");
      stream.buffer = [...page.rows];
      stream.cursor = page.nextCursor;
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  if (signal.aborted) throw Error("Cancelled");
  for (let i = 0; i < 20; i++) {
    const depleted = streams.find((s) => !s.buffer.length && s.cursor);
    if (depleted) {
      queue.push(depleted);
      await worker();
      if (signal.aborted) throw Error("Cancelled");
    }
    let winner: Stream | undefined;
    for (const s of streams) {
      const head = s.buffer[0];
      if (head && (!winner || follows(winner.buffer[0]!, head))) winner = s;
    }
    if (!winner) break;
    const bill = winner.buffer.shift()!;
    winner.last = bill;
    entries.push({ bill, branch: winner.branch, range: winner.range });
  }
  return { streams, entries };
}
