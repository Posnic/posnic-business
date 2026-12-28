/** Window coordinates, in device-independent pixels. Keep room for a nearby result or action. */
export function keyboardLayout(
  pageTop: number,
  pageHeight: number,
  keyboardTop: number,
  fieldTop: number,
  fieldHeight: number,
  nativeInset = false,
) {
  const bottom = Math.min(pageTop + pageHeight, keyboardTop);
  const gap = Math.min(84, Math.max(0, bottom - pageTop - fieldHeight - 12));
  return {
    padding:
      (nativeInset ? 0 : Math.max(0, pageTop + pageHeight - bottom)) + gap,
    shift: Math.max(
      0,
      Math.min(fieldTop - pageTop - 12, fieldTop + fieldHeight + gap - bottom),
    ),
  };
}
