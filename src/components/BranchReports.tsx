import React, { useEffect, useState } from "react";
import { Keyboard, Text, View, TextInput, useColorScheme } from "react-native";
import { Button, Card } from "./ui";
import { getFormatLocale } from "../i18n";
import { SalesHistory, orderLabels } from "./SalesHistory";
import { type BusinessContext } from "../domain/contracts";
import { type Credential } from "../services/sessionVault";
import { ConnectionError } from "../services/businessConnection";
import {
  compareBranches,
  type Snapshot,
  type Mode,
  type Period,
} from "../services/branchReports";
import {
  groups,
  itemLeaders,
  score,
  transferReview,
  type Ranking,
  type Reading,
} from "../domain/branchReports";
import { formatMoney } from "../domain/money";
import { canReadReceipts } from "../domain/receipts";
import { shortRef } from "../domain/owner";
import { readAmount } from "../domain/ownerReports";
import { reportRange } from "../domain/reportPeriod";
type Props = {
  context: BusinessContext;
  credential: Credential;
  select: (id: string, period: Period, stockTerm?: string) => void;
  onAccessLost: () => void;
  initialOrders?: boolean;
  stock?: boolean;
  period?: Period;
  setPeriod?: (value: Period) => void;
};
export function BranchReports(props: Props) {
  const [mode, change] = useState<Mode>(
    props.stock
      ? "Stock"
      : props.initialOrders && canReadReceipts(props.context)
        ? "Online orders"
        : "Sales",
  );
  const period = props.period ?? "today";
  const [query, type] = useState(""),
    [q, search] = useState("");
  const [version, refresh] = useState(0);
  const dark = useColorScheme() === "dark";
  const ink = { color: dark ? "#eef5fa" : "#172b37", fontSize: 16 };
  return (
    <>
      <Card>
        <Text
          accessibilityRole="header"
          style={[ink, { fontSize: 22, fontWeight: "700" }]}
        >
          {props.stock ? "Compare stock" : "Compare branches"}
        </Text>
        {props.stock ? (
          <>
            <Text style={ink}>Exact item name, SKU or barcode</Text>
            <TextInput
              style={[
                ink,
                {
                  padding: 12,
                  borderWidth: 1,
                  borderColor: "#81959f",
                  borderRadius: 10,
                },
              ]}
              maxLength={80}
              accessibilityLabel="Item or SKU across branches"
              accessibilityHint="Enter the exact item name, SKU or barcode."
              autoCorrect={false}
              autoCapitalize="none"
              value={query}
              onChangeText={(s) => {
                type(s);
                search("");
              }}
            />
            <Button
              label="Compare stock levels"
              disabled={!query.trim()}
              onPress={() => {
                Keyboard.dismiss();
                search(query.trim());
                refresh(version + 1);
              }}
            />
          </>
        ) : (
          <>
            {canReadReceipts(props.context) && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {(["Sales", "Online orders"] as const).map((m) => (
                  <Button
                    key={m}
                    secondary={m !== mode}
                    label={m}
                    onPress={() => change(m)}
                  />
                ))}
              </View>
            )}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {(
                [
                  "today",
                  "yesterday",
                  "lastSeven",
                  "lastWeek",
                  "lastMonth",
                ] as const
              ).map((p, i) => (
                <Button
                  key={p}
                  secondary={period !== p}
                  label={
                    [
                      "Today",
                      "Yesterday",
                      "Last 7 days",
                      "Last week",
                      "Last month",
                    ][i]!
                  }
                  onPress={() => props.setPeriod?.(p)}
                />
              ))}
            </View>
            <Button
              secondary
              label="Refresh comparison"
              onPress={() => refresh(version + 1)}
            />
          </>
        )}
      </Card>
      {(!props.stock || q) && (
        <Results
          key={JSON.stringify([
            mode,
            period,
            q,
            version,
            props.context,
            props.credential.expiresAt,
          ])}
          {...props}
          mode={mode}
          period={period}
          refreshOrders={() => refresh((previous) => previous + 1)}
          retrySku={(value) => {
            type(value);
            search(value);
          }}
          q={q}
          ink={ink}
        />
      )}
    </>
  );
}
function comparisonStatus(
  order: NonNullable<Snapshot["orders"][number]["row"]["online"]>,
) {
  const { state, method, paid } = orderLabels(order);
  return [state, method, paid].filter(Boolean).join(" · ");
}
function Results({
  context,
  credential,
  select,
  onAccessLost,
  mode,
  period,
  q,
  refreshOrders,
  retrySku,
  ink,
}: Props & {
  mode: Mode;
  period: Period;
  q: string;
  refreshOrders: () => void;
  retrySku: (value: string) => void;
  ink: { color: string; fontSize: number };
}) {
  const [snapshot, save] = useState<Snapshot>(),
    [status, message] = useState("Checking branches…");
  const [limit, show] = useState(20);
  const [rank, sort] = useState<Ranking>("Net sales"),
    [items, toggle] = useState(false);
  const [detail, open] = useState<Snapshot["orders"][number]>();
  const [estimates, estimate] = useState(false);
  const [expenses, edit] = useState<Record<string, string>>({});
  useEffect(() => {
    const controller = new AbortController();
    const expire = () => {
      controller.abort();
      save(undefined);
      open(undefined);
      edit({});
      message("Comparison expired. Refresh to check again.");
    };
    const timer = setTimeout(
      expire,
      Math.max(
        0,
        Math.min(60000, Date.parse(credential.expiresAt) - Date.now()),
      ),
    );
    compareBranches(context, credential, mode, period, q, controller.signal)
      .then((s) => {
        if (!controller.signal.aborted) save(s);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        controller.abort();
        clearTimeout(timer);
        if (
          e instanceof ConnectionError &&
          ["accessChanged", "signInRequired"].includes(e.problem)
        )
          onAccessLost();
        message("Comparison unavailable. Check access or select one branch.");
      });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);
  const title = [ink, { fontSize: 19, fontWeight: "700" as const }];
  if (!snapshot)
    return (
      <Card>
        <Text accessibilityLiveRegion="polite" style={ink}>
          {status}
        </Text>
      </Card>
    );
  const { readings, summary, balances, orders, missing, limited, at } =
    snapshot;
  const ids = context.branches.map((b) => b.id);
  const label = (id: string) => shortRef(id, ids);
  const drill = (b: (typeof context.branches)[number]) => (
    <Button
      secondary
      label={"Open " + b.name + " · " + label(b.id)}
      onPress={() => select(b.id, period, mode === "Stock" ? q : undefined)}
    />
  );
  const manager = context.capabilities.includes("reporting.manage");
  const growth = (r: Reading) => score(r, "Growth");
  return (
    <>
      <Card>
        <Text style={title}>
          {ids.length - missing.length} of {ids.length} branches ·{" "}
          {new Date(at).toLocaleTimeString()}
        </Text>
        {!!missing.length && (
          <Text style={ink}>Unavailable · {missing.join(", ")}</Text>
        )}
        {!!limited.length && (
          <Text style={ink}>
            {mode === "Sales" ? "Missing prior period" : "First page only"} ·{" "}
            {limited.join(", ")}
          </Text>
        )}
        {mode === "Sales" && (
          <>
            <Text style={ink}>
              Provisional figures by local date. Rankings stay within each
              company, currency and time zone. Open a branch for its full
              reports.
            </Text>
            {!summary && (
              <Text style={ink}>
                Company information unavailable. Branches shown separately.
              </Text>
            )}
            {period === "today" ? (
              <Text style={ink}>
                Choose a completed period for growth and decline alerts.
              </Text>
            ) : (
              <Text style={ink}>
                Growth compares the previous equal number of days. A drop of 20%
                or more is flagged for review.
              </Text>
            )}
            {(["Net sales", "Average bill", "Growth"] as const)
              .filter((k) => period !== "today" || k !== "Growth")
              .map((k) => (
                <Button
                  key={k}
                  secondary={rank !== k}
                  label={k}
                  onPress={() => sort(k)}
                />
              ))}
            {manager && (
              <Button
                secondary
                label={estimates ? "Hide estimates" : "Estimate profit"}
                onPress={() => estimate(!estimates)}
              />
            )}
            {context.capabilities.includes("items.read") && (
              <Button
                secondary
                label={items ? "Hide item breakdown" : "Compare items"}
                onPress={() => toggle(!items)}
              />
            )}
          </>
        )}
      </Card>
      {groups(readings, summary, rank).map((list) => {
        const first = list[0]!.report,
          company = summary?.rows.find(
            (b) => b.branchId === first.branchId,
          )?.companyId;
        const money = (n: number) =>
          Number.isSafeInteger(n)
            ? formatMoney(n, first.currency, first.currencyDigits)
            : "Unavailable";
        const sum = Number(
          list.reduce(
            (n, r) => n + BigInt(r.report.salesAfterReturnsMinor),
            0n,
          ),
        );
        return (
          <Card key={JSON.stringify(list.map((r) => r.branch.id).sort())}>
            <Text style={title}>
              {company ? "Company " + company : "Separate branch"} ·{" "}
              {first.currency} · {first.timezone}
            </Text>
            <Text style={ink}>
              {first.from} – {first.to}
            </Text>
            <Text style={title}>
              Net sales · {money(sum)} · {list.length}{" "}
              {list.length === 1 ? "branch" : "branches"}
            </Text>
            {items && (
              <>
                <Text style={ink}>
                  Top 20 items per branch. Only matching IDs and names are
                  combined. Missing entries are unknown.
                </Text>
                {list.some((r) => !r.report.items) && (
                  <Text style={ink}>Some item reports are unavailable.</Text>
                )}
                {itemLeaders(list)
                  .slice(0, 20)
                  .map((i, index) => (
                    <Text key={index} style={ink}>
                      {i.name} · {money(i.net)} · {i.branches.size}/
                      {list.length} branches
                    </Text>
                  ))}
              </>
            )}
            {list.map((r, i) => {
              const { report, branch: b } = r,
                avg = score(r, "Average bill"),
                change = growth(r),
                net = report.salesAfterReturnsMinor;
              const cost = readAmount(
                expenses["branch:" + b.id] ?? "",
                first.currencyDigits,
              );
              return (
                <View
                  key={b.id}
                  style={{
                    gap: 8,
                    borderTopWidth: 1,
                    borderColor: "#879fa4",
                    paddingTop: 12,
                  }}
                >
                  <Text style={title}>
                    {score(r, rank) === null ? "—" : i + 1} · {b.name}
                  </Text>
                  <Text style={ink}>
                    {money(net)} net · {report.bills}{" "}
                    {report.bills === 1 ? "bill" : "bills"} ·{" "}
                    {avg === null ? "—" : money(Math.round(avg))} average
                  </Text>
                  {period !== "today" && (
                    <Text style={ink}>
                      {change === null
                        ? "Growth unavailable"
                        : (change <= -20 ? "Review decline · " : "Growth · ") +
                          change.toFixed(1) +
                          "%"}
                    </Text>
                  )}
                  {manager && estimates && (
                    <>
                      <Text style={ink}>
                        Estimated costs and expenses · {first.currency}
                      </Text>
                      <TextInput
                        accessibilityLabel={"Costs at " + b.name}
                        value={expenses["branch:" + b.id] ?? ""}
                        keyboardType="decimal-pad"
                        maxLength={16}
                        onChangeText={(v) =>
                          edit((old) => ({ ...old, ["branch:" + b.id]: v }))
                        }
                        style={[
                          ink,
                          {
                            padding: 10,
                            borderWidth: 1,
                            borderRadius: 8,
                            borderColor: "#81959f",
                          },
                        ]}
                      />
                      <Text style={ink}>
                        {cost === null
                          ? expenses["branch:" + b.id]
                            ? "Enter a valid nonnegative amount"
                            : "Optional · cleared on refresh or expiry"
                          : "Estimated profit · " + money(net - cost)}
                      </Text>
                    </>
                  )}
                  {drill(b)}
                </View>
              );
            })}
          </Card>
        );
      })}
      {mode === "Online orders" && (
        <>
          <Card>
            <Text style={ink}>
              Latest 20 orders per branch, including unpaid orders. Select a
              branch for older orders.
            </Text>
            {!orders.length && (
              <Text style={ink}>
                {missing.length
                  ? "No orders in available results"
                  : "No orders in this period"}
              </Text>
            )}
          </Card>
          {orders.slice(0, limit).map(({ branch: b, row: r }) => (
            <Card key={JSON.stringify([b.id, r.id])}>
              <Text style={title}>
                {b.name} · {label(b.id)}
              </Text>
              <Text style={ink}>
                {new Date(r.date).toLocaleString(getFormatLocale(), {
                  timeZone: b.timezone,
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}{" "}
                · {b.timezone}
              </Text>
              {r.online && (
                <Text style={ink}>{comparisonStatus(r.online)}</Text>
              )}
              {"orderTotalMinor" in r && (
                <Text style={ink}>
                  {formatMoney(r.orderTotalMinor, b.currency, b.currencyDigits)}
                </Text>
              )}
              <Button
                label={"Order " + r.number + " · " + b.name}
                onPress={() => open({ branch: b, row: r })}
              />
            </Card>
          ))}
          {orders.length > limit && (
            <Button
              secondary
              label="Show more orders"
              onPress={() => show(limit + 20)}
            />
          )}
          {detail && (
            <SalesHistory
              context={context}
              credential={credential}
              branch={detail.branch}
              range={reportRange(
                period,
                detail.branch.timezone,
                undefined,
                new Date(at),
              )}
              initialId={detail.row.id}
              orders
              close={(decisionAttempted) => {
                open(undefined);
                if (decisionAttempted) refreshOrders();
              }}
              onAccessLost={onAccessLost}
            />
          )}
        </>
      )}
      {mode === "Stock" && summary && (
        <>
          <Card>
            <Text style={ink}>
              Review matching SKUs, units and variants against stock thresholds
              before requesting a transfer. Confirm physical stock first.
            </Text>
            {!balances.length && (
              <>
                <Text style={ink}>
                  No exact match in available results. Check capital letters or
                  enter the barcode.
                </Text>
                {q !== q.toUpperCase() && q.toUpperCase().length <= 80 && (
                  <Button
                    secondary
                    label={"Try " + q.toUpperCase()}
                    onPress={() => retrySku(q.toUpperCase())}
                  />
                )}
              </>
            )}
          </Card>
          {balances.slice(0, limit).map((r, i) => (
            <Card key={i}>
              <Text style={title}>
                {r.branch.name} · {r.name}
              </Text>
              <Text style={ink}>
                {r.sku} ·{" "}
                {r.onHand == null
                  ? "On hand unavailable"
                  : r.onHand + " " + r.unit + " on hand"}{" "}
                · threshold {r.threshold ?? "—"} · incoming {r.incoming ?? "—"}
              </Text>
              <Text style={ink}>
                {r.observedAt
                  ? new Date(r.observedAt).toLocaleString()
                  : "Observation time unavailable"}
              </Text>
              {!limited.length &&
                r.low &&
                transferReview(summary, balances, r, Date.now()).map((s) => (
                  <Text style={ink} key={s.branch.id}>
                    Review transfer from {s.branch.name} · {s.onHand} {s.unit}{" "}
                    on hand
                  </Text>
                ))}
              {drill(r.branch)}
            </Card>
          ))}
          {balances.length > limit && (
            <Button
              secondary
              label="Show more stock"
              onPress={() => show(limit + 20)}
            />
          )}
        </>
      )}
    </>
  );
}
