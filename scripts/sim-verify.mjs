// Verifies catalog controls against a RUNNING bridge + real sim, from any PC on the network.
//
//   node scripts/sim-verify.mjs --url ws://192.168.0.209:7878/gui [--tier safe|all] [--only <regex>] [--skip <regex>] [--out report.json] [--dry]
//
// For every control it: watches the control's variables, fires its inputs (press/release, or
// rotate cw+ccw for knobs), checks that at least one watched variable reacted, reports event
// errors and SimConnect exceptions seen by the bridge during that window, and restores the
// state (repeats the toggle if the variable did not return to its original value).
//
// Tiers: "safe" never touches systems that can upset a flight in progress (electrics, fuel, hydraulics,
// bleed/packs, APU/engine, fire, ADIRS, flight controls, gear, brakes, automation buttons...).
// "all" tests everything: only use it on the ground (ideally cold & dark) or in a throw-away flight.
import WebSocket from "ws";
import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const url = opt("url", "ws://127.0.0.1:7878/gui");
const tier = opt("tier", "safe");
const only = opt("only") ? new RegExp(opt("only"), "i") : null;
const skip = opt("skip") ? new RegExp(opt("skip"), "i") : null;
const out = opt("out");
const dry = argv.includes("--dry");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- what "safe" means -------------------------------------------------------------------
const SAFE_PANELS = [
  /^Glareshield \/ EFIS/, /^Overhead \/ EXT LT/, /^Overhead \/ INT LT/, /^Overhead \/ SIGNS/, /^Lighting \//,
  /^Pedestal \/ ECAM CP/, /^Instrument Panel \/ (CLOCK|ISIS)/, /^Pedestal \/ RMP/, /^Overhead \/ WIPER/,
];
const SAFE_IDS = /^(fcu\.(hdg|alt)$|glare\.(spd_mach|trk_fpa|metric_alt|alt_incr)$|glare\.(master|chrono|sidestick))/;
const NEVER = /(power|atc|tcas|xpdr|ap_disc|athr_disc|emer_cancel|gear|park|flaps|speedbrake|autobrk|evac|fire|agent|idg|rat|ext_pwr|bat|gen|apu|eng|fuel|hyd|ptu|pack|bleed|xfeed|cross|ptu|oxy|adirs|elac|sec|fac|ditch|press|cabin_fans|hot_air|crew|door)/i;
const isSafe = (c) =>
  (SAFE_PANELS.some((r) => r.test(c.panel)) || SAFE_IDS.test(c.id)) &&
  !(NEVER.test(c.id) && !/^(ovhd\.extlt|ovhd\.intlt|lt\.|ip\.clock|ip\.isis)/.test(c.id));

// ---- connect -----------------------------------------------------------------------------
const ws = new WebSocket(url);
const vals = new Map(); // key -> value
const changes = []; // {ts,key,value}
const events = []; // {ts,ok,error,action}
const logs = []; // {ts,level,src,msg}
let controls = null;
ws.on("message", (raw) => {
  const j = JSON.parse(String(raw));
  if (j.type === "catalog") controls = j.controls.map((e) => e.control);
  else if (j.type === "vars")
    for (const [k, v] of Object.entries(j.vars)) {
      if (vals.get(k) !== v.value && v.ts) changes.push({ ts: Date.now(), key: k, value: v.value });
      vals.set(k, v.value);
    }
  else if (j.type === "event-sent") events.push({ ts: Date.now(), ok: j.ok, error: j.error, action: j.action });
  else if (j.type === "log" && ["warn", "error"].includes(j.entry.level)) logs.push({ ts: Date.now(), ...j.entry });
});
const send = (m) => ws.send(JSON.stringify(m));
await new Promise((res, rej) => {
  ws.on("open", res);
  ws.on("error", (e) => rej(new Error(`cannot connect to ${url}: ${e.message}`)));
});
for (let i = 0; i < 50 && !controls; i++) await sleep(100);
if (!controls) throw new Error("no catalog received");

const keyOf = (v) => {
  const name = typeof v === "string" ? v : v.name;
  const unit = typeof v === "string" ? undefined : v.unit;
  const m = /^([LAB]):(.*)$/.exec(name);
  const kind = m ? m[1] : name.includes(",") ? "A" : "L";
  const rest = m ? m[2] : name;
  const [n, u] = rest.split(",");
  return { kind, name: n, unit: kind === "A" ? (u ?? unit ?? "number") : "number", key: kind === "A" ? `A:${n},${u ?? unit ?? "number"}` : `${kind}:${n}` };
};

// the bridge must be >= 0.1.3 (fire-action with control context); older ones evaluate expression params against empty state
try {
  const base = url.replace(/^ws/, "http").replace(/\/gui$/, "");
  const h = await (await fetch(base + "/api/health")).json();
  const [a, b, c2] = String(h.version).split(".").map(Number);
  if (a === 0 && (b < 1 || (b === 1 && c2 < 3))) {
    console.error(`bridge version ${h.version} is too old for reliable results (need >= 0.1.3): git pull, npm run build and restart it.`);
    if (!argv.includes("--force")) process.exit(2);
  }
} catch (e) {
  console.warn("could not read bridge version:", e.message);
}

