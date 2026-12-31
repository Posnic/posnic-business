import {
  matchesCommand,
  offerCommand,
  offerResponses,
  type OfferCommand,
} from "../domain/offers";
import { canReadReceipts, validateReceipts } from "../domain/receipts";
import { z } from "zod";
import {
  validCustomerOffset,
  canReadCustomerSales,
  validateInsights,
} from "../domain/businessInsights";
import { type ReportRange } from "../domain/reportPeriod";
import { communityOrigin } from "../domain/server";
import { validatePreparedOverview } from "../domain/preparedOverview";
import { validatePreparedStock } from "../domain/preparedStock";
import { validatePreparedItems } from "../domain/preparedItems";
import {
  contextSchema,
  validateOverview,
  type BusinessContext,
} from "../domain/contracts";

export const CLOUD_ORIGIN = "https://www.posnic.com";
export const BUSINESS_PATH = "/api/business/v1";
export type ConnectionProblem =
  | "unsupported"
  | "unreachable"
  | "timeout"
  | "cancelled"
  | "signInRequired"
  | "accessChanged"
  | "busy"
  | "conflict"
  | "invalidResponse";
export class ConnectionError extends Error {
  constructor(
    public readonly problem: ConnectionProblem,
    public readonly transient = false,
  ) {
    super(problem);
    this.name = "ConnectionError";
  }
}

// Fixed relative endpoints: a discovery document cannot move credentials to
// another server, introduce selling permissions, or select arbitrary URLs.
const discoverySchema = z
  .object({
    owner: z.literal("owner-v1").optional(),
    product: z.literal("posnic-business"),
    apiVersion: z.literal(1),
    issuer: z.string(),
    authorization: z.enum(["business-pkce-v1", "business-cloud-pkce-v1"]),
    audience: z.literal("posnic-business"),
    reporting: z.enum([
      "bounded-summary-v1",
      "bounded-summary-v2",
      "unavailable",
    ]),
    wordingProfiles: z.literal("published-wording-v1").optional(),
    itemReporting: z.literal("bounded-items-v1").optional(),
    offers: z.literal("branch-offers-v1").optional(),
    orderDecisions: z.literal("order-decisions-v1").optional(),
    onlineOrders: z.literal("online-orders-v1").optional(),
    receiptFacts: z.literal("receipt-facts-v1").optional(),
    salesReporting: z.literal("receipt-history-v1").optional(),
    customerReporting: z.literal("customer-sales-v1").optional(),
    rankedItemPaging: z.literal("ranked-items-v1").optional(),
    customerItemPaging: z.literal("customer-items-v1").optional(),
    insightReporting: z.literal("bounded-insights-v1").optional(),
    stockReporting: z.literal("bounded-stock-v1").optional(),
    approvalAlerts: z.literal("inbox-approval-v1").optional(),
    stockAlerts: z.literal("inbox-stock-v1").optional(),
    stockAlertPreferences: z.literal("stock-alert-preferences-v1").optional(),
    registerReporting: z.literal("bounded-register-session-v1").optional(),
    registerInbox: z.literal("inbox-register-v1").optional(),
    registerSchedules: z.literal("register-close-v1").optional(),
  })
  .strict();
