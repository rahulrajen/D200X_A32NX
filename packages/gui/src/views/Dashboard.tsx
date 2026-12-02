import { useEffect, useState } from "preact/hooks";
import { runChecks, type Check } from "../health";
import { useStore } from "../store";
import { fmtUptime } from "../util";
import { send } from "../ws";

function Tile({ label, value, tone, sub }: { label: string; value: string; tone?: string; sub?: string }) {
  return (
    <div class={"tile " + (tone ?? "")}>
      <div class="tile-label">{label}</div>
      <div class="tile-value">{value}</div>
      {sub && <div class="tile-sub">{sub}</div>}
    </div>
  );
}

function CheckRow({ c }: { c: Check }) {
  const icon = { error: "✖", warn: "▲", info: "ℹ", ok: "✔" }[c.sev];
  return (
    <div class={"check " + c.sev}>
      <div class="check-icon" aria-hidden="true">
        {icon}
      </div>
      <div class="check-body">
        <div class="check-title">{c.title}</div>
        {c.detail && <div class="muted">{c.detail}</div>}
        {c.fix && (
          <div class="fix">
            <b>How to fix: </b>
            {c.fix}
          </div>
        )}
        {c.items && (
          <details>
            <summary>{c.items.length} item(s)</summary>
            <pre class="items">{c.items.join("\n")}</pre>
          </details>
        )}
        <div class="row">
          {c.button && (
            <button type="button" class="sm" onClick={c.button.run}>
              {c.button.label}
            </button>
          )}
          {c.link && (
            <a class="btn sm" href={c.link.href}>
              {c.link.label}
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

export function Dashboard() {
  const s = useStore((x) => x);
  const b = s.bridge;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const checks = runChecks(s);
  const order = { error: 0, warn: 1, info: 2, ok: 3 } as const;
  checks.sort((x, y) => order[x.sev] - order[y.sev]);

  const simTone = !b ? "" : b.sim.status === "connected" ? "good" : b.sim.status === "mock" ? "info" : b.sim.status === "connecting" ? "warn" : "bad";
  return (
    <div class="view">
      <h2>Dashboard</h2>
      <div class="tiles">
        <Tile label="Simulator" value={b ? b.sim.status.toUpperCase() : "…"} tone={simTone} sub={b?.sim.detail} />
        <Tile
          label="Studio plugin"
          value={b ? (b.plugin.connected ? "CONNECTED" : "OFFLINE") : "…"}
          tone={b?.plugin.connected ? "good" : "warn"}
          sub={b?.plugin.version ? `v${b.plugin.version}` : undefined}
        />
        <Tile label="Page" value={b?.page || "—"} sub={`layout: ${b?.layoutName ?? "—"}`} />
        <Tile label="Slots" value={String(b?.slots.length ?? 0)} sub={`${b?.slots.filter((x) => x.controller === "Keypad").length ?? 0} keys · ${b?.slots.filter((x) => x.controller === "Encoder").length ?? 0} dials`} />
        <Tile label="Variables" value={String(b?.stats.varsSubscribed ?? 0)} sub={`${b?.stats.varsReceived ?? 0} updates received`} />
        <Tile label="Events sent" value={String(b?.stats.eventsSent ?? 0)} sub={`${b?.stats.inputsReceived ?? 0} inputs received`} />
        <Tile label="Icons sent" value={String(b?.stats.iconsSent ?? 0)} />
        <Tile label="Uptime" value={b ? fmtUptime(b.stats.uptimeMs) : "—"} />
      </div>

      <div class="card">
        <h3>Quick actions</h3>
        <div class="row wrap">
          <button type="button" onClick={() => send({ type: "set-sim", mode: "mock" })} disabled={b?.mockMode}>
            Use mock simulator
          </button>
          <button type="button" onClick={() => send({ type: "set-sim", mode: "simconnect" })} disabled={b ? !b.mockMode && b.sim.status !== "disconnected" : false}>
            Use real SimConnect
          </button>
          <button type="button" onClick={() => send({ type: "watch-all" })} title="Subscribe to every variable of every catalog control">
            Watch all variables
          </button>
          <a class="btn" href="/api/diagnostics" download="a32nx-d200x-diagnostics.json">
            Download diagnostics
          </a>
          <button
            type="button"
            class="danger"
            onClick={() => {
              if (confirm("Discard the custom layout and go back to the auto-generated one?")) send({ type: "reset-layout" });
            }}
          >
            Reset layout to auto
          </button>
        </div>
        <p class="muted">Send the diagnostics file back when something does not work: it contains state, settings, variables that never reported, and the recent log.</p>
      </div>

      <div class="card">
        <h3>Health check</h3>
        {checks.map((c) => (
          <CheckRow key={c.id} c={c} />
        ))}
      </div>
    </div>
  );
}
