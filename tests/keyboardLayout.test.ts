import test from "node:test";
import assert from "node:assert/strict";
import { keyboardLayout } from "../src/domain/keyboardLayout";
test("an overlaid keyboard leaves a menu search and nearby result visible", () => {
  const { shift, padding } = keyboardLayout(48, 740, 550, 596, 48);
  assert.equal(shift, 178);
  assert.equal(padding, 322);
  assert.equal(596 + 48 - shift, 550 - 84);
});
test("resized pages avoid a second keyboard inset and do not move visible fields", () => {
  assert.deepEqual(keyboardLayout(100, 400, 500, 210, 48), {
    shift: 0,
    padding: 84,
  });
  assert.deepEqual(keyboardLayout(100, 400, 600, 450, 48), {
    shift: 82,
    padding: 84,
  });
});
test("large text and short viewports keep the focused field below the header", () => {
  assert.equal(keyboardLayout(80, 420, 200, 130, 115).shift, 38);
  assert.equal(keyboardLayout(80, 420, 200, 85, 115).shift, 0);
});

test("iOS keeps the entire field and feedback above the native inset without doubling it", () => {
  const { padding, shift } = keyboardLayout(58, 700, 560, 522, 50, true);
  assert.equal(padding, 84);
  assert.equal(522 + 50 - shift, 560 - 84);
  assert.equal(keyboardLayout(58, 700, 560, 300, 50, true).shift, 0);
});
