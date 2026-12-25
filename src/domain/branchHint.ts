import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { BusinessContext } from "./contracts";
import type { Credential } from "../services/sessionVault";

type Scope = Pick<
  BusinessContext,
  "accountId" | "businessId" | "branches" | "capabilities"
>;
type Session = Pick<Credential, "origin" | "token">;

// Only an opaque, in-memory selection survives a privacy lock. Never retain a
// branch name, financial data, address, or credential in this hint.
export function branchHint(
  session: Session,
  scope: Scope,
  branch: string | null,
) {
  if (!branch || !scope.branches.some((b) => b.id === branch)) return null;
  return bytesToHex(
    sha256(
      new TextEncoder().encode(
        JSON.stringify([
          "owner-scope-v1",
          session.origin,
          session.token,
          scope.accountId,
          scope.businessId,
          [...scope.capabilities].sort(),
          branch,
        ]),
      ),
    ),
  );
}

export function restoredBranch(
  session: Session,
  fresh: Scope,
  hint: string | null,
) {
  if (!hint) return null;
  return (
    fresh.branches.find((b) => branchHint(session, fresh, b.id) === hint)?.id ??
    null
  );
}
