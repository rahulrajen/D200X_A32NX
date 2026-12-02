// A tiny stand-in for Ulanzi Studio, for developing/testing the plugin without the hardware.
//
//   node scripts/fake-studio.mjs [--port 3906] [--http 3907] [--keys 5x3] [--dials 3]
//
// It listens on the port the plugin's main service connects to (default 3906), "adds" a grid
// of A32NX Button actions and some Knob actions, and exposes a small HTTP control API:
//
//   GET  /state                      last icon per slot (data URL length) + all messages received
//   GET  /icon?context=<ctx>         the last PNG sent for a slot (image/png)
//   POST /send   {cmd:'keydown'...}  forward a raw Studio->plugin message
//   GET  /key?key=0_0&dir=down|up|tap
//   GET  /dial?key=0&event=left|right|down|up|hold-left|hold-right
//
// The plugin main service must be opened in a browser: plugin/app.html?port=3906
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const PORT = Number(arg("port", 3906));
const HTTP = Number(arg("http", 3907));
const [COLS, ROWS] = arg("keys", "5x3").split("x").map(Number);
const DIALS = Number(arg("dials", 3));
const PLUGIN = "com.ulanzi.ulanzistudio.a32nx";
const BUTTON = `${PLUGIN}.button`;
const KNOB = `${PLUGIN}.knob`;

const received = [];
const icons = new Map();
let main = null;

const actions = [];
for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) actions.push({ uuid: BUTTON, key: `${c}_${r}`, actionid: `a-k${c}_${r}` });
for (let d = 0; d < DIALS; d++) actions.push({ uuid: KNOB, key: `${d}`, actionid: `a-d${d}`, controller: "Encoder" });
const ctxOf = (a) => `${a.uuid}___${a.key}___${a.actionid}`;

const wss = new WebSocketServer({ port: PORT });
wss.on("connection", (ws) => {
  ws.on("message", (raw) => {
    let m;
    try {
      m = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (m.cmd === "connected" && m.uuid === PLUGIN) {
      main = ws;
      console.log("[fake-studio] plugin main service connected");
      for (const a of actions) ws.send(JSON.stringify({ cmd: "add", ...a, param: {} }));
      return;
    }
    if (m.cmd === "state") {
      for (const s of m.param?.statelist ?? []) {
        const ctx = `${s.uuid}___${s.key}___${s.actionid}`;
        if (s.type === 1) icons.set(ctx, s.data);
      }
    }
    received.push({ ts: Date.now(), ...m, param: m.cmd === "state" ? "(state)" : m.param });
    if (received.length > 500) received.shift();
  });
  ws.on("close", () => {
    if (main === ws) main = null;
  });
});

const send = (m) => {
  if (!main) throw new Error("plugin not connected");
  main.send(JSON.stringify(m));
};
const find = (key, knob) => actions.find((a) => a.key === key && (knob ? a.uuid === KNOB : a.uuid === BUTTON));

createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const json = (o, code = 200) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(o));
  };
  try {
    if (u.pathname === "/state")
      return json({
        pluginConnected: !!main,
        icons: Object.fromEntries([...icons].map(([k, v]) => [k, v.length])),
        received: received.slice(-50),
      });
    if (u.pathname === "/icon") {
      const d = icons.get(u.searchParams.get("context"));
      if (!d) return json({ error: "no icon" }, 404);
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(Buffer.from(d.split(",")[1], "base64"));
    }
    if (u.pathname === "/key") {
      const a = find(u.searchParams.get("key"), false);
      if (!a) return json({ error: "no such key" }, 404);
      const dir = u.searchParams.get("dir") ?? "tap";
      if (dir === "down" || dir === "tap") send({ cmd: "keydown", ...a });
      if (dir === "up") send({ cmd: "keyup", ...a });
      if (dir === "tap") setTimeout(() => send({ cmd: "keyup", ...a }), 60);
      return json({ ok: true });
    }
    if (u.pathname === "/dial") {
      const a = find(u.searchParams.get("key"), true);
      if (!a) return json({ error: "no such dial" }, 404);
      const ev = u.searchParams.get("event");
      if (ev === "down") send({ cmd: "dialdown", ...a });
      else if (ev === "up") send({ cmd: "dialup", ...a });
      else send({ cmd: "dialrotate", ...a, rotateEvent: ev });
      return json({ ok: true });
    }
    if (u.pathname === "/send" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        send(JSON.parse(body));
        json({ ok: true });
      });
      return;
    }
    json({ contexts: actions.map(ctxOf), hint: "see header of fake-studio.mjs" });
  } catch (e) {
    json({ error: e.message }, 500);
  }
}).listen(HTTP, "127.0.0.1", () => console.log(`[fake-studio] Studio port ${PORT}, control API http://127.0.0.1:${HTTP}/state`));
