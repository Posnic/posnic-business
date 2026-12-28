import React, { useState, useRef, useEffect } from "react";
import {
  View,
  Text,
  FlatList,
  Keyboard,
  Pressable,
  useColorScheme,
} from "react-native";
import {
  type Feed,
  type Entry,
  nextBills,
  hasMore,
} from "../domain/combinedSales";
import {
  reportRange,
  type ReportRange,
  type ReportPeriod,
} from "../domain/reportPeriod";
import { shortRef } from "../domain/owner";
import { formatMoney } from "../domain/money";
import { getFormatLocale } from "../i18n";
import {
  ConnectionError,
  createReportingClient,
} from "../services/businessConnection";
import { businessFetch } from "../platform/network";
import {
  BillFilter,
  ReceiptSearch,
  SaleDates,
  SalesHistory,
} from "./SalesHistory";
import { Button } from "./ui";
type Props = Pick<
  React.ComponentProps<typeof SalesHistory>,
  "context" | "credential" | "onAccessLost"
>;
const periods: Partial<Record<ReportPeriod, string>> = {
  all: "All dates",
  today: "Today",
  yesterday: "Yesterday",
  thisWeek: "This week",
  thisMonth: "This month",
};
export function CombinedSales(props: Props) {
  const [period, change] = useState<ReportPeriod>("all");
  const [custom, setCustom] = useState<ReportRange | null>(null);
  return (
    <List
      key={JSON.stringify([period, custom])}
      {...props}
      period={period}
      custom={custom}
      change={(p, r) => {
        setCustom(p === "custom" ? r : null);
        change(p);
      }}
    />
  );
}
function List({
  context,
  credential,
  onAccessLost,
  period,
  change,
  custom,
}: Props & {
  period: ReportPeriod;
  custom: ReportRange | null;
  change: (p: ReportPeriod, r: ReportRange | null) => void;
}) {
  const dark = useColorScheme() === "dark";
  const ink = { color: dark ? "#f3f7fa" : "#142f3c", fontSize: 16 };
  const muted = { color: dark ? "#b5c9d1" : "#485f6b", fontSize: 14 };
  const [feed, setFeed] = useState<Feed>();
  const [pending, busy] = useState(true);
  const [message, warn] = useState("");
  const [withRefunds, setWithRefunds] = useState(false);
  const [query, search] = useState("");
  const [detail, open] = useState<Entry>();
  const [epoch, reset] = useState(0);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const timer = setTimeout(
      () => {
        active.current?.abort();
        active.current = null;
        open(undefined);
        setFeed(undefined);
        search("");
        setWithRefunds(false);
        busy(false);
        warn("Sales expired. Refresh to check current access.");
        if (Date.now() >= Date.parse(credential.expiresAt)) onAccessLost();
      },
      Math.max(
        0,
        Math.min(60000, Date.parse(credential.expiresAt) - Date.now()),
      ),
    );
    return () => clearTimeout(timer);
  }, [epoch]);
  async function load(previous?: Feed) {
    if (active.current) return;
    if (Date.now() >= Date.parse(credential.expiresAt)) {
      setFeed(undefined);
      onAccessLost();
      return;
    }
    const request = new AbortController();
    active.current = request;
    busy(true);
    warn("");
    if (!previous) {
      setFeed(undefined);
      reset((n) => n + 1);
    }
    try {
      const now = new Date();
      const start = previous ?? {
        entries: [],
        streams: context.branches.map((branch) => ({
          branch,
          buffer: [],
          range: reportRange(period, branch.timezone, custom ?? undefined, now),
        })),
      };
      const client = createReportingClient(
        credential.origin,
        credential.token,
        { fetcher: businessFetch, signal: request.signal },
      );
      const page = await nextBills(
        start,
        async (s) => {
          try {
            const p = await client.receipts(context, s.branch.id, s.range, {
              cursor: s.cursor ?? undefined,
            });
            if (!("rows" in p)) throw Error();
            return {
              rows: p.rows.map((r) => {
                if (!("billedSalesMinor" in r)) throw Error();
                return r;
              }),
              nextCursor: p.nextCursor,
            };
          } catch (e) {
            if (
              e instanceof ConnectionError &&
              ["accessChanged", "signInRequired", "unsupported"].includes(
                e.problem,
              )
            )
              throw e;
            return null;
          }
        },
        request.signal,
      );
      if (!request.signal.aborted) setFeed(page);
    } catch (e) {
      if (request.signal.aborted) return;
      request.abort();
      if (
        e instanceof ConnectionError &&
        ["accessChanged", "signInRequired"].includes(e.problem)
      ) {
        setFeed(undefined);
        open(undefined);
        onAccessLost();
        return;
      }
      warn(
        e instanceof ConnectionError && e.problem === "unsupported"
          ? "Receipt history is unavailable on this server."
          : "Could not load sales. Refresh to retry.",
      );
    } finally {
      if (active.current === request) {
        active.current = null;
        busy(false);
      }
    }
  }
  useEffect(() => {
    void load();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);
  const term = query.trim().toLowerCase();
  const filtering = !!term || withRefunds;
  const shown =
    feed?.entries.filter(
      ({ bill, branch }) =>
        (!withRefunds || bill.refundsMinor > 0) &&
        [bill.number, branch.name].some((x) => x.toLowerCase().includes(term)),
    ) ?? [];
  const missing = feed?.streams.filter((s) => s.missing) ?? [];
  const more = feed && hasMore(feed);
  const ids = context.branches.map((b) => b.id);
  return (
    <>
      <FlatList
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16 }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        data={shown}
        keyExtractor={(e) => e.branch.id + ":" + e.bill.id}
        onEndReachedThreshold={0.3}
        onEndReached={() => {
          if (more && !pending && !message && !filtering && !detail)
            void load(feed);
        }}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <SaleDates
                label={periods[period]}
                range={custom}
                zones={context.branches.map((b) => b.timezone)}
                onChange={change}
              />
              <Button
                secondary
                label="Refresh"
                disabled={pending}
                onPress={() => void load()}
              />
            </View>
            <ReceiptSearch query={query} search={search} kind="branch" />
            <BillFilter
              withRefunds={withRefunds}
              setWithRefunds={setWithRefunds}
            />
            <Text style={muted}>
              {withRefunds
                ? "Dates refer to when each branch issued the bill. Refunds may be later."
                : "Newest first · Branch local dates"}
            </Text>
            {feed && (
              <Text accessibilityLiveRegion="polite" style={muted}>
                {filtering ? "Showing " + shown.length + " of " : ""}
                {feed.entries.length === 1
                  ? "1 loaded bill"
                  : feed.entries.length + " loaded bills"}
              </Text>
            )}
            {missing.length > 0 && (
              <Text accessibilityRole="alert" style={ink}>
                Incomplete history · Unavailable branches:{" "}
                {missing.map((s) => s.branch.name).join(", ")}
              </Text>
            )}
            {!!message && (
              <Text accessibilityRole="alert" style={ink}>
                {message}
              </Text>
            )}
          </View>
        }
        renderItem={({ item }) => {
          const { branch: b, bill: r } = item;
          const money = (amount: number) =>
            formatMoney(amount, b.currency, b.currencyDigits);
          return (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                Keyboard.dismiss();
                open(item);
              }}
              style={{
                gap: 5,
                paddingVertical: 15,
                borderBottomWidth: 1,
                borderBottomColor: dark ? "#354952" : "#dbe3e9",
              }}
            >
              <Text style={muted}>
                {b.name}
                {context.branches.some(
                  (a) => a.name === b.name && a.id !== b.id,
                )
                  ? " · " + shortRef(b.id, ids)
                  : ""}{" "}
                · {b.timezone}
              </Text>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  gap: 6,
                  flexWrap: "wrap",
                }}
              >
                <Text style={{ ...ink, fontWeight: "600", flexShrink: 1 }}>
                  Bill{" "}
                  {r.number === r.id
                    ? shortRef(r.id, feed?.entries.map((e) => e.bill.id) ?? [])
                    : r.number}
                </Text>
                <Text style={{ ...ink, fontWeight: "700" }}>
                  {money(r.billedSalesMinor)}
                </Text>
              </View>
              <Text style={muted}>
                {new Intl.DateTimeFormat(getFormatLocale(), {
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                  timeZone: b.timezone,
                }).format(new Date(r.date))}
                {r.online ? " · Online" : ""} ›
              </Text>
              {r.refundsMinor > 0 && (
                <Text style={ink}>Refunded {money(r.refundsMinor)}</Text>
              )}
            </Pressable>
          );
        }}
        ListFooterComponent={
          <View style={{ paddingVertical: 16, gap: 8 }}>
            {pending ? (
              <Text accessibilityLiveRegion="polite" style={ink}>
                Loading sales…
              </Text>
            ) : (
              !message &&
              feed && (
                <>
                  {!shown.length && missing.length < feed.streams.length && (
                    <Text style={ink}>
                      {filtering
                        ? more
                          ? "No matches in loaded bills. Load older bills to search further."
                          : "No matches in loaded bills."
                        : missing.length
                          ? "No bills in available branches."
                          : "No sales in this period."}
                    </Text>
                  )}
                  {more ? (
                    <Button
                      secondary
                      label="Load older bills"
                      onPress={() => void load(feed)}
                    />
                  ) : (
                    shown.length > 0 && (
                      <Text style={muted}>End of available bills</Text>
                    )
                  )}
                </>
              )
            )}
          </View>
        }
      />
      {detail && (
        <SalesHistory
          context={context}
          credential={credential}
          onAccessLost={onAccessLost}
          branch={detail.branch}
          initialId={detail.bill.id}
          range={detail.range}
          orders={false}
          close={() => open(undefined)}
        />
      )}
    </>
  );
}
