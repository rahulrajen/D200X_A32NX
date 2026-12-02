#!/usr/bin/env node
// Validates catalog/controls/*.json against the schema in packages/shared/src/schema.ts.
// Plain Node, no dependencies:  node scripts/validate-catalog.mjs [catalogDir]
//
// Checks: required fields, enum values, unique ids across all files, variable name
// prefixes, and that every expression parses and only references aliases declared in
// the control's `vars`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(process.argv[2] || path.join(here, "..", "catalog", "controls"));

const INPUT_KINDS = new Set(["key", "dial", "both"]);
const CONFIDENCE = new Set(["doc", "source", "tested", "guess"]);
const ICON_KINDS = new Set(["pb", "fcu-button", "master", "switch", "selector", "fcu-knob", "baro-knob", "readout", "nav"]);
const COLORS = new Set(["white", "amber", "green", "blue", "red", "cyan", "magenta"]);
const LIGHT_POS = new Set(["top", "bottom", "single"]);
const INPUT_KEYS = new Set(["press", "release", "cw", "ccw", "holdCw", "holdCcw", "push", "pull", "long"]);
const FUNCS = new Set(["round", "floor", "ceil", "abs", "min", "max", "bit"]);
const KEYWORDS = new Set(["true", "false"]);

// --- expression tokenizer + parser (grammar: ternary, || && == != < <= > >= + - * / % ! unary -, calls) ---
function tokenize(src) {
  const toks = [];
  const re = /\s*(?:(\d+\.?\d*|\.\d+)|([A-Za-z_][A-Za-z0-9_]*)|(&&|\|\||==|!=|<=|>=|[-+*/%<>!?:(),]))/y;
  let i = 0;
  while (i < src.length) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) {
      if (/^\s*$/.test(src.slice(i))) break;
      throw new Error(`unexpected character '${src[i]}' at ${i}`);
    }
    i = re.lastIndex;
    if (m[1] !== undefined) toks.push({ t: "num", v: m[1] });
    else if (m[2] !== undefined) toks.push({ t: "id", v: m[2] });
    else toks.push({ t: "op", v: m[3] });
  }
  return toks;
}

function parseExpr(src) {
  const toks = tokenize(src);
  let p = 0;
  const ids = new Set();
  const peek = () => toks[p];
  const eat = (v) => { if (peek() && peek().t === "op" && peek().v === v) { p++; return true; } return false; };
  const expect = (v) => { if (!eat(v)) throw new Error(`expected '${v}'`); };
  function ternary() {
    cond();
    if (eat("?")) { ternary(); expect(":"); ternary(); }
  }
  const binary = (next, ops) => () => {
    next();
    while (peek() && peek().t === "op" && ops.includes(peek().v)) { p++; next(); }
  };
  let unary, primary;
  const mul = binary(() => unary(), ["*", "/", "%"]);
  const add = binary(mul, ["+", "-"]);
  const rel = binary(add, ["<", "<=", ">", ">="]);
  const eq = binary(rel, ["==", "!="]);
  const and = binary(eq, ["&&"]);
  const or = binary(and, ["||"]);
  function cond() { or(); }
  unary = () => { if (eat("!") || eat("-")) return unary(); return primary(); };
  primary = () => {
    const t = peek();
    if (!t) throw new Error("unexpected end");
    if (t.t === "num") { p++; return; }
    if (t.t === "id") {
      p++;
      if (eat("(")) {
        if (!FUNCS.has(t.v)) throw new Error(`unknown function '${t.v}'`);
        if (!eat(")")) { do ternary(); while (eat(",")); expect(")"); }
        return;
      }
      if (!KEYWORDS.has(t.v)) ids.add(t.v);
      return;
    }
    if (eat("(")) { ternary(); expect(")"); return; }
    throw new Error(`unexpected token '${t.v}'`);
  };
  ternary();
  if (p < toks.length) throw new Error(`unexpected token '${toks[p].v}'`);
  return ids;
}

// --- validation ---
const errors = [];
const warnings = [];
const err = (file, id, msg) => errors.push(`${file}${id ? " [" + id + "]" : ""}: ${msg}`);

