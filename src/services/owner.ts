import { z } from "zod";
import { contextSchema, type BusinessContext } from "../domain/contracts";
import {
  validatePreparedOverview,
  branchDay,
} from "../domain/preparedOverview";
import {
  type Summary,
  type Transfer,
  type Action,
  stock,
  movements,
  transfer,
  endpoints,
  permits,
  allowedStage,
  operation,
  requestLines,
  validateSummary,
} from "../domain/owner";
import { credentialSchema, type Credential } from "./sessionVault";
import {
  CLOUD_ORIGIN,
  ConnectionError,
  createReportingClient,
  discoverBusinessServer,
  readJson,
  type Options,
} from "./businessConnection";
export const ownerPilot = process.env.EXPO_PUBLIC_OWNER_PILOT === "1";
const grantedSessions = new WeakSet<Credential>();
export function ownerClient(
  credential: Credential,
  context: BusinessContext,
  options: Options & { fetcher: typeof fetch },
) {
  const { origin, token, expiresAt } = credentialSchema.parse(credential);
  const client = createReportingClient(origin, token, options);
  function assertAccess(allowed: boolean) {
    if (!allowed || Date.parse(expiresAt) <= Date.now())
      throw new ConnectionError("accessChanged");
  }
  function call(path: string, body?: unknown) {
    assertAccess(
      origin !== CLOUD_ORIGIN && context.capabilities.includes("overview.read"),
    );
    return readJson(
      origin,
      "/owner/v1" + path,
      options,
      token,
      body ? { method: "POST", body } : undefined,
    );
  }
  function inventory(data: Summary, branchId: string) {
    assertAccess(
      context.capabilities.includes("stock.read") &&
        data.rows.some(
          (r) => r.branchId === branchId && r.actions?.includes("stock"),
        ),
    );
  }
  function check(data: Summary, t: Transfer) {
    assertAccess(
      context.capabilities.includes("stock.read") &&
        permits(data, t.from, t.to, "transfers"),
    );
    if (
      !endpoints(data, t.from, t.to).every((r) => r.actions?.includes("cost"))
    )
      for (const line of t.lines) delete line.unitCostMinor;
    t.actions = t.actions.filter(
      (a) => allowedStage(t.status, a) && permits(data, t.from, t.to, a),
    );
    return t;
  }
  function writable(
    data: Summary,
    from: string,
    to: string,
    step: Action | "request",
  ) {
    inventory(data, from);
    if (!(
      permits(data, from, to, step) &&
      endpoints(data, from, to).every(
        (r) =>
          r.coverage !== "missing" &&
          r.coverage !== "stale" &&
          r.observedAt &&
          Date.parse(r.observedAt) <= Date.now() &&
          Date.now() - Date.parse(r.observedAt) < 600000 &&
          Date.parse(r.start) <= Date.now() &&
          Date.parse(r.end) > Date.now(),
      )
    ))
      throw new ConnectionError("conflict");
  }
  function canRead(data: Summary) {
    assertAccess(
      context.capabilities.includes("stock.read") &&
        data.rows.some((r) => r.actions?.includes("transfers")),
    );
  }
  return {
    async recent(data: Summary, branchId: string) {
      canRead(data);
      const page = z
        .strictObject({ transfers: z.array(transfer).max(100) })
        .parse(await call("/transfers"));
      return page.transfers
        .filter((t) => [t.from, t.to].includes(branchId))
        .map((t) => check(data, t));
    },
    async lookup(data: Summary, key: string) {
      canRead(data);
      return check(
        data,
        transfer.parse(
          await call(
            "/operations/" + z.string().uuid().parse(key).toLowerCase(),
          ),
        ),
      );
    },
    async summary() {
      if (
        origin === CLOUD_ORIGIN ||
        (await discoverBusinessServer(origin, { ...options, owner: true }))
          .owner !== "owner-v1"
      )
        throw new ConnectionError("unsupported");
      let raw: unknown;
      try {
        raw = await call("/summary");
      } catch (error) {
        // Owner grants are separate from ordinary branch reports. Never
        // downgrade a session that previously held an owner grant.
        if (
          !(
            error instanceof ConnectionError &&
            error.problem === "accessChanged"
          ) ||
          grantedSessions.has(credential)
        )
          throw error;
        const current = await client.context().catch(() => null);
        if (
          current &&
          !grantedSessions.has(credential) &&
          Date.parse(expiresAt) > Date.now() &&
          JSON.stringify(contextSchema.parse(context)) ===
            JSON.stringify(current)
        )
          throw new ConnectionError("unsupported");
        throw error;
      }
      const summary = validateSummary(raw, context);
      grantedSessions.add(credential);
      return summary;
    },
    async compare(offset: number) {
      assertAccess(context.capabilities.includes("overview.read"));
      const discovery = await discoverBusinessServer(origin, options);
      if (discovery.reporting !== "bounded-summary-v2")
        throw new ConnectionError("unsupported");
      const branches = context.branches.slice(offset, offset + 6);
      async function read(branch: (typeof branches)[number]) {
        const ids = [branch.id],
          day = branchDay(branch.timezone);
        try {
          return validatePreparedOverview(
            await client.overview(context, ids, day, 2),
            context,
            ids,
            day,
          );
        } catch (error) {
          if (
            error instanceof ConnectionError &&
            ["unsupported", "busy", "timeout", "unreachable"].includes(
              error.problem,
            )
          )
            return null;
          throw error;
        }
      }
      const result = [];
      for (let i = 0; i < branches.length; i += 3)
        result.push(...(await Promise.all(branches.slice(i, i + 3).map(read))));
      return result;
    },
    async search(data: Summary, branchId: string, q: string, cursor?: string) {
      inventory(data, branchId);
      const page = stock.parse(
        await call(
          "/stock?" +
            new URLSearchParams({ branchId, q, ...(cursor ? { cursor } : {}) }),
        ),
      );
      if (
        !data.rows
          .find((r) => r.branchId === branchId)
          ?.actions?.includes("cost")
      )
        for (const item of page.items) {
          delete item.unitCostMinor;
          delete item.valueMinor;
          delete item.basis;
        }
      return page;
    },
    async history(
      data: Summary,
      branchId: string,
      itemId: string,
      cursor?: string,
    ) {
      inventory(data, branchId);
      return movements.parse(
        await call(
          "/movements?" +
            new URLSearchParams({
              branchId,
              itemId,
              ...(cursor ? { cursor } : {}),
            }),
        ),
      );
    },
    async detail(data: Summary, ref: string) {
      canRead(data);
      const id = z
        .string()
        .regex(/^[a-zA-Z0-9_-]{1,128}$/)
        .parse(ref);
      const t = check(data, transfer.parse(await call("/transfers/" + id)));
      if (t.id !== id) throw new ConnectionError("invalidResponse");
      return t;
    },
    async request(
      data: Summary,
      from: string,
      to: string,
      reason: string,
      lines: z.infer<typeof requestLines>,
      operationId: string,
    ) {
      writable(data, from, to, "request");
      const t = check(
        data,
        transfer.parse(
          await call("/transfers", {
            operationId: z.string().uuid().parse(operationId),
            version: 0,
            from,
            to,
            reason: z.string().trim().min(1).max(200).parse(reason),
            lines: requestLines.parse(lines),
          }),
        ),
      );
      if (
        t.from !== from ||
        t.to !== to ||
        t.status !== "requested" ||
        t.lines.length !== lines.length ||
        !lines.every((line) =>
          t.lines.some(
            (l) =>
              l.sku === line.sku &&
              l.quantity === line.quantity &&
              l.damaged === 0 &&
              l.received === 0,
          ),
        )
      )
        throw new ConnectionError("invalidResponse");
      return t;
    },
    async act(
      data: Summary,
      t: Transfer,
      step: Action,
      operationId: string,
      counts: Parameters<typeof operation>[3],
      reason?: string,
    ) {
      writable(data, t.from, t.to, step);
      const body = operation(t, step, operationId, counts, reason);
      const result = check(
        data,
        transfer.parse(await call("/transfers/" + t.id + "/" + step, body)),
      );
      if (
        result.id !== t.id ||
        result.from !== t.from ||
        result.to !== t.to ||
        result.version <= t.version ||
        result.lines.length !== t.lines.length ||
        !t.lines.every((l) => {
          const row = result.lines.find((r) => r.sku === l.sku);
          const delta = step === "receive" ? counts[l.sku] : undefined;
          return (
            row &&
            row.sourceItem === l.sourceItem &&
            row.destinationItem === l.destinationItem &&
            row.unit === l.unit &&
            row.variantId === l.variantId &&
            row.quantity === l.quantity &&
            row.received === l.received + (delta?.quantity ?? 0) &&
            row.damaged === l.damaged + (delta?.damaged ?? 0)
          );
        })
      )
        throw new ConnectionError("invalidResponse");
      return result;
    },
  };
}
