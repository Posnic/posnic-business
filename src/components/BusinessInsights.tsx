import { DiscountReport } from "./DiscountReport";
import { PageInput } from "./PageInput";
import { TodayActivity, HourChart, type ActivityReport } from "./TodayActivity";
import { ServiceReport } from "./OwnerReportCards";
import { SalesHistory } from "./SalesHistory";
import { canReadReceipts } from "../domain/receipts";
import { insightText } from "../i18n/insights";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Pressable,
  Text,
  View,
  useColorScheme,
} from "react-native";
import { type BusinessContext } from "../domain/contracts";
import { type Credential } from "../services/sessionVault";
import {
  createReportingClient,
  ConnectionError,
} from "../services/businessConnection";
import { businessFetch } from "../platform/network";
import {
  reportRange,
  type ReportPeriod,
  type ReportRange,
} from "../domain/reportPeriod";
import {
  appendCustomerItems,
  appendRankedItems,
  type BusinessInsights as Report,
} from "../domain/businessInsights";
import { formatMoney } from "../domain/money";
import { formatStockQuantity } from "../domain/quantity";
import { branchDay } from "../domain/preparedOverview";
import { t, getTextAlign, getFormatLocale } from "../i18n";
import { useLocale } from "../i18n/useLocale";
import { Button, Card } from "./ui";
import { type RefreshBinding } from "./LiveOverview";
import { BusinessTrends } from "./BusinessTrends";
import { CustomerSalesReport } from "./CustomerSalesReport";
import { canReadCustomerSales } from "../domain/businessInsights";
import { ownerPilot } from "../services/owner";
import { BusinessItems } from "./BusinessItems";