function checkExpr(file, id, aliases, where, src) {
  if (typeof src !== "string") return err(file, id, `${where}: expression must be a string`);
  try {
    for (const a of parseExpr(src)) if (!aliases.has(a)) err(file, id, `${where}: unknown alias '${a}' in "${src}"`);
  } catch (e) {
    err(file, id, `${where}: ${e.message} in "${src}"`);
  }
}

function checkActions(file, id, aliases, where, list) {
  if (!Array.isArray(list)) return err(file, id, `${where}: must be an array`);
  list.forEach((a, i) => {
    const w = `${where}[${i}]`;
    if (!a || typeof a !== "object") return err(file, id, `${w}: not an object`);
    switch (a.type) {
      case "event":
        if (typeof a.name !== "string" || !a.name) err(file, id, `${w}: event needs a name`);
        if (typeof a.param === "string") checkExpr(file, id, aliases, `${w}.param`, a.param);
        else if (a.param !== undefined && typeof a.param !== "number") err(file, id, `${w}: param must be number or expression`);
        if (a.params !== undefined) {
          if (!Array.isArray(a.params) || a.params.length > 4) err(file, id, `${w}: params must be an array of at most 4 values`);
          else a.params.forEach((x, k) => (typeof x === "string" ? checkExpr(file, id, aliases, `${w}.params[${k}]`, x) : typeof x !== "number" && err(file, id, `${w}.params[${k}]: must be number or expression`)));
        }
        break;
      case "calc":
        if (typeof a.code !== "string" || !a.code) err(file, id, `${w}: calc needs code`);
        break;
      case "lvar":
        if (typeof a.name !== "string" || !/^L:[A-Za-z0-9_.:]+$/.test(a.name)) err(file, id, `${w}: lvar name must look like L:NAME (got '${a.name}')`);
        if (a.op === "set") {
          if (typeof a.value === "string") checkExpr(file, id, aliases, `${w}.value`, a.value);
          else if (typeof a.value !== "number") err(file, id, `${w}: set needs a numeric or expression value`);
        } else if (a.op !== "toggle") err(file, id, `${w}: lvar op must be set|toggle`);
        break;
      case "sequence": checkActions(file, id, aliases, `${w}.steps`, a.steps); break;
      case "page":
        if (!["next", "prev", "goto"].includes(a.op)) err(file, id, `${w}: bad page op`);
        break;
      case "if":
        checkExpr(file, id, aliases, `${w}.cond`, a.cond);
        checkActions(file, id, aliases, `${w}.then`, a.then);
        if (a.else) checkActions(file, id, aliases, `${w}.else`, a.else);
        break;
      default: err(file, id, `${w}: unknown action type '${a.type}'`);
    }
  });
}

const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];
if (!files.length) { console.error(`no catalog files in ${dir}`); process.exit(1); }

const seen = new Map();
const summary = [];
let total = 0;

