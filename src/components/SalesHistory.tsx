import { Ionicons } from "@expo/vector-icons";
import { reportRange, type ReportPeriod } from "../domain/reportPeriod";
import React, { useState, useRef, useEffect } from "react";
import {
  BackHandler,
  Keyboard,
  FlatList,
  TextInput,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  View,
  Text,
  useColorScheme,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { type BusinessContext } from "../domain/contracts";
import { type ReportRange } from "../domain/reportPeriod";
import {
  type OrderDetail,
  type Receipt,
  type SaleDetail,
  follows,
} from "../domain/receipts";
import { type Credential } from "../services/sessionVault";
import {
  createReportingClient,
  ConnectionError,
} from "../services/businessConnection";
import { businessFetch } from "../platform/network";
import { formatMoney } from "../domain/money";
import { formatQuantity } from "../domain/quantity";
import { getFormatLocale } from "../i18n";
import { Button, Card } from "./ui";

export function orderLabels(o: NonNullable<Receipt["online"]>) {
  const channel = {
    online: "Online",
    marketplace: "Marketplace",
    ecommerce: "E-commerce",
  }[o.channel];
  const method =
    o.fulfilment &&
    {
      pickup: "Pickup",
      delivery: "Delivery",
      dine_in: "Dine-in",
      takeaway: "Takeaway",
    }[o.fulfilment];
  const state = {
    pending: "Awaiting approval",
    accepted: "Accepted",
    placed: "Placed",
    cancelled: "Cancelled",
    rejected: "Rejected",
  }[o.state];
  const paid =
    o.payment &&
    {
      paid: "Paid",
      partial: "Partly paid",
      unpaid: "Unpaid",
      cancelled: "Payment cancelled",
    }[o.payment];
  return { channel, method, state, paid };
}

type Props = {
  embedded?: boolean;
  initialId?: string;
  orders: boolean;
  restaurant?: boolean;
  context: BusinessContext;
  credential: Credential;
  branch: BusinessContext["branches"][number];
  range: ReportRange | null;
  onAccessLost: () => void;
  close: (decisionAttempted?: boolean) => void;
};
export function BillFilter({
  withRefunds,
  setWithRefunds,
}: {
  withRefunds: boolean;
  setWithRefunds: (value: boolean) => void;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 6,
      }}
    >
      <Button
        label="All bills"
        selected={!withRefunds}
        onPress={() => setWithRefunds(false)}
      />
      <Button
        label="With refunds"
        selected={withRefunds}
        onPress={() => setWithRefunds(true)}
      />
    </View>
  );
}

