// Fire one or more actions at a running bridge and show what changed. For diagnosing event formats.
//   node scripts/sim-try.mjs --url ws://HOST:7878/gui --watch "A:LIGHT BEACON,Bool" --fire '{"type":"event","name":"BEACON_LIGHTS_SET","param":0}' [--fire ...] [--wait 800]
import WebSocket from "ws";
const argv = process.argv.slice(2);
const all = (n) => argv.flatMap((a, i) => (a === `--${n}` ? [argv[i + 1]] : []));
const url = all("url")[0] ?? "ws://127.0.0.1:7878/gui";
const watch = all("watch");
const fires = all("fire").map((s) => JSON.parse(s));
const wait = Number(all("wait")[0] ?? 800);
const control = all("control")[0]; // run actions in this control's context (expression params)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ws = new WebSocket(url);
const vals = new Map();
const log = [];
const events = [];
ws.on("message", (m) => {
  const j = JSON.parse(String(m));
  if (j.type === "vars") for (const [k, v] of Object.entries(j.vars)) vals.set(k, v.value);
  if (j.type === "log" && ["warn", "error"].includes(j.entry.level)) log.push(j.entry.msg.slice(0, 220));
  if (j.type === "event-sent") events.push(j);
});
await new Promise((r) => ws.on("open", r));
const keyOf = (n) => { const [a, u] = n.split(","); return a.startsWith("A:") ? `A:${a.slice(2)},${u ?? "number"}` : a; };
for (const n of watch) { const [a, u] = n.split(","); ws.send(JSON.stringify({ type: "watch-var", name: a, unit: u })); }
await sleep(900);
const show = (t) => console.log(t.padEnd(10), watch.map((n) => `${n.split(",")[0].replace(/^[LA]:/, "")}=${vals.get(keyOf(n))}`).join("  "));
show("before");
for (const f of fires) {
  const l0 = log.length, e0 = events.length;
  ws.send(JSON.stringify({ type: "fire-action", action: f, control }));
  await sleep(wait);
  show("after");
  const errs = events.slice(e0).filter((e) => !e.ok).map((e) => e.error);
  console.log("   fired", JSON.stringify(f), errs.length ? "ERR " + errs.join("; ") : "ok", log.slice(l0).join(" | "));
}
process.exit(0);
