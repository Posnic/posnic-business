import { PageInput } from "./PageInput";
import React, { useState } from "react";
import { Text, View, useColorScheme } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card, Button } from "./ui";
import { getTextAlign } from "../i18n";
import { formatMoney } from "../domain/money";
import type { BusinessInsights } from "../domain/businessInsights";
import {
  serviceWindows,
  offerEstimate,
  compareOffer,
  discountLimit,
} from "../domain/ownerReports";
import type { BusinessContext } from "../domain/contracts";

export function ServiceReport({
  report,
  money,
  zone,
}: {
  report: BusinessInsights;
  money: (n: number) => string;
  zone: string;
}) {
  const dark = useColorScheme() === "dark";
  const [chosen, setChosen] = useState<string>();
  const restaurant = report.restaurant;
  if (!restaurant) return null;
  const ink = {
    color: dark ? "#f1f6ff" : "#132e48",
    fontSize: 15,
    lineHeight: 22,
    textAlign: getTextAlign(),
  };
  const accent = dark ? "#85ddc0" : "#09654d";
  const windows = serviceWindows(report.hours);
  const max = Math.max(1, ...windows.map((x) => x.billed));
  const selected = windows.find((w) => w.name === chosen);
  return (
    <View
      testID="restaurant-service"
      style={{
        backgroundColor: dark ? "#153e38" : "#e3f5ee",
        padding: 16,
        borderRadius: 20,
        gap: 12,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Ionicons name="restaurant-outline" size={23} color={accent} />
        <Text
          accessibilityRole="header"
          style={[ink, { fontSize: 21, fontWeight: "700", lineHeight: 28 }]}
        >
          Restaurant service
        </Text>
      </View>
      <Text style={ink}>Billed sales by local time · {zone}</Text>
      {windows.map((w) => (
        <View key={w.name} style={{ gap: 5 }}>
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 5,
            }}
          >
            <Text style={[ink, { fontWeight: "600" }]}>
              {w.name} · {w.bills} {w.bills === 1 ? "bill" : "bills"}
            </Text>
            <Text style={ink}>{money(w.billed)}</Text>
          </View>
          <View
            style={{
              height: 7,
              borderRadius: 8,
              backgroundColor: dark ? "#41605c" : "#c7e0d8",
            }}
          >
            <View
              style={{
                height: 7,
                borderRadius: 8,
                width: `${(100 * w.billed) / max}%`,
                backgroundColor: accent,
              }}
            />
          </View>
        </View>
      ))}
      <Text style={ink}>Explore a service period</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {windows.map((w) => (
          <Button
            key={w.name}
            label={w.name}
            secondary={chosen !== w.name}
            onPress={() => setChosen(chosen === w.name ? undefined : w.name)}
          />
        ))}
      </View>
      {selected && (
        <Text accessibilityLiveRegion="polite" style={ink}>
          {selected.name} · {String(selected.start).padStart(2, "0")}:00–
          {String(selected.end).padStart(2, "0")}:00 · Average billed sale{" "}
          {selected.bills
            ? money(Math.round(selected.billed / selected.bills))
            : "—"}
        </Text>
      )}
      <Text style={ink}>
        Based on bill times. Split bills count separately. These figures do not
        measure guest count or live occupancy.
      </Text>
    </View>
  );
}

