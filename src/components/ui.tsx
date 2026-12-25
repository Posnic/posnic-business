import React, { createContext, useContext } from "react";
import {
  Pressable,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
  type TextStyle,
} from "react-native";
type UIStyles = Record<
  "button" | "secondary" | "disabled" | "card",
  StyleProp<ViewStyle>
> &
  Record<"buttonText" | "secondaryText", StyleProp<TextStyle>>;
export const UIContext = createContext<UIStyles | null>(null);
function useStyles() {
  const value = useContext(UIContext);
  if (!value) throw new Error("UI styles missing");
  return value;
}
export function Button({
  label,
  description,
  onPress,
  selected,
  secondary = selected === false,
  disabled = false,
  expanded,
}: {
  label: string;
  description?: string;
  onPress: () => void;
  secondary?: boolean;
  selected?: boolean;
  disabled?: boolean;
  expanded?: boolean;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={description ? `${label} · ${description}` : label}
      accessibilityState={{
        disabled,
        ...(selected === undefined ? {} : { selected }),
        ...(expanded === undefined ? {} : { expanded }),
      }}
      aria-pressed={selected}
      aria-expanded={expanded}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        // Match the outline of unselected filters so wrapping stays fixed.
        selected && { borderWidth: 1, borderColor: "transparent" },
        secondary && styles.secondary,
        disabled && styles.disabled,
        pressed && { opacity: 0.75 },
      ]}
    >
      <Text style={[styles.buttonText, secondary && styles.secondaryText]}>
        {label}
      </Text>
      {description ? (
        <Text
          style={[
            styles.buttonText,
            secondary && styles.secondaryText,
            { fontSize: 15, fontWeight: "400", marginTop: 4 },
          ]}
        >
          {description}
        </Text>
      ) : null}
    </Pressable>
  );
}
export function Card({ children }: { children: React.ReactNode }) {
  return <View style={useStyles().card}>{children}</View>;
}