export function ReceiptSearch({
  query,
  search,
  kind,
}: {
  query: string;
  search: (value: string) => void;
  kind: "branch" | "order" | "bill";
}) {
  const dark = useColorScheme() === "dark";
  const label =
    kind === "branch"
      ? "Search loaded receipts"
      : kind === "bill"
        ? "Search loaded bills"
        : "Search loaded orders";
  const muted = dark ? "#b5c9d1" : "#485f6b";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderColor: muted,
        borderWidth: 1,
        borderRadius: 10,
        paddingStart: 10,
      }}
    >
      <Ionicons name="search-outline" size={18} color={muted} />
      <TextInput
        accessibilityLabel={label}
        placeholder={
          kind === "branch"
            ? "Find loaded bill or branch"
            : kind === "order"
              ? "Find loaded order number"
              : "Find loaded bill number"
        }
        placeholderTextColor={muted}
        autoCorrect={false}
        autoCapitalize="none"
        maxLength={128}
        returnKeyType="search"
        value={query}
        onChangeText={search}
        style={{
          color: dark ? "#f3f7fa" : "#142f3c",
          fontSize: 16,
          flex: 1,
          minWidth: 0,
          padding: 10,
          minHeight: 44,
        }}
      />
      {!!query && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => search("")}
          style={{
            minWidth: 44,
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons name="close-circle" size={21} color={muted} />
        </Pressable>
      )}
    </View>
  );
}
export function SalesHistory(props: Props) {
  const [filter, setFilter] = useState(!!props.initialId);
  const [dates, setDates] = useState<ReportRange | null>(null);
  return (
    <History
      key={JSON.stringify([filter, dates])}
      pickDates={setDates}
      {...props}
      range={props.embedded ? dates : props.range}
      filtered={props.embedded ? !!dates : filter}
      toggle={() => setFilter(!filter)}
    />
  );
}
function History({
  pickDates,
  embedded,
  initialId,
  orders,
  restaurant,
  context,
  credential,
  branch,
  range,
  onAccessLost,
  close,
  filtered,
  toggle,
}: Props & {
  pickDates: (r: ReportRange | null) => void;
  filtered: boolean;
  toggle: () => void;
}) {
  // The full-screen iOS modal can lose the native safe-area provider.
  // Read the presenting screen's insets before entering the modal.
  const insets = useSafeAreaInsets();
  const ios = Platform.OS === "ios";
  const Frame = ios || embedded ? View : SafeAreaView;
  const dark = useColorScheme() === "dark";
  const ink = { color: dark ? "#eef5f6" : "#142f3c", fontSize: 16 };
  const bold = { ...ink, fontWeight: "700" as const, fontSize: 19 };
  const [rows, setRows] = useState<Receipt[]>([]);
  const [view, setView] = useState<
    "all" | "pending" | "delivery" | "pickup" | "dine_in" | "takeaway"
  >("all");
  const [query, search] = useState("");
  const [withRefunds, setWithRefunds] = useState(false);
  const term = query.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      r.number.toLowerCase().includes(term) &&
      (!withRefunds || ("refundsMinor" in r && r.refundsMinor > 0)) &&
      (view === "all" ||
        (view === "pending"
          ? r.online?.state === "pending"
          : r.online?.fulfilment === view)),
  );
  const [cursor, setCursor] = useState<string | null>(null);
  const [id, select] = useState<string>();
  const [order, setOrder] = useState<OrderDetail>();
  type Choice = "accepted" | "rejected";
  const [choice, choose] = useState<Choice>();
  const [saving, setSaving] = useState(false);
  const changed = useRef(false);
  const [lineLimit, setLineLimit] = useState(20);
  const [sale, setSale] = useState<SaleDetail>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const [expires, setExpires] = useState(() =>
    Math.min(Date.now() + 60000, Date.parse(credential.expiresAt)),
  );
  const money = (n: number) =>
    formatMoney(n, branch.currency, branch.currencyDigits);
  const date = (r: Receipt) =>
    new Intl.DateTimeFormat(getFormatLocale(), {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: branch.timezone,
    }).format(new Date(r.date));
  const amount = (label: string, n: number) => (
    <View
      key={label}
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        gap: 8,
        flexWrap: "wrap",
      }}
    >
      <Text style={ink}>{label}</Text>
      <Text style={bold}>{money(n)}</Text>
    </View>
  );
  const source = (r: Receipt) => {
    const o = r.online;
    if (!o) return null;
    const { channel, method, state, paid } = orderLabels(o);
    return (
      <View style={{ gap: 4 }}>
        <Text style={ink}>{[channel, method].filter(Boolean).join(" · ")}</Text>
        <Text style={{ ...ink, fontWeight: "600" }}>
          {[state, paid].filter(Boolean).join(" · ")}
        </Text>
      </View>
    );
  };
  function cancel() {
    active.current?.abort();
    active.current = null;
  }
  function back() {
    if (saving) return;
    choose(undefined);
    cancel();
    if (id && !initialId && changed.current) {
      changed.current = false;
      void load();
      return;
    }
    if (!id || initialId) {
      close(changed.current);
      return;
    }
    select(undefined);
    setOrder(undefined);
    setSale(undefined);
    setPending(false);
    setError("");
  }
  async function decide() {
    if (!order?.decision || !id || !choice || active.current) return;
    if (Date.now() >= expires) {
      setOrder(undefined);
      setError("Refresh the order before deciding.");
      return;
    }
    const request = new AbortController();
    active.current = request;
    setSaving(true);
    changed.current = true;
    setRows([]);
    setCursor(null);
    try {
      await createReportingClient(credential.origin, credential.token, {
        fetcher: businessFetch,
        signal: request.signal,
      }).decideOrder(context, branch.id, id, order.decision.revision, choice);
      if (request.signal.aborted) return;
      active.current = null;
      setSaving(false);
      await load(id);
    } catch (e) {
      if (request.signal.aborted) return;
      active.current = null;
      setSaving(false);
      setOrder(undefined);
      choose(undefined);
      if (
        e instanceof ConnectionError &&
        ["accessChanged", "signInRequired"].includes(e.problem)
      ) {
        close();
        onAccessLost();
        return;
      }
      setError(
        e instanceof ConnectionError && e.problem === "conflict"
          ? "This order changed. Refresh to review its current details."
          : "Decision unconfirmed. Refresh the order to check its status before trying again.",
      );
    }
  }
  async function load(target?: string, after?: string) {
    if (active.current) return;
    if (Date.now() >= Date.parse(credential.expiresAt)) {
      onAccessLost();
      return;
    }
    const request = new AbortController();
    active.current = request;
    setError("");
    setPending(true);
    choose(undefined);
    select(target);
    setOrder(undefined);
    setSale(undefined);
    if (!target && !after) {
      setRows([]);
      setCursor(null);
    }
    try {
      const result = await createReportingClient(
        credential.origin,
        credential.token,
        { fetcher: businessFetch, signal: request.signal },
      ).receipts(context, branch.id, filtered ? range : null, {
        id: target,
        cursor: after,
        orders,
      });
      if (request.signal.aborted) return;
      if ("order" in result) {
        setOrder(result);
      } else if ("receipt" in result) {
        setLineLimit(20);
        setSale(result);
      } else {
        if (
          after &&
          result.rows.length &&
          (!follows(result.rows[0]!, rows[rows.length - 1]!) ||
            result.rows.some((r) => rows.some((old) => old.id === r.id)) ||
            result.nextCursor === after)
        )
          throw Error();
        setRows(after ? [...rows, ...result.rows] : result.rows);
        setCursor(result.nextCursor);
        if (!after)
          setExpires(
            Math.min(Date.now() + 60000, Date.parse(credential.expiresAt)),
          );
      }
    } catch (e) {
      if (request.signal.aborted) return;
      if (
        e instanceof ConnectionError &&
        ["accessChanged", "signInRequired"].includes(e.problem)
      ) {
        setRows([]);
        close();
        onAccessLost();
        return;
      }
      setError(
        e instanceof ConnectionError && e.problem === "unsupported"
          ? orders
            ? "Online orders are unavailable on this server."
            : "Sale history or this bill is unavailable on this server."
          : orders
            ? "Unable to load orders. Check your connection and retry."
            : "Unable to load sales. Check your connection and retry.",
      );
    } finally {
      if (!request.signal.aborted) {
        active.current = null;
        setPending(false);
      }
    }
  }
  useEffect(() => {
    void load(initialId);
    return cancel;
  }, []);
  useEffect(() => {
    const timer = setTimeout(
      () => {
        cancel();
        setSaving(false);
        choose(undefined);
        setRows([]);
        search("");
        setWithRefunds(false);
        setView("all");
        setOrder(undefined);
        setSale(undefined);
        select(undefined);
        setCursor(null);
        setPending(false);
        setError(
          orders
            ? "Orders have expired. Refresh for current orders."
            : "Sales have expired. Refresh for current figures.",
        );
      },
      Math.max(0, expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expires]);
  const status = (
    <>
      {pending && (
        <Text accessibilityLiveRegion="polite" style={ink}>
          {orders ? "Loading orders…" : "Loading sales…"}
        </Text>
      )}
      {!!error && (
        <>
          <Text accessibilityRole="alert" style={ink}>
            {error}
          </Text>
          <Button
            label={orders && id ? "Refresh order" : "Retry"}
            onPress={() =>
              void load(id, id ? undefined : (cursor ?? undefined))
            }
          />
        </>
      )}
    </>
  );
  useEffect(() => {
    if (!embedded || !id) return;
    const dismiss = () => {
      if (saving) return;
      if (choice) choose(undefined);
      else back();
    };
    if (Platform.OS === "web" && typeof document !== "undefined") {
      const escape = (event: KeyboardEvent) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.repeat ||
          event.isComposing
        )
          return;
        event.preventDefault();
        dismiss();
      };
      document.addEventListener("keydown", escape);
      return () => document.removeEventListener("keydown", escape);
    }
    if (Platform.OS !== "android") return;
    const handler = BackHandler.addEventListener("hardwareBackPress", () => {
      dismiss();
      return true;
    });
    return () => handler.remove();
  });
  const hasScope = embedded && context.branches.length > 1;
  const header = (
    <View style={{ paddingVertical: hasScope && !id ? 5 : 10, gap: 6 }}>
      {(!embedded || id) && (
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <Text accessibilityRole="header" style={bold}>
            {orders
              ? id
                ? "Order details"
                : "Online orders"
              : id
                ? "Sale details"
                : "All sales"}
          </Text>
          <Button
            secondary
            label={
              orders
                ? id
                  ? "Back to orders"
                  : "Close orders"
                : id
                  ? "Back to sales"
                  : "Close sales"
            }
            disabled={saving}
            onPress={back}
          />
        </View>
      )}
      {(!hasScope || id) && (
        <Text style={ink}>
          {branch.name} · {branch.timezone}
        </Text>
      )}
    </View>
  );
  const body = (
    <Frame
      accessibilityViewIsModal={!embedded}
      style={{
        flex: 1,
        backgroundColor: dark ? "#0e202a" : "#f3f7f8",
        paddingHorizontal: 16,
        ...(ios && !embedded
          ? {
              paddingTop: insets.top,
              paddingBottom: insets.bottom,
              paddingLeft: 16 + insets.left,
              paddingRight: 16 + insets.right,
            }
          : {}),
      }}
    >
      {!id && header}
      <View style={{ flex: 1, display: id ? "none" : "flex" }}>
        <FlatList
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          data={shown}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ paddingBottom: 32 }}
          onEndReachedThreshold={0.35}
          onEndReached={() => {
            if (
              !id &&
              !withRefunds &&
              !term &&
              view === "all" &&
              cursor &&
              !pending &&
              !error
            )
              void load(undefined, cursor);
          }}
          ListHeaderComponent={
            <View style={{ gap: 10, paddingBottom: 10 }}>
              {embedded ? (
                <Text style={[ink, { fontSize: 13, lineHeight: 19 }]}>
                  {hasScope ? branch.timezone + " · " : ""}Newest first{"\n"}
                  {orders
                    ? "Check payment before counting a sale."
                    : "Includes later refunds. Unsynced bills may be missing."}
                </Text>
              ) : (
                <>
                  {" "}
                  <Text style={bold}>
                    {filtered && range
                      ? range.from === range.to
                        ? range.from
                        : range.from + " – " + range.to
                      : "All dates"}{" "}
                    · Newest first
                  </Text>
                  <Text style={ink}>
                    {orders
                      ? "Order totals include unpaid and cancelled orders. Check payment status before counting sales. Unsynced orders may be missing."
                      : "Sorted by issue date. Refunds include later returns. Unsynced bills may be missing."}
                  </Text>
                </>
              )}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {embedded && (rows.length > 0 || !!query) && (
                  <View style={{ width: "100%", gap: 6 }}>
                    <ReceiptSearch
                      query={query}
                      search={search}
                      kind={orders ? "order" : "bill"}
                    />
                    {!orders && (
                      <BillFilter
                        withRefunds={withRefunds}
                        setWithRefunds={setWithRefunds}
                      />
                    )}
                    {!orders && (!!term || withRefunds) && (
                      <Text accessibilityLiveRegion="polite" style={ink}>
                        {shown.length
                          ? "Showing " +
                            shown.length +
                            " of " +
                            rows.length +
                            " loaded bills"
                          : "No matches in loaded bills."}
                      </Text>
                    )}
                    {(!!term || withRefunds || view !== "all") &&
                      !!cursor &&
                      !pending &&
                      !error && (
                        <Text style={ink}>
                          Load older {orders ? "orders" : "sales"} to search
                          further.
                        </Text>
                      )}
                  </View>
                )}
                {orders && rows.length > 0 && (
                  <View style={{ gap: 8, width: "100%" }}>
                    <Text style={ink}>
                      {embedded
                        ? shown.length + " / " + rows.length + " loaded"
                        : "Showing " +
                          shown.length +
                          " of " +
                          rows.length +
                          " loaded orders"}{" "}
                      ·{" "}
                      {
                        shown.filter((r) => r.online?.state === "pending")
                          .length
                      }{" "}
                      awaiting approval
                    </Text>
                    <View
                      style={{
                        flexDirection: "row",
                        flexWrap: "wrap",
                        gap: 6,
                      }}
                    >
                      {(
                        [
                          "all",
                          "pending",
                          "delivery",
                          "pickup",
                          "dine_in",
                          "takeaway",
                        ] as const
                      )
                        .filter(
                          (k) =>
                            k === view ||
                            restaurant ||
                            (k !== "dine_in" && k !== "takeaway") ||
                            rows.some((r) => r.online?.fulfilment === k),
                        )
                        .map((k) => (
                          <Button
                            key={k}
                            selected={view === k}
                            label={
                              {
                                all: "All types",
                                pending: "Awaiting approval",
                                delivery: "Delivery",
                                pickup: "Pickup",
                                dine_in: "Dine-in",
                                takeaway: "Takeaway",
                              }[k]
                            }
                            onPress={() => setView(k)}
                          />
                        ))}
                    </View>
                    {!shown.length && (
                      <Text style={ink}>No matches in loaded orders.</Text>
                    )}
                  </View>
                )}
                {embedded ? (
                  <SaleDates
                    range={range}
                    zones={[branch.timezone]}
                    onChange={(_, dates) => pickDates(dates)}
                  />
                ) : (
                  range && (
                    <Button
                      secondary
                      disabled={pending}
                      label={
                        filtered
                          ? "Show all dates"
                          : embedded
                            ? "Today"
                            : "Use report dates"
                      }
                      onPress={toggle}
                    />
                  )
                )}
                <Button
                  secondary
                  disabled={pending}
                  label={orders ? "Refresh orders" : "Refresh sales"}
                  onPress={() => void load()}
                />
              </View>
            </View>
          }
          renderItem={({ item: r }) => (
            <Pressable
              accessibilityRole="button"
              disabled={pending}
              onPress={() => {
                Keyboard.dismiss();
                void load(r.id);
              }}
              style={({ pressed }) => ({
                paddingVertical: 14,
                gap: 5,
                borderBottomWidth: 1,
                borderColor: dark ? "#476472" : "#cddadd",
                opacity: pressed ? 0.65 : 1,
              })}
            >
              {"orderTotalMinor" in r
                ? amount("Order " + r.number, r.orderTotalMinor)
                : amount("Bill " + r.number, r.billedSalesMinor)}
              {source(r)}
              <Text style={[ink, { fontSize: 14 }]}>
                {date(r)} · View details ›
              </Text>
              {"refundsMinor" in r && r.refundsMinor > 0 && (
                <Text style={ink}>Refunded {money(r.refundsMinor)}</Text>
              )}
            </Pressable>
          )}
          ListFooterComponent={
            <View style={{ paddingVertical: 14, gap: 10 }}>
              {!id && status}
              {!id &&
                !pending &&
                !error &&
                (cursor ? (
                  <Button
                    secondary
                    label={orders ? "Load older orders" : "Load older sales"}
                    onPress={() => void load(undefined, cursor)}
                  />
                ) : (
                  <Text style={ink}>
                    {rows.length
                      ? orders
                        ? "End of orders"
                        : "End of sales"
                      : orders
                        ? "No online orders in this period."
                        : "No bills issued in this period."}
                  </Text>
                ))}
            </View>
          }
        />
      </View>
      {id && (
        <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 32 }}>
          {header}
          {status}
          {order && (
            <>
              <Card>
                <Text style={bold}>Order {order.order.number}</Text>
                <Text style={ink}>{date(order.order)}</Text>
                {source(order.order)}
                {amount("Order total", order.order.orderTotalMinor)}
                <Text style={ink}>
                  Order amount before refunds. See All sales for issued bills
                  and returns.
                </Text>
              </Card>
              {context.capabilities.includes("items.read") && (
                <Card>
                  <Text style={bold}>Items ordered</Text>
                  {order.lines?.length ? (
                    order.lines.map((line, i) => (
                      <Text key={i} style={ink}>
                        {line.quantity}
                        {line.unit ? " " + line.unit : ""} × {line.name}
                      </Text>
                    ))
                  ) : (
                    <Text style={ink}>Item breakdown unavailable.</Text>
                  )}
                </Card>
              )}
              {order.decision && (
                <View style={{ gap: 10 }}>
                  {choice ? (
                    <>
                      <Text accessibilityRole="header" style={bold}>
                        {choice === "accepted" ? "Accept" : "Reject"} order{" "}
                        {order.order.number}?
                      </Text>
                      <Text style={ink}>
                        {branch.name} · {money(order.order.orderTotalMinor)}
                      </Text>
                      <Text accessibilityLiveRegion="polite" style={ink}>
                        {saving
                          ? "Saving decision…"
                          : choice === "accepted"
                            ? restaurant ||
                              order.order.online.fulfilment === "dine_in" ||
                              order.order.online.fulfilment === "takeaway"
                              ? "Accept for preparation. Payment stays outstanding."
                              : "Accept this order for fulfilment. Payment stays outstanding."
                            : "This will turn down the order. You cannot undo this here."}
                      </Text>
                      <Button
                        disabled={saving}
                        label={
                          choice === "accepted"
                            ? "Confirm acceptance"
                            : "Confirm rejection"
                        }
                        onPress={() => void decide()}
                      />
                      <Button
                        disabled={saving}
                        secondary
                        label="Go back without deciding"
                        onPress={() => choose(undefined)}
                      />
                    </>
                  ) : (
                    <>
                      <Button
                        label="Accept order"
                        onPress={() => choose("accepted")}
                      />
                      <Button
                        secondary
                        label="Reject order"
                        onPress={() => choose("rejected")}
                      />
                    </>
                  )}
                </View>
              )}
            </>
          )}
          {sale && (
            <>
              <Card>
                <Text style={bold}>Bill {sale.receipt.number}</Text>
                <Text style={ink}>{date(sale.receipt)}</Text>
                {source(sale.receipt)}
                {sale.facts?.customer && (
                  <Text style={ink}>Customer · {sale.facts.customer}</Text>
                )}
                {sale.facts?.staff && (
                  <Text style={ink}>Sales staff · {sale.facts.staff}</Text>
                )}
                {amount("Billed", sale.receipt.billedSalesMinor)}
                {sale.discounts &&
                  amount("Discount included", sale.discounts.amountMinor)}
                {amount(
                  "Refunds (" + sale.returns.transactions + ")",
                  sale.receipt.refundsMinor,
                )}
                {amount("Sales after returns", sale.salesAfterReturnsMinor)}
              </Card>
              {sale.facts?.lines && (
                <Card>
                  <Text style={bold}>Original bill lines</Text>
                  {sale.facts.lines.slice(0, lineLimit).map((line, index) => (
                    <View key={index} style={{ gap: 4, paddingVertical: 6 }}>
                      <Text style={bold}>{line.name}</Text>
                      <Text style={ink}>
                        {line.quantity} {line.unit} ·{" "}
                        {line.unitPriceMinor === null
                          ? "Unit price unavailable"
                          : money(line.unitPriceMinor) + " each"}
                      </Text>
                      <Text style={ink}>
                        {line.taxMinor === null
                          ? "Line tax unavailable"
                          : "Line tax · " + money(line.taxMinor)}
                      </Text>
                    </View>
                  ))}
                  {sale.facts.lines.length > lineLimit && (
                    <Button
                      secondary
                      label="Show more bill lines"
                      onPress={() => setLineLimit((limit) => limit + 20)}
                    />
                  )}
                </Card>
              )}
              {sale.payments && (
                <Card>
                  <Text style={bold}>Invoice payments</Text>
                  {sale.payments.methods.map((m) =>
                    amount(m.name, m.amountMinor),
                  )}
                  {amount("Outstanding", sale.payments.outstandingMinor)}
                </Card>
              )}
              {context.capabilities.includes("items.read") && (
                <Card>
                  <Text style={bold}>Items on this bill</Text>
                  {sale.items?.length ? (
                    sale.items.map((i) => (
                      <View
                        key={i.itemId}
                        style={{ gap: 5, paddingVertical: 6 }}
                      >
                        {amount(i.name, i.salesAfterReturnsMinor)}
                        {i.quantities.map((q) => (
                          <Text key={q.unit} style={ink}>
                            {formatQuantity(q.soldMilli)} {q.unit} sold ·{" "}
                            {formatQuantity(q.returnedMilli)} returned
                          </Text>
                        ))}
                        {!!i.refundsMinor && (
                          <Text style={ink}>
                            Billed {money(i.billedSalesMinor)} · Refunded{" "}
                            {money(i.refundsMinor)}
                          </Text>
                        )}
                      </View>
                    ))
                  ) : (
                    <Text style={ink}>Item breakdown unavailable.</Text>
                  )}
                </Card>
              )}
            </>
          )}
        </ScrollView>
      )}
    </Frame>
  );
  return embedded ? (
    body
  ) : (
    <Modal visible onRequestClose={back} animationType="none">
      {body}
    </Modal>
  );
}

