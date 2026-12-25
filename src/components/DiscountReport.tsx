import React, { useEffect, useRef, useState } from "react";
import { Text, View, useColorScheme } from "react-native";
import { preceding } from "../domain/branchReports";
import type { BusinessInsights } from "../domain/businessInsights";
import type { BusinessContext } from "../domain/contracts";
import { formatMoney } from "../domain/money";
import { discountStats } from "../domain/ownerReports";
import type { ReportRange } from "../domain/reportPeriod";
import { getFormatLocale, getTextAlign } from "../i18n";
import { businessFetch } from "../platform/network";
import {
  createReportingClient,
  ConnectionError,
} from "../services/businessConnection";
import type { Credential } from "../services/sessionVault";
import { Button } from "./ui";

type Stats = NonNullable<ReturnType<typeof discountStats>>;
export function DiscountReport({
  value,
  range,
  context,
  credential,
  onAccessLost,
}: {
  value: BusinessInsights;
  range: ReportRange | null;
  context: BusinessContext;
  credential: Credential;
  onAccessLost: () => void;
}) {
  const dark = useColorScheme() === "dark";
  const ink = {
    color: dark ? "#eef5fa" : "#172b37",
    fontSize: 15,
    lineHeight: 22,
    textAlign: getTextAlign(),
  };
  const current = discountStats(value);
  const earlier = range ? preceding(range) : null;
  const [prior, setPrior] = useState<Stats | "loading" | "unavailable" | null>(
    null,
  );
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function compare() {
    if (
      !earlier ||
      prior === "loading" ||
      Date.now() >= Date.parse(credential.expiresAt)
    )
      return;
    const request = new AbortController();
    active.current?.abort();
    active.current = request;
    setPrior("loading");
    try {
      const report = await createReportingClient(
        credential.origin,
        credential.token,
        { fetcher: businessFetch, signal: request.signal },
      ).insights(context, value.branchId, earlier);
      if (!request.signal.aborted)
        setPrior(discountStats(report) ?? "unavailable");
    } catch (error) {
      if (request.signal.aborted) return;
      if (
        error instanceof ConnectionError &&
        ["signInRequired", "accessChanged"].includes(error.problem)
      ) {
        onAccessLost();
        return;
      }
      setPrior("unavailable");
    }
  }
  if (!current)
    return <Text style={ink}>Discount data unavailable for this period.</Text>;
  const money = (n: number) =>
    formatMoney(n, value.currency, value.currencyDigits);
  const percent = new Intl.NumberFormat(getFormatLocale(), {
    style: "percent",
    maximumFractionDigits: 2,
  });
  function metrics(stats: Stats) {
    return (
      <View style={{ gap: 5 }}>
        <Text
          selectable
          style={[ink, { fontSize: 23, lineHeight: 30, fontWeight: "700" }]}
        >
          {money(stats.spend)}
        </Text>
        <Text style={ink}>
          Discounted bills · {stats.discounted} of {stats.bills}
          {stats.share !== null ? " · " + percent.format(stats.share) : ""}
        </Text>
        {stats.average !== null && (
          <Text style={ink}>
            Average per discounted bill · {money(stats.average)}
          </Text>
        )}
      </View>
    );
  }
  return (
    <View testID="discount-report" style={{ gap: 12 }}>
      <Text style={[ink, { fontWeight: "700" }]}>Discount spend</Text>
      {metrics(current)}
      <Text style={ink}>
        Includes all recorded bill discounts. Individual campaigns are not
        identified.
      </Text>
      {earlier &&
        (prior && typeof prior === "object" ? (
          <View
            style={{
              gap: 6,
              backgroundColor: dark ? "#193943" : "#eaf4f4",
              borderRadius: 12,
              padding: 12,
            }}
          >
            <Text style={[ink, { fontWeight: "700" }]}>
              Previous period · {earlier.from}
              {earlier.from === earlier.to ? "" : " – " + earlier.to}
            </Text>
            {metrics(prior)}
            <Text style={[ink, { fontWeight: "700" }]}>
              {current.spend === prior.spend
                ? "Discount spend unchanged"
                : money(Math.abs(current.spend - prior.spend)) +
                  (current.spend > prior.spend
                    ? " more spent on discounts"
                    : " less spent on discounts")}
            </Text>
            <Text style={ink}>
              Equal calendar days. Sales may still be syncing and today may be
              incomplete.
            </Text>
          </View>
        ) : (
          <>
            {prior === "unavailable" && (
              <Text accessibilityRole="alert" style={ink}>
                Previous discounts unavailable. No amount assumed.
              </Text>
            )}
            <Button
              secondary
              label={
                prior === "loading"
                  ? "Loading discounts…"
                  : "Compare previous period"
              }
              disabled={prior === "loading"}
              onPress={() => void compare()}
            />
          </>
        ))}
    </View>
  );
}
