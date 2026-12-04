import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const appJs = readFileSync(
  join(here, "..", "..", "..", "plugin", "com.ulanzi.a32nx.ulanziPlugin", "plugin", "app.js"),
  "utf8",
);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Loads the real plugin main service into a sandbox with a fake Ulanzi API, canvas and bridge socket. */
function loadPlugin() {
  const handlers: Record<string, (j: any) => void> = {};
  const icons: { ctx: string; png: string; text?: string }[] = [];
  const sockets: any[] = [];
  const bridgeSent: any[] = [];
  const reg = (name: string) => (fn: (j: any) => void) => {
    handlers[name] = fn;
    return $UD;
  };
  const $UD: any = {
    connect() {},
    getGlobalSettings() {},
    setSettings() {},
    toast() {},
    showAlert() {},
    sendToPropertyInspector() {},
    setBaseDataIcon(ctx: string, png: string, text?: string) {
      icons.push({ ctx, png, text });
    },
  };
  for (const n of [
    "onConnected", "onDidReceiveGlobalSettings", "onClose", "onAdd", "onParamFromApp", "onParamFromPlugin",
    "onSetActive", "onClear", "onKeyDown", "onKeyUp", "onDialDown", "onDialUp", "onDialRotate", "onRun", "onSendToPlugin",
  ])
    $UD[n] = reg(n);

  let lastSrc = "";
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(v: string) {
      lastSrc = v;
      setTimeout(() => this.onload?.(), 3 + Math.floor(Math.random() * 12));
    }
  }
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ clearRect() {}, drawImage() {} }),
    toDataURL: () => `data:image/png;base64,${lastSrc.length}:${lastSrc.slice(-40)}`,
  };
  class FakeWS {
    static OPEN = 1;
    readyState = 1;
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public url: string) {
      sockets.push(this);
      setTimeout(() => this.onopen?.(), 1);
    }
    send(d: string) {
      bridgeSent.push(JSON.parse(d));
    }
    close() {}
  }
  const sandbox: any = {
    $UD, WebSocket: FakeWS, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0,
    location: { search: "" }, encodeURIComponent, URLSearchParams, Image: FakeImage, Date, JSON, Object, String, Number, Math, Promise,
    document: { createElement: () => canvas },
  };
  vm.createContext(sandbox);
  vm.runInContext(appJs, sandbox);
  handlers.onConnected({});
  return { handlers, icons, sockets, bridgeSent };
}

const svg = (tag: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144" width="144" height="144"><text>${tag}</text></svg>`;
const key = { context: "u___0_0___a1", uuid: "x.button", key: "0_0", actionid: "a1", param: {} };

test("plugin: the newest icon always wins, even when an old one is requested again mid-flight", async () => {
  const p = loadPlugin();
  p.handlers.onAdd(key);
  await sleep(10);
  const ws = p.sockets[0];
  const send = (s: string) => ws.onmessage({ data: JSON.stringify({ type: "icon", context: key.context, svg: s }) });
  send(svg("A"));
  await sleep(40); // A applied
  send(svg("B")); // B pending ...
  send(svg("A")); // ... but the truth went back to A before B was drawn
  await sleep(80);
  const last = p.icons[p.icons.length - 1];
  assert.ok(last.png.includes("A"), `device must end on A, got ${last.png}`);
});

test("plugin: random bursts always settle on the last icon for every slot", async () => {
  const p = loadPlugin();
  const ctxs = Array.from({ length: 14 }, (_, i) => `u___${i}_0___a${i}`);
  ctxs.forEach((c, i) => p.handlers.onAdd({ context: c, uuid: "x.button", key: `${i}_0`, actionid: `a${i}`, param: {} }));
  await sleep(10);
  const ws = p.sockets[0];
  const finalFor: Record<string, string> = {};
  for (let n = 0; n < 300; n++) {
    const c = ctxs[Math.floor(Math.random() * ctxs.length)];
    const tag = `T${Math.floor(Math.random() * 4)}`;
    finalFor[c] = tag;
    ws.onmessage({ data: JSON.stringify({ type: "icon", context: c, svg: svg(tag) }) });
    if (n % 7 === 0) await sleep(2);
  }
  await sleep(1500);
  for (const c of ctxs) {
    const last = [...p.icons].reverse().find((i) => i.ctx === c);
    if (!finalFor[c]) continue;
    assert.ok(last && last.png.includes(finalFor[c]), `${c}: expected ${finalFor[c]} got ${last?.png}`);
  }
});

test("plugin: dial svg size is honoured and setactive without a flag does not deactivate", async () => {
  const p = loadPlugin();
  p.handlers.onAdd({ ...key, uuid: "x.knob" });
  p.handlers.onSetActive({ ...key }); // no `active` field at all
  await sleep(10);
  const slotMsgs = p.bridgeSent.filter((m: any) => m.type === "slot");
  assert.equal(slotMsgs[slotMsgs.length - 1].slot.active, true);
  assert.equal(slotMsgs[slotMsgs.length - 1].slot.controller, "Encoder");
  const ws = p.sockets[0];
  ws.onmessage({
    data: JSON.stringify({ type: "icon", context: key.context, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 126 140" width="126" height="140"></svg>` }),
  });
  await sleep(60);
  assert.equal(p.icons.length, 1);
  assert.equal(p.icons[0].text, " ", "knob displays get a blank caption so the action name is not shown");
});

test("plugin: the XL knob action is also treated as an encoder", async () => {
  const p = loadPlugin();
  p.handlers.onAdd({ ...key, uuid: "com.ulanzi.ulanzistudio.a32nx.knobxl" });
  await sleep(10);
  const slotMsgs = p.bridgeSent.filter((m: any) => m.type === "slot");
  assert.equal(slotMsgs[slotMsgs.length - 1].slot.controller, "Encoder");
});
