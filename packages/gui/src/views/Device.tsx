import { useRef, useState } from "preact/hooks";
import { parseVar, varsOfControl, type ControlDef, type DeviceInput, type SlotInfo } from "@a32nx-d200x/shared";
import { ControlIcon, Svg } from "../components/Icon";
import { Palette } from "../components/Palette";
import { controlMap, getState, useStore } from "../store";
import { ACTION_KINDS, describeAction, fmtAge, navDef, scopeOf } from "../util";
import { send } from "../ws";

const PLACEHOLDER_KEYS = 15;
const PLACEHOLDER_DIALS = 3;

export function Device() {
  const s = useStore((x) => x);
  const b = s.bridge;
  const cm = controlMap(s);
  const [sel, setSel] = useState<string | null>(null);
  const down = useRef(new Set<string>());

  const keys = (b?.slots ?? []).filter((x) => x.controller === "Keypad").sort((a, c) => (a.ordinal ?? 0) - (c.ordinal ?? 0));
  const dials = (b?.slots ?? []).filter((x) => x.controller === "Encoder").sort((a, c) => (a.ordinal ?? 0) - (c.ordinal ?? 0));
  const placeholder = !b || b.slots.length === 0;

  const sim = (slot: string, input: DeviceInput) => send({ type: "simulate-input", slot, input });
  const press = (slot: SlotInfo) => {
    down.current.add(slot.id);
    sim(slot.id, slot.controller === "Keypad" ? { kind: "keydown" } : { kind: "dialdown" });
  };
  const release = (slot: SlotInfo) => {
    if (!down.current.delete(slot.id)) return;
    sim(slot.id, slot.controller === "Keypad" ? { kind: "keyup" } : { kind: "dialup" });
  };
  const doublePress = (slot: SlotInfo) => {
    const k = slot.controller === "Keypad";
    const d: DeviceInput = k ? { kind: "keydown" } : { kind: "dialdown" };
    const u: DeviceInput = k ? { kind: "keyup" } : { kind: "dialup" };
    sim(slot.id, d);
    setTimeout(() => sim(slot.id, u), 40);
    setTimeout(() => sim(slot.id, d), 110);
    setTimeout(() => sim(slot.id, u), 150);
  };

  // key grid placement from ids like k<col>_<row>
  const parsed = keys.map((k) => {
    const m = /^k(\d+)_(\d+)$/.exec(k.id);
    return m ? { k, col: Number(m[1]), row: Number(m[2]) } : null;
  });
  const gridOk = keys.length > 0 && parsed.every(Boolean);
  const cols = gridOk ? Math.max(...parsed.map((p) => p!.col)) + 1 : 5;

  const selSlot = (b?.slots ?? []).find((x) => x.id === sel) ?? null;
  const selControl = selSlot?.controlId ? (cm.get(selSlot.controlId)?.control ?? (selSlot.controlId.startsWith("nav.") ? navDef(selSlot.controlId) : undefined)) : undefined;

  const cell = (slot: SlotInfo) => {
    const icon = s.icons[slot.id];
    const c = slot.controlId ? cm.get(slot.controlId)?.control : undefined;
    return (
      <div class={"slot " + (sel === slot.id ? "sel" : "")} key={slot.id}>
        <button
          type="button"
          class="slot-btn"
          onPointerDown={(e) => {
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            setSel(slot.id);
            press(slot);
          }}
          onPointerUp={() => release(slot)}
          onPointerCancel={() => release(slot)}
          onKeyDown={(e) => {
            if ((e.key === " " || e.key === "Enter") && !e.repeat) {
              e.preventDefault();
              setSel(slot.id);
              press(slot);
            }
          }}
          onKeyUp={(e) => {
            if (e.key === " " || e.key === "Enter") release(slot);
          }}
          aria-label={`${slot.id} ${slot.controlId ?? "empty"}`}
        >
          {icon ? <Svg svg={icon.svg} size={slot.controller === "Keypad" ? 88 : 96} /> : <div class="svg empty" style={{ width: 88, height: 88 }} />}
        </button>
        <div class="slot-cap">
          <b>{slot.id}</b> <span class="muted">#{slot.ordinal}</span>
          <div class="ctl" title={c?.label}>
            {slot.controlId ?? "—"}
          </div>
        </div>
        {slot.controller === "Encoder" && (
          <div class="dial-ctl">
            <button type="button" class="sm" onClick={() => sim(slot.id, { kind: "rotate", dir: "left", held: false })} aria-label="Rotate left">
              ⟲
            </button>
            <button type="button" class="sm" onClick={() => doublePress(slot)} title="Double press = pull">
              ×2
            </button>
            <button type="button" class="sm" onClick={() => sim(slot.id, { kind: "rotate", dir: "right", held: false })} aria-label="Rotate right">
              ⟳
            </button>
          </div>
        )}
      </div>
    );
  };

  const pages = s.layout?.pages ?? [];
  const pageIdx = pages.findIndex((p) => p.id === b?.page);
  const go = (d: number) => pages.length && send({ type: "set-page", page: pages[(Math.max(0, pageIdx) + d + pages.length) % pages.length].id });

  return (
    <div class="view device-view">
      <div class="device-main">
        <h2>Device</h2>
        <div class="row wrap card">
          <button type="button" class="sm" onClick={() => go(-1)} aria-label="Previous page">
            ◀
          </button>
          <select value={b?.page ?? ""} onChange={(e) => send({ type: "set-page", page: (e.target as HTMLSelectElement).value })} aria-label="Page">
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} — {p.id}
              </option>
            ))}
          </select>
          <button type="button" class="sm" onClick={() => go(1)} aria-label="Next page">
            ▶
          </button>
          <span class="muted">
            {b?.layoutName} · {b?.slots.length ?? 0} slots{placeholder ? " · (no slots registered: showing placeholders)" : ""}
          </span>
        </div>

        <div class="deck">
          {placeholder ? (
            <>
              <div class="keys" style={{ gridTemplateColumns: `repeat(5, 1fr)` }}>
                {Array.from({ length: PLACEHOLDER_KEYS }, (_, i) => (
                  <div class="slot ph" key={i}>
                    <div class="svg empty" style={{ width: 88, height: 88 }} />
                    <div class="slot-cap muted">key {i}</div>
                  </div>
                ))}
              </div>
              <div class="dials">
                {Array.from({ length: PLACEHOLDER_DIALS }, (_, i) => (
                  <div class="slot ph" key={i}>
                    <div class="svg empty" style={{ width: 96, height: 96 }} />
                    <div class="slot-cap muted">dial {i}</div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <div class="keys" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
                {gridOk
                  ? [...parsed].sort((a, c) => a!.row - c!.row || a!.col - c!.col).map((p) => (
                      <div style={{ gridColumn: p!.col + 1, gridRow: p!.row + 1 }} key={p!.k.id}>
                        {cell(p!.k)}
                      </div>
                    ))
                  : keys.map(cell)}
              </div>
              <div class="dials" onWheel={(e) => {
                const t = (e.target as HTMLElement).closest("[data-dial]") as HTMLElement | null;
                if (!t) return;
                e.preventDefault();
                sim(t.dataset.dial!, { kind: "rotate", dir: e.deltaY < 0 ? "right" : "left", held: false });
              }}>
                {dials.map((d) => (
                  <div data-dial={d.id} key={d.id}>
                    {cell(d)}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <p class="muted">Click or hold a key to simulate a real press (press/release are sent separately). On dials: use the wheel, ⟲ ⟳, a click (push) or ×2 (double press = pull).</p>
      </div>

      <aside class="device-side card">
        {selSlot ? (
          <SlotPanel slot={selSlot} control={selControl} />
        ) : (
          <div class="muted">Select a slot to inspect it, reassign its control or fire its actions.</div>
        )}
      </aside>
    </div>
  );
}

function SlotPanel({ slot, control }: { slot: SlotInfo; control: ControlDef | undefined }) {
  const s = useStore((x) => x);
  const [picking, setPicking] = useState(false);
  const scope = control ? scopeOf(control, s) : {};
  return (
    <div>
      <h3>
        {slot.id} <span class="muted">({slot.controller}, #{slot.ordinal}, rawKey '{slot.rawKey ?? ""}')</span>
      </h3>
      {slot.fixedControl && <div class="badge warn">fixed: {slot.fixedControl}</div>}
      <div class="row wrap">
        <button type="button" class="sm" onClick={() => setPicking((p) => !p)}>
          {picking ? "Close picker" : "Assign control…"}
        </button>
        <button type="button" class="sm" disabled={!slot.fixedControl} onClick={() => send({ type: "assign-slot", slot: slot.id, controlId: null })}>
          Clear (use layout)
        </button>
      </div>
      {picking && (
        <Palette
          onPick={(id) => {
            send({ type: "assign-slot", slot: slot.id, controlId: id });
            setPicking(false);
          }}
        />
      )}
      {!control ? (
        <p class="muted">{slot.controlId ? `Unknown control '${slot.controlId}'` : "No control on this slot for the current page."}</p>
      ) : (
        <>
          <div class="row">
            <ControlIcon control={control} scope={scope} size={72} />
            <div>
              <b>{control.label}</b>
              <div class="muted">{control.id}</div>
              <div class="muted">
                {control.panel} · <span class={"conf " + control.confidence}>{control.confidence}</span>
              </div>
              <a href={`#/controls/${encodeURIComponent(control.id)}`}>Edit control</a>
            </div>
          </div>
          {control.notes && <p class="muted">{control.notes}</p>}
          <h4>Variables</h4>
          <table class="mini">
            <tbody>
              {varsOfControl(control).map((v) => {
                const k = parseVar({ name: v.name, unit: v.unit }).key;
                const info = s.vars[k];
                return (
                  <tr key={v.alias}>
                    <td>{v.alias}</td>
                    <td class="mono">{v.name}</td>
                    <td class={"mono " + (info && info.value === null ? "bad" : "")}>{info ? (info.value === null ? "never" : String(info.value)) : "?"}</td>
                    <td class="muted">{info ? fmtAge(info.ts) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <h4>Actions</h4>
          {ACTION_KINDS.filter((k) => control.inputs[k]?.length).map((k) => (
            <div key={k} class="actgroup">
              <div class="muted">{k}</div>
              {control.inputs[k]!.map((a, i) => (
                <div class="row" key={i}>
                  <code class="grow">{describeAction(a)}</code>
                  <button type="button" class="sm" onClick={() => send({ type: "fire-action", action: a })}>
                    Fire
                  </button>
                </div>
              ))}
            </div>
          ))}
          <RecentEvents />
        </>
      )}
    </div>
  );
}

function RecentEvents() {
  const ev = useStore((x) => x.events).slice(-4).reverse();
  void getState;
  if (!ev.length) return null;
  return (
    <>
      <h4>Last results</h4>
      {ev.map((e, i) => (
        <div key={i} class={e.ok ? "ok-line" : "bad-line"}>
          {e.ok ? "✔" : "✖"} {describeAction(e.action)} {e.error ? `— ${e.error}` : ""}
        </div>
      ))}
    </>
  );
}
