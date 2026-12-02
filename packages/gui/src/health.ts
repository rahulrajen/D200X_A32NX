import { renderControlIcon, type ControlDef } from "@a32nx-d200x/shared";
import { controlMap, type AppState } from "./store";
import { send } from "./ws";
import { switchSim, unpinSlots } from "./actions";
import { describeAction } from "./util";

export type Severity = "error" | "warn" | "info" | "ok";

export interface Check {
  id: string;
  sev: Severity;
  title: string;
  detail?: string;
  fix?: string;
  items?: string[];
  button?: { label: string; run: () => void };
  link?: { label: string; href: string };
}

let iconCheckFor: ControlDef[] | null = null;
let iconCheckResult: string[] = [];
/**
 * Render every control (key and knob-display variants, every variable all-0 / all-1) and parse the
 * SVG strictly as XML, exactly like the plugin's image decoder does. An SVG that fails here makes
 * the plugin keep the previous icon on the key, i.e. a wrong icon on the device.
 */
function invalidIcons(controls: ControlDef[]): string[] {
  if (iconCheckFor === controls) return iconCheckResult;
  iconCheckFor = controls;
  const bad = new Set<string>();
  const parser = new DOMParser();
  for (const c of controls) {
    for (const v of [0, 1]) {
      for (const dial of [false, true]) {
        try {
          const scope = Object.fromEntries(Object.keys(c.vars).map((a) => [a, v]));
          const svg = renderControlIcon(c, scope, { dial });
          const doc = parser.parseFromString(svg, "image/svg+xml");
          if (doc.getElementsByTagName("parsererror").length) bad.add(`${c.id}  (${dial ? "knob display" : "key"}, vars=${v})`);
        } catch (e) {
          bad.add(`${c.id}  render error: ${(e as Error).message}`);
        }
      }
    }
  }
  iconCheckResult = [...bad];
  return iconCheckResult;
}

