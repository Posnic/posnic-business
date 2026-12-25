import React, { useState } from "react";
import { View, Text, useColorScheme } from "react-native";
import { Button } from "./ui";
import { shortRef, type MovementPage } from "../domain/owner";
import { getFormatLocale } from "../i18n";

type Props = {
  history: MovementPage;
  zone: string;
  unit: string;
  busy: boolean;
  older: () => void;
  close: () => void;
};
export function MovementHistory({
  history,
  zone,
  unit,
  busy,
  older,
  close,
}: Props) {
  const [direction, choose] = useState<"All" | "Stock in" | "Stock out">("All");
  const [limit, more] = useState(10);
  const dark = useColorScheme() === "dark";
  const ink = { fontSize: 16, color: dark ? "#eff7fb" : "#172b37" };
  const secondary = { fontSize: 14, color: dark ? "#bbcfdb" : "#506774" };
  const rows = history.movements.filter(
    (m) =>
      direction === "All" ||
      (direction === "Stock in" ? m.delta > 0 : m.delta < 0),
  );
  const stamp = new Intl.DateTimeFormat(getFormatLocale(), {
    timeZone: zone,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const ids = history.movements.map((m) => m.id);
  return (
    <View testID="movement-history" style={{ gap: 10 }}>
      <Text
        accessibilityRole="header"
        style={{ ...ink, fontSize: 19, fontWeight: "700" }}
      >
        Stock movements
      </Text>
      <Text style={secondary}>
        {zone} · {history.movements.length} loaded
      </Text>
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
        {(["All", "Stock in", "Stock out"] as const).map((name) => (
          <Button
            key={name}
            label={name}
            secondary={name !== direction}
            onPress={() => {
              choose(name);
              more(10);
            }}
          />
        ))}
      </View>
      {!rows.length && (
        <Text style={ink}>
          {history.movements.length || history.nextCursor || history.truncated
            ? "No matches in loaded movements."
            : "No movements"}
        </Text>
      )}
      {rows.slice(0, limit).map((m) => (
        <View
          key={m.id}
          style={{
            paddingTop: 10,
            borderTopWidth: 1,
            borderColor: dark ? "#344955" : "#d4e0e5",
            gap: 4,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "baseline",
              flexWrap: "wrap",
              gap: 4,
              justifyContent: "space-between",
            }}
          >
            <Text
              style={{
                ...ink,
                fontWeight: "700",
                color: m.delta > 0 ? (dark ? "#76dfc5" : "#08745c") : ink.color,
              }}
            >
              {m.delta > 0 ? "+" : ""}
              {m.delta} {unit}
            </Text>
            <Text style={ink}>
              {m.before} → {m.after} {unit}
            </Text>
          </View>
          <Text style={secondary}>{stamp.format(new Date(m.at))}</Text>
          <Text selectable style={secondary}>
            Reference · {m.reference ?? shortRef(m.id, ids)}
          </Text>
        </View>
      ))}
      {limit < rows.length ? (
        <Button
          secondary
          label="Show more movements"
          onPress={() => more(limit + 10)}
        />
      ) : history.nextCursor ? (
        <Button
          secondary
          label="Load older movements"
          disabled={busy}
          onPress={older}
        />
      ) : history.truncated ? (
        <Text accessibilityRole="alert" style={ink}>
          History is incomplete. Older movements are unavailable.
        </Text>
      ) : history.truncated == null && history.movements.length === 50 ? (
        <Text style={ink}>
          Showing the latest 50 movements. Older entries may be missing.
        </Text>
      ) : null}
      <Button
        secondary
        disabled={busy}
        label="Close movements"
        onPress={close}
      />
    </View>
  );
}