export type Discovery = z.infer<typeof discoverySchema>;
export type Options = {
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

export async function readJson(
  origin: string,
  path: string,
  options: Options,
  token?: string,
  request?: {
    method: "POST" | "DELETE";
    body?: unknown;
    acceptErrorStatuses?: (409 | 410 | 428)[];
  },
) {
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort();
  options.signal?.addEventListener("abort", cancel, { once: true });
  if (options.signal?.aborted) cancel();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? 10_000);
  try {
    if (controller.signal.aborted) throw new ConnectionError("cancelled");
    const url = origin + BUSINESS_PATH + path;
    const response = await (options.fetcher ?? fetch)(url, {
      method: request?.method ?? "GET",
      ...(request?.body ? { body: JSON.stringify(request.body) } : {}),
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(request?.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (response.redirected || (response.url && response.url !== url))
      throw new ConnectionError("invalidResponse");
    if (response.status === 401) throw new ConnectionError("signInRequired");
    if (response.status === 403) throw new ConnectionError("accessChanged");
    // A proxy may reject HTTPS discovery before the server advertises capabilities.
    if (response.status === 426 && path.split("?")[0] === "/discovery")
      throw new ConnectionError("invalidResponse");
    if ([404, 405, 426, 501].includes(response.status))
      throw new ConnectionError("unsupported");
    if (response.status === 409 && !request?.acceptErrorStatuses?.includes(409))
      throw new ConnectionError("conflict");
    if ([429, 503].includes(response.status))
      throw new ConnectionError("busy", response.status === 429);
    if (
      !response.ok &&
      !request?.acceptErrorStatuses?.some(
        (status) => status === response.status,
      )
    )
      throw new ConnectionError("unreachable", response.status >= 500);
    if (
      !response.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("application/json")
    )
      throw new ConnectionError("invalidResponse");
    const reader = response.body?.getReader();
    if (!reader) throw new ConnectionError("invalidResponse");
    const decoder = new TextDecoder();
    let raw = "",
      bytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 256_000) {
          await reader.cancel();
          throw new ConnectionError("invalidResponse");
        }
        raw += decoder.decode(chunk.value, { stream: true });
      }
      raw += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    if (controller.signal.aborted)
      throw new ConnectionError(timedOut ? "timeout" : "cancelled", timedOut);
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      throw new ConnectionError("invalidResponse");
    }
  } catch (error) {
    if (controller.signal.aborted)
      throw new ConnectionError(timedOut ? "timeout" : "cancelled", timedOut);
    if (error instanceof ConnectionError) throw error;
    throw new ConnectionError("unreachable", true);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}

export async function discoverBusinessServer(
  address: string,
  options: Options & {
    owner?: boolean;
    items?: boolean;
    insights?: boolean;
    rankedItems?: boolean;
    sales?: boolean;
    orders?: boolean;
    offers?: boolean;
    decisions?: boolean;
    receiptFacts?: boolean;
    customers?: boolean;
    approvals?: boolean;
    registerSessions?: boolean;
    stock?: boolean;
    stockAlertPreferences?: boolean;
    stockAlerts?: boolean;
    wording?: boolean;
  } = {},
): Promise<Discovery> {
  const origin = communityOrigin(address);
  const query = new URLSearchParams();
  if (options.offers) query.set("offers", "1");
  if (options.owner) query.set("owner", "1");
  if (options.items) query.set("items", "1");
  if (options.wording) query.set("wording", "1");
  if (options.insights) query.set("insights", "1");
  if (options.rankedItems) query.set("rankedItems", "1");
  if (options.receiptFacts) query.set("receiptFacts", "1");
  if (options.decisions) query.set("decisions", "1");
  if (options.orders) query.set("orders", "1");
  if (options.sales) query.set("sales", "1");
  if (options.customers) {
    query.set("customers", "1");
    query.set("customerItems", "1");
  }
  if (options.approvals) query.set("approvals", "1");
  if (options.stock) query.set("stock", "1");
  if (options.stockAlerts) query.set("stockAlerts", "1");
  if (options.stockAlertPreferences) query.set("stockAlertPreferences", "1");
  if (options.registerSessions) query.set("registerSessions", "1");
  const parsed = discoverySchema.safeParse(
    await readJson(
      origin,
      "/discovery" + (query.size ? "?" + query.toString() : ""),
      options,
    ),
  );
  if (!parsed.success || parsed.data.issuer !== origin)
    throw new ConnectionError("unsupported");
  if (
    parsed.data.authorization === "business-cloud-pkce-v1" &&
    origin !== CLOUD_ORIGIN
  )
    throw new ConnectionError("unsupported");
  return parsed.data;
}

/** Every request retains the dedicated Business audience and exact origin. */
export function createReportingClient(
  address: string,
  token: string,
  options: Options & { fetcher: typeof fetch },
) {
  const origin = communityOrigin(address);
  // Business opaque tokens are deliberately distinct from existing POS JWTs.
  if (!/^pb1_[A-Za-z0-9_-]{43}$/.test(token))
    throw new ConnectionError("signInRequired");
  async function offerScope(context: BusinessContext, branchId: string) {
    const branch = context.branches.find((b) => b.id === branchId);
    if (
      !branch ||
      !context.capabilities.includes("reporting.manage") ||
      branch.currencyDigits !== 2
    )
      throw new ConnectionError("accessChanged");
    const discovery = await discoverBusinessServer(origin, {
      ...options,
      offers: true,
    });
    if (discovery.offers !== "branch-offers-v1")
      throw new ConnectionError("unsupported");
    return offerResponses(context.businessId, branchId, branch.currency);
  }
  return {
    async offers(context: BusinessContext, branchId: string, cursor?: string) {
      if (cursor !== undefined && !/^[a-f0-9]{24}$/.test(cursor))
        throw new ConnectionError("invalidResponse");
      const schema = await offerScope(context, branchId);
      const query = new URLSearchParams({
        branchId,
        ...(cursor ? { cursor } : {}),
      });
      const result = schema.page.safeParse(
        await readJson(origin, "/offers?" + query, options, token),
      );
      if (
        !result.success ||
        (cursor && result.data.rows.some((row) => row.id >= cursor))
      )
        throw new ConnectionError("invalidResponse");
      return result.data;
    },
    async saveOffer(
      context: BusinessContext,
      branchId: string,
      value: OfferCommand,
    ) {
      const command = offerCommand.safeParse(value);
      if (!command.success) throw new ConnectionError("invalidResponse");
      const schema = await offerScope(context, branchId);
      const result = schema.saved.safeParse(
        await readJson(origin, "/offers", options, token, {
          method: "POST",
          body: { branchId, ...command.data },
        }),
      );
      if (!result.success || !matchesCommand(result.data.offer, command.data))
        throw new ConnectionError("invalidResponse");
      return result.data.offer;
    },
    async receipts(
      context: BusinessContext,
      branchId: string,
      range: ReportRange | null,
      request: { id?: string; cursor?: string; orders?: boolean } = {},
    ) {
      const { id, cursor } = request;
      if (
        !canReadReceipts(context) ||
        !context.branches.some((b) => b.id === branchId)
      )
        throw new ConnectionError("accessChanged");
      if (
        (id !== undefined && !/^[a-f0-9]{24}$/.test(id)) ||
        (cursor !== undefined && !/^[A-Za-z0-9_-]{1,512}$/.test(cursor)) ||
        (cursor && id)
      )
        throw new ConnectionError("invalidResponse");
      const discovery = await discoverBusinessServer(origin, {
        ...options,
        insights: true,
        sales: true,
        orders: true,
        decisions: Boolean(id && request.orders),
        receiptFacts: Boolean(id && !request.orders),
      });
      const facts = Boolean(
        id && !request.orders && discovery.receiptFacts === "receipt-facts-v1",
      );
      const decisions = Boolean(
        id &&
        request.orders &&
        discovery.orderDecisions === "order-decisions-v1",
      );
      const supportsOrders = discovery.onlineOrders === "online-orders-v1";
      if (
        (request.orders && !supportsOrders) ||
        discovery.salesReporting !== "receipt-history-v1"
      )
        throw new ConnectionError("unsupported");
      const query = new URLSearchParams({
        branchId,
        ...(range ?? { period: "all" }),
        ...(decisions ? { decisions: "1" } : {}),
        ...(facts ? { receiptFacts: "1" } : {}),
        ...(supportsOrders
          ? { orders: request.orders ? "only" : "include" }
          : {}),
        ...(cursor ? { cursor } : {}),
      });
      const raw = await readJson(
        origin,
        "/sales" + (id ? "/" + id : "") + "?" + query,
        options,
        token,
      );
      return validateReceipts(
        raw,
        context,
        branchId,
        range,
        id,
        request.orders,
        facts,
        decisions,
      );
    },
    async decideOrder(
      context: BusinessContext,
      branchId: string,
      id: string,
      revision: string,
      decision: "accepted" | "rejected",
    ) {
      if (
        !canReadReceipts(context) ||
        !context.capabilities.includes("items.read") ||
        !context.capabilities.includes("tenders.read") ||
        !context.branches.some((b) => b.id === branchId)
      )
        throw new ConnectionError("accessChanged");
      if (
        !/^[a-f0-9]{24}$/.test(id) ||
        !/^[a-f0-9]{64}$/.test(revision) ||
        !["accepted", "rejected"].includes(decision)
      )
        throw new ConnectionError("invalidResponse");
      const discovery = await discoverBusinessServer(origin, {
        ...options,
        insights: true,
        sales: true,
        orders: true,
        decisions: true,
      });
      if (
        discovery.orderDecisions !== "order-decisions-v1" ||
        discovery.onlineOrders !== "online-orders-v1" ||
        discovery.salesReporting !== "receipt-history-v1"
      )
        throw new ConnectionError("unsupported");
      const response = await readJson(
        origin,
        "/sales/" + id + "/approval",
        options,
        token,
        { method: "POST", body: { branchId, revision, decision } },
      );
      const result = z
        .object({
          schemaVersion: z.literal(1),
          branchId: z.literal(branchId),
          businessId: z.literal(context.businessId),
          id: z.literal(id),
          state: z.literal(decision),
        })
        .strict()
        .safeParse(response);
      if (!result.success) throw new ConnectionError("invalidResponse");
      return result.data;
    },
    async insights(
      context: BusinessContext,
      branchId: string,
      range: ReportRange | null,
      customerOffset?: number,
      probeCustomers = false,
      itemOffset = 0,
      rankingOffset?: number,
    ) {
      const customers = customerOffset !== undefined;
      if (
        rankingOffset !== undefined &&
        (customers ||
          !context.capabilities.includes("items.read") ||
          !validCustomerOffset(rankingOffset))
      )
        throw new ConnectionError("unsupported");
      if (!validCustomerOffset(itemOffset) || (!customers && itemOffset))
        throw new ConnectionError("unsupported");
      if (
        customers &&
        (!canReadCustomerSales(context) || !validCustomerOffset(customerOffset))
      )
        throw new ConnectionError("accessChanged");
      if (
        !context.capabilities.includes("overview.read") ||
        !context.branches.some((b) => b.id === branchId)
      )
        throw new ConnectionError("accessChanged");
      const discovery = await discoverBusinessServer(origin, {
        ...options,
        insights: true,
        rankedItems: rankingOffset !== undefined,
        customers:
          customers || (probeCustomers && canReadCustomerSales(context)),
      });
      const ranked =
        discovery.rankedItemPaging === "ranked-items-v1"
          ? rankingOffset
          : undefined;
      if (rankingOffset && ranked === undefined)
        throw new ConnectionError("unsupported");
      if (itemOffset && discovery.customerItemPaging !== "customer-items-v1")
        throw new ConnectionError("unsupported");
      if (customers && discovery.customerReporting !== "customer-sales-v1")
        throw new ConnectionError("unsupported");
      if (discovery.insightReporting !== "bounded-insights-v1")
        throw new ConnectionError("unsupported");
      const query = new URLSearchParams({
        branchId,
        ...(range ? range : { period: "all" }),
        ...(ranked !== undefined ? { rankingOffset: String(ranked) } : {}),
        ...(customers
          ? {
              customers: "1",
              ...(itemOffset ? { customerItemOffset: String(itemOffset) } : {}),
              ...(customerOffset
                ? { customerOffset: String(customerOffset) }
                : {}),
            }
          : {}),
      });
      const value = await readJson(
        origin,
        `/insights?${query}`,
        options,
        token,
      ).catch(async (error: unknown) => {
        if (
          customers &&
          error instanceof ConnectionError &&
          error.problem === "accessChanged"
        ) {
          // A customer-only denial must not sign out an authorized sales reader.
          // Confirm branch access before treating this as an optional report failure.
          query.delete("customers");
          query.delete("customerOffset");
          query.delete("customerItemOffset");
          const ordinary = await readJson(
            origin,
            `/insights?${query}`,
            options,
            token,
          );
          validateInsights(ordinary, context, branchId, range);
          throw new ConnectionError("unsupported");
        }
        throw error;
      });
      try {
        const report = validateInsights(
          value,
          context,
          branchId,
          range,
          customerOffset,
          itemOffset,
          ranked,
        );
        if (customers && !report.customers)
          throw Error("Missing customer report");
        return {
          ...report,
          customerItemPaging:
            discovery.customerItemPaging === "customer-items-v1",
          customerAvailable:
            discovery.customerReporting === "customer-sales-v1",
        };
      } catch {
        throw new ConnectionError("invalidResponse");
      }
    },
    async stock(context: BusinessContext, branchId: string) {
      if (
        !context.capabilities.includes("stock.read") ||
        !context.branches.some((branch) => branch.id === branchId)
      )
        throw new ConnectionError("accessChanged");
      const value = await readJson(
        origin,
        `/stock?${new URLSearchParams({ branchId })}`,
        options,
        token,
      );
      try {
        return validatePreparedStock(value, context, branchId);
      } catch {
        throw new ConnectionError("invalidResponse");
      }
    },
    async items(
      context: BusinessContext,
      branchId: string,
      businessDate: string,
    ) {
      if (
        !context.capabilities.includes("overview.read") ||
        !context.capabilities.includes("items.read") ||
        !context.branches.some((branch) => branch.id === branchId)
      )
        throw new ConnectionError("accessChanged");
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
        !Number.isFinite(Date.parse(businessDate)) ||
        new Date(businessDate).toISOString().slice(0, 10) !== businessDate
      )
        throw new ConnectionError("invalidResponse");
      const query = new URLSearchParams({ businessDate, branchId });
      const value = await readJson(origin, `/items?${query}`, options, token);
      try {
        return validatePreparedItems(value, context, branchId, businessDate);
      } catch {
        throw new ConnectionError("invalidResponse");
      }
    },
    async context(): Promise<BusinessContext> {
      const parsed = contextSchema.safeParse(
        await readJson(origin, "/context", options, token),
      );
      if (!parsed.success) throw new ConnectionError("invalidResponse");
      return parsed.data;
    },
    async overview(
      context: BusinessContext,
      branchIds: string[],
      businessDate: string,
      version: 1 | 2 = 1,
    ) {
      if (
        !context.capabilities.includes("overview.read") ||
        !branchIds.length ||
        new Set(branchIds).size !== branchIds.length ||
        branchIds.length > 100 ||
        branchIds.some((id) => !context.branches.some((b) => b.id === id))
      )
        throw new ConnectionError("accessChanged");
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
        !Number.isFinite(Date.parse(businessDate)) ||
        new Date(businessDate).toISOString().slice(0, 10) !== businessDate
      )
        throw new ConnectionError("invalidResponse");
      const query = new URLSearchParams({ businessDate });
      branchIds.forEach((id) => query.append("branchId", id));
      const value = await readJson(
        origin,
        `/overview?${query}`,
        options,
        token,
      );
      try {
        const result =
          version === 2
            ? validatePreparedOverview(value, context, branchIds, businessDate)
            : validateOverview(value, context, branchIds);
        if (result.businessDate !== businessDate)
          throw new Error("Date mismatch");
        return result;
      } catch {
        throw new ConnectionError("invalidResponse");
      }
    },
  };
}
