import React, { useEffect, useState, useRef, useCallback } from "react";
import { AppState, ScrollView, Text, View, useColorScheme } from "react-native";
import type { BusinessContext } from "../domain/contracts";
import { locationLabels } from "../domain/locationLabels";
import { formatMoney, averageBill } from "../domain/money";
import { SNAPSHOT_MAX_AGE_MS } from "../domain/overviewSnapshot";
import { reportRange } from "../domain/reportPeriod";
import { t, getTextAlign, getFormatLocale } from "../i18n";
import { insightText } from "../i18n/insights";
import type { Credential } from "../services/sessionVault";
import type { Period } from "../services/branchReports";
import { ConnectionError } from "../services/businessConnection";
import { consolidatedSales } from "../services/consolidated";
import { businessFetch } from "../platform/network";
import { Card, Button } from "./ui";
import type { RefreshBinding } from "./LiveOverview";
type Data = Awaited<ReturnType<typeof consolidatedSales>> & {
  context: BusinessContext;
  credential: Credential;
  period: Period;
};
export function ConsolidatedSales({
  context,
  credential,
  period,
  select,
  changePeriod,
  onAccessLost,
  onRefreshBinding,
}: {
  context: BusinessContext;
  credential: Credential;
  period: Period;
  select: (id: string) => void;
  changePeriod?: (p: Period) => void;
  onAccessLost: () => void;
  onRefreshBinding: (r: RefreshBinding) => void;
}) {
  const [data, save] = useState<Data>(),
    [busy, setBusy] = useState(true),
    [failed, fail] = useState(false);
  const request = useRef<AbortController | null>(null),
    lost = useRef(onAccessLost);
  lost.current = onAccessLost;
  const refresh = useCallback(() => {
    if (request.current) return;
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy(true);
    fail(false);
    void consolidatedSales(
      context,
      credential,
      period,
      ctrl.signal,
      businessFetch,
    )
      .then((result) => {
        if (!ctrl.signal.aborted)
          save({ ...result, context, credential, period });
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        ctrl.abort();
        save(undefined);
        fail(true);
        if (
          e instanceof ConnectionError &&
          ["signInRequired", "accessChanged"].includes(e.problem)
        )
          lost.current();
      })
      .finally(() => {
        if (request.current === ctrl) {
          request.current = null;
          setBusy(false);
        }
      });
  }, [context, credential, period]);
  useEffect(() => {
    refresh();
    const check = () => {
      if (AppState.currentState === "active") refresh();
    };
    const timer = changePeriod ? undefined : setInterval(check, 30000);
    const sub = AppState.addEventListener("change", check);
    return () => {
      request.current?.abort();
      request.current = null;
      clearInterval(timer);
      sub.remove();
    };
  }, [refresh, !!changePeriod]);
  useEffect(() => {
    if (!data) return;
    const limit = Math.min(
      data.at + SNAPSHOT_MAX_AGE_MS,
      Date.parse(credential.expiresAt),
    );
    const timer = setTimeout(
      () => {
        save(undefined);
        refresh();
      },
      Math.max(0, limit - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [data, refresh, credential.expiresAt]);
  useEffect(() => {
    onRefreshBinding({ run: refresh, busy });
    return () => onRefreshBinding(null);
  }, [busy, refresh, onRefreshBinding]);
  const dark = useColorScheme() === "dark";
  const text = {
    color: dark ? "#eef5fa" : "#172b37",
    fontSize: 16,
    textAlign: getTextAlign(),
  };
  const labels = locationLabels(context.branches, t("allBranches"));
  const periods: [Period, string][] = [
    ["today", t("today")],
    ["yesterday", insightText("Yesterday")],
    ["lastSeven", insightText("Last 7 days")],
    ["lastWeek", insightText("Last week")],
    ["lastMonth", insightText("Last month")],
  ];
  const now = new Date();
  const current =
    data &&
    data.context === context &&
    data.credential === credential &&
    data.period === period &&
    now.getTime() >= data.at &&
    now.getTime() <
      Math.min(
        data.at + SNAPSHOT_MAX_AGE_MS,
        Date.parse(credential.expiresAt),
      ) &&
    data.groups.every((g) =>
      g.list.every(({ branch, range }) => {
        const dates = reportRange(period, branch.timezone, undefined, now)!;
        return dates.from === range.from && dates.to === range.to;
      }),
    )
      ? data
      : undefined;
  return (
    <View style={{ gap: 12 }}>
      {changePeriod && (
        <ScrollView horizontal contentContainerStyle={{ gap: 6 }}>
          {periods.map(([id, name]) => (
            <Button
              key={id}
              selected={period === id}
              secondary={period !== id}
              label={name}
              onPress={() => changePeriod(id)}
            />
          ))}
        </ScrollView>
      )}
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <Text
          accessibilityRole="header"
          style={[text, { fontSize: 24, fontWeight: "700" }]}
        >
          {periods.find(([id]) => id === period)?.[1]}
        </Text>
        <Button
          label={t("refresh")}
          disabled={busy}
          secondary
          onPress={refresh}
        />
      </View>
      {busy && (
        <Text style={text} accessibilityLiveRegion="polite">
          {t(current ? "summaryRefreshing" : "summaryLoading")}
        </Text>
      )}
      {(failed || (!current && !busy)) && (
        <Text style={text} accessibilityRole="alert">
          {t("summaryUnavailable")}
        </Text>
      )}
      {current?.groups.map(({ key, total, list }) => {
        const { branch, range } = list[0]!;
        const money = (n: number) =>
          formatMoney(
            n,
            branch.currency,
            branch.currencyDigits,
            getFormatLocale(),
            current.groups.length > 1 ? "code" : "symbol",
          );
        const avg =
          total && averageBill(total.salesAfterReturnsMinor, total.bills);
        return (
          <Card key={key}>
            <Text style={text}>
              {range.from === range.to
                ? range.from
                : range.from + " – " + range.to}{" "}
              · {branch.currency}
            </Text>
            {total ? (
              <View style={{ gap: 7 }}>
                <Text style={text}>{t("salesAfterReturns")}</Text>
                <Text style={[text, { fontSize: 30, fontWeight: "700" }]}>
                  {money(total.salesAfterReturnsMinor)}
                </Text>
                <Text style={text}>
                  {t("billedSales")} · {money(total.billedSalesMinor)}
                </Text>
                <Text style={text}>
                  {insightText("Returns")} · {money(total.refundsMinor)}
                </Text>
                <Text style={text}>
                  {t("issuedBills")} ·{" "}
                  {total.bills.toLocaleString(getFormatLocale())}
                </Text>
                {avg !== null && (
                  <Text style={text}>
                    {t("averageBill")} · {money(avg)}
                  </Text>
                )}
                <Text style={text}>
                  {t(total.delayed ? "summaryDelayed" : "summaryPartial")}
                </Text>
              </View>
            ) : (
              <Text accessibilityRole="alert" style={text}>
                {t("summaryPreparing")}
              </Text>
            )}
            {list.map(({ branch: b, figures: f }) => (
              <Button
                key={b.id}
                label={labels.get(b.id)!}
                secondary
                description={
                  f
                    ? money(f.salesAfterReturnsMinor) +
                      " · " +
                      t("issuedBills") +
                      " " +
                      f.bills.toLocaleString(getFormatLocale())
                    : t("summaryUnavailable")
                }
                onPress={() => select(b.id)}
              />
            ))}
          </Card>
        );
      })}
    </View>
  );
}
