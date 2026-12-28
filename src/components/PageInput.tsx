import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  Platform,
  TextInput,
  type TextInputProps,
  type ScrollView,
} from "react-native";
import { keyboardLayout } from "../domain/keyboardLayout";

export const FocusField = createContext<(field: TextInput | null) => void>(
  () => {},
);

export function PageInput(props: TextInputProps) {
  const field = useRef<TextInput>(null);
  const focus = useContext(FocusField);
  return (
    <TextInput
      {...props}
      ref={field}
      onFocus={(event) => {
        focus(field.current);
        props.onFocus?.(event);
      }}
    />
  );
}

// Android edge-to-edge windows can overlay the input even with adjustResize.
// Measure only the page owning the focus. Ignore stale callbacks after navigation.
export function usePageKeyboard(scroll: React.RefObject<ScrollView | null>) {
  const field = useRef<TextInput | null>(null);
  const offset = useRef(0);
  const generation = useRef(0);
  const [padding, setPadding] = useState(0);
  const reveal = useCallback(
    (keyboardTop: number) => {
      const input = field.current;
      const page = scroll.current;
      if (!input?.isFocused() || !page) return;
      const request = ++generation.current;
      const valid = () =>
        generation.current === request &&
        scroll.current === page &&
        field.current === input &&
        input.isFocused();
      page.getNativeScrollRef()?.measureInWindow((_, top, _width, height) => {
        if (!valid() || !height) return;
        input.measureInWindow((_x, y, _w, h) => {
          if (!valid() || !h) return;
          // On iOS measure after the native keyboard inset moves the page.
          // Add only the gap for feedback, never the keyboard height twice.
          const layout = keyboardLayout(
            top,
            height,
            keyboardTop,
            y,
            h,
            Platform.OS === "ios",
          );
          setPadding(layout.padding);
          if (layout.shift > 0) {
            const target = offset.current + layout.shift;
            requestAnimationFrame(() => {
              if (valid()) page.scrollTo({ y: target, animated: true });
            });
          }
        });
      });
    },
    [scroll],
  );
  useEffect(() => {
    if (Platform.OS !== "android" && Platform.OS !== "ios") return;
    const show = Keyboard.addListener("keyboardDidShow", (e) =>
      reveal(e.endCoordinates.screenY),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      generation.current++;
      setPadding(0);
    });
    return () => {
      generation.current++;
      show.remove();
      hide.remove();
    };
  }, [reveal]);
  const focus = useCallback(
    (input: TextInput | null) => {
      if (Platform.OS !== "android" && Platform.OS !== "ios") return;
      field.current = input;
      const metrics = Keyboard.metrics();
      if (metrics) reveal(metrics.screenY);
    },
    [reveal],
  );
  return { focus, padding, offset };
}
