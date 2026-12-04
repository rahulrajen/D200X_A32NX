// Prints the SVG the bridge currently sends for a slot (e.g. d2_3). Read-only.
//   node scripts/sim-icon.mjs ws://HOST:7878/gui d2_3 [out.svg]
import WebSocket from "ws";
import { writeFileSync } from "node:fs";
const [url, slot, out] = process.argv.slice(2);
const ws = new WebSocket(url);
let got = null;
ws.on("message", (m) => {
  const j = JSON.parse(String(m));
  if (j.type === "icon" && j.slot === slot) got = j;
  if (j.type === "state") console.log("bridge page:", j.state.page, "plugin:", JSON.stringify(j.state.plugin));
});
setTimeout(() => {
  if (!got) { console.log("no icon seen for", slot); process.exit(1); }
  console.log("control:", got.controlId, "svg bytes:", got.svg.length);
  console.log("has frame (stroke-opacity):", got.svg.includes("stroke-opacity"), " has textLength:", got.svg.includes("textLength"), " dial bg #050607:", got.svg.includes("#050607"));
  if (out) writeFileSync(out, got.svg);
  process.exit(0);
}, 2500);
