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

test("dial icons are 126x140 and show large values", () => {
  const c = {
    id: "k", panel: "p", label: "l", input: "dial" as const, vars: { v: "L:V", m: "L:M" }, inputs: {}, confidence: "doc" as const,
    icon: { kind: "fcu-knob" as const, legend: ["HDG", "TRK"], value: { expr: "v", format: "%03d", managed: "m" } },
  };
  const svg = renderControlIcon(c, { v: 90, m: 1 }, { dial: true });
  assert.match(svg, /width="126" height="140"/);
  assert.ok(svg.includes(">090<"));
  const size = Number(/font-size="(\d+)"[^>]*>090</.exec(svg)?.[1]);
  assert.ok(size >= 40, `value font size ${size} should be large`);
  // non-knob control on a dial slot still renders at dial size
  const pb = renderControlIcon({ ...c, icon: { kind: "pb", legend: ["X"] } }, {}, { dial: true });
  assert.match(pb, /width="126" height="140"/);
});

// ---- strict well-formedness of every generated icon (Studio's image decoder is strict) ----
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Returns a problem description or null. Checks tag balance and duplicate attributes. */
function svgProblem(svg: string): string | null {
  const stack: string[] = [];
  const tagRe = /<\/?([A-Za-z][\w:-]*)((?:\s+[\w:-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(svg))) {
    const between = svg.slice(last, m.index);
    if (/[<>]/.test(between)) return `stray angle bracket near '${between.slice(0, 30)}'`;
    if (/&(?!(amp|lt|gt|quot|apos|#\d+);)/.test(between)) return `unescaped & in text '${between.slice(0, 30)}'`;
    last = tagRe.lastIndex;
    const full = m[0];
    const name = m[1];
    if (full.startsWith("</")) {
      if (stack.pop() !== name) return `unbalanced </${name}>`;
      continue;
    }
    const names = [...m[2].matchAll(/([\w:-]+)\s*=/g)].map((x) => x[1]);
    const dup = names.find((n, i) => names.indexOf(n) !== i);
    if (dup) return `duplicate attribute '${dup}' on <${name}>`;
    if (!m[3]) stack.push(name);
  }
  if (svg.slice(last).trim()) return "trailing garbage after last tag";
  if (stack.length) return `unclosed <${stack[stack.length - 1]}>`;
  return null;
}

test("every catalog icon renders strictly valid SVG in all states (key and dial)", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "catalog", "controls");
  const controls = readdirSync(dir).filter((f) => f.endsWith(".json")).flatMap((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
  assert.ok(controls.length > 200);
  const bad: string[] = [];
  for (const c of controls) {
    const aliases = Object.keys(c.vars ?? {});
    const states = [0, 1, 2].map((v) => Object.fromEntries(aliases.map((a) => [a, v])));
    for (const scope of states)
      for (const opts of [{}, { dial: true }, { offline: true, flashOn: false }, { badge: "k0_0", pressed: true }]) {
        const svg = renderControlIcon(c, scope, opts);
        const p = svgProblem(svg) ?? (svg.includes("NaN") || svg.includes("undefined") ? "NaN/undefined in output" : null);
        if (p) bad.push(`${c.id} ${JSON.stringify(opts)}: ${p}`);
      }
  }
  assert.deepEqual([...new Set(bad)].slice(0, 20), []);
});

test("the strict SVG checker really catches the old bug", () => {
  assert.match(svgProblem('<svg xmlns="x"><text a="1" a="2">x</text></svg>') ?? "", /duplicate attribute 'a'/);
  assert.match(svgProblem('<svg><g></svg>') ?? "", /unbalanced/);
  assert.equal(svgProblem('<svg xmlns="x"><rect x="1"/><text y="2">a &amp; b</text></svg>'), null);
});