const periods: [ReportPeriod, string][] = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["thisWeek", "This week"],
  ["lastWeek", "Last week"],
  ["lastSeven", "Last 7 days"],
  ["thisMonth", "This month"],
  ["lastMonth", "Last month"],
  ["all", "All time"],
];
type Props = {
  credential: Credential;
  context: BusinessContext;
  branch: string | null;
  onAccessLost: () => void;
  onRefreshBinding: (binding: RefreshBinding) => void;
  activity?: (section: ActivityReport) => void;
  initialSection?: ActivityReport;
  favorites?: string[];
  toggleFavorite?: (key: string) => void;
  directory?: boolean;
  initialPeriod?: ReportPeriod;
};
export function BusinessInsights({
  credential,
  context,
  branch,
  onAccessLost,
  onRefreshBinding,
  activity,
  initialSection,
  favorites = [],
  toggleFavorite,
  directory = false,
  initialPeriod = "today",
}: Props) {
  useLocale();
  const [legacy, setLegacy] = useState(false),
    [legacyItems, setLegacyItems] = useState(false);
  const selected =
    context.branches.find((b) => b.id === branch) ??
    (context.branches.length === 1 ? context.branches[0] : undefined);
  const [period, setPeriod] = useState<ReportPeriod>(initialPeriod),
    [custom, setCustom] = useState<ReportRange | undefined>(),
    [picker, setPicker] = useState(false);
  const [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [validation, setValidation] = useState("");
  const [data, setData] = useState<{
      key: string;
      value: Report & {
        customerAvailable: boolean;
        customerItemPaging: boolean;
      };
      expires: number;
    } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [section, openSection] = useState<string | null>(
    activity || directory ? null : (initialSection ?? "overview"),
  );
  const [search, setSearch] = useState("");
  const listing = ownerPilot && !section;
  const [history, showHistory] = useState<"sales" | "orders">();
  const [detail, setDetail] = useState<string | null>(null),
    [tableRanking, setTableRanking] = useState<"sales" | "bills">("sales"),
    [ranking, setRanking] = useState<"sales" | "quantity">("sales"),
    [unit, setUnit] = useState("");
  const [allTables, setAllTables] = useState(false);
  const [itemQuery, setItemQuery] = useState("");
  const [offset, showCustomers] = useState<number | undefined>();
  const customerAllowed =
    ownerPilot && !activity && canReadCustomerSales(context);
  const customerOffset = customerAllowed ? offset : undefined;
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    if (
      !detail &&
      !picker &&
      customerOffset === undefined &&
      !(ownerPilot && section)
    )
      return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      if (picker) setPicker(false);
      else if (customerOffset !== undefined) showCustomers(undefined);
      else if (detail) setDetail(null);
      else openSection(null);
      return true;
    });
    return () => listener.remove();
  }, [detail, picker, customerOffset, section]);
  const day = selected ? branchDay(selected.timezone, new Date(clock)) : "";
  const range = selected
    ? reportRange(period, selected.timezone, custom, new Date(clock))
    : null;
  const key = JSON.stringify([
    credential.origin,
    credential.token,
    context,
    selected?.id,
    range,
    day,
    customerOffset,
    credential.expiresAt,
  ]);
  const controller = useRef<AbortController | null>(null),
    generation = useRef(0),
    lost = useRef(onAccessLost);
  lost.current = onAccessLost;
  const load = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    const run = ++generation.current;
    setData(null);
    setAllTables(false);
    setItemQuery("");
    setLegacy(false);
    setError("");
    setDetail(null);
    if (!selected || !context.capabilities.includes("overview.read")) {
      setBusy(false);
      return;
    }
    setBusy(true);
    try {
      const value = await createReportingClient(
        credential.origin,
        credential.token,
        { fetcher: businessFetch, signal: request.signal },
      ).insights(
        context,
        selected.id,
        range,
        customerOffset,
        customerAllowed,
        0,
        ownerPilot &&
          !activity &&
          customerOffset === undefined &&
          context.capabilities.includes("items.read")
          ? 0
          : undefined,
      );
      if (run === generation.current)
        setData({
          key,
          value,
          expires: Math.min(
            Date.now() + 60000,
            Date.parse(credential.expiresAt),
          ),
        });
    } catch (e) {
      if (request.signal.aborted || run !== generation.current) return;
      if (
        e instanceof ConnectionError &&
        ["accessChanged", "signInRequired"].includes(e.problem)
      )
        lost.current();
      else if (customerOffset !== undefined)
        setError("Customer sales are unavailable for this period or server.");
      else if (e instanceof ConnectionError && e.problem === "unsupported")
        setLegacy(true);
      else
        setError(
          e instanceof ConnectionError && e.problem === "unsupported"
            ? t("liveReportsPending")
            : t("summaryUnavailable"),
        );
    } finally {
      if (run === generation.current) setBusy(false);
    }
  }, [key]);
  async function moreItems(id: string | null, itemOffset: number) {
    if (
      busy ||
      !data ||
      data.key !== key ||
      !selected ||
      (id === null
        ? customerOffset !== undefined || data.value.items?.rankingOffset !== 0
        : !data.value.customers ||
          !data.value.customerItemPaging ||
          customerOffset === undefined) ||
      Date.now() >= data.expires
    )
      return;
    const request = new AbortController();
    controller.current?.abort();
    controller.current = request;
    const run = ++generation.current;
    setBusy(true);
    try {
      const page = await createReportingClient(
        credential.origin,
        credential.token,
        { fetcher: businessFetch, signal: request.signal },
      ).insights(
        context,
        selected.id,
        range,
        customerOffset,
        customerAllowed,
        id === null ? 0 : itemOffset,
        id === null ? itemOffset : undefined,
      );
      if (
        request.signal.aborted ||
        run !== generation.current ||
        Date.now() >= data.expires
      )
        return;
      if (id === null) {
        const items = appendRankedItems(data.value, page);
        setData({ ...data, value: { ...data.value, items } });
        return;
      }
      if (
        !data.value.customers ||
        !page.customers ||
        page.from !== data.value.from ||
        page.to !== data.value.to ||
        page.bills !== data.value.bills ||
        page.billedSalesMinor !== data.value.billedSalesMinor ||
        page.refundsMinor !== data.value.refundsMinor
      )
        throw Error("Report changed");
      const customers = appendCustomerItems(
        data.value.customers,
        page.customers,
        id,
      );
      setData({ ...data, value: { ...data.value, customers } });
    } catch (e) {
      if (request.signal.aborted || run !== generation.current) return;
      setData(null);
      if (
        e instanceof ConnectionError &&
        ["accessChanged", "signInRequired"].includes(e.problem)
      )
        lost.current();
      else
        setError(
          id === null
            ? "Item sales changed or could not be verified. Refresh the report."
            : "Customer items could not be verified. Refresh the report.",
        );
    } finally {
      if (run === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    void load();
    return () => {
      ++generation.current;
      controller.current?.abort();
    };
  }, [load]);
  useEffect(() => {
    onRefreshBinding({ busy, run: () => void load() });
    return () => onRefreshBinding(null);
  }, [busy, load, onRefreshBinding]);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(
      () => {
        setData(null);
        if (ownerPilot)
          setError("This report has expired. Refresh to see current figures.");
      },
      Math.max(0, data.expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [data]);
  const value =
    data?.key === key && data.expires > Date.now() ? data.value : null;
  const quantityGroup =
    value?.items?.byQuantity.find((g) => g.unit === unit) ??
    value?.items?.byQuantity[0];
  const rankingCount =
    ranking === "sales" ? value?.items?.itemCount : quantityGroup?.itemCount;
  const rankedItems =
    ranking === "sales" ? value?.items?.bySales : quantityGroup?.items;
  const searchTerm = itemQuery.trim().toLocaleLowerCase();
  const rankedRows = rankedItems?.map((item, index) => {
    const quantity =
      ranking === "quantity"
        ? item.quantities.find((q) => q.unit === quantityGroup?.unit)
        : undefined;
    const score =
      ranking === "sales"
        ? item.salesAfterReturnsMinor
        : quantity
          ? quantity.soldMilli - quantity.returnedMilli
          : 0;
    return { item, position: index + 1, score };
  });
  const peak =
    rankedRows?.reduce((max, row) => Math.max(max, row.score), 0) ?? 0;
  const visibleItems = ownerPilot
    ? rankedRows?.filter(({ item }) =>
        item.name.toLocaleLowerCase().includes(searchTerm),
      )
    : rankedRows?.slice(0, 5);
  const dark = useColorScheme() === "dark";
  const style = {
    color: dark ? "#eef5fa" : "#172b37",
    fontSize: 15,
    lineHeight: 23,
    textAlign: getTextAlign(),
  };
  const money = (n: number) =>
    formatMoney(n, selected!.currency, selected!.currencyDigits);
  const heading = (s: string) => (
    <Text
      accessibilityRole="header"
      style={[style, { fontSize: 21, fontWeight: "700" }]}
    >
      {s}
    </Text>
  );
  const line = (label: string, value: string) => (
    <View
      key={label}
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        gap: 12,
        flexWrap: "wrap",
      }}
    >
      <Text style={style}>{insightText(label)}</Text>
      <Text selectable style={[style, { fontWeight: "600" }]}>
        {value}
      </Text>
    </View>
  );
  const eligible = [
    ["overview", "Sales overview", "Net sales, bills and sales breakdown"],
    ...(range && range.from === range.to
      ? [["day-end", "Day-end report", "Sales, returns and payment totals"]]
      : []),
    ...(context.capabilities.includes("items.read")
      ? [
          [
            "items",
            value?.restaurant ? "Menu sales" : "Item sales",
            value?.restaurant
              ? "Item sales by quantity and value"
              : "By quantity and net sales",
          ],
        ]
      : []),
    ...(customerAllowed && value?.customerAvailable
      ? [["customers", "Sales by customer", "Customers, walk-ins and items"]]
      : []),
    ...(context.capabilities.includes("tenders.read") && value?.payments
      ? [["payments", "Payments", "Payment methods and outstanding bills"]]
      : []),
    [
      "adjustments",
      "Discounts and returns",
      "Discount spend, bill share and refunds",
    ],
    ...(value?.bills
      ? [["hours", "Busy hours", "Sales activity by time of day"]]
      : []),
    ...(context.capabilities.includes("reporting.manage")
      ? [
          [
            "staff",
            value?.restaurant ? "Service team sales" : "Staff sales",
            "Performance by employee",
          ],
        ]
      : []),
    ...(value?.restaurant
      ? [
          [
            "restaurant",
            "Restaurant performance",
            "Service periods and table sales",
          ],
        ]
      : []),
  ].filter((row) =>
    row.join(" ").toLowerCase().includes(search.trim().toLowerCase()),
  );
  const pinned = eligible.filter(([key]) => favorites.includes(key!));
  const entries = [
    ...pinned,
    ...eligible.filter(([key]) => !favorites.includes(key!)),
  ];
  const periodName = insightText(
    periods.find(([p]) => p === period)?.[1] ?? "Custom range",
  );
  const choose = (p: ReportPeriod) => {
    setValidation("");
    if (customerOffset !== undefined) showCustomers(0);
    if (section === "restaurant" && p !== period) openSection(null);
    setPeriod(p);
    setPicker(false);
    setDetail(null);
  };
  if (activity) {
    if (legacy || !selected || !context.capabilities.includes("overview.read"))
      return null;
    if (value) return <TodayActivity report={value} open={activity} />;
    if (busy)
      return (
        <Text accessibilityLiveRegion="polite" style={style}>
          Checking today’s activity…
        </Text>
      );
    return (
      <Button
        secondary
        label="Refresh today’s activity"
        description={error || "Refresh to see current sales activity."}
        onPress={() => void load()}
      />
    );
  }
  if (legacy)
    return (
      <View style={{ gap: 14 }}>
        {context.capabilities.includes("items.read") && (
          <Button
            secondary
            label={t(legacyItems ? "previousSevenDays" : "bestItems")}
            onPress={() => setLegacyItems((v) => !v)}
          />
        )}
        {legacyItems ? (
          <BusinessItems
            credential={credential}
            context={context}
            branch={branch}
            onAccessLost={onAccessLost}
            onRefreshBinding={onRefreshBinding}
          />
        ) : (
          <BusinessTrends
            credential={credential}
            context={context}
            branch={branch}
            onAccessLost={onAccessLost}
            onRefreshBinding={onRefreshBinding}
          />
        )}
      </View>
    );
  if (!selected)
    return (
      <Card>
        <Text style={style}>{t("chooseBranch")}</Text>
      </Card>
    );
  if (!context.capabilities.includes("overview.read"))
    return (
      <Card>
        <Text style={style}>{t("noAccess")}</Text>
      </Card>
    );
  return (
    <View testID="business-insights" style={{ gap: 14 }}>
      {ownerPilot && !picker ? (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={insightText("More dates")}
            accessibilityValue={{
              text:
                periodName +
                " · " +
                (range
                  ? range.from === range.to
                    ? range.from
                    : range.from + " – " + range.to
                  : "All dates") +
                " · " +
                selected.timezone,
            }}
            onPress={() => {
              setFrom(range?.from || day);
              setTo(range?.to || day);
              setValidation("");
              setPicker(true);
            }}
            style={{
              flex: 1,
              minHeight: 48,
              padding: 12,
              borderRadius: 12,
              backgroundColor: dark ? "#192d38" : "white",
            }}
          >
            <Text style={[style, { fontWeight: "700" }]}>{periodName} ▾</Text>
            <Text style={[style, { fontSize: 13 }]}>
              {range
                ? range.from === range.to
                  ? range.from
                  : range.from + " – " + range.to
                : "All dates"}{" "}
              · {selected.timezone}
            </Text>
          </Pressable>
          <Button
            secondary
            label={t("refresh")}
            disabled={busy}
            onPress={() => void load()}
          />
        </View>
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {periods.slice(0, 4).map(([p, label]) => (
            <Button
              key={p}
              secondary={period !== p}
              label={insightText(label)}
              onPress={() => choose(p)}
            />
          ))}
          <Button
            secondary
            label={picker ? t("cancel") : insightText("More dates")}
            onPress={() => {
              setFrom(range?.from || day);
              setTo(range?.to || day);
              setValidation("");
              setPicker(!picker);
            }}
          />
        </View>
      )}
      {picker && (
        <Card>
          {periods.slice(4).map(([p, label]) => (
            <Button
              key={p}
              label={insightText(label)}
              secondary
              onPress={() => choose(p)}
            />
          ))}
          <Text style={style}>Custom range · YYYY-MM-DD</Text>
          <PageInput
            accessibilityLabel={insightText("From date")}
            value={from}
            onChangeText={setFrom}
            placeholder="YYYY-MM-DD"
            style={[
              style,
              {
                borderWidth: 1,
                borderColor: "#a5b7c2",
                padding: 12,
                minHeight: 48,
              },
            ]}
          />
          <PageInput
            accessibilityLabel={insightText("To date")}
            value={to}
            onChangeText={setTo}
            placeholder="YYYY-MM-DD"
            style={[
              style,
              {
                borderWidth: 1,
                borderColor: "#a5b7c2",
                padding: 12,
                minHeight: 48,
              },
            ]}
          />
          {validation ? (
            <Text accessibilityRole="alert" style={style}>
              {validation}
            </Text>
          ) : null}
          <Button
            label={insightText("Apply dates")}
            onPress={() => {
              try {
                reportRange("custom", selected.timezone, { from, to });
                setCustom({ from, to });
                setValidation("");
                choose("custom");
              } catch {
                setValidation(
                  "Choose valid dates, with the start before the end and no future dates.",
                );
              }
            }}
          />
        </Card>
      )}
      {!ownerPilot && (
        <>
          <Text style={style}>
            {range ? `${range.from} — ${range.to}` : "All recorded dates"} ·{" "}
            {selected.timezone}
          </Text>
          <Button
            secondary
            label={t("refresh")}
            disabled={busy}
            onPress={() => void load()}
          />
        </>
      )}
      {ownerPilot && !listing && customerOffset === undefined && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setDetail(null);
            openSection(null);
          }}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Text
            style={[
              style,
              { fontWeight: "700", color: dark ? "#8abcff" : "#1358bd" },
            ]}
          >
            ‹ All reports
          </Text>
        </Pressable>
      )}
      {ownerPilot &&
        section === "overview" &&
        canReadReceipts(context) &&
        customerOffset === undefined && (
          <>
            <Button label="All sales" onPress={() => showHistory("sales")} />
            <Button
              secondary
              label="Online orders"
              onPress={() => showHistory("orders")}
            />
            {history && (
              <SalesHistory
                orders={history === "orders"}
                restaurant={Boolean(value?.restaurant)}
                key={key}
                credential={credential}
                context={context}
                branch={selected}
                range={range}
                close={() => showHistory(undefined)}
                onAccessLost={onAccessLost}
              />
            )}
          </>
        )}
      {customerOffset !== undefined && !value?.customers && (
        <Button
          label={listing ? "Back to reports" : "Back to sales"}
          secondary
          onPress={() => showCustomers(undefined)}
        />
      )}
      {busy ? (
        <Text accessibilityLiveRegion="polite" style={style}>
          {t("summaryLoading")}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={style}>
          {error}
        </Text>
      ) : null}
      {!busy && !error && !value ? (
        <Text style={style}>{t("summaryUnavailable")}</Text>
      ) : null}
      {value && (
        <>
          {listing && !detail && customerOffset === undefined && (
            <View style={{ gap: 10 }}>
              <PageInput
                accessibilityLabel="Search reports"
                placeholder="Search reports"
                value={search}
                onChangeText={setSearch}
                placeholderTextColor={dark ? "#afc1cb" : "#566a77"}
                style={[
                  style,
                  {
                    minHeight: 48,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: dark ? "#36505e" : "#ccd9e4",
                    paddingHorizontal: 14,
                  },
                ]}
              />
              <View
                style={{
                  borderRadius: 16,
                  backgroundColor: dark ? "#192d38" : "white",
                  overflow: "hidden",
                }}
              >
                {entries.map(([key, title, caption], i) => (
                  <React.Fragment key={key}>
                    {pinned.length > 0 && (i === 0 || i === pinned.length) && (
                      <Text
                        accessibilityRole="header"
                        style={[
                          style,
                          {
                            paddingHorizontal: 15,
                            paddingTop: 14,
                            fontWeight: "700",
                          },
                        ]}
                      >
                        {i === 0 ? "Pinned for this session" : "Other reports"}
                      </Text>
                    )}
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        borderTopWidth: i && i !== pinned.length ? 1 : 0,
                        borderColor: dark ? "#36505e" : "#e5ebf0",
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={title}
                        accessibilityHint={caption}
                        onPress={() => {
                          if (key === "customers") showCustomers(0);
                          else if (key === "day-end" || key === "adjustments")
                            setDetail(key);
                          else openSection(key!);
                        }}
                        style={({ pressed }) => ({
                          opacity: pressed ? 0.6 : 1,
                          flexDirection: "row",
                          alignItems: "center",
                          padding: 15,
                          gap: 12,
                          flex: 1,
                        })}
                      >
                        <View style={{ flex: 1 }}>
                          <Text
                            style={[style, { fontWeight: "700", fontSize: 17 }]}
                          >
                            {title}
                          </Text>
                          <Text
                            style={[
                              style,
                              {
                                fontSize: 14,
                                color: dark ? "#afc1cb" : "#566a77",
                              },
                            ]}
                          >
                            {caption}
                          </Text>
                        </View>
                        <Text
                          accessible={false}
                          style={[style, { fontSize: 22 }]}
                        >
                          ›
                        </Text>
                      </Pressable>
                      {toggleFavorite && key && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            (favorites.includes(key) ? "Unpin " : "Pin ") +
                            title
                          }
                          accessibilityHint="Keep frequent reports first for this branch during this session"
                          aria-pressed={favorites.includes(key)}
                          accessibilityState={{
                            selected: favorites.includes(key),
                          }}
                          onPress={() => toggleFavorite(key)}
                          style={({ pressed }) => ({
                            minWidth: 48,
                            minHeight: 48,
                            alignItems: "center",
                            justifyContent: "center",
                            marginEnd: 4,
                            opacity: pressed ? 0.6 : 1,
                          })}
                        >
                          <Text
                            accessible={false}
                            style={{
                              fontSize: 24,
                              color: dark ? "#83dec6" : "#11664f",
                            }}
                          >
                            {favorites.includes(key) ? "★" : "☆"}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  </React.Fragment>
                ))}
                {!entries.length && (
                  <Text style={[style, { padding: 16 }]}>
                    No matching reports
                  </Text>
                )}
              </View>
            </View>
          )}
          {detail && (
            <Button
              secondary
              label={
                listing
                  ? "Back to reports"
                  : ownerPilot &&
                      section === "items" &&
                      detail.startsWith("item:")
                    ? value.restaurant
                      ? "Back to menu sales"
                      : "Back to item sales"
                    : insightText("Back to overview")
              }
              onPress={() => setDetail(null)}
            />
          )}
          {customerOffset !== undefined && value.customers && (
            <CustomerSalesReport
              backLabel={listing ? "Back to reports" : "Back to sales"}
              sales={value.customers}
              busy={busy}
              moreItems={value.customerItemPaging ? moreItems : undefined}
              money={money}
              offset={customerOffset}
              changePage={showCustomers}
              leave={() => showCustomers(undefined)}
            />
          )}
          {!detail && customerOffset === undefined && (
            <>
              {(!ownerPilot || section === "overview") && (
                <>
                  <Card>
                    {heading(t("salesAfterReturns"))}
                    <Text
                      selectable
                      style={[
                        style,
                        { fontSize: 34, lineHeight: 42, fontWeight: "700" },
                      ]}
                    >
                      {money(value.salesAfterReturnsMinor)}
                    </Text>
                    {line(t("issuedBills"), String(value.bills))}
                    {ownerPilot && (
                      <Text style={style}>{t("summaryPartial")}</Text>
                    )}
                    {line(
                      "Average billed sale",
                      value.bills
                        ? money(
                            Math.round(value.billedSalesMinor / value.bills),
                          )
                        : "—",
                    )}
                    <Button
                      secondary
                      label={t("salesBreakdown")}
                      onPress={() => setDetail("sales")}
                    />
                    {ownerPilot && range && range.from === range.to && (
                      <Button
                        secondary
                        label="Day-end report"
                        onPress={() => setDetail("day-end")}
                      />
                    )}
                    {customerAllowed && value.customerAvailable && (
                      <Button
                        label="Sales by customer"
                        onPress={() => showCustomers(0)}
                      />
                    )}
                  </Card>
                </>
              )}
              {section === "restaurant" && !value.restaurant && (
                <Text style={style}>
                  Service data is unavailable for this branch and period.
                </Text>
              )}
              {section === "hours" && !value.bills && (
                <Text style={style}>No bills reported for this period.</Text>
              )}
              {(!ownerPilot ||
                section === "overview" ||
                section === "restaurant") && (
                <>
                  {ownerPilot && value.restaurant && (
                    <ServiceReport
                      report={value}
                      money={money}
                      zone={selected.timezone}
                    />
                  )}
                  {value.restaurant && (
                    <Card>
                      {heading(insightText("Table performance"))}
                      <Text style={style}>
                        Completed bills grouped by recorded table. Split bills
                        count separately. Live occupancy is unavailable.
                      </Text>
                      <View
                        style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <Button
                          label={insightText("By sales value")}
                          secondary={tableRanking !== "sales"}
                          onPress={() => setTableRanking("sales")}
                        />
                        <Button
                          label={insightText("By bill count")}
                          secondary={tableRanking !== "bills"}
                          onPress={() => setTableRanking("bills")}
                        />
                      </View>
                      {(tableRanking === "sales"
                        ? value.restaurant.bySales
                        : value.restaurant.byBills
                      )
                        .slice(0, ownerPilot && allTables ? 20 : 5)
                        .map((row) => (
                          <View key={row.id} style={{ gap: 4 }}>
                            {line(row.name, money(row.salesAfterReturnsMinor))}
                            <Text style={style}>
                              {row.bills} bills · Average billed sale{" "}
                              {row.bills
                                ? money(
                                    Math.round(
                                      row.billedSalesMinor / row.bills,
                                    ),
                                  )
                                : "—"}
                            </Text>
                          </View>
                        ))}
                      {value.restaurant.tableCount === 0 && (
                        <Text style={style}>
                          No recorded table sales in this period.
                        </Text>
                      )}
                      {value.restaurant.withoutTable &&
                        line(
                          "Other / no recorded table",
                          `${money(value.restaurant.withoutTable.salesAfterReturnsMinor)} · ${value.restaurant.withoutTable.bills} bills`,
                        )}
                      {value.restaurant.tableCount > 5 && (
                        <Text style={style}>
                          Top{" "}
                          {ownerPilot && allTables
                            ? Math.min(20, value.restaurant.tableCount)
                            : 5}{" "}
                          of {value.restaurant.tableCount} recorded tables.
                        </Text>
                      )}
                      {ownerPilot && value.restaurant.tableCount > 5 && (
                        <Button
                          secondary
                          label={
                            allTables ? "Show top five" : "Show more tables"
                          }
                          onPress={() => setAllTables(!allTables)}
                        />
                      )}
                    </Card>
                  )}
                </>
              )}
              {(!ownerPilot ||
                section === "overview" ||
                section === "items") && (
                <>
                  {context.capabilities.includes("items.read") && (
                    <Card>
                      {heading(
                        ownerPilot
                          ? value.restaurant
                            ? "Menu sales"
                            : "Item sales"
                          : "Best-selling items",
                      )}
                      <View
                        style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <Button
                          label={insightText("By sales value")}
                          secondary={ranking !== "sales"}
                          onPress={() => setRanking("sales")}
                        />
                        <Button
                          label={insightText("By quantity")}
                          secondary={ranking !== "quantity"}
                          onPress={() => setRanking("quantity")}
                        />
                      </View>
                      {ranking === "quantity" &&
                        (value.items?.byQuantity.length ?? 0) > 1 &&
                        value.items?.byQuantity.map((g) => (
                          <Button
                            key={g.unit}
                            secondary={quantityGroup?.unit !== g.unit}
                            label={g.unit}
                            onPress={() => setUnit(g.unit)}
                          />
                        ))}
                      {ownerPilot && !!rankedItems?.length && (
                        <>
                          <Text style={style}>
                            {rankingCount === undefined
                              ? "Showing " +
                                visibleItems?.length +
                                " of " +
                                rankedItems.length +
                                " ranked items · up to 20 per ranking"
                              : rankedItems.length +
                                " of " +
                                rankingCount +
                                " items loaded" +
                                (itemQuery.trim()
                                  ? " · " + visibleItems?.length + " matching"
                                  : "")}
                          </Text>
                          <PageInput
                            accessibilityLabel="Find a ranked item"
                            placeholder={
                              value.restaurant
                                ? "Find a ranked menu item"
                                : "Find a ranked item"
                            }
                            placeholderTextColor={dark ? "#b1c1cb" : "#566a77"}
                            value={itemQuery}
                            onChangeText={setItemQuery}
                            maxLength={100}
                            autoCorrect={false}
                            style={[
                              style,
                              {
                                borderWidth: 1,
                                borderColor: "#a5b7c2",
                                borderRadius: 12,
                                padding: 12,
                                minHeight: 48,
                              },
                            ]}
                          />
                          {!visibleItems?.length && (
                            <Text style={style}>
                              {rankingCount !== undefined &&
                              rankingCount > rankedItems.length
                                ? "No matches in loaded items. Load more to search further."
                                : "No matching items in this ranking."}
                            </Text>
                          )}
                        </>
                      )}
                      {!value.items ? (
                        <Text style={style}>{t("summaryUnavailable")}</Text>
                      ) : (
                        (visibleItems ?? []).map(
                          ({ item: i, position, score }) => {
                            const sales = money(i.salesAfterReturnsMinor);
                            const quantities = i.quantities
                              .map(
                                (q) =>
                                  `${formatStockQuantity(q.soldMilli - q.returnedMilli)} ${q.unit}`,
                              )
                              .join(", ");
                            const openItem = () =>
                              setDetail("item:" + i.itemId);
                            if (!ownerPilot)
                              return (
                                <Button
                                  secondary
                                  key={i.itemId}
                                  label={i.name}
                                  description={`${sales} · ${quantities}`}
                                  onPress={openItem}
                                />
                              );
                            const bySales = ranking === "sales";
                            const accent = dark ? "#80bcff" : "#1756b9";
                            return (
                              <Pressable
                                key={i.itemId}
                                accessibilityRole="button"
                                accessibilityLabel={`${i.name} · ${sales} · ${quantities} · Rank ${position}`}
                                onPress={openItem}
                                style={({ pressed }) => ({
                                  opacity: pressed ? 0.6 : 1,
                                  minHeight: 56,
                                  paddingVertical: 7,
                                  gap: 6,
                                })}
                              >
                                <View
                                  style={{
                                    flexDirection:
                                      getTextAlign() === "right"
                                        ? "row-reverse"
                                        : "row",
                                    alignItems: "center",
                                    gap: 10,
                                  }}
                                >
                                  <Text
                                    style={{
                                      ...style,
                                      color: accent,
                                      fontWeight: "700",
                                      fontVariant: ["tabular-nums"],
                                    }}
                                  >
                                    {position}
                                  </Text>
                                  <View
                                    style={{
                                      flex: 1,
                                      flexDirection:
                                        getTextAlign() === "right"
                                          ? "row-reverse"
                                          : "row",
                                      alignItems: "center",
                                      flexWrap: "wrap",
                                      gap: 6,
                                      justifyContent: "space-between",
                                    }}
                                  >
                                    <View
                                      style={{
                                        flexGrow: 1,
                                        flexShrink: 1,
                                        flexBasis: 130,
                                      }}
                                    >
                                      <Text
                                        style={{ ...style, fontWeight: "600" }}
                                      >
                                        {i.name}
                                      </Text>
                                      <Text
                                        style={{
                                          ...style,
                                          fontSize: 13,
                                          lineHeight: 19,
                                          color: dark ? "#b7ccda" : "#506475",
                                        }}
                                      >
                                        {bySales ? quantities : sales}
                                      </Text>
                                    </View>
                                    <Text
                                      style={{
                                        ...style,
                                        fontWeight: "700",
                                        fontVariant: ["tabular-nums"],
                                        maxWidth: "100%",
                                      }}
                                    >
                                      {bySales
                                        ? sales
                                        : `${formatStockQuantity(score)} ${quantityGroup?.unit}`}
                                    </Text>
                                  </View>
                                  <Text
                                    style={{
                                      ...style,
                                      fontSize: 21,
                                      color: accent,
                                    }}
                                  >
                                    {getTextAlign() === "right" ? "‹" : "›"}
                                  </Text>
                                </View>
                                {score > 0 && peak > 0 && (
                                  <View
                                    style={{
                                      height: 4,
                                      backgroundColor: dark
                                        ? "#324965"
                                        : "#e0e9f9",
                                      borderRadius: 4,
                                      alignItems:
                                        getTextAlign() === "right"
                                          ? "flex-end"
                                          : "flex-start",
                                    }}
                                  >
                                    <View
                                      style={{
                                        height: 4,
                                        borderRadius: 4,
                                        width: `${(100 * score) / peak}%`,
                                        backgroundColor: accent,
                                      }}
                                    />
                                  </View>
                                )}
                              </Pressable>
                            );
                          },
                        )
                      )}
                      {ownerPilot &&
                        value.items &&
                        rankingCount !== undefined &&
                        rankedItems &&
                        rankedItems.length < rankingCount && (
                          <Button
                            secondary
                            label="Load more items"
                            disabled={busy}
                            onPress={() =>
                              void moreItems(null, value.items!.bySales.length)
                            }
                          />
                        )}
                      {value.items && !rankedItems?.length ? (
                        <Text style={style}>No item sales in this period.</Text>
                      ) : null}
                    </Card>
                  )}
                </>
              )}
              {(!ownerPilot ||
                section === "overview" ||
                section === "hours") && (
                <>
                  {value.bills > 0 && (
                    <Card>
                      {ownerPilot && <HourChart report={value} />}
                      {heading(
                        ownerPilot && value.restaurant
                          ? "Peak service hours"
                          : insightText("Peak hours"),
                      )}
                      {(() => {
                        const peak = [...value.hours].sort(
                          (a, b) => b.billedSalesMinor - a.billedSalesMinor,
                        )[0];
                        const busiest = [...value.hours].sort(
                          (a, b) => b.bills - a.bills,
                        )[0];
                        if (!peak || !busiest) return null;
                        const hour = (n: number) =>
                          `${String(n).padStart(2, "0")}:00–${String((n + 1) % 24).padStart(2, "0")}:00`;
                        return (
                          <>
                            {line(
                              "Highest sales",
                              `${hour(peak.hour)} · ${money(peak.billedSalesMinor)}`,
                            )}
                            {line(
                              "Most bills",
                              `${hour(busiest.hour)} · ${busiest.bills}`,
                            )}
                            <Text style={style}>
                              {selected.timezone} · Based on invoice time.
                            </Text>
                          </>
                        );
                      })()}
                      <Button
                        secondary
                        label={insightText("Busy hours")}
                        onPress={() => setDetail("hours")}
                      />
                    </Card>
                  )}
                </>
              )}
              {(!ownerPilot ||
                section === "overview" ||
                section === "payments") && (
                <>
                  {context.capabilities.includes("tenders.read") &&
                    value.payments && (
                      <Card>
                        {heading(insightText("Payment breakdown"))}
                        <Text style={style}>
                          Recorded payments on bills in this period.
                        </Text>
                        {[...value.payments.methods]
                          .sort((a, b) => b.amountMinor - a.amountMinor)
                          .slice(0, 5)
                          .map((m) =>
                            line(
                              m.name,
                              `${money(m.amountMinor)} · ${new Intl.NumberFormat(getFormatLocale(), { style: "percent", maximumFractionDigits: 1 }).format(value.payments!.receivedMinor ? m.amountMinor / value.payments!.receivedMinor : 0)}`,
                            ),
                          )}
                        {line(
                          insightText("Still unpaid"),
                          money(value.payments.outstandingMinor),
                        )}
                        <Button
                          secondary
                          label={insightText("Payments & unpaid bills")}
                          onPress={() => setDetail("payments")}
                        />
                      </Card>
                    )}
                </>
              )}
              {(!ownerPilot ||
                section === "overview" ||
                section === "staff") && (
                <>
                  {context.capabilities.includes("reporting.manage") && (
                    <Card>
                      {heading(
                        ownerPilot && value.restaurant
                          ? "Service team sales"
                          : insightText("Staff sales"),
                      )}
                      <Text style={style}>
                        Based on staff recorded on each sale.
                      </Text>
                      {value.staff?.slice(0, 5).map((s) => (
                        <Button
                          secondary
                          key={s.id}
                          label={`${s.name} · ${money(s.salesAfterReturnsMinor)}`}
                          onPress={() => setDetail("staff:" + s.id)}
                        />
                      ))}
                      {value.staff?.length === 0 ? (
                        <Text style={style}>
                          No staff sales in this period.
                        </Text>
                      ) : null}
                    </Card>
                  )}
                </>
              )}
              {(!ownerPilot ||
                section === "overview" ||
                section === "more") && (
                <>
                  <Card>
                    {heading(insightText("More about your sales"))}
                    {context.capabilities.includes("tenders.read") &&
                      !value.payments && (
                        <Button
                          secondary
                          label={insightText("Payments & unpaid bills")}
                          onPress={() => setDetail("payments")}
                        />
                      )}
                    <Button
                      secondary
                      label={insightText("Discounts & returns")}
                      onPress={() => setDetail("adjustments")}
                    />
                    {value.bills === 0 && (
                      <Button
                        secondary
                        label={insightText("Busy hours")}
                        onPress={() => setDetail("hours")}
                      />
                    )}
                  </Card>
                </>
              )}
            </>
          )}
          {detail === "day-end" && (
            <>
              <Card>
                {heading("Day-end report")}
                {value.restaurant && (
                  <ServiceReport
                    report={value}
                    money={money}
                    zone={selected.timezone}
                  />
                )}
                <Text style={style}>
                  {selected.name} · {value.to} · {selected.timezone}
                </Text>
                <Text style={style}>
                  {value.to === day ? "Day in progress. " : ""}
                  Some sales may still be syncing. This report does not close a
                  register.
                </Text>
                {line("Bills issued", String(value.bills))}
                {line("Billed sales", money(value.billedSalesMinor))}
                {line(
                  "Discounts included",
                  value.discounts
                    ? money(value.discounts.amountMinor)
                    : "Unavailable",
                )}
                {line(
                  "Refunds on this day (" + value.returns.transactions + ")",
                  money(value.refundsMinor),
                )}
                {line(
                  t("salesAfterReturns"),
                  money(value.salesAfterReturnsMinor),
                )}
              </Card>
              {context.capabilities.includes("tenders.read") && (
                <Card>
                  {heading("Invoice payments")}
                  <Text style={style}>
                    Current payments for bills issued this day. Payments can
                    arrive later. Use register sessions for cash reconciliation.
                  </Text>
                  {value.payments ? (
                    <>
                      {value.payments.methods.map((m) =>
                        line(m.name, money(m.amountMinor)),
                      )}
                      {line("Received", money(value.payments.receivedMinor))}
                      {line(
                        "Outstanding",
                        money(value.payments.outstandingMinor),
                      )}
                    </>
                  ) : (
                    <Text style={style}>Payment figures unavailable.</Text>
                  )}
                </Card>
              )}
              {!!value.items?.bySales.length && (
                <Card>
                  {heading("Top items by net sales")}
                  {value.items.bySales.slice(0, 5).map((i) => (
                    <View key={i.itemId}>
                      {line(i.name, money(i.salesAfterReturnsMinor))}
                    </View>
                  ))}
                </Card>
              )}
            </>
          )}
          {detail === "sales" && (
            <Card>
              {heading(t("salesBreakdown"))}
              {line(insightText("Billed sales"), money(value.billedSalesMinor))}
              {line(insightText("Returns"), money(value.refundsMinor))}
              {line(
                t("salesAfterReturns"),
                money(value.salesAfterReturnsMinor),
              )}
              <Text style={style}>{t("salesDefinition")}</Text>
              {value.details.map((b) => (
                <View key={b.id} style={{ gap: 4 }}>
                  {line(b.number, money(b.billedSalesMinor - b.refundsMinor))}
                  <Text style={style}>{b.date}</Text>
                </View>
              ))}
              <Text style={style}>
                Up to 50 included bill records. Amounts reflect contributions in
                the selected dates.
              </Text>
            </Card>
          )}
          {detail?.startsWith("item:") &&
            (() => {
              const i = [
                ...(value.items?.bySales || []),
                ...(value.items?.byQuantity.flatMap((g) => g.items) || []),
              ].find((i) => i.itemId === detail.slice(5));
              return i ? (
                <Card>
                  {heading(i.name)}
                  {ownerPilot && (
                    <>
                      {line(
                        insightText("Billed sales"),
                        money(i.billedSalesMinor),
                      )}
                      {line(insightText("Returns"), money(i.refundsMinor))}
                      {i.quantities.map((q) => (
                        <View key={q.unit} style={{ gap: 6 }}>
                          {line(
                            t("quantity"),
                            formatStockQuantity(q.soldMilli) + " " + q.unit,
                          )}
                          {line(
                            "Quantity returned",
                            formatStockQuantity(q.returnedMilli) + " " + q.unit,
                          )}
                        </View>
                      ))}
                    </>
                  )}
                  {line(
                    t("salesAfterReturns"),
                    money(i.salesAfterReturnsMinor),
                  )}
                  {i.quantities.map((q) =>
                    line(
                      ownerPilot ? "Net quantity · " + q.unit : q.unit,
                      new Intl.NumberFormat(getFormatLocale()).format(
                        (q.soldMilli - q.returnedMilli) / 1000,
                      ),
                    ),
                  )}
                </Card>
              ) : null;
            })()}
          {detail?.startsWith("staff:") &&
            (() => {
              const s = value.staff?.find((s) => s.id === detail.slice(6));
              return s ? (
                <Card>
                  {heading(s.name)}
                  {line(insightText("Billed sales"), money(s.billedSalesMinor))}
                  {line(insightText("Returns"), money(s.refundsMinor))}
                  {line(
                    t("salesAfterReturns"),
                    money(s.salesAfterReturnsMinor),
                  )}
                </Card>
              ) : null;
            })()}
          {detail === "payments" && (
            <Card>
              {heading("Payments on selected bills")}
              <Text style={style}>
                Current recorded payments against bills dated in this period.
                This is not money collected during these dates or a bank
                settlement report.
              </Text>
              {value.payments ? (
                <>
                  {line(
                    insightText("Recorded payments"),
                    money(value.payments.receivedMinor),
                  )}
                  {line(
                    insightText("Still unpaid"),
                    money(value.payments.outstandingMinor),
                  )}
                  {value.payments.methods.map((m) =>
                    line(m.name, money(m.amountMinor)),
                  )}
                </>
              ) : (
                <Text style={style}>
                  The recorded payment amounts could not be reconciled. No total
                  is shown.
                </Text>
              )}
            </Card>
          )}
          {detail === "adjustments" && (
            <Card>
              {heading(insightText("Discounts & returns"))}
              {ownerPilot ? (
                <DiscountReport
                  value={value}
                  range={range}
                  context={context}
                  credential={credential}
                  onAccessLost={onAccessLost}
                />
              ) : value.discounts ? (
                <>
                  {line(
                    insightText("Discounts"),
                    money(value.discounts.amountMinor),
                  )}
                  {line(
                    insightText("Discounted bills"),
                    String(value.discounts.bills),
                  )}
                </>
              ) : (
                <Text style={style}>{t("summaryUnavailable")}</Text>
              )}
              {line(insightText("Returns"), money(value.returns.amountMinor))}
              {line(
                insightText("Return transactions"),
                String(value.returns.transactions),
              )}
              <Text style={style}>
                Discounts are already included in billed sales. Returns count on
                the day processed.
              </Text>
            </Card>
          )}
          {detail === "hours" && (
            <Card>
              {heading(insightText("Busy hours"))}
              <Text style={style}>
                Billed sales by invoice hour · {selected.timezone}
              </Text>
              {value.hours
                .filter((h) => h.bills > 0)
                .map((h) => (
                  <View key={h.hour} style={{ gap: 4 }}>
                    <Text style={style}>{h.bills} bills</Text>
                    {line(
                      `${String(h.hour).padStart(2, "0")}:00`,
                      money(h.billedSalesMinor),
                    )}
                    <View
                      style={{
                        height: 6,
                        backgroundColor: dark ? "#274c38" : "#e1f2e7",
                      }}
                    >
                      <View
                        style={{
                          height: 6,
                          width: `${(100 * h.billedSalesMinor) / Math.max(1, ...value.hours.map((x) => x.billedSalesMinor))}%`,
                          backgroundColor: dark ? "#9ae4b8" : "#126443",
                        }}
                      />
                    </View>
                  </View>
                ))}
            </Card>
          )}
          <Text style={style}>
            {t("summaryPartial")} ·{" "}
            {new Intl.DateTimeFormat(getFormatLocale(), {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: selected.timezone,
            }).format(new Date(value.checkedAt))}
          </Text>
        </>
      )}
    </View>
  );
}
