// Read-only probe of a running bridge: prints the aircraft state and whatever vars you ask for.
//   node scripts/sim-probe.mjs ws://192.168.0.209:7878/gui "A:SIM ON GROUND,Bool" "L:A32NX_FCU_AP_1_LIGHT_ON"
import WebSocket from "ws";
const [url, ...names] = process.argv.slice(2);
const defaults = [
  "A:SIM ON GROUND,Bool", "A:ENG COMBUSTION:1,Bool", "A:ENG COMBUSTION:2,Bool", "A:AUTOPILOT MASTER,Bool",
  "A:AIRSPEED INDICATED,Knots", "A:PLANE ALTITUDE,Feet", "A:BRAKE PARKING POSITION,Bool", "A:ELECTRICAL MASTER BATTERY,Bool",
  "A:GEAR HANDLE POSITION,Bool", "A:FLAPS HANDLE INDEX,Number", "A:GENERAL ENG THROTTLE LEVER POSITION:1,Percent",
];
const list = names.length ? names : defaults;
const ws = new WebSocket(url);
const vals = new Map();
ws.on("message", (m) => {
  const j = JSON.parse(String(m));
  if (j.type === "vars") for (const [k, v] of Object.entries(j.vars)) vals.set(k, v.value);
});
ws.on("open", () => {
  for (const n of list) {
    const [name, unit] = n.split(",");
    ws.send(JSON.stringify({ type: "watch-var", name, unit }));
  }
  setTimeout(() => {
    for (const n of list) {
      const [name, unit] = n.split(",");
      const key = name.startsWith("A:") ? `A:${name.slice(2)},${unit ?? "number"}` : name;
      console.log(key.padEnd(52), vals.get(key));
    }
    process.exit(0);
  }, 2500);
});
ws.on("error", (e) => { console.error("connect failed:", e.message); process.exit(1); });
