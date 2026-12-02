import { Component, render, type ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Console } from "./views/Console";
import { Controls } from "./views/Controls";
import { Dashboard } from "./views/Dashboard";
import { Device } from "./views/Device";
import { LayoutEditor } from "./views/LayoutEditor";
import { Settings } from "./views/Settings";
import { Vars } from "./views/Vars";
import { runChecks } from "./health";
import { switchSim } from "./actions";
import { useStore } from "./store";
import { connect } from "./ws";

const TABS = [
  { id: "dashboard", label: "Dashboard" },
  { id: "device", label: "Device" },
  { id: "layout", label: "Layout" },
  { id: "controls", label: "Controls" },
  { id: "vars", label: "Variables" },
  { id: "console", label: "Console" },
  { id: "settings", label: "Settings" },
] as const;

/** A crash in one view must never blank the whole GUI. */
class Boundary extends Component<{ children: ComponentChildren; resetKey: string }, { err: Error | null }> {
  state = { err: null as Error | null };
  componentDidCatch(err: Error) {
    console.error("view crashed", err);
    this.setState({ err });
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.err) this.setState({ err: null });
  }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div class="card crash" role="alert">
        <h3>This view crashed</h3>
        <p class="bad">{String(this.state.err.message || this.state.err)}</p>
        <p class="muted">Nothing was sent or saved by this. Go to another tab, or retry.</p>
        <button type="button" onClick={() => this.setState({ err: null })}>Retry</button>
      </div>
    );
  }
}

function useRoute(): [string, string | undefined] {
  const parse = () => {
    const [, tab, ...rest] = location.hash.replace(/^#/, "").split("/");
    return [TABS.some((t) => t.id === tab) ? tab : "dashboard", rest.join("/") || undefined] as [string, string | undefined];
  };
  const [r, setR] = useState(parse);
  useEffect(() => {
    const f = () => setR(parse());
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return r;
}

function App() {
  const [tab, param] = useRoute();
  const s = useStore((x) => x);
  const issues = runChecks(s).filter((c) => c.sev === "error").length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= TABS.length) location.hash = `#/${TABS[n - 1].id}`;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <header class="topbar">
        <div class="brand">
          <span class="logo" aria-hidden="true">✈</span> A32NX · D200X
        </div>
        <nav class="tabs" role="tablist" aria-label="Views">
          {TABS.map((t, i) => (
            <a key={t.id} href={`#/${t.id}`} role="tab" aria-selected={tab === t.id} class={tab === t.id ? "on" : ""} title={`Alt-free shortcut: ${i + 1}`}>
              {t.label}
              {t.id === "dashboard" && issues > 0 && <span class="badge bad">{issues}</span>}
            </a>
          ))}
        </nav>
        <div class="status">
          <span class={"dot " + (s.bridge?.sim.status === "connected" ? "good" : s.bridge?.sim.status === "mock" ? "info" : "bad")} />
          sim: {s.bridge?.sim.status ?? "?"}
          <span class={"dot " + (s.bridge?.plugin.connected ? "good" : "warn")} />
          plugin
        </div>
      </header>
      {!s.connected && (
        <div class="offline" role="alert">
          {s.everConnected ? "Bridge offline — reconnecting…" : "Connecting to bridge…"} Values shown may be stale.
        </div>
      )}
      {s.connected && s.bridge?.mockMode && (
        <div class="mockbar" role="status">
          MOCK simulator is active: nothing here reaches MSFS.
          <button type="button" class="sm" onClick={() => switchSim("simconnect")}>Use real SimConnect</button>
        </div>
      )}
      <main>
        <Boundary resetKey={tab}>
          {tab === "dashboard" && <Dashboard />}
          {tab === "device" && <Device />}
          {tab === "layout" && <LayoutEditor />}
          {tab === "controls" && <Controls param={param} />}
          {tab === "vars" && <Vars />}
          {tab === "console" && <Console />}
          {tab === "settings" && <Settings />}
        </Boundary>
      </main>
      {s.notice && (
        <div class={"toast " + s.notice.kind} role="status" aria-live="polite">
          {s.notice.text}
        </div>
      )}
    </>
  );
}

connect();
render(<App />, document.getElementById("app")!);
