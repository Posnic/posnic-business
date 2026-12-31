import { branchSnapshot } from "../domain/branchSnapshot";
import { locationLabels } from "../domain/locationLabels";
import {
  transferAction,
  transferChange,
  transferEvent,
  transferStatus,
} from "../domain/transferDisplay";
import { PageInput } from "./PageInput";
import { MovementHistory } from "./MovementHistory";
import { formatStockQuantity } from "../domain/quantity";
import type { Location } from "../domain/owner";
import React, { useEffect, useState, useRef } from "react";
import {
  Keyboard,
  type ScrollView,
  AppState,
  Text,
  View,
  useColorScheme,
} from "react-native";
import { randomUUID } from "expo-crypto";
import { Button, Card } from "./ui";
import type { Credential } from "../services/sessionVault";
import type { BusinessContext } from "../domain/contracts";
import { formatMoney } from "../domain/money";
import {
  type Summary,
  appendMovements,
  type Transfer,
  type Action,
  totals,
  operation,
  permits,
  shortRef,
} from "../domain/owner";
import { ownerClient } from "../services/owner";
import { businessFetch } from "../platform/network";
import { ConnectionError } from "../services/businessConnection";
import { t, getFormatLocale } from "../i18n";
// Retain only an operation identifier while this exact credential remains in memory.
// A lost response never triggers a second POST.
const pending = new WeakMap<Credential, Map<string, string>>();
function stamp(value: string, zone: string) {
  return new Intl.DateTimeFormat(getFormatLocale(), {
    timeZone: zone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
type Client = ReturnType<typeof ownerClient>;
type Result<K extends keyof Client> = Awaited<ReturnType<Client[K]>>;
type Props = {
  context: BusinessContext;
  credential: Credential;
  branch: string | null;
  onAccessLost: () => void;
  select: (id: string) => void;
  inventoryOnly?: boolean;
  initialStockTerm?: string;
  onPrimary?: (branch: string | null) => void;
  reviewStock?: () => void;
  reviewApprovals?: () => void;
};
function Label({ children }: { children: React.ReactNode }) {
  const dark = useColorScheme() === "dark";
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={{ fontSize: 16, color: dark ? "#eef5fa" : "#172b37" }}
    >
      {children}
    </Text>
  );
}
export function Field({
  label,
  value,
  change,
  numeric = false,
  disabled = false,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  numeric?: boolean;
  disabled?: boolean;
}) {
  const dark = useColorScheme() === "dark";
  return (
    <View style={{ gap: 4 }}>
      <Label>{label}</Label>
      <PageInput
        accessibilityLabel={label}
        value={value}
        editable={!disabled}
        maxLength={128}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={numeric ? "number-pad" : "default"}
        onChangeText={(v) => {
          if (!numeric || /^\d*$/.test(v)) change(v);
        }}
        style={{
          minHeight: 48,
          padding: 10,
          borderWidth: 1,
          borderRadius: 10,
          borderColor: "#78939a",
          color: dark ? "white" : "#172b37",
          fontSize: 17,
        }}
      />
    </View>
  );
}
export const ReviewScroll =
  React.createContext<React.RefObject<ScrollView | null> | null>(null);

export function OwnerPanel(props: Props) {
  const [epoch, reload] = useState(0),
    [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );
    const timer = setTimeout(
      () => setActive(false),
      Math.max(
        0,
        Math.min(
          2147483647,
          Date.parse(props.credential.expiresAt) - Date.now(),
        ),
      ),
    );
    return () => {
      listener.remove();
      clearTimeout(timer);
    };
  }, [props.credential.expiresAt]);
  if (!active || Date.now() >= Date.parse(props.credential.expiresAt))
    return null;
  return <Report {...props} key={epoch} refresh={() => reload((n) => n + 1)} />;
}
function Report({
  context,
  credential,
  branch,
  onAccessLost,
  select,
  inventoryOnly,
  initialStockTerm,
  onPrimary,
  reviewStock,
  reviewApprovals,
  refresh,
}: Props & { refresh: () => void }) {
  const [seed] = useState(initialStockTerm);
  const night = useColorScheme() === "dark";
  const names = locationLabels(context.branches, t("allBranches"));
  const [controller] = useState(() => new AbortController());
  const [api] = useState(() =>
    ownerClient(credential, context, {
      fetcher: businessFetch,
      signal: controller.signal,
    }),
  );
  const [unsupported, absent] = useState(false);
  const [data, set] = useState<Summary>(),
    [fallback, compare] = useState<Result<"compare">>(),
    [offset, page] = useState(0);
  const scroll = React.useContext(ReviewScroll);
  const [company, setCompany] = useState<string>(),
    [sort, order] = useState(false),
    [error, fail] = useState(false);
  function filter(id?: string) {
    setCompany(id);
    scroll?.current?.scrollTo({ y: 0, animated: false });
  }
  const [expired, expire] = useState(false);
  const lost = useRef(onAccessLost);
  lost.current = onAccessLost;
  useEffect(() => () => controller.abort(), [controller]);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      controller.abort();
      expire(true);
    }, 300000);
    async function run() {
      try {
        if (!offset) {
          try {
            const value = await api.summary();
            if (current) set(value);
            return;
          } catch (e) {
            if (!(e instanceof ConnectionError && e.problem === "unsupported"))
              throw e;
          }
        }
        if (branch || context.branches.length === 1) absent(true);
        if (!branch && context.branches.length > 1) {
          const values = await api.compare(offset);
          if (current) compare(values);
        }
      } catch (e) {
        if (current && !controller.signal.aborted) {
          if (
            e instanceof ConnectionError &&
            ["signInRequired", "accessChanged"].includes(e.problem)
          )
            lost.current();
          else fail(true);
        }
      }
    }
    void run();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, offset]);
  const selectedId =
    branch ??
    (context.branches.length === 1 ? context.branches[0]?.id : undefined);
  const primary =
    !expired &&
    !error &&
    data?.rows.find(
      (row) => row.branchId === selectedId && row.netMinor != null,
    );
  useEffect(() => {
    if (!onPrimary) return;
    onPrimary(primary ? primary.branchId : null);
    return () => onPrimary(null);
  }, [primary, onPrimary]);
  if (expired || error)
    return (
      <Button
        label={t("refresh")}
        description={t("summaryUnavailable")}
        onPress={refresh}
      />
    );
  if (fallback) {
    const rows = fallback.map((report, i) => {
      const branch = context.branches[offset + i]!;
      const name = names.get(branch.id) ?? branch.name;
      if (!report)
        return { branch, label: name, description: t("summaryUnavailable") };
      const snapshot = branchSnapshot(report, branch.timezone);
      return {
        branch,
        label: name + " · " + snapshot.amount,
        description:
          snapshot.when +
          "\n" +
          t(
            report.freshness.state === "partial"
              ? "summaryPartial"
              : "summaryDelayed",
          ),
      };
    });
    const shared =
      rows.length > 1 &&
      fallback.every(Boolean) &&
      rows.every((row) => row.description === rows[0]!.description);
    return (
      <Card>
        <Label>{t("salesAfterReturns")}</Label>
        {shared && <Label>{rows[0]!.description}</Label>}
        {rows.map(({ branch, label, description }) => (
          <Button
            secondary
            key={branch.id}
            label={label}
            description={shared ? undefined : description}
            onPress={() => select(branch.id)}
          />
        ))}
        {offset > 0 && (
          <Button
            label={t("previous")}
            onPress={() => {
              compare(undefined);
              page(offset - 6);
            }}
          />
        )}
        {offset + 6 < context.branches.length && (
          <Button
            label={t("next")}
            onPress={() => {
              compare(undefined);
              page(offset + 6);
            }}
          />
        )}
        <Button secondary label={t("refresh")} onPress={refresh} />
      </Card>
    );
  }
  if (unsupported) return null;
  if (!data || !data.rows.length)
    return branch || context.branches.length === 1 ? null : (
      <Label>{t(data ? "noAccess" : "summaryLoading")}</Label>
    );
  const companies = [...new Set(data.rows.map((r) => r.companyId))].sort();
  const rows = data.rows.filter(
    (r) =>
      (!branch || r.branchId === branch) &&
      (!company || r.companyId === company),
  );
  if (inventoryOnly) {
    const source = rows.length === 1 ? rows[0] : undefined;
    return source?.actions?.includes("stock") &&
      context.capabilities.includes("stock.read") ? (
      <View style={{ gap: 12 }}>
        <Label>Movements and transfers · {source.name}</Label>
        <Inventory
          initialTerm={seed}
          key={source.branchId}
          credential={credential}
          api={api}
          data={data}
          id={source.branchId}
          onAccessLost={onAccessLost}
          signal={controller.signal}
        />
        <Button secondary label="Refresh inventory" onPress={refresh} />
      </View>
    ) : null;
  }
  if (sort)
    rows.sort(
      (a, b) =>
        a.currency.localeCompare(b.currency) ||
        a.precision - b.precision ||
        a.start.localeCompare(b.start) ||
        a.end.localeCompare(b.end) ||
        (b.netMinor ?? -Infinity) - (a.netMinor ?? -Infinity),
    );
  return (
    <View style={{ gap: 12 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 6,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{
            fontWeight: "700",
            fontSize: 21,
            color: night ? "#eef5fa" : "#172b37",
          }}
        >
          {t("today")}
        </Text>
        <Button
          secondary
          label={selectedId ? "Refresh totals" : "Refresh locations"}
          onPress={refresh}
        />
      </View>
      {rows.length > 1 &&
        totals(rows).map(({ row, count, net, provisional }, i) => {
          const amount = net ?? provisional;
          return (
            <View
              testID="location-total"
              key={i}
              style={{
                backgroundColor: night ? "#163b78" : "#124eae",
                borderRadius: 16,
                padding: 18,
                gap: 6,
              }}
            >
              <Text
                style={{ color: "#e7f2ff", fontSize: 15, fontWeight: "600" }}
              >
                {t("salesAfterReturns")} · {row.currency}
              </Text>
              <Text
                selectable
                style={{ color: "#fff", fontSize: 32, fontWeight: "700" }}
              >
                {amount === null
                  ? "—"
                  : formatMoney(amount, row.currency, row.precision)}
              </Text>
              {net === null && (
                <Text
                  style={{ color: "#ffefbc", fontSize: 15, fontWeight: "600" }}
                >
                  {amount === null
                    ? "Incomplete branch data"
                    : t("summaryPartial")}
                </Text>
              )}
              <Text style={{ color: "#e7f2ff", fontSize: 14 }}>
                {count === 1
                  ? (names.get(row.branchId) ?? row.name)
                  : count + " branches"}
                {company
                  ? " · Company " + shortRef(company, companies)
                  : companies.length > 1
                    ? " · separate books"
                    : ""}
              </Text>
              <Text style={{ color: "#e7f2ff", fontSize: 13 }}>
                {stamp(row.start, row.zone)} – {stamp(row.end, row.zone)} ·{" "}
                {row.zone}
              </Text>
            </View>
          );
        })}
      {!branch && companies.length > 1 && (
        <Card>
          <Label>Compare branches by company</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button
              secondary={!!company}
              label="All companies"
              onPress={() => filter(undefined)}
            />
            {companies.map((c) => (
              <Button
                key={c}
                secondary={company !== c}
                label={"Company " + shortRef(c, companies)}
                onPress={() => filter(c)}
              />
            ))}
          </View>
        </Card>
      )}

      {rows.length > 1 && (
        <Button
          secondary
          label={sort ? "Original order" : "Sort by sales"}
          onPress={() => order(!sort)}
        />
      )}
      {rows.map((r) => (
        <Card key={r.branchId}>
          {rows.length === 1 ? (
            <View
              style={{
                backgroundColor: night ? "#163b78" : "#124eae",
                borderRadius: 16,
                padding: 18,
                gap: 6,
              }}
            >
              <Text
                style={{ color: "#e7f2ff", fontSize: 15, fontWeight: "600" }}
              >
                {t("salesAfterReturns")}
              </Text>
              <Text
                selectable
                style={{ color: "#fff", fontSize: 32, fontWeight: "700" }}
              >
                {r.netMinor == null
                  ? "—"
                  : formatMoney(r.netMinor, r.currency, r.precision)}
              </Text>
              <Text style={{ color: "#e7f2ff", fontSize: 14 }}>
                {names.get(r.branchId) ?? r.name} · {r.currency}
              </Text>
            </View>
          ) : (
            <>
              <Label>
                {names.get(r.branchId) ?? r.name} · {r.currency}
              </Label>
              <Label>
                {t("salesAfterReturns")} ·{" "}
                {r.netMinor == null
                  ? "—"
                  : formatMoney(r.netMinor, r.currency, r.precision)}
              </Label>
            </>
          )}
          {r.completedSales != null && (
            <Label>
              {t("issuedBills")} · {r.completedSales}
            </Label>
          )}
          {r.refundsMinor != null && (
            <Label>
              {t("returnsOnDay")} ·{" "}
              {formatMoney(r.refundsMinor, r.currency, r.precision)}
            </Label>
          )}
          {r.approvals &&
            (selectedId && reviewApprovals && r.approvals.length > 0 ? (
              <Button
                secondary
                label={t("approvals") + " · " + r.approvals.length}
                onPress={reviewApprovals}
              />
            ) : (
              <Label>
                {t("approvals")} · {r.approvals.length}
              </Label>
            ))}
          {r.lowStock !== undefined && (
            <StockSnapshot
              snapshot={r.lowStock}
              coverage={r.stockCoverage}
              zone={r.zone}
              review={selectedId ? reviewStock : undefined}
            />
          )}
          {r.cashVarianceMinor != null && (
            <Label>
              Cash difference ·{" "}
              {formatMoney(r.cashVarianceMinor, r.currency, r.precision)}
            </Label>
          )}
          <Label>
            {r.coverage === "complete"
              ? null
              : r.coverage === "stale"
                ? t("summaryDelayed") + " · "
                : r.coverage === "partial"
                  ? t("summaryPartial") + " · "
                  : "Sales unavailable · "}
            Updated {r.observedAt ? stamp(r.observedAt, r.zone) : "—"} ·{" "}
            {r.zone}
          </Label>

          {rows.length === 1 &&
            r.closes?.map((c) => (
              <Label key={c.id}>
                {c.name ?? c.id} · {stamp(c.at, r.zone)}
                {"\n"}Expected{" "}
                {c.expected == null
                  ? "—"
                  : formatMoney(c.expected, r.currency, r.precision)}{" "}
                · counted{" "}
                {c.counted == null
                  ? "—"
                  : formatMoney(c.counted, r.currency, r.precision)}{" "}
                · difference{" "}
                {c.variance == null
                  ? "—"
                  : formatMoney(c.variance, r.currency, r.precision)}
              </Label>
            ))}
          {!branch && context.branches.length > 1 && (
            <Button
              secondary
              label={"Open " + (names.get(r.branchId) ?? r.name)}
              onPress={() => select(r.branchId)}
            />
          )}
        </Card>
      ))}
    </View>
  );
}

