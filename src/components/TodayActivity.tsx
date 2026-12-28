import React from "react";
import { Text, View, Pressable, useColorScheme } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { BusinessInsights } from "../domain/businessInsights";
import { serviceWindows } from "../domain/ownerReports";
import { formatMoney } from "../domain/money";
import { getFormatLocale, isRTL } from "../i18n";
import { Card } from "./ui";

export type ActivityReport = "restaurant" | "hours" | "items";
type Props = {
  report: BusinessInsights;
  open: (section: ActivityReport) => void;
};

export function HourChart({ report }: { report: BusinessInsights }) {
  const dark = useColorScheme() === "dark";
  const hours = [...report.hours].sort((a, b) => a.hour - b.hour);
  const peak = Math.max(...hours.map((h) => h.billedSalesMinor));
  if (!peak) return null;
  const muted = dark ? "#b7cbd6" : "#506774";
  const color = dark ? "#76dfc5" : "#08745c";
  return (
    <View
      style={{ gap: 6, direction: "ltr" }}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          gap: 3,
          height: 56,
        }}
      >
        {hours.map((h) => (
          <View
            key={h.hour}
            style={{
              flex: 1,
              borderRadius: 3,
              backgroundColor: h.billedSalesMinor ? color : muted,
              opacity: h.billedSalesMinor ? 1 : 0.28,
              height: h.billedSalesMinor
                ? Math.max(4, Math.round((h.billedSalesMinor * 56) / peak))
                : 2,
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {["00", "06", "12", "18", "24"].map((n) => (
          <Text key={n} style={{ color: muted, fontSize: 12 }}>
            {n}
          </Text>
        ))}
      </View>
    </View>
  );
}
export function TodayActivity({ report, open }: Props) {
  const dark = useColorScheme() === "dark";
  const ink = { color: dark ? "#f1f6ff" : "#122d42", fontSize: 16 };
  const secondary = { color: dark ? "#b7cbd6" : "#506774", fontSize: 14 };
  const accent = dark ? "#76dfc5" : "#08745c";
  const money = (n: number) =>
    formatMoney(n, report.currency, report.currencyDigits);
  const restaurant = report.restaurant;
  const service = restaurant
    ? serviceWindows(report.hours).filter((w) => w.bills > 0)
    : [];
  const hours = [...report.hours]
    .filter((h) => h.bills > 0)
    .sort((a, b) => b.billedSalesMinor - a.billedSalesMinor || a.hour - b.hour);
  const top = hours[0];
  const best = report.items?.bySales[0];
  const table = restaurant?.bySales[0];
  const hour = (n: number) => String(n % 24).padStart(2, "0") + ":00";
  const row = (
    title: string,
    amount: string,
    detail: string,
    target: ActivityReport,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, detail, amount].join(", ")}
      onPress={() => open(target)}
      style={({ pressed }) => ({
        opacity: pressed ? 0.65 : 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 56,
        paddingTop: 10,
        borderTopWidth: 1,
        borderTopColor: dark ? "#324858" : "#deeaeb",
      })}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={secondary}>{title}</Text>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "baseline",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <Text style={{ ...ink, fontWeight: "600", flexShrink: 1 }}>
            {detail}
          </Text>
          <Text style={{ ...ink, fontWeight: "700" }}>{amount}</Text>
        </View>
      </View>
      <Ionicons
        accessible={false}
        name={isRTL() ? "chevron-back" : "chevron-forward"}
        color={accent}
        size={17}
      />
    </Pressable>
  );
  return (
    <Card>
      <View testID="today-activity" style={{ gap: 12 }}>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <Ionicons
            name={restaurant ? "restaurant-outline" : "bar-chart-outline"}
            accessible={false}
            color={accent}
            size={22}
          />
          <Text
            accessibilityRole="header"
            style={{ ...ink, flex: 1, fontSize: 20, fontWeight: "700" }}
          >
            {restaurant ? "Today’s service" : "Today’s sales activity"}
          </Text>
        </View>
        <Text style={secondary}>Billed before returns · {report.timezone}</Text>
        {!top ? (
          <Text style={ink}>No bills reported yet today.</Text>
        ) : restaurant ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => open("restaurant")}
            accessibilityHint="Open service periods and recorded table sales"
            style={{ gap: 12 }}
          >
            {service.map((w) => (
              <View key={w.name} style={{ gap: 6 }}>
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    gap: 4,
                  }}
                >
                  <Text style={{ ...ink, fontWeight: "600" }}>
                    {w.name} · {w.bills} {w.bills === 1 ? "bill" : "bills"}
                  </Text>
                  <Text style={ink}>{money(w.billed)}</Text>
                </View>
                <View
                  style={{
                    height: 6,
                    backgroundColor: dark ? "#314958" : "#e5eeeb",
                    borderRadius: 4,
                  }}
                >
                  <View
                    style={{
                      height: 6,
                      borderRadius: 4,
                      backgroundColor: accent,
                      width: `${Math.min(100, (w.billed / Math.max(report.billedSalesMinor, 1)) * 100)}%`,
                    }}
                  />
                </View>
              </View>
            ))}
            <Text style={{ ...ink, color: accent, fontWeight: "600" }}>
              View service and tables ›
            </Text>
          </Pressable>
        ) : (
          <>
            <HourChart report={report} />
            {row(
              top.billedSalesMinor
                ? "Highest billed hour"
                : "First active hour",
              money(top.billedSalesMinor),
              hour(top.hour) + "–" + hour(top.hour + 1),
              "hours",
            )}
          </>
        )}
        {table &&
          row(
            "Top recorded table · net sales",
            money(table.salesAfterReturnsMinor),
            table.name,
            "restaurant",
          )}
        {best &&
          row(
            restaurant ? "Top menu item · net sales" : "Top item · net sales",
            money(best.salesAfterReturnsMinor),
            best.name,
            "items",
          )}
        <Text style={secondary}>
          Partial data · Checked{" "}
          {new Intl.DateTimeFormat(getFormatLocale(), {
            hour: "numeric",
            minute: "2-digit",
            timeZone: report.timezone,
          }).format(new Date(report.checkedAt))}
        </Text>
      </View>
    </Card>
  );
}