/** Client-side health checks. Pure function of the app state. */
export function runChecks(s: AppState): Check[] {
  const out: Check[] = [];
  if (!s.connected) {
    out.push({
      id: "bridge",
      sev: "error",
      title: "GUI is not connected to the bridge",
      detail: "The WebSocket to the bridge is down; everything below is stale.",
      fix: "Make sure the bridge process is running (npm start) and that this page was opened from its address.",
    });
    return out;
  }
  const b = s.bridge;
  if (!b) {
    out.push({ id: "state", sev: "warn", title: "Waiting for bridge state…" });
    return out;
  }

  // sim
  if (b.sim.status === "connected") out.push({ id: "sim", sev: "ok", title: `Simulator connected${b.sim.detail ? ` (${b.sim.detail})` : ""}` });
  else if (b.sim.status === "mock")
    out.push({
      id: "sim",
      sev: "info",
      title: "Running against the MOCK simulator",
      detail: "Values are simulated. Switch to the real simulator when MSFS is running.",
      button: { label: "Use real SimConnect", run: () => switchSim("simconnect") },
    });
  else
    out.push({
      id: "sim",
      sev: "error",
      title: b.sim.status === "connecting" ? "Connecting to the simulator…" : "Simulator not connected",
      detail: b.sim.detail,
      fix: "Start MSFS 2020 and load the FlyByWire A32NX into a flight (not just the main menu). If the sim runs on another PC start the bridge with --simconnect-host <ip> --simconnect-port <port> and allow SimConnect through the firewall. Check the Console for 'simconnect' messages.",
      button: { label: "Open console", run: () => (location.hash = "#/console") },
    });

  // pinned slots / custom layout
  const pinned = b.slots.filter((x) => x.fixedControl);
  if (pinned.length)
    out.push({
      id: "pinned",
      sev: "warn",
      title: `${pinned.length} slot(s) are pinned to a fixed control`,
      detail: "Pinned keys ignore page changes, so they keep showing/doing the same thing on every page.",
      fix: "Un-pin them if that is not what you want (Device tab → 'follow page'), or use the button.",
      items: pinned.map((x) => `${x.id} → ${x.fixedControl}`),
      button: {
        label: "Unpin all",
        run: () => {
          if (confirm("Un-pin all slots so they follow the page layout again?")) unpinSlots(pinned.map((x) => x.id));
        },
      },
    });
  if (!/\(auto\)\s*$/.test(b.layoutName))
    out.push({
      id: "custom-layout",
      sev: "info",
      title: `A saved custom layout is active ("${b.layoutName}")`,
      detail: "It does not adapt to new keys/knobs or catalog changes. If keys look wrong or empty, delete it.",
      link: { label: "Layout editor", href: "#/layout" },
    });

  // plugin
  if (b.plugin.connected) out.push({ id: "plugin", sev: "ok", title: `Ulanzi Studio plugin connected${b.plugin.version ? ` (v${b.plugin.version})` : ""}` });
  else
    out.push({
      id: "plugin",
      sev: "warn",
      title: "Ulanzi Studio plugin not connected",
      detail: "No plugin has said hello to the bridge yet. You can still test everything from the Device tab.",
      fix: "Start Ulanzi Studio, make sure the A32NX plugin folder is installed (com.ulanzi.a32nx.ulanziPlugin) and restart Studio. The plugin connects to this bridge on the same port as this page (default 7878).",
    });

  // slots
  if (b.slots.length === 0)
    out.push({
      id: "slots",
      sev: b.plugin.connected ? "error" : "warn",
      title: "No device slots registered",
      detail: "Studio has not told the bridge about any keys or dials.",
      fix: "In Ulanzi Studio drag the 'A32NX Button' action onto every key and the 'A32NX Knob' action onto every dial. They are filled with controls automatically.",
    });
  else {
    const keys = b.slots.filter((x) => x.controller === "Keypad").length;
    const dials = b.slots.filter((x) => x.controller === "Encoder").length;
    out.push({ id: "slots", sev: "ok", title: `${keys} key slot(s), ${dials} dial slot(s) registered` });
    out.push({
      id: "keyids",
      sev: "info",
      title: "Key numbering reported by Studio",
      detail:
        "If the layout fills keys in the wrong order (e.g. down columns instead of across rows), flip 'keyOrder' in Settings.",
      items: b.slots
        .slice()
        .sort((x, y) => x.controller.localeCompare(y.controller) || (x.ordinal ?? 0) - (y.ordinal ?? 0))
        .map((x) => `${x.id}  [${x.controller}]  rawKey='${x.rawKey ?? ""}'  ordinal=${x.ordinal ?? "?"}  control=${x.controlId ?? "-"}`),
      link: { label: "Open settings", href: "#/settings" },
    });
  }

  // vars never received
  const never = Object.entries(s.vars)
    .filter(([, v]) => v.value === null)
    .map(([k]) => k);
  if (never.length && (b.sim.status === "connected" || b.sim.status === "mock"))
    out.push({
      id: "vars-never",
      sev: "warn",
      title: `${never.length} subscribed variable(s) never received a value`,
      detail: "The sim did not answer for these names. They are probably misspelled, belong to a different aircraft version, or are not readable via SimConnect.",
      fix: "Open the Variable Explorer, compare with the A32NX docs (or use a LVar tool in the sim), fix the name in the Controls editor and save.",
      items: never.slice(0, 40),
      link: { label: "Variable explorer", href: "#/vars" },
    });
  else if (Object.keys(s.vars).length)
    out.push({ id: "vars-never", sev: "ok", title: "All subscribed variables have values" });

  // icons the device cannot decode
  const badIcons = invalidIcons(s.controls.map((e) => e.control));
  if (badIcons.length)
    out.push({
      id: "bad-icons",
      sev: "error",
      title: `${badIcons.length} icon(s) are not valid SVG and cannot be shown on the device`,
      detail: "The Studio plugin keeps the previous image on a key when it cannot decode a new one, so these controls show a WRONG icon on the device.",
      fix: "This is a renderer bug, not a configuration problem: report it (include this list).",
      items: badIcons.slice(0, 80),
    });

  // catalog problems
  if (s.problems.length)
    out.push({
      id: "catalog",
      sev: "warn",
      title: `${s.problems.length} catalog problem(s)`,
      items: s.problems.slice(0, 40),
      fix: "Open the Controls tab, filter by 'with problems' and fix them (or delete your override).",
      link: { label: "Controls", href: "#/controls" },
    });
  else out.push({ id: "catalog", sev: "ok", title: `Catalog OK (${s.controls.length} controls)` });

  // low-confidence controls on current page
  const cm = controlMap(s);
  const lowConf = b.slots
    .map((x) => (x.controlId ? cm.get(x.controlId)?.control : undefined))
    .filter((c): c is NonNullable<typeof c> => !!c && (c.confidence === "guess" || c.confidence === "source"));
  if (lowConf.length)
    out.push({
      id: "confidence",
      sev: "info",
      title: `${lowConf.length} control(s) on this page are not yet tested in the sim`,
      detail: "Press them in the sim and, if they work, open them in the Controls tab and 'Mark as tested'.",
      items: lowConf.map((c) => `${c.id}  [${c.confidence}]  ${c.notes ?? ""}`.trim()),
    });

  // failed events
  const failed = s.events.filter((e) => !e.ok).slice(-8);
  if (failed.length)
    out.push({
      id: "failed",
      sev: "error",
      title: `${failed.length} recent action(s) failed`,
      items: failed.map((e) => `${describeAction(e.action)} → ${e.error ?? "error"}`),
      fix: "Typical causes: sim not connected, unknown event name (check spelling) or L-var writes not supported without the MobiFlight WASM module.",
      link: { label: "Console", href: "#/console" },
    });

  // plugin-side errors in recent log
  const recentErr = s.logs.filter((l) => l.level === "error").slice(-5);
  if (recentErr.length)
    out.push({
      id: "log-errors",
      sev: "warn",
      title: `${recentErr.length} error(s) in the recent log`,
      items: recentErr.map((l) => `[${l.src}] ${l.msg}`),
      link: { label: "Console", href: "#/console" },
    });
  return out;
}