function Inventory({
  initialTerm,
  credential,
  api,
  data,
  id,
  onAccessLost,
  signal,
}: {
  credential: Credential;
  initialTerm?: string;
  api: Client;
  data: Summary;
  id: string;
  onAccessLost: () => void;
  signal: AbortSignal;
}) {
  const [query, search] = useState(initialTerm ?? ""),
    [items, list] = useState<Result<"search">>(),
    [history, show] = useState<Result<"history">>(),
    [item, pick] = useState("");
  const [busy, loading] = useState(false),
    lock = useRef(false),
    [notice, say] = useState("");
  const [ref, lookup] = useState(""),
    [detail, display] = useState<Transfer>(),
    [reason, explain] = useState(""),
    [resolution, justify] = useState(""),
    [to, target] = useState("");
  const [lines, update] = useState<{ sku: string; quantity: number }[]>([]);
  const [counts, count] = useState<
    Record<string, { quantity: number; damaged: number }>
  >({});
  const [confirm, review] = useState<Action | "request">(),
    [uncertain, setUncertain] = useState(
      () => pending.get(credential)?.get(id) ?? "",
    );
  const dark = useColorScheme() === "dark";
  const [transferView, showTransfers] = useState(Boolean(uncertain));
  const scroll = React.useContext(ReviewScroll);
  React.useLayoutEffect(() => {
    if (!confirm && !(transferView && detail)) return;
    Keyboard.dismiss();
    scroll?.current?.scrollTo({ y: 0, animated: false });
  }, [confirm, scroll, transferView, detail]);
  const [manual, setManual] = useState(false);
  function hold(op: string) {
    const entries = pending.get(credential) ?? new Map<string, string>();
    if (op) entries.set(id, op);
    else entries.delete(id);
    pending.set(credential, entries);
    if (op) showTransfers(true);
    setUncertain(op);
  }
  const source = data.rows.find((r) => r.branchId === id)!;
  const destinations = data.rows.filter(
    (r) =>
      r.companyId === source.companyId &&
      r !== source &&
      r.currency === source.currency &&
      r.precision === source.precision,
  );
  const transfers = destinations.some((d) =>
    permits(data, id, d.branchId, "transfers"),
  );
  const eligible = destinations.filter((d) =>
    permits(data, id, d.branchId, "request"),
  );
  const create = eligible.length > 0;
  const [audit, showAudit] = useState(false);
  const [recent, setRecent] = useState<Transfer[]>();
  const labels = locationLabels(
    data.rows.map((r) => ({ id: r.branchId, name: r.name })),
    t("allBranches"),
  );
  const name = (key: string) => labels.get(key) ?? "Unavailable location";
  function recentTransfers() {
    display(undefined);
    setManual(false);
    showAudit(false);
    count({});
    justify("");
    lookup("");
    setRecent(undefined);
    void run(async () => setRecent(await api.recent(data, id)));
  }
  async function run(task: () => Promise<void>, op?: string) {
    if (lock.current || signal.aborted) return;
    lock.current = true;
    loading(true);
    say("");
    try {
      if (op) hold(op);
      await task();
      if (op) hold("");
    } catch (e) {
      if (signal.aborted) return;
      if (
        e instanceof ConnectionError &&
        ["signInRequired", "accessChanged"].includes(e.problem)
      ) {
        onAccessLost();
        return;
      }
      if (op) {
        display(undefined);
        if (e instanceof ConnectionError && e.problem === "conflict") {
          hold("");
          say(
            "Refresh inventory and read the latest transfer before trying again.",
          );
        } else hold(op);
      } else
        say("Could not verify this record. Check the details and refresh.");
    } finally {
      lock.current = false;
      loading(false);
      review(undefined);
    }
  }
  useEffect(() => {
    if (initialTerm) find();
  }, []);
  function find(cursor?: string, term = query.trim()) {
    list(undefined);
    show(undefined);
    void run(async () => list(await api.search(data, id, term, cursor)));
  }
  function changes(key: string, cursor?: string) {
    const previous = cursor && item === key ? history : undefined;
    pick(key);
    if (!previous) show(undefined);
    void run(async () => {
      const page = await api.history(data, id, key, cursor);
      if (!signal.aborted) show(appendMovements(previous, page));
    });
  }
  function read(key = ref) {
    justify("");
    showAudit(false);
    display(undefined);
    count({});
    void run(async () => {
      const result = await api.detail(data, key.trim());
      if (![result.from, result.to].includes(id)) throw Error("Wrong location");
      display(result);
    });
  }
  function submit() {
    if (!confirm || busy || uncertain) return;
    const op = randomUUID();
    void run(async () => {
      const result =
        confirm === "request"
          ? await api.request(data, id, to, reason, lines, op)
          : await api.act(data, detail!, confirm, op, counts, resolution);
      display(result);
      showTransfers(true);
      justify("");
      setRecent(undefined);
      lookup(result.id);
      update([]);
      count({});
      list(undefined);
      show(undefined);
      explain("");
      target("");
    }, op);
  }
  if (confirm)
    return (
      <Card>
        <Label>Review {transferAction[confirm]}</Label>
        <Label>
          {confirm === "request" ? reason : "Reference · " + detail!.id}
        </Label>
        {(confirm === "hold" || confirm === "writeoff") && (
          <Label>{resolution}</Label>
        )}
        <Label>
          {name(confirm === "request" ? id : detail!.from)} →{" "}
          {name(confirm === "request" ? to : detail!.to)}
        </Label>
        {confirm === "request"
          ? lines.map((l) => (
              <Label key={l.sku}>
                {l.sku} · {l.quantity}
              </Label>
            ))
          : detail!.lines.map((l) => (
              <Label key={l.sku}>
                {l.sku} ·{" "}
                {confirm === "receive"
                  ? "Accept " +
                    (counts[l.sku]?.quantity ?? 0) +
                    " · damaged " +
                    (counts[l.sku]?.damaged ?? 0) +
                    " · remaining " +
                    (l.quantity -
                      l.received -
                      l.damaged -
                      (counts[l.sku]?.quantity ?? 0) -
                      (counts[l.sku]?.damaged ?? 0))
                  : confirm === "writeoff"
                    ? "Write off " + l.damaged
                    : l.quantity}
              </Label>
            ))}
        <Label>
          {confirm === "receive"
            ? "Accepted units go into destination stock. Damaged units stay quarantined."
            : confirm === "cancel"
              ? "This cancels the transfer before dispatch."
              : confirm === "writeoff"
                ? "This records the damaged units as a loss."
                : confirm === "hold"
                  ? "Keep outstanding stock in transit for investigation."
                  : "Availability is checked at dispatch. A request reserves no stock."}
        </Label>
        <Button
          label={"Confirm " + transferAction[confirm]}
          disabled={busy}
          onPress={submit}
        />
        <Button
          secondary
          label={t("cancel")}
          disabled={busy}
          onPress={() => review(undefined)}
        />
      </Card>
    );
  return (
    <View style={{ gap: 12 }}>
      {notice && <Label>{notice}</Label>}
      {transfers && (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Button
            label="Stock levels"
            secondary={transferView}
            disabled={busy || !!uncertain}
            onPress={() => showTransfers(false)}
          />
          <Button
            label="Transfers"
            secondary={!transferView}
            disabled={busy}
            onPress={() => {
              showTransfers(true);
              if (!recent && !detail && !uncertain)
                void run(async () => setRecent(await api.recent(data, id)));
            }}
          />
        </View>
      )}
      {uncertain && (
        <Label>
          Outcome unknown. Check the ledger before another action. Operation{" "}
          {uncertain}
        </Label>
      )}
      {!transferView && (
        <Card>
          <Field
            disabled={busy}
            label="Item, SKU or barcode"
            value={query}
            change={(v) => {
              search(v);
              list(undefined);
              show(undefined);
            }}
          />
          <Button
            label={"Search stock at " + source.name}
            disabled={busy || !query.trim() || query.trim().length > 80}
            onPress={() => find()}
          />
          {items?.truncated && (
            <Label>First 50 matches. Refine the search.</Label>
          )}
          {items?.items.length === 0 && (
            <>
              <Label>
                No exact match. Check capital letters or enter the barcode.
              </Label>
              {query.trim() !== query.trim().toUpperCase() &&
                query.trim().toUpperCase().length <= 80 && (
                  <Button
                    secondary
                    disabled={busy}
                    label={"Try " + query.trim().toUpperCase()}
                    onPress={() => {
                      const term = query.trim().toUpperCase();
                      search(term);
                      find(undefined, term);
                    }}
                  />
                )}
            </>
          )}
          {items?.items.map((i) => (
            <View key={i.itemId} style={{ gap: 8 }}>
              <Label>
                {i.name} · {i.sku} · {i.barcode ?? "—"}
              </Label>
              <Label>
                On hand {i.onHand ?? "—"} {i.unit} · incoming{" "}
                {i.incoming ?? "—"} · threshold {i.threshold ?? "—"}
              </Label>
              {i.threshold != null &&
                i.onHand != null &&
                i.onHand <= i.threshold && <Label>{t("lowStock")}</Label>}
              {i.valueMinor != null && (
                <Label>
                  Approved standard value ·{" "}
                  {formatMoney(i.valueMinor, source.currency, source.precision)}
                </Label>
              )}
              {i.unitCostMinor != null && (
                <Label>
                  Unit cost{" "}
                  {formatMoney(
                    i.unitCostMinor,
                    source.currency,
                    source.precision,
                  )}
                </Label>
              )}
              <Label>
                {i.observedAt
                  ? stamp(i.observedAt, source.zone)
                  : "Time unavailable"}{" "}
                · {source.zone}
              </Label>
              <Button
                secondary
                disabled={busy}
                label={"Movements · " + i.sku}
                onPress={() => changes(i.itemId)}
              />
              {item === i.itemId && history && (
                <MovementHistory
                  key={item}
                  history={history}
                  zone={source.zone}
                  unit={i.unit}
                  busy={busy}
                  older={() => changes(item, history.nextCursor!)}
                  close={() => {
                    show(undefined);
                    pick("");
                  }}
                />
              )}
              {create && !uncertain && (
                <Button
                  secondary
                  label={"Add " + i.sku + " to request"}
                  disabled={
                    busy ||
                    lines.length >= 30 ||
                    items.truncated ||
                    !!items.nextCursor ||
                    items.items.filter(
                      (x) =>
                        x.sku === i.sku ||
                        (!!x.barcode && x.barcode === i.barcode),
                    ).length !== 1 ||
                    lines.some((l) => l.sku === i.sku)
                  }
                  onPress={() =>
                    update([...lines, { sku: i.sku, quantity: 1 }])
                  }
                />
              )}
            </View>
          ))}
          {items?.nextCursor && (
            <Button
              secondary
              label={t("next")}
              disabled={busy}
              onPress={() => find(items.nextCursor!)}
            />
          )}
        </Card>
      )}
      {!transferView && create && !!lines.length && !uncertain && (
        <Card>
          <Label>From {name(id)}</Label>
          {eligible.map((d) => (
            <Button
              key={d.branchId}
              label={"To " + name(d.branchId)}
              secondary={to !== d.branchId}
              onPress={() => target(d.branchId)}
            />
          ))}
          {lines.map((l) => (
            <View key={l.sku}>
              <Field
                numeric
                label={l.sku + " · units"}
                value={String(l.quantity || "")}
                change={(v) =>
                  update(
                    lines.map((x) =>
                      x === l ? { ...l, quantity: Number(v) } : x,
                    ),
                  )
                }
              />
              <Button
                secondary
                label={"Remove " + l.sku}
                onPress={() => update(lines.filter((x) => x !== l))}
              />
            </View>
          ))}
          <Field label="Reason" value={reason} change={explain} />
          <Button
            label="Review request"
            disabled={
              busy ||
              !to ||
              !reason.trim() ||
              lines.some(
                (l) => !Number.isSafeInteger(l.quantity) || l.quantity < 1,
              )
            }
            onPress={() => review("request")}
          />
        </Card>
      )}
      {transfers && transferView && (
        <Card>
          {!detail && !uncertain && (
            <>
              {create && (
                <Button
                  label={
                    lines.length
                      ? "Continue transfer request"
                      : "Request a transfer"
                  }
                  secondary
                  disabled={busy}
                  onPress={() => showTransfers(false)}
                />
              )}
              <Button
                secondary
                label="Recent transfers"
                disabled={busy}
                onPress={recentTransfers}
              />
              {recent?.map((r) => (
                <Button
                  key={r.id}
                  label={name(r.from) + " → " + name(r.to)}
                  description={
                    r.lines.length +
                    " " +
                    (r.lines.length === 1 ? "item" : "items") +
                    " · " +
                    shortRef(
                      r.id,
                      recent.map((row) => row.id),
                    ) +
                    " · " +
                    transferStatus(r)
                  }
                  secondary
                  disabled={busy}
                  onPress={() => {
                    lookup(r.id);
                    read(r.id);
                  }}
                />
              ))}
              {recent?.length === 0 && <Label>No recent transfers here</Label>}
            </>
          )}
          {uncertain && (
            <Button
              label="Check operation"
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  const value = await api.lookup(data, uncertain);
                  if (![value.from, value.to].includes(id)) throw Error();
                  display(value);
                  lookup(value.id);
                  hold("");
                  count({});
                  update([]);
                  list(undefined);
                  show(undefined);
                  setRecent(undefined);
                })
              }
            />
          )}
          {!detail && !uncertain && (
            <>
              <Button
                secondary
                disabled={busy}
                label={manual ? "Hide reference search" : "Find by reference"}
                onPress={() => setManual(!manual)}
              />
              {manual && (
                <>
                  <Field
                    disabled={busy}
                    label="Transfer reference"
                    value={ref}
                    change={(v) => {
                      lookup(v);
                      display(undefined);
                    }}
                  />
                  <Button
                    disabled={busy || !ref.trim()}
                    label="Check transfer"
                    onPress={() => read()}
                  />
                </>
              )}
            </>
          )}
          {detail && !uncertain && (
            <>
              <Button
                label="Back to transfers"
                secondary
                disabled={busy}
                onPress={recentTransfers}
              />
              <Text
                accessibilityRole="header"
                style={{
                  fontSize: 21,
                  fontWeight: "700",
                  color: dark ? "#eef5fa" : "#172b37",
                }}
              >
                {name(detail.from)} → {name(detail.to)}
              </Text>
              <Label>
                {transferStatus(detail)} · Revision {detail.version}
              </Label>
              <Label>
                Reference ·{" "}
                {shortRef(detail.id, recent?.map((r) => r.id) ?? [detail.id])}
              </Label>
              {detail.status === "disputed" && (
                <Label>
                  Damaged units remain quarantined. Review the discrepancy with
                  the receiving location.
                </Label>
              )}
              {detail.reason && <Label>{detail.reason}</Label>}
              {detail.lines.map((l) => (
                <View key={l.sku}>
                  <Label>
                    {l.sku} · {l.unit} · requested {l.quantity} · accepted{" "}
                    {l.received} · damaged {l.damaged} · outstanding{" "}
                    {detail.status === "cancelled"
                      ? 0
                      : l.quantity - l.received - l.damaged}
                  </Label>
                  {l.inTransit != null && (
                    <Label>
                      In transit · {l.inTransit} {l.unit}
                    </Label>
                  )}
                  {l.unitCostMinor != null && (
                    <Label>
                      Unit cost ·{" "}
                      {formatMoney(
                        l.unitCostMinor,
                        source.currency,
                        source.precision,
                      )}
                    </Label>
                  )}
                  {detail.actions.includes("receive") &&
                    !uncertain &&
                    (["quantity", "damaged"] as const).map((k) => (
                      <Field
                        key={k}
                        numeric
                        label={
                          l.sku +
                          (k === "quantity" ? " · accept" : " · damaged")
                        }
                        value={String(counts[l.sku]?.[k] || "")}
                        change={(v) =>
                          count({
                            ...counts,
                            [l.sku]: {
                              quantity: counts[l.sku]?.quantity ?? 0,
                              damaged: counts[l.sku]?.damaged ?? 0,
                              [k]: Number(v),
                            },
                          })
                        }
                      />
                    ))}
                </View>
              ))}
              {detail.actions.some((a) => a === "hold" || a === "writeoff") &&
                !uncertain && (
                  <Field
                    label="Reason for hold or write-off"
                    value={resolution}
                    change={justify}
                  />
                )}
              {!uncertain &&
                detail.actions.map((step) => (
                  <Button
                    key={step}
                    disabled={
                      busy ||
                      (step === "receive" &&
                        !detail.lines.some(
                          (l) =>
                            (counts[l.sku]?.quantity ?? 0) > 0 ||
                            (counts[l.sku]?.damaged ?? 0) > 0,
                        )) ||
                      ((step === "hold" || step === "writeoff") &&
                        !resolution.trim())
                    }
                    label={"Review " + transferAction[step]}
                    onPress={() => {
                      try {
                        operation(
                          detail,
                          step,
                          randomUUID(),
                          counts,
                          resolution,
                        );
                        review(step);
                      } catch {
                        say(
                          "Enter whole units within the outstanding balance.",
                        );
                      }
                    }}
                  />
                ))}
              <Button
                secondary
                label="Refresh transfer"
                disabled={busy}
                onPress={() => read(detail.id)}
              />
              {detail.timeline.length > 0 && (
                <Button
                  secondary
                  expanded={audit}
                  label={
                    audit
                      ? "Hide activity"
                      : "Show activity · " + detail.timeline.length
                  }
                  onPress={() => showAudit(!audit)}
                />
              )}
              {audit &&
                detail.timeline.map((e) => (
                  <Label key={e.operationId}>
                    {stamp(e.at, source.zone)} · {transferEvent(e.action)} ·{" "}
                    {shortRef(
                      e.actor,
                      detail.timeline.map((v) => v.actor),
                    )}{" "}
                    {e.reason ?? ""}
                    {e.changes.map((c) => "\n" + transferChange(c)).join("")}
                  </Label>
                ))}
            </>
          )}
        </Card>
      )}
    </View>
  );
}

