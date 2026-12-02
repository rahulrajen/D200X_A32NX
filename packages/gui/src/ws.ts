import type { BridgeToGui, GuiToBridge } from "@a32nx-d200x/shared";
import { getState, notify, update, type CatalogEntry } from "./store";

let ws: WebSocket | null = null;
let retry = 1000;

export function send(msg: GuiToBridge): boolean {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
    return true;
  }
  // never fail silently: a key-up that is lost here would leave a button stuck on the bridge side
  notify("Bridge is offline: that action was NOT sent.", "error");
  return false;
}

/** Callbacks run when the socket drops (views use this to forget simulated key presses). */
const disconnectHandlers = new Set<() => void>();
export function onDisconnect(fn: () => void): () => void {
  disconnectHandlers.add(fn);
  return () => void disconnectHandlers.delete(fn);
}

function handle(msg: BridgeToGui) {
  switch (msg.type) {
    case "state":
      update(() => ({ bridge: msg.state }));
      return;
    case "vars":
      update((s) => {
        const vars = msg.full ? {} : { ...s.vars };
        const history = { ...s.history };
        const now = Date.now();
        for (const [k, v] of Object.entries(msg.vars)) {
          const prev = s.vars[k];
          const changed = !prev || prev.value !== v.value;
          vars[k] = { value: v.value, ts: v.ts, changedAt: changed && prev ? now : (prev?.changedAt ?? 0) };
          if (v.value !== null && changed) {
            const h = (history[k] ?? []).slice(-59);
            h.push(v.value);
            history[k] = h;
          }
        }
        return { vars, history };
      });
      return;
    case "log":
      update((s) => ({ logs: [...s.logs.slice(-1999), msg.entry] }));
      return;
    case "log-history":
      update(() => ({ logs: msg.entries }));
      return;
    case "catalog":
      update(() => ({ controls: msg.controls as CatalogEntry[], problems: msg.problems }));
      return;
    case "layout":
      update(() => ({ layout: msg.layout }));
      return;
    case "icon":
      update((s) => ({ icons: { ...s.icons, [msg.slot]: { svg: msg.svg, controlId: msg.controlId } } }));
      return;
    case "event-sent":
      update((s) => ({
        events: [...s.events.slice(-299), { ts: msg.ts, action: msg.action, ok: msg.ok, error: msg.error }],
      }));
      return;
  }
}

export function connect(): void {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const sock = new WebSocket(`${proto}://${location.host}/gui`);
  ws = sock;
  sock.onopen = () => {
    retry = 1000;
    update(() => ({ connected: true, everConnected: true }));
  };
  sock.onmessage = (ev) => {
    try {
      handle(JSON.parse(String(ev.data)) as BridgeToGui);
    } catch (e) {
      console.error("bad message", e);
    }
  };
  sock.onclose = () => {
    update(() => ({ connected: false }));
    disconnectHandlers.forEach((f) => f());
    setTimeout(connect, retry);
    retry = Math.min(5000, retry * 1.5);
  };
  sock.onerror = () => sock.close();
}

export const isConnected = () => getState().connected;