for (const file of files) {
  let data;
  try { data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")); }
  catch (e) { err(file, "", `invalid JSON: ${e.message}`); continue; }
  if (!Array.isArray(data)) { err(file, "", "top level must be an array"); continue; }
  const counts = { doc: 0, source: 0, tested: 0, guess: 0 };
  for (const c of data) {
    total++;
    const id = c && c.id;
    if (typeof id !== "string" || !/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(id)) { err(file, id, "id must be dot separated lowercase (e.g. ovhd.elec.bat1)"); continue; }
    if (seen.has(id)) err(file, id, `duplicate id (also in ${seen.get(id)})`);
    else seen.set(id, file);
    for (const k of ["panel", "label"]) if (typeof c[k] !== "string" || !c[k]) err(file, id, `missing ${k}`);
    if (!INPUT_KINDS.has(c.input)) err(file, id, `input must be key|dial|both (got '${c.input}')`);
    if (!CONFIDENCE.has(c.confidence)) err(file, id, `confidence must be doc|source|tested|guess (got '${c.confidence}')`);
    else counts[c.confidence]++;
    if (!c.vars || typeof c.vars !== "object" || Array.isArray(c.vars)) { err(file, id, "vars must be an object"); continue; }
    const aliases = new Set(Object.keys(c.vars));
    for (const [a, v] of Object.entries(c.vars)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(a) || FUNCS.has(a) || KEYWORDS.has(a)) err(file, id, `bad alias name '${a}'`);
      const name = typeof v === "string" ? v : v && v.name;
      if (typeof name !== "string" || !/^[LAB]:.+/.test(name)) err(file, id, `var '${a}' must start with L:, A: or B: (got '${name}')`);
      if (typeof name === "string" && name.startsWith("A:") && typeof v === "string" && !v.includes(",")) warnings.push(`${file} [${id}]: A: var '${a}' has no unit (string form needs ",Unit")`);
    }
    const icon = c.icon;
    if (!icon || typeof icon !== "object") { err(file, id, "missing icon"); continue; }
    if (!ICON_KINDS.has(icon.kind)) err(file, id, `bad icon.kind '${icon.kind}'`);
    if (!Array.isArray(icon.legend) || icon.legend.some((s) => typeof s !== "string")) err(file, id, "icon.legend must be string[]");
    for (const [i, l] of (icon.lights || []).entries()) {
      if (!LIGHT_POS.has(l.pos)) err(file, id, `lights[${i}].pos invalid`);
      if (!COLORS.has(l.color)) err(file, id, `lights[${i}].color invalid '${l.color}'`);
      if (typeof l.label !== "string") err(file, id, `lights[${i}].label missing`);
      checkExpr(file, id, aliases, `lights[${i}].on`, l.on);
      if (l.flash !== undefined) checkExpr(file, id, aliases, `lights[${i}].flash`, l.flash);
    }
    if (icon.positions && !Array.isArray(icon.positions)) err(file, id, "icon.positions must be an array");
    if ((icon.kind === "switch" || icon.kind === "selector") && (!icon.positions || icon.position === undefined)) err(file, id, `${icon.kind} needs positions and position`);
    if (icon.position !== undefined) checkExpr(file, id, aliases, "icon.position", icon.position);
    if (icon.latched !== undefined) checkExpr(file, id, aliases, "icon.latched", icon.latched);
    if (icon.disabled !== undefined) checkExpr(file, id, aliases, "icon.disabled", icon.disabled);
    if (icon.value) {
      checkExpr(file, id, aliases, "icon.value.expr", icon.value.expr);
      for (const k of ["dashes", "managed"]) if (icon.value[k] !== undefined) checkExpr(file, id, aliases, `icon.value.${k}`, icon.value[k]);
      if (icon.value.color !== undefined && !COLORS.has(icon.value.color)) err(file, id, `icon.value.color invalid '${icon.value.color}'`);
    }
    if (icon.kind === "readout" && !icon.value) err(file, id, "readout needs icon.value");
    if (!c.inputs || typeof c.inputs !== "object" || Array.isArray(c.inputs)) { err(file, id, "inputs must be an object"); continue; }
    for (const [k, list] of Object.entries(c.inputs)) {
      if (!INPUT_KEYS.has(k)) { err(file, id, `unknown inputs key '${k}'`); continue; }
      checkActions(file, id, aliases, `inputs.${k}`, list);
    }
    if (c.input === "dial" && !(c.inputs.cw || c.inputs.ccw)) warnings.push(`${file} [${id}]: dial control without cw/ccw`);
    if (c.input !== "dial" && !Object.keys(c.inputs).length) warnings.push(`${file} [${id}]: no inputs (annunciator only?)`);
  }
  summary.push({ file, n: data.length, ...counts });
}

console.log(`Catalog: ${dir}`);
console.log("file".padEnd(24) + "controls".padStart(9) + "doc".padStart(6) + "source".padStart(8) + "tested".padStart(8) + "guess".padStart(7));
const sum = { n: 0, doc: 0, source: 0, tested: 0, guess: 0 };
for (const s of summary) {
  console.log(s.file.padEnd(24) + String(s.n).padStart(9) + String(s.doc).padStart(6) + String(s.source).padStart(8) + String(s.tested).padStart(8) + String(s.guess).padStart(7));
  for (const k of Object.keys(sum)) sum[k] += s[k];
}
console.log("TOTAL".padEnd(24) + String(sum.n).padStart(9) + String(sum.doc).padStart(6) + String(sum.source).padStart(8) + String(sum.tested).padStart(8) + String(sum.guess).padStart(7));
console.log(`${total} controls, ${seen.size} unique ids`);
if (warnings.length) { console.log(`\n${warnings.length} warning(s):`); for (const w of warnings) console.log("  - " + w); }
if (errors.length) { console.error(`\n${errors.length} error(s):`); for (const e of errors) console.error("  - " + e); process.exit(1); }
console.log("\nOK");