const list = controls
  .filter((c) => !c.id.startsWith("nav."))
  .filter((c) => (tier === "all" ? true : isSafe(c)))
  .filter((c) => (only ? only.test(c.id) : true))
  .filter((c) => (skip ? !skip.test(c.id) : true));
console.log(`${controls.length} controls in catalog, ${list.length} selected (tier=${tier})${dry ? " [dry run]" : ""}`);
if (dry) {
  for (const c of list) console.log(" ", c.id.padEnd(34), c.panel);
  process.exit(0);
}

const fire = async (actions, controlId) => {
  for (const a of actions ?? []) {
    // the control id lets the bridge resolve expression parameters (e.g. "on ? 0 : 1") like a real key press
    send({ type: "fire-action", action: a, control: controlId });
    await sleep(120);
  }
};

const results = [];
const firstBase = new Map(); // first value seen for each variable = the state to restore at the end
for (const c of list) {
  const vk = Object.entries(c.vars ?? {}).map(([alias, v]) => ({ alias, ...keyOf(v) }));
  for (const v of vk) send({ type: "watch-var", name: v.kind === "A" ? `A:${v.name}` : v.kind === "B" ? `B:${v.name}` : `L:${v.name}`, unit: v.unit });
  await sleep(500);
  const base = Object.fromEntries(vk.map((v) => [v.key, vals.get(v.key)]));
  for (const [k, v] of Object.entries(base)) if (!firstBase.has(k) && v !== undefined && v !== null) firstBase.set(k, v);
  const t0 = Date.now();
  const e0 = events.length;
  const l0 = logs.length;

  const steps = [];
  const inp = c.inputs ?? {};
  if (inp.press) steps.push(["press", inp.press], ["release", inp.release]);
  else if (inp.cw || inp.ccw) steps.push(["cw", inp.cw], ["ccw", inp.ccw]);
  else if (inp.push) steps.push(["push", inp.push]);
  for (const [, acts] of steps) {
    await fire(acts, c.id);
    await sleep(700);
  }
  const touched = new Set(changes.filter((x) => x.ts >= t0 && vk.some((v) => v.key === x.key)).map((x) => x.key));
  const final = Object.fromEntries(vk.map((v) => [v.key, vals.get(v.key)]));
  const notRestored = vk.filter((v) => base[v.key] !== undefined && final[v.key] !== base[v.key] && base[v.key] !== null).map((v) => v.key);

  let restored = notRestored.length === 0;
  if (!restored && steps.length) {
    // one more identical round usually flips a toggle back
    for (const [, acts] of steps) {
      await fire(acts, c.id);
      await sleep(600);
    }
    const again = vk.filter((v) => base[v.key] !== undefined && vals.get(v.key) !== base[v.key] && base[v.key] !== null);
    restored = again.length === 0;
  }
  const evErr = events.slice(e0).filter((e) => !e.ok).map((e) => e.error);
  const simLogs = logs.slice(l0).map((l) => `${l.src}: ${l.msg}`.slice(0, 200));
  const nullVars = vk.filter((v) => vals.get(v.key) === null || vals.get(v.key) === undefined).map((v) => v.key);
  let status;
  if (evErr.length) status = "ERROR";
  else if (!steps.length) status = "NO-INPUT";
  else if (touched.size) status = "OK";
  else status = "NO-REACTION";
  results.push({ id: c.id, panel: c.panel, label: c.label, status, touched: [...touched], restored, evErr, simLogs, nullVars, base, final });
  const mark = { OK: "✔", ERROR: "✖", "NO-REACTION": "?", "NO-INPUT": "-" }[status];
  console.log(`${mark} ${c.id.padEnd(34)} ${status.padEnd(11)} ${touched.size ? "reacted: " + [...touched].map((k) => k.replace(/^[LAB]:/, "")).join(", ").slice(0, 60) : ""}${evErr.length ? "  ERR: " + evErr[0] : ""}${restored ? "" : "  [NOT RESTORED]"}${nullVars.length ? "  [null vars: " + nullVars.length + "]" : ""}`);
}
// ---- restore: put every L: variable back to its original value, report A:/B: ones that differ ----
if (!argv.includes("--no-restore")) {
  await sleep(500);
  const diffs = [...firstBase].filter(([k, v]) => vals.get(k) !== undefined && vals.get(k) !== null && Math.abs(vals.get(k) - v) > 0.01);
  for (const [k, v] of diffs.filter(([k]) => k.startsWith("L:"))) {
    send({ type: "set-var", name: k, value: v });
    await sleep(120);
  }
  const rest = diffs.filter(([k]) => !k.startsWith("L:"));
  console.log(`
restored ${diffs.length - rest.length} L: variables to their original values`);
  for (const [k, v] of rest) console.log(`  MANUAL: ${k} is ${vals.get(k)}, was ${v}`);
}
const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\nSUMMARY ok=${count("OK")} no-reaction=${count("NO-REACTION")} error=${count("ERROR")} no-input=${count("NO-INPUT")} not-restored=${results.filter((r) => !r.restored).length}`);
if (out) writeFileSync(out, JSON.stringify(results, null, 2));
process.exit(0);
