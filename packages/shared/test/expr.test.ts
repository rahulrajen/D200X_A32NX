import { test } from "node:test";
import assert from "node:assert/strict";
import { aliasesOf, evaluate, formatValue, parseVar, validateControl, renderControlIcon } from "../src/index.js";

test("arithmetic and precedence", () => {
  assert.equal(evaluate("1 + 2 * 3", {}), 7);
  assert.equal(evaluate("(1 + 2) * 3", {}), 9);
  assert.equal(evaluate("-2 + 5 % 3", {}), 0);
  assert.equal(evaluate("10 / 0", {}), 0);
});
test("logic, comparison, ternary", () => {
  assert.equal(evaluate("a && !b", { a: 1, b: 0 }), 1);
  assert.equal(evaluate("a == 2 || b", { a: 1, b: 0 }), 0);
  assert.equal(evaluate("mach ? v * 100 : v", { mach: 1, v: 0.78 }), 78);
  assert.equal(evaluate("mach ? v * 100 : v", { mach: 0, v: 250 }), 250);
  assert.equal(evaluate("x >= 3", { x: 3 }), 1);
});
test("functions", () => {
  assert.equal(evaluate("round(2.6) + floor(1.9) + abs(-1) + min(3,2) + max(1,2)", {}), 3 + 1 + 1 + 2 + 2);
  assert.equal(evaluate("bit(5, 2)", {}), 1);
  assert.equal(evaluate("bit(5, 1)", {}), 0);
});
test("unknown alias is 0 and reported", () => {
  const missing: string[] = [];
  assert.equal(evaluate("nope + 1", {}, (a) => missing.push(a)), 1);
  assert.deepEqual(missing, ["nope"]);
});
test("null var values behave as 0", () => assert.equal(evaluate("a + 1", { a: null }), 1));
test("aliasesOf", () => assert.deepEqual(aliasesOf("a && (b || round(c))").sort(), ["a", "b", "c"]));
test("syntax errors throw", () => {
  assert.throws(() => evaluate("1 +", {}));
  assert.throws(() => evaluate("foo(1)", {}));
  assert.throws(() => evaluate("1 # 2", {}));
});
test("formatValue", () => {
  assert.equal(formatValue(7, "%03d"), "007");
  assert.equal(formatValue(-500, "%04d"), "-500");
  assert.equal(formatValue(1.5, "%.2f"), "1.50");
  assert.equal(formatValue(10000, "%05d"), "10000");
});
test("parseVar", () => {
  assert.deepEqual(parseVar("L:A32NX_X"), { key: "L:A32NX_X", kind: "L", name: "A32NX_X", unit: "number" });
  assert.equal(parseVar("A:AUTOPILOT MASTER,Bool").key, "A:AUTOPILOT MASTER,Bool");
  assert.equal(parseVar({ name: "A:KOHLSMAN SETTING MB", unit: "millibars" }).unit, "millibars");
  assert.equal(parseVar("A32NX_X").kind, "L");
});
test("validateControl flags unknown alias", () => {
  const probs = validateControl({
    id: "t.x",
    panel: "p",
    label: "l",
    input: "key",
    vars: { a: "L:A" },
    icon: { kind: "pb", legend: ["X"], lights: [{ pos: "top", label: "F", color: "amber", on: "b" }] },
    inputs: {},
    confidence: "guess",
  });
  assert.equal(probs.length, 1);
  assert.match(probs[0], /unknown alias 'b'/);
});
test("icon renders valid-looking svg for each kind", () => {
  const base = { panel: "p", label: "l", input: "key" as const, vars: { a: "L:A" }, inputs: {}, confidence: "doc" as const };
  const kinds = ["pb", "fcu-button", "master", "switch", "selector", "fcu-knob", "baro-knob", "readout", "nav"] as const;
  for (const kind of kinds) {
    const svg = renderControlIcon(
      {
        ...base,
        id: kind,
        icon: {
          kind,
          legend: ["A", "B"],
          positions: ["X", "Y", "Z"],
          position: "a",
          lights: [{ pos: "single", label: "ON", color: "green", on: "a" }],
          value: { expr: "a", format: "%03d", managed: "a", unit: "u" },
        },
      },
      { a: 1 },
    );
    assert.match(svg, /^<svg[\s\S]*<\/svg>$/);
    assert.ok(!svg.includes("NaN"), `${kind} contains NaN`);
  }
});
