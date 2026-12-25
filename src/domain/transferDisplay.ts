import type { Action, Transfer } from "./owner";

export const transferAction = {
  request: "request",
  approve: "approval",
  dispatch: "dispatch",
  receive: "receipt",
  cancel: "cancellation",
  hold: "hold",
  writeoff: "write-off",
} satisfies Record<Action | "request", string>;

const statuses = {
  requested: "Awaiting approval",
  approved: "Approved",
  transit: "In transit",
  disputed: "Needs review",
  received: "Received",
  held: "On hold",
  written_off: "Written off",
  cancelled: "Cancelled",
} satisfies Record<Transfer["status"], string>;

export function transferStatus({
  status,
  lines,
}: Pick<Transfer, "status" | "lines">) {
  if (
    status === "transit" &&
    lines.some((l) => l.received + l.damaged > 0) &&
    lines.some((l) => l.quantity > l.received + l.damaged)
  )
    return "Partially received";
  return statuses[status];
}

type Event = Transfer["timeline"][number];
const events = {
  request: "Requested",
  approve: "Approved",
  dispatch: "Dispatched",
  receive: "Receipt recorded",
  hold: "Placed on hold",
  writeoff: "Written off",
  cancel: "Cancelled",
} satisfies typeof transferAction;
export function transferEvent(action: string) {
  return Object.prototype.hasOwnProperty.call(events, action)
    ? events[action as keyof typeof events]
    : action;
}
export function transferChange(c: Event["changes"][number]) {
  const facts = [c.sku];
  if (c.before != null && c.after != null)
    facts.push(c.before + " → " + c.after);
  else if (c.before != null) facts.push("before " + c.before);
  else if (c.after != null) facts.push("after " + c.after);
  if (c.damaged != null) facts.push("damaged " + c.damaged);
  if (c.writtenOff != null) facts.push("written off " + c.writtenOff);
  return facts.join(" · ");
}
