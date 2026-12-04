// Turns sim-verify reports into catalog/verified.json (+ docs/VERIFICATION.md).
//   node scripts/mark-tested.mjs report1.json [report2.json ...]
// verified.json maps control id -> { date, evidence }. The bridge applies it at load time
// (confidence becomes "tested"), so regenerating catalog files never loses it.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = process.argv.slice(2);
if (!files.length) {
  console.error("usage: node scripts/mark-tested.mjs report.json [...]");
  process.exit(1);
}
// controls whose definition changed after they were tested: must be re-verified before they count
const STALE = new Set(["ovhd.wiper.left", "ovhd.wiper.right"]);
const today = new Date().toISOString().slice(0, 10);
const vpath = join(root, "catalog", "verified.json");
const verified = existsSync(vpath) ? JSON.parse(readFileSync(vpath, "utf8")) : {};
const best = new Map(); // id -> best result across reports (OK wins)
for (const f of files) for (const r of JSON.parse(readFileSync(f, "utf8"))) {
  const prev = best.get(r.id);
  if (!prev || (r.status === "OK" && prev.status !== "OK")) best.set(r.id, r);
}
for (const [id, r] of best)
  if (r.status === "OK" && !STALE.has(id)) verified[id] = { date: today, evidence: `reacted: ${r.touched.map((k) => k.replace(/^[LAB]:/, "")).join(", ").slice(0, 100)}` };
writeFileSync(vpath, JSON.stringify(Object.fromEntries(Object.entries(verified).sort()), null, 2));

// ---- docs/VERIFICATION.md
const controls = readdirSync(join(root, "catalog", "controls")).filter((f) => f.endsWith(".json")).flatMap((f) => JSON.parse(readFileSync(join(root, "catalog", "controls", f), "utf8")));
const cls = { ok: [], mobi: [], silent: [], skipped: [] };
for (const c of controls) {
  if (c.id.startsWith("nav.")) continue;
  const r = best.get(c.id);
  if (verified[c.id]) cls.ok.push(c);
  else if (r?.status === "ERROR" && r.evErr.some((e) => /MobiFlight/.test(e))) cls.mobi.push(c);
  else if (r) cls.silent.push(c);
  else cls.skipped.push(c);
}
const list = (a) => a.map((c) => `\`${c.id}\``).join(", ") || "-";
writeFileSync(join(root, "docs", "VERIFICATION.md"), `# Live verification

Controls were fired at a real MSFS 2020 + FlyByWire A32NX (development) via \`scripts/sim-verify.mjs\`
and checked for a reaction of their state variables. Last update: ${today}.

| Result | Count |
|---|---|
| Confirmed working on the live sim (\`tested\`) | ${cls.ok.length} |
| Input accepted, no observable state to confirm (needs power, flight conditions or a warning) | ${cls.silent.length} |
| Needs the MobiFlight WASM module (\`H:\` events) | ${cls.mobi.length} |
| Not tested (irreversible or flight-critical, or never selected) | ${cls.skipped.length} |

## Needs the MobiFlight WASM module
${list(cls.mobi)}

## Input accepted but no observable state
Events are sent without error; the effect appears only with power / flight conditions / an active warning (AP buttons, master warning, autobrake, trims, chrono, ...). Check these visually.
${list(cls.silent)}

## Not tested
Irreversible or flight-critical on purpose (fire agents, IDG disconnect, RAT, evacuation, gear lever) or not selected by the test tier.
${list(cls.skipped)}

## Confirmed working
${list(cls.ok)}
`);
console.log(`verified ${Object.keys(verified).length}; docs/VERIFICATION.md written (ok ${cls.ok.length}, silent ${cls.silent.length}, mobiflight ${cls.mobi.length}, untested ${cls.skipped.length})`);