export function SaleDates({
  range,
  label,
  zones,
  onChange,
}: {
  range: ReportRange | null;
  label?: string;
  zones: string[];
  onChange: (p: ReportPeriod, r: ReportRange | null) => void;
}) {
  const insets = useSafeAreaInsets();
  const dark = useColorScheme() === "dark";
  const ink = { color: dark ? "#eef5f6" : "#142f3c", fontSize: 16 };
  const bold = { ...ink, fontWeight: "700" as const, fontSize: 19 };
  const [picker, setPicker] = useState(false);
  const [from, setFrom] = useState(range?.from ?? "");
  const [to, setTo] = useState(range?.to ?? "");
  const [invalid, setInvalid] = useState(false);
  const datesLabel = range
    ? range.from === range.to
      ? range.from
      : range.from + " – " + range.to
    : "All dates";
  return (
    <>
      <Button
        secondary
        label={label ?? datesLabel}
        onPress={() => {
          const today = zones
            .map((zone) => reportRange("today", zone)!)
            .sort((a, b) => a.to.localeCompare(b.to))[0]!;
          setFrom(range?.from ?? today.from);
          setTo(range?.to ?? today.to);
          setInvalid(false);
          setPicker(true);
        }}
      />
      {picker && (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setPicker(false)}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: "#0006",
              justifyContent: "center",
              paddingHorizontal: 16,
              paddingTop: insets.top + 12,
              paddingBottom: insets.bottom + 12,
            }}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={{
                flexGrow: 0,
                backgroundColor: dark ? "#192d38" : "white",
                borderRadius: 18,
              }}
              contentContainerStyle={{ padding: 18, gap: 12 }}
            >
              <Text accessibilityRole="header" style={bold}>
                Sale dates
              </Text>
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                {(
                  [
                    ["Today", "today"],
                    ["Yesterday", "yesterday"],
                    ["This week", "thisWeek"],
                    ["This month", "thisMonth"],
                    ["All dates", "all"],
                  ] as const
                ).map(([name, p]) => (
                  <Button
                    key={p}
                    secondary
                    label={name}
                    onPress={() => {
                      setPicker(false);
                      onChange(p, reportRange(p, zones[0]!));
                    }}
                  />
                ))}
              </View>
              <Text style={ink}>Custom range · YYYY-MM-DD</Text>
              {(["From date", "To date"] as const).map((name, i) => (
                <View key={name} style={{ gap: 4 }}>
                  <Text style={ink}>{name}</Text>
                  <TextInput
                    accessibilityLabel={name}
                    placeholder={name}
                    placeholderTextColor={dark ? "#afc1cb" : "#566a77"}
                    value={i ? to : from}
                    onChangeText={i ? setTo : setFrom}
                    style={[
                      ink,
                      {
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: "#789",
                        padding: 12,
                        minHeight: 48,
                      },
                    ]}
                  />
                </View>
              ))}
              {invalid && (
                <Text accessibilityRole="alert" style={ink}>
                  Choose valid dates in order, ending today or earlier.
                </Text>
              )}
              <Button
                label="Apply dates"
                onPress={() => {
                  try {
                    for (const zone of zones)
                      reportRange("custom", zone, { from, to });
                    onChange("custom", { from, to });
                    setPicker(false);
                  } catch {
                    setInvalid(true);
                  }
                }}
              />
              <Button
                secondary
                label="Cancel"
                onPress={() => setPicker(false)}
              />
            </ScrollView>
          </View>
        </Modal>
      )}
    </>
  );
}
