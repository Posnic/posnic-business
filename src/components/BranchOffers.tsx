import React, { useEffect, useRef, useState } from "react";
import { Text, View, useColorScheme } from "react-native";
import type { BusinessContext } from "../domain/contracts";
import type { Credential } from "../services/sessionVault";
import {
  ConnectionError,
  createReportingClient,
} from "../services/businessConnection";
import { businessFetch } from "../platform/network";
import {
  offerTerms,
  offerCommand,
  type BranchOffer,
  type OfferCommand,
} from "../domain/offers";
import { formatMoney } from "../domain/money";
import { getTextAlign } from "../i18n";
import { Button } from "./ui";
import { PageInput } from "./PageInput";
import { OfferPreview } from "./OwnerReportCards";

type Props = {
  branch: BusinessContext["branches"][number];
  credential: Credential;
  context: BusinessContext;
  onAccessLost: () => void;
};
type Form = {
  row?: BranchOffer;
  code: string;
  type: BranchOffer["type"];
  value: string;
  minimum: string;
  cap: string;
};
const decimal = (amount: number) => (amount / 100).toFixed(2);

export function BranchOffers({
  branch,
  credential,
  context,
  onAccessLost,
}: Props) {
  const dark = useColorScheme() === "dark";
  const ink = {
    color: dark ? "#eef5fa" : "#172b37",
    fontSize: 16,
    textAlign: getTextAlign(),
  };
  const title = { ...ink, fontSize: 19, fontWeight: "700" as const };
  const [manage, setManage] = useState(false);
  const [rows, setRows] = useState<BranchOffer[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [form, setForm] = useState<Form>();
  const [confirm, setConfirm] = useState<{
    row: BranchOffer;
    action: "activate" | "pause";
  }>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [ready, setReady] = useState(false);
  const active = useRef<AbortController | null>(null);
  const [expires, setExpires] = useState(0);
  const money = (n: number) => formatMoney(n, branch.currency, 2);
  function description(row: BranchOffer) {
    return [
      (row.type === "fixed"
        ? money(row.amount)
        : String(row.amount / 100) + "%") + " off",
      row.minimum ? "Minimum " + money(row.minimum) : "No minimum",
      row.cap ? "Up to " + money(row.cap) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  function clear() {
    setRows([]);
    setNext(null);
    setReady(false);
    setConfirm(undefined);
    setExpires(0);
  }
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!expires) return;
    const timeout = setTimeout(
      () => {
        active.current?.abort();
        active.current = null;
        setBusy(false);
        clear();
        setNotice("");
        if (Date.now() >= Date.parse(credential.expiresAt)) {
          setForm(undefined);
          onAccessLost();
          return;
        }
        setProblem("Refresh to check the current offers and your access.");
      },
      Math.max(0, expires - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [expires]);
  async function run(command?: OfferCommand, cursor?: string) {
    if (active.current) return;
    if (Date.now() >= Date.parse(credential.expiresAt)) {
      onAccessLost();
      return;
    }
    if (command && Date.now() >= expires) {
      clear();
      setProblem("Refresh before changing an offer.");
      return;
    }
    const request = new AbortController();
    active.current = request;
    setProblem("");
    setNotice("");
    setBusy(true);
    let saved: BranchOffer | undefined;
    try {
      const client = createReportingClient(
        credential.origin,
        credential.token,
        { fetcher: businessFetch, signal: request.signal },
      );
      if (command) {
        setExpires(0);
        saved = await client.saveOffer(context, branch.id, command);
        if (request.signal.aborted) return;
        clear();
        setForm(undefined);
        setNotice(
          saved.code + (saved.active ? " is active." : " is saved and paused."),
        );
      }
      const page = await client.offers(context, branch.id, cursor);
      if (request.signal.aborted) return;
      setRows(cursor ? [...rows, ...page.rows] : page.rows);
      setNext(page.nextCursor);
      setReady(true);
      if (!cursor)
        setExpires(
          Math.min(Date.parse(credential.expiresAt), Date.now() + 60000),
        );
    } catch (error) {
      if (request.signal.aborted) return;
      clear();
      const reason = error instanceof ConnectionError ? error.problem : null;
      if (reason === "signInRequired" || reason === "accessChanged") {
        setForm(undefined);
        onAccessLost();
        return;
      }
      if (command && !(command.action === "create" && reason === "conflict"))
        setForm(undefined);
      setProblem(
        saved
          ? "Saved, but the list could not refresh."
          : reason === "unsupported"
            ? "Offer management is unavailable on this server."
            : reason === "conflict"
              ? command?.action === "create"
                ? "Code already in use. Refresh, then choose another code."
                : "This offer changed. Refresh before deciding."
              : command
                ? "Change unconfirmed. Refresh to check the saved offer."
                : "Unable to load offers. Check your connection and refresh.",
      );
    } finally {
      if (active.current === request) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  const terms =
    form && offerTerms(form.type, form.value, form.minimum, form.cap);
  function edit(row?: BranchOffer) {
    setNotice("");
    setProblem("");
    setForm({
      row,
      code: row?.code ?? "",
      type: row?.type ?? "percent",
      value: row ? decimal(row.amount) : "",
      minimum: row?.minimum ? decimal(row.minimum) : "",
      cap: row?.cap ? decimal(row.cap) : "",
    });
  }
  function field(key: "code" | "value" | "minimum" | "cap", label: string) {
    if (!form) return null;
    return (
      <View style={{ gap: 5 }}>
        <Text style={ink}>{label}</Text>
        <PageInput
          value={form[key]}
          editable={!busy}
          onChangeText={(text) =>
            setForm({
              ...form,
              [key]: key === "code" ? text.toUpperCase() : text,
            })
          }
          autoCorrect={false}
          maxLength={key === "code" ? 32 : 13}
          accessibilityLabel={label}
          keyboardType={key === "code" ? "default" : "decimal-pad"}
          style={{
            ...ink,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: dark ? "#8faabe" : "#627891",
            padding: 10,
            minHeight: 48,
          }}
        />
      </View>
    );
  }
  const validCode = !!form && /^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(form.code);
  const command =
    terms &&
    form &&
    offerCommand.safeParse({
      ...terms,
      ...(form.row
        ? { action: "edit", id: form.row.id, revision: form.row.revision }
        : { action: "create", code: form.code }),
    });
  return (
    <View style={{ gap: 14 }}>
      {!form && !confirm && branch.currencyDigits === 2 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            selected={!manage}
            label="Check profit"
            disabled={busy}
            onPress={() => {
              clear();
              setManage(false);
              setProblem("");
              setNotice("");
            }}
          />
          <Button
            selected={manage}
            label="Manage offers"
            disabled={busy}
            onPress={() => {
              if (!manage) {
                setManage(true);
                void run();
              }
            }}
          />
        </View>
      )}
      {!manage ? (
        <OfferPreview branch={branch} />
      ) : (
        <>
          <Text style={title} accessibilityRole="header">
            {branch.name} · {branch.currency}
          </Text>
          {busy && (
            <Text style={ink} accessibilityLiveRegion="polite">
              Checking offers…
            </Text>
          )}
          {!!notice && (
            <Text accessibilityLiveRegion="polite" style={ink}>
              {notice}
            </Text>
          )}
          {!!problem && (
            <>
              <Text accessibilityRole="alert" style={ink}>
                {problem}
              </Text>
              <Button
                label="Refresh offers"
                disabled={busy}
                onPress={() => void run()}
              />
            </>
          )}
          {form ? (
            <>
              <Text style={title}>
                {form.row ? "Edit " + form.row.code : "New offer"}
              </Text>
              {!form.row && field("code", "Offer code")}
              {!form.row && !validCode && (
                <Text style={ink}>
                  Use 3–32 letters, numbers, hyphens or underscores. Start with
                  a letter or number.
                </Text>
              )}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {(["percent", "fixed"] as const).map((type) => (
                  <Button
                    key={type}
                    disabled={busy}
                    label={type === "fixed" ? "Fixed amount" : "Percentage"}
                    selected={form.type === type}
                    onPress={() => {
                      if (type !== form.type)
                        setForm({ ...form, type, value: "", cap: "" });
                    }}
                  />
                ))}
              </View>
              {field(
                "value",
                form.type === "fixed"
                  ? "Amount off (" + branch.currency + ")"
                  : "Discount (%)",
              )}
              {field(
                "minimum",
                "Minimum spend (" + branch.currency + ", optional)",
              )}
              {form.type === "percent" &&
                field(
                  "cap",
                  "Maximum discount (" + branch.currency + ", optional)",
                )}
              {!terms && (
                <Text style={ink}>
                  Enter a positive discount with up to two decimal places.
                  Percentage discounts cannot exceed 100%. Leave optional limits
                  empty for no limit.
                </Text>
              )}
              <Text style={ink}>
                Saved offers stay paused until you activate them. These codes
                have no end date or usage limit.
              </Text>
              <Button
                label="Save paused offer"
                disabled={busy || !ready || !command?.success}
                onPress={() => {
                  if (command?.success) void run(command.data);
                }}
              />
              <Button
                secondary
                label="Discard changes"
                disabled={busy}
                onPress={() => setForm(undefined)}
              />
            </>
          ) : confirm ? (
            <>
              <Text style={title}>
                {confirm.action === "pause" ? "Pause" : "Activate"}{" "}
                {confirm.row.code}?
              </Text>
              <Text style={ink}>{description(confirm.row)}</Text>
              <Text style={ink}>
                {confirm.action === "activate"
                  ? "Customers can reuse this code until you pause it."
                  : "Customers will no longer be able to use this code."}{" "}
                This change applies to this branch on the connected server.
                Other tills may not have the same offer.
              </Text>
              <Button
                disabled={busy}
                label={
                  confirm.action === "pause"
                    ? "Confirm pause"
                    : "Confirm activation"
                }
                onPress={() =>
                  void run({
                    action: confirm.action,
                    id: confirm.row.id,
                    revision: confirm.row.revision,
                  })
                }
              />
              <Button
                secondary
                label="Cancel"
                disabled={busy}
                onPress={() => setConfirm(undefined)}
              />
            </>
          ) : ready ? (
            <>
              <Text style={ink}>
                Reusable branch codes only. Manage dated, customer-specific and
                limited-use codes in POS.
              </Text>
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <Button
                  disabled={busy}
                  label="New offer"
                  onPress={() => edit()}
                />
                <Button
                  secondary
                  disabled={busy}
                  label="Refresh offers"
                  onPress={() => void run()}
                />
              </View>
              {!rows.length && (
                <Text style={ink}>No reusable offers for this branch.</Text>
              )}
              {rows.map((row) => (
                <View
                  key={row.id}
                  style={{
                    gap: 7,
                    paddingTop: 12,
                    borderTopWidth: 1,
                    borderColor: dark ? "#567385" : "#bbcbd2",
                  }}
                >
                  <Text style={title}>
                    {row.code} · {row.active ? "Active" : "Paused"}
                  </Text>
                  <Text style={ink}>{description(row)}</Text>
                  <Text style={ink}>Redemptions · {row.used}</Text>
                  <View
                    style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}
                  >
                    {!row.active && (
                      <Button
                        disabled={busy}
                        secondary
                        label={"Edit " + row.code}
                        onPress={() => edit(row)}
                      />
                    )}
                    <Button
                      disabled={busy}
                      secondary
                      label={(row.active ? "Pause " : "Activate ") + row.code}
                      onPress={() => {
                        setNotice("");
                        setConfirm({
                          row,
                          action: row.active ? "pause" : "activate",
                        });
                      }}
                    />
                  </View>
                </View>
              ))}
              {next && (
                <Button
                  secondary
                  disabled={busy}
                  label="Load more offers"
                  onPress={() => void run(undefined, next)}
                />
              )}
            </>
          ) : null}
        </>
      )}
    </View>
  );
}
