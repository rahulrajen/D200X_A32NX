// READ-ONLY audit: subscribes to every variable of every catalog control on a running bridge and prints
// each control with the current values and its rendered icon state. Nothing is written to the sim.
//   node scripts/sim-audit.mjs --url ws://HOST:7878/gui [--out audit.json] [--only regex]
import WebSocket from "ws";
import { writeFileSync } from "node:fs";
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const url = opt("url", "ws://127.0.0.1:7878/gui");
const only = opt("only") ? new RegExp(opt("only"), "i") : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ws = new WebSocket(url);
const vals = new Map();
let controls = null;
ws.on("message", (m) => {
  const j = JSON.parse(String(m));
  if (j.type === "catalog") controls = j.controls.map((e) => e.control);
  if (j.type === "vars") for (const [k, v] of Object.entries(j.vars)) vals.set(k, v.value);
});
await new Promise((r) => ws.on("open", r));
for (let i = 0; i < 50 && !controls; i++) await sleep(100);
const keyOf = (v) => {
  const name = typeof v === "string" ? v : v.name;
  const unit = typeof v === "string" ? undefined : v.unit;
  const m = /^([LAB]):(.*)$/.exec(name);
  const kind = m ? m[1] : name.includes(",") ? "A" : "L";
  const [n, u] = (m ? m[2] : name).split(",");
  return { kind, n, key: kind === "A" ? `A:${n},${u ?? unit ?? "number"}` : `${kind}:${n}`, unit: kind === "A" ? (u ?? unit ?? "number") : undefined };
};
const list = controls.filter((c) => !c.id.startsWith("nav.") && (!only || only.test(c.id)));
const seen = new Set();
for (const c of list) for (const v of Object.values(c.vars ?? {})) { const k = keyOf(v); if (seen.has(k.key)) continue; seen.add(k.key); ws.send(JSON.stringify({ type: "watch-var", name: `${k.kind}:${k.n}`, unit: k.unit })); await sleep(8); }
console.log(`watching ${seen.size} variables for ${list.length} controls...`);
await sleep(6000);
const rows = list.map((c) => ({
  id: c.id, panel: c.panel, label: c.label, confidence: c.confidence,
  vars: Object.fromEntries(Object.entries(c.vars ?? {}).map(([a, v]) => [a, { key: keyOf(v).key, value: vals.get(keyOf(v).key) ?? null }])),
}));
const nulls = rows.flatMap((r) => Object.values(r.vars).filter((v) => v.value === null).map((v) => `${r.id}: ${v.key}`));
console.log(`variables that never reported a value (A:/B: = invalid name; L: = not created yet): ${nulls.length}`);
for (const n of nulls.slice(0, 80)) console.log("  ", n);
if (opt("out")) writeFileSync(opt("out"), JSON.stringify(rows, null, 2));
process.exit(0);
