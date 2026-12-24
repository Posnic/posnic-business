import React, { useState } from "react";
import { Text, View, TextInput, useColorScheme } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card, Button } from "./ui";
import { getTextAlign } from "../i18n";
import { formatMoney } from "../domain/money";
import type { BusinessInsights } from "../domain/businessInsights";
import { serviceWindows, offerEstimate } from "../domain/ownerReports";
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
      <TextInput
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
        Try a discount before publishing. Enter amounts before tax and fees.
        Values stay on this screen and do not change checkout prices.
      </Text>
      {field("Selling price", price, setPrice)}
      {field("Cost per unit", cost, setCost)}
      {field("Discount %", percent, setPercent)}
      {result ? (
        <View style={{ gap: 10 }} accessibilityLiveRegion="polite">
          <Text style={[ink, { fontWeight: "700" }]}>
            Offer price · {money(result.discounted)}
          </Text>
          <Text style={ink}>
            Gross profit per unit · {money(result.profit)}
          </Text>
          <Text style={ink}>
            {result.units === null
              ? "No positive gross profit remains."
              : `Sell ${result.units} units at this price to match the gross profit of 10 at full price.`}
          </Text>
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
        }}
      />
    </Card>
  );
}