function StockSnapshot({
  snapshot,
  coverage,
  zone,
  review,
}: {
  snapshot: Location["lowStock"];
  coverage: Location["stockCoverage"];
  zone: string;
  review?: () => void;
}) {
  const [expanded, expand] = useState(false);
  if (!snapshot) return <Label>{t("lowStock")} · Unavailable</Label>;
  const label =
    snapshot.count === 0 && coverage?.unavailable
      ? t("stockNoKnownLow")
      : t("lowStock") + " · " + snapshot.count;
  const updated = snapshot.state + " · " + stamp(snapshot.at, zone);
  if (!review || !snapshot.count)
    return (
      <Label>
        {label} · {updated}
      </Label>
    );
  return (
    <View style={{ gap: 8 }}>
      <Button
        secondary
        label={expanded ? "Hide low stock" : label}
        expanded={expanded}
        description={updated}
        onPress={() => expand(!expanded)}
      />
      {expanded && (
        <>
          <Label>
            Check current quantities before reordering. This snapshot may be
            incomplete.
          </Label>
          {snapshot.items.slice(0, 5).map((item, i) => (
            <View key={i} style={{ gap: 3 }}>
              <Label>{item.name}</Label>
              <Label>
                Available {formatStockQuantity(item.availableMilli)} {item.unit}{" "}
                · Threshold {formatStockQuantity(item.thresholdMilli)}{" "}
                {item.unit}
              </Label>
            </View>
          ))}
          {snapshot.items.length === 0 ? (
            <Label>Item details unavailable.</Label>
          ) : snapshot.count > 5 || snapshot.items.length < snapshot.count ? (
            <Label>
              Showing {Math.min(snapshot.items.length, 5)} of {snapshot.count}{" "}
              flagged items
            </Label>
          ) : null}
          <Button label="Open inventory" onPress={review} />
        </>
      )}
    </View>
  );
}
