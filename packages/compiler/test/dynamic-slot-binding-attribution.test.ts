import { basename, join } from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/index.js";

test("dynamic slots of the same type count operations on their own bindings", () => {
  const entry = join(
    import.meta.dirname,
    "../../../tests/coverage-fixtures/dynamic-slot-binding-attribution/main.ts",
  );
  const { coverage } = analyze(entry);
  expect(coverage.diagnostics).toEqual([]);
  // Both modules declare `hook` with the same type. The aliased import counts
  // toward its declaration in bindings.ts. The `typeof` read of `cold` counts zero.
  expect(
    coverage.dynamicSlots?.map((slot) => [
      basename(slot.loc.file),
      slot.name,
      slot.declaredType,
      slot.operations,
    ]),
  ).toEqual([
    ["bindings.ts", "hook", "Hook", 4],
    ["main.ts", "hook", "Hook", 2],
    ["main.ts", "cold", "Hook", 0],
  ]);
});
