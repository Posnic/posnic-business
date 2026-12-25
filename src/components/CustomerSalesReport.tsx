import { PageInput } from "./PageInput";
import React, { useEffect, useState } from "react";
import { BackHandler, Text, View, useColorScheme } from "react-native";
import { Button, Card } from "./ui";
import { t, getTextAlign } from "../i18n";
import { formatStockQuantity } from "../domain/quantity";
import type { CustomerSales } from "../domain/businessInsights";

type Row = CustomerSales["rows"][number];
export function CustomerSalesReport({
  sales,
  moreItems,
  busy,
  money,
  offset,
  changePage,
  leave,
  backLabel,
}: {
  sales: CustomerSales;
  busy: boolean;
  moreItems?: (id: string, offset: number) => Promise<void>;
  money: (n: number) => string;
  offset: number;
  changePage: (n: number) => void;
  leave: () => void;
  backLabel: string;
}) {
  const [query, setQuery] = useState("");
  const [id, select] = useState<string | null>(null);
  const dark = useColorScheme() === "dark";
  const text = {
    color: dark ? "#eef5fa" : "#172b37",
    fontSize: 15,
    lineHeight: 22,
    textAlign: getTextAlign(),
  };
  const title = {
    ...text,
    fontSize: 21,
    lineHeight: 28,
    fontWeight: "700" as const,
  };
  const rows = sales.walkIn ? [...sales.rows, sales.walkIn] : sales.rows;
  const name = (row: Row) =>
    row.id === "walk-in"
      ? "Walk-in sales"
      : row.name === "Customer" ||
          rows.some((r) => r.id !== row.id && r.name === row.name)
        ? row.name + " · #" + (offset + sales.rows.indexOf(row) + 1)
        : row.name;
  const selected = rows.find((row) => row.id === id);
  const search = query.trim().toLocaleLowerCase();
  const matches = rows.filter(
    (row) =>
      name(row).toLocaleLowerCase().includes(search) ||
      row.items.some((item) => item.name.toLocaleLowerCase().includes(search)),
  );
  useEffect(() => {
    if (!id) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      select(null);
      return true;
    });
    return () => sub.remove();
  }, [id]);
  if (selected)
    return (
      <>
        <Button
          label="Back to customers"
          secondary
          onPress={() => select(null)}
        />
        <Card>
          <Text style={title} accessibilityRole="header">
            {name(selected)}
          </Text>
          <Text style={text}>
            {t("issuedBills")} · {selected.bills}
          </Text>
          <Text style={text}>
            {t("billedSales")} · {money(selected.billedSalesMinor)}
          </Text>
          <Text style={text}>Returns · {money(selected.refundsMinor)}</Text>
          <Text style={title}>
            {t("salesAfterReturns")} · {money(selected.salesAfterReturnsMinor)}
          </Text>
        </Card>
        <Card>
          <Text style={title} accessibilityRole="header">
            Items purchased
          </Text>
          {selected.itemCount > selected.items.length && (
            <Text style={text}>
              {moreItems ? "Showing" : "Top"} {selected.items.length} of{" "}
              {selected.itemCount} items
            </Text>
          )}
          {!selected.items.length && (
            <Text style={text}>No item breakdown for these bills.</Text>
          )}
          {selected.items.map((item) => (
            <View
              key={item.itemId}
              style={{
                gap: 4,
                borderTopWidth: 1,
                borderColor: dark ? "#41545d" : "#dce6ea",
                paddingTop: 12,
              }}
            >
              <Text style={[text, { fontWeight: "700" }]}>
                {item.name} · {money(item.salesAfterReturnsMinor)}
              </Text>
              {item.quantities.map((q) => (
                <Text key={q.unit} style={text}>
                  Sold {formatStockQuantity(q.soldMilli)} {q.unit} · Returned{" "}
                  {formatStockQuantity(q.returnedMilli)} {q.unit}
                </Text>
              ))}
              {item.refundsMinor > 0 && (
                <Text style={text}>
                  Billed {money(item.billedSalesMinor)} · Returns{" "}
                  {money(item.refundsMinor)}
                </Text>
              )}
            </View>
          ))}
          {moreItems && selected.itemCount > selected.items.length && (
            <Button
              secondary
              disabled={busy}
              label={busy ? "Loading items…" : "Load more purchases"}
              onPress={() => void moreItems(selected.id, selected.items.length)}
            />
          )}
        </Card>
      </>
    );
  return (
    <>
      <Button label={backLabel} secondary onPress={leave} />
      <Card>
        <Text accessibilityRole="header" style={title}>
          Sales by customer
        </Text>
        <Text style={text}>
          {sales.customerCount
            ? "Customers " +
              (offset + 1) +
              "–" +
              (offset + sales.rows.length) +
              " of " +
              sales.customerCount +
              " · " +
              t("salesAfterReturns")
            : "No named customers in this period."}
        </Text>
        {!!rows.length && (
          <PageInput
            accessibilityLabel="Search customers or items on this page"
            placeholder="Find a customer or item"
            autoCorrect={false}
            autoComplete="off"
            maxLength={100}
            placeholderTextColor={dark ? "#b1c1cb" : "#566a77"}
            value={query}
            onChangeText={setQuery}
            style={[
              text,
              {
                borderWidth: 1,
                borderColor: "#a5b7c2",
                borderRadius: 12,
                padding: 12,
                minHeight: 48,
              },
            ]}
          />
        )}
        {(sales.customerCount > 20 || rows.some((r) => r.itemCount > 20)) && (
          <Text style={text}>
            {moreItems
              ? "Search covers loaded items on this page. Open a customer to load more."
              : "Search covers this page and the top 20 items per customer."}
          </Text>
        )}
        {matches.length === 0 && !!rows.length && (
          <Text accessibilityLiveRegion="polite" style={text}>
            No matches on this page.
          </Text>
        )}
        {matches.map((row) => (
          <Button
            key={row.id}
            label={name(row)}
            secondary
            description={
              money(row.salesAfterReturnsMinor) +
              " · " +
              t("issuedBills") +
              " " +
              row.bills +
              " · " +
              row.itemCount +
              (row.itemCount === 1 ? " item" : " items")
            }
            onPress={() => select(row.id)}
          />
        ))}
        {offset > 0 && (
          <Button
            secondary
            label="Previous customers"
            onPress={() => changePage(offset - 20)}
          />
        )}
        {offset < 9980 && offset + sales.rows.length < sales.customerCount && (
          <Button
            secondary
            label="Next customers"
            onPress={() => changePage(offset + 20)}
          />
        )}
      </Card>
    </>
  );
}
