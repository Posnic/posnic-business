import { z } from "zod";
import { readAmount } from "./ownerReports";
const id = z.string().regex(/^[a-f0-9]{24}$/);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const code = z.string().regex(/^[A-Z0-9][A-Z0-9_-]{2,31}$/);
const minor = z.number().int().min(0).max(1000000000);
// Discount values are hundredths of a percent or currency minor units.
const terms = z.object({
  type: z.enum(["fixed", "percent"]),
  amount: minor.positive(),
  minimum: minor,
  cap: minor,
});
const valid = (v: z.infer<typeof terms>) =>
  v.type === "percent" ? v.amount <= 10000 : v.cap === 0;
const offer = terms
  .extend({
    id,
    code,
    revision,
    active: z.boolean(),
    used: z.number().int().safe().nonnegative(),
  })
  .strict()
  .refine(valid);
export type BranchOffer = z.infer<typeof offer>;
export const offerCommand = z.union([
  terms
    .extend({ action: z.literal("create"), code })
    .strict()
    .refine(valid),
  terms
    .extend({ action: z.literal("edit"), id, revision })
    .strict()
    .refine(valid),
  z.object({ action: z.enum(["activate", "pause"]), id, revision }).strict(),
]);
export type OfferCommand = z.infer<typeof offerCommand>;
export function offerTerms(
  type: BranchOffer["type"],
  value: string,
  minimum: string,
  cap: string,
) {
  const result = terms.refine(valid).safeParse({
    type,
    amount: readAmount(value, 2),
    minimum: readAmount(minimum.trim() || "0", 2),
    cap: type === "fixed" ? 0 : readAmount(cap.trim() || "0", 2),
  });
  return result.success ? result.data : null;
}
export function offerResponses(
  businessId: string,
  branchId: string,
  currency: string,
) {
  const base = z.object({
    schemaVersion: z.literal(1),
    businessId: z.literal(businessId),
    branchId: z.literal(branchId),
    currency: z.literal(currency),
  });
  return {
    page: base
      .extend({ rows: z.array(offer).max(20), nextCursor: id.nullable() })
      .strict()
      .refine(
        (p) =>
          p.rows.every((row, i) => !i || row.id < p.rows[i - 1]!.id) &&
          (p.nextCursor === null ||
            (p.rows.length === 20 && p.rows.at(-1)?.id === p.nextCursor)),
      ),
    saved: base.extend({ offer }).strict(),
  };
}
export function matchesCommand(value: BranchOffer, command: OfferCommand) {
  if (
    command.action !== "create" &&
    (command.id !== value.id || command.revision === value.revision)
  )
    return false;
  if (command.action === "activate" || command.action === "pause")
    return value.active === (command.action === "activate");
  return (
    "amount" in command &&
    !value.active &&
    (command.action !== "create" || command.code === value.code) &&
    command.type === value.type &&
    command.amount === value.amount &&
    command.minimum === value.minimum &&
    command.cap === value.cap
  );
}