export function OfferPreview({
  branch,
}: {
  branch: BusinessContext["branches"][number];
}) {
  const [price, setPrice] = useState(""),
    [cost, setCost] = useState(""),
    [percent, setPercent] = useState("");
  const [usual, setUsual] = useState("10"),
    [expected, setExpected] = useState("10");
  const scenario = compareOffer(
    price,
    cost,
    percent,
    branch.currencyDigits,
    usual,
    expected,
  );
  const limit = scenario
    ? discountLimit(price, cost, branch.currencyDigits, usual, expected)
    : null;
  const result = offerEstimate(price, cost, percent, branch.currencyDigits);
  const money = (n: number) =>
    formatMoney(n, branch.currency, branch.currencyDigits);
  const dark = useColorScheme() === "dark";
  const ink = {
    color: dark ? "#eef5fa" : "#172b37",
    fontSize: 16,
    lineHeight: 24,
    textAlign: getTextAlign(),
  };
  const field = (label: string, value: string, change: (v: string) => void) => (
    <View style={{ gap: 5 }}>
      <Text style={ink}>{label}</Text>
      <PageInput
        accessibilityLabel={label}
        value={value}
        onChangeText={change}
        keyboardType="decimal-pad"
        maxLength={16}
        autoCorrect={false}
        style={[
          ink,
          {
            borderRadius: 12,
            borderWidth: 1,
            borderColor: dark ? "#8faabe" : "#627891",
            minHeight: 48,
            padding: 10,
          },
        ]}
      />
    </View>
  );
  return (
    <Card>
      <Text style={ink}>
        {branch.name} · {branch.currency}
      </Text>
      <Text style={ink}>
        Compare a discount with your usual sales. Enter amounts before tax and
        fees. Values stay on this screen and do not change checkout prices.
      </Text>
      {field("Selling price", price, setPrice)}
      {field("Cost per unit", cost, setCost)}
      {field("Discount %", percent, setPercent)}
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
        {["5", "10", "15", "20"].map((n) => (
          <Button
            key={n}
            selected={percent === n}
            label={n + "%"}
            onPress={() => setPercent(n)}
          />
        ))}
      </View>
      {result ? (
        <View style={{ gap: 10 }} accessibilityLiveRegion="polite">
          <Text style={[ink, { fontWeight: "700" }]}>
            Offer price · {money(result.discounted)}
          </Text>
          <Text style={ink}>
            Gross profit per unit · {money(result.profit)}
          </Text>
          <Text
            accessibilityRole="header"
            style={{ ...ink, fontSize: 19, fontWeight: "700" }}
          >
            Compare gross profit
          </Text>
          {field("Usual units sold", usual, setUsual)}
          {field("Expected units on offer", expected, setExpected)}
          <Text style={ink}>
            Use the same number of days for both estimates.
          </Text>
          {result.profit <= 0 && (
            <Text style={ink}>No positive gross profit remains.</Text>
          )}
          {scenario ? (
            <View
              testID="offer-comparison"
              style={{
                gap: 8,
                padding: 14,
                borderRadius: 14,
                backgroundColor: dark ? "#1a3340" : "#eef4fa",
              }}
            >
              <Text style={ink}>
                Full-price profit · {money(scenario.normal)}
              </Text>
              <Text style={ink}>Offer revenue · {money(scenario.revenue)}</Text>
              <Text style={ink}>
                Offer gross profit · {money(scenario.projected)}
              </Text>
              <Text style={{ ...ink, fontWeight: "700" }}>
                {scenario.change === 0
                  ? "Same gross profit"
                  : (scenario.change > 0
                      ? "Profit increases by "
                      : "Profit falls by ") + money(Math.abs(scenario.change))}
              </Text>
              {scenario.match !== null && (
                <Text style={ink}>
                  Sell {scenario.match}{" "}
                  {scenario.match === 1 ? "unit" : "units"} at this price to
                  match the gross profit of {usual} at full price.
                </Text>
              )}
              {scenario.normal > 0 && (
                <View
                  style={{
                    borderTopWidth: 1,
                    borderTopColor: dark ? "#49606f" : "#c9d9e4",
                    paddingTop: 10,
                    gap: 6,
                  }}
                >
                  <Text style={[ink, { fontWeight: "700" }]}>
                    Discount limit
                  </Text>
                  <Text style={ink}>
                    {limit
                      ? "Up to " +
                        limit.percent +
                        "% off · " +
                        money(limit.price) +
                        " per unit"
                      : limit === undefined
                        ? "Reduce the amounts to calculate the discount limit."
                        : "No whole-percent price cut preserves your usual gross profit at this volume."}
                  </Text>
                  {limit && (
                    <Text style={ink}>
                      At {expected} {expected === "1" ? "unit" : "units"}, this
                      is the largest whole-percent discount that keeps at least
                      your usual gross profit.
                    </Text>
                  )}
                  {limit && String(limit.percent) !== percent && (
                    <Button
                      secondary
                      label={"Preview " + limit.percent + "% discount"}
                      onPress={() => setPercent(String(limit.percent))}
                    />
                  )}
                </View>
              )}
            </View>
          ) : (
            <Text accessibilityRole="alert" style={ink}>
              Use whole quantities up to 999,999 with at least one usual unit.
              Reduce amounts if totals are too large.
            </Text>
          )}
        </View>
      ) : (
        <Text style={ink}>
          Enter a positive price, a cost of zero or more and a whole discount
          from 1 to 100%.
        </Text>
      )}
      <Button
        secondary
        label="Clear amounts"
        onPress={() => {
          setPrice("");
          setCost("");
          setPercent("");
          setUsual("10");
          setExpected("10");
        }}
      />
    </Card>
  );
}
