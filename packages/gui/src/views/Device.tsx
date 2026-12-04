import { useEffect, useRef, useState } from "preact/hooks";
import { parseVar, varsOfControl, type ControlDef, type DeviceInput, type SlotInfo } from "@a32nx-d200x/shared";
import { unpinSlots } from "../actions";
import { ControlIcon, Svg } from "../components/Icon";
import { Palette } from "../components/Palette";
import { controlMap, getState, notify, useStore } from "../store";
import { ACTION_KINDS, describeAction, fmtAge, navDef, scopeOf } from "../util";
import { onDisconnect, send } from "../ws";

const PLACEHOLDER_KEYS = 15;
const PLACEHOLDER_DIALS = 3;

export function Device() {
  const s = useStore((x) => x);
  const b = s.bridge;
  const cm = controlMap(s);
  const [sel, setSel] = useState<string | null>(null);
  // Clicks only reach the sim/bridge when this is on. Off by default so that browsing the GUI can
  // never press real buttons (page keys, momentary buttons, ...) by accident.
  const [live, setLive] = useState(false);
  const down = useRef(new Map<string, SlotInfo>());
  const lastPage = useRef(0);

  const keys = (b?.slots ?? []).filter((x) => x.controller === "Keypad").sort((a, c) => (a.ordinal ?? 0) - (c.ordinal ?? 0));
  const dials = (b?.slots ?? []).filter((x) => x.controller === "Encoder").sort((a, c) => (a.ordinal ?? 0) - (c.ordinal ?? 0));
  const placeholder = !b || b.slots.length === 0;
  const pinned = (b?.slots ?? []).filter((x) => x.fixedControl);

  const sim = (slot: string, input: DeviceInput) => send({ type: "simulate-input", slot, input });
  const upInput = (slot: SlotInfo): DeviceInput => (slot.controller === "Keypad" ? { kind: "keyup" } : { kind: "dialup" });
  const press = (slot: SlotInfo) => {
    if (!live) return;
    if (down.current.has(slot.id)) return;
    down.current.set(slot.id, slot);
    sim(slot.id, slot.controller === "Keypad" ? { kind: "keydown" } : { kind: "dialdown" });
  };
  const release = (slot: SlotInfo) => {
    if (!down.current.delete(slot.id)) return;
    sim(slot.id, upInput(slot));
  };
  /** Release every simulated key that is still held (blur, tab switch, lost pointer, unmount ...). */
  const releaseAll = () => {
    for (const slot of [...down.current.values()]) release(slot);
    down.current.clear();
  };
  const releaseRef = useRef(releaseAll);
  releaseRef.current = releaseAll;

  useEffect(() => {
    const all = () => releaseRef.current();
    const vis = () => document.hidden && all();
    window.addEventListener("blur", all);
    window.addEventListener("pointerup", all);
    window.addEventListener("pointercancel", all);
    document.addEventListener("visibilitychange", vis);
    const off = onDisconnect(() => down.current.clear()); // bridge forgets them too
    return () => {
      window.removeEventListener("blur", all);
      window.removeEventListener("pointerup", all);
      window.removeEventListener("pointercancel", all);
      document.removeEventListener("visibilitychange", vis);
      off();
      all();
    };
  }, []);
  useEffect(() => {
    if (!live) releaseRef.current();
  }, [live]);

  const doublePress = (slot: SlotInfo) => {
    if (!live) return notify("Turn on 'Live input' first.", "warn");
    const k = slot.controller === "Keypad";
    const d: DeviceInput = k ? { kind: "keydown" } : { kind: "dialdown" };
    const u = upInput(slot);
    sim(slot.id, d);
    setTimeout(() => sim(slot.id, u), 40);
    setTimeout(() => sim(slot.id, d), 110);
    setTimeout(() => sim(slot.id, u), 150);
  };
  const rotate = (slot: SlotInfo, dir: "left" | "right") => {
    if (!live) return notify("Turn on 'Live input' first.", "warn");
    sim(slot.id, { kind: "rotate", dir, held: false });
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
    const isDial = slot.controller === "Encoder";
    const px = isDial ? 96 : 88;
    return (
      <div class={"slot " + (sel === slot.id ? "sel " : "") + (slot.fixedControl ? "pinned" : "")} key={slot.id}>
        <button
          type="button"
          class={"slot-btn" + (live ? " live" : "")}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            setSel(slot.id);
            press(slot);
          }}
          onPointerUp={() => release(slot)}
          onPointerCancel={() => release(slot)}
          onLostPointerCapture={() => release(slot)}
          onBlur={() => release(slot)}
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
          {icon ? <Svg svg={icon.svg} size={px} title={c?.label} /> : <div class="svg empty" style={{ width: px, height: px }} />}
        </button>
        <div class="slot-cap">
          <div class="slot-id">
            <b>{slot.id}</b> <span class="muted">#{slot.ordinal}</span>
            {slot.fixedControl && <span class="badge warn" title="Pinned: this slot does not follow the page layout">PIN</span>}
          </div>
          <div class="ctl" title={slot.controlId ? `${slot.controlId}${c ? " — " + c.label : ""}` : "empty"}>
            {slot.controlId ?? "—"}
          </div>
        </div>
        {slot.fixedControl && (
          <button type="button" class="sm" onClick={() => send({ type: "assign-slot", slot: slot.id, controlId: null })} title="Remove the pin so this slot follows the page layout again">
            follow page
          </button>
        )}
        {isDial && (
          <div class="dial-ctl">
            <button type="button" class="sm" onClick={() => rotate(slot, "left")} aria-label="Rotate left" disabled={!live}>
              ⟲
            </button>
            <button type="button" class="sm" onClick={() => doublePress(slot)} title="Double press = pull" disabled={!live}>
              ×2
            </button>
            <button type="button" class="sm" onClick={() => rotate(slot, "right")} aria-label="Rotate right" disabled={!live}>
              ⟳
            </button>
          </div>
        )}
      </div>
    );
  };

  const pages = s.layout?.pages ?? [];
  const pageIdx = pages.findIndex((p) => p.id === b?.page);
  const gotoPage = (id: string) => {
    const now = Date.now();
    if (now - lastPage.current < 250) return; // no page spam
    lastPage.current = now;
    send({ type: "set-page", page: id });
  };
  const go = (d: number) => pages.length && gotoPage(pages[(Math.max(0, pageIdx) + d + pages.length) % pages.length].id);

  return (
    <div class="view device-view">
      <div class="device-main">
        <h2>Device</h2>
        <div class="row wrap card toolbar">
          <button type="button" class="sm" onClick={() => go(-1)} aria-label="Previous page">
            ◀
          </button>
          <select value={b?.page ?? ""} onChange={(e) => gotoPage((e.target as HTMLSelectElement).value)} aria-label="Page" class="pagesel">
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} — {p.id}
              </option>
            ))}
          </select>
          <button type="button" class="sm" onClick={() => go(1)} aria-label="Next page">
            ▶
          </button>
          <label class={"switch" + (live ? " on" : "")} title="When on, clicking a key/knob here sends the same input a real key press would (and acts on the sim)">
            <input type="checkbox" checked={live} onChange={(e) => setLive((e.target as HTMLInputElement).checked)} />
            <span>Live input</span>
          </label>
          <span class="muted grow">
            {b?.layoutName} · {b?.slots.length ?? 0} slots{placeholder ? " · no slots registered (placeholders)" : ""}
          </span>
        </div>
        {!live && <div class="notice info">Inspect mode: clicking a slot only selects it. Turn on <b>Live input</b> to press keys and turn knobs from here (this acts on the sim).</div>}
        {live && <div class="notice warn">Live input is ON: clicks act like real key presses.</div>}
        {pinned.length > 0 && (
          <div class="notice warn">
            <b>{pinned.length} slot(s) are pinned</b> to a fixed control and do not follow page changes ({pinned.map((p) => p.id).join(", ")}).{" "}
            <button
              type="button"
              class="sm"
              onClick={() => {
                if (confirm(`Un-pin ${pinned.length} slot(s)? They will follow the page layout again (the pin is stored in Ulanzi Studio and is removed there too).`)) unpinSlots(pinned.map((p) => p.id));
              }}
            >
              Unpin all
            </button>
          </div>
        )}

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
              <div class="keys" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                {gridOk
                  ? [...parsed].sort((a, c) => a!.row - c!.row || a!.col - c!.col).map((p) => (
                      <div style={{ gridColumn: p!.col + 1, gridRow: p!.row + 1 }} key={p!.k.id}>
                        {cell(p!.k)}
                      </div>
                    ))
                  : keys.map(cell)}
              </div>
              <div
                class="dials"
                onWheel={(e) => {
                  if (!live) return;
                  const t = (e.target as HTMLElement).closest("[data-dial]") as HTMLElement | null;
                  if (!t) return;
                  e.preventDefault();
                  sim(t.dataset.dial!, { kind: "rotate", dir: e.deltaY < 0 ? "right" : "left", held: false });
                }}
              >
                {dials.map((d) => (
                  <div data-dial={d.id} key={d.id}>
                    {cell(d)}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <p class="muted">With Live input on: click or hold a key to simulate a real press (press and release are sent separately). Dials: wheel, ⟲ ⟳, click (push) or ×2 (double press = pull).</p>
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
      {slot.fixedControl ? (
        <div class="notice warn">
          Pinned to <code>{slot.fixedControl}</code>: does not follow the page.
        </div>
      ) : (
        <div class="muted">Follows the page layout.</div>
      )}
      <div class="row wrap">
        <button type="button" class="sm" onClick={() => setPicking((p) => !p)}>
          {picking ? "Close picker" : "Pin a control…"}
        </button>
        <button type="button" class="sm" disabled={!slot.fixedControl} onClick={() => send({ type: "assign-slot", slot: slot.id, controlId: null })}>
          Follow page
        </button>
      </div>
      {picking && (
        <Palette
          onPick={(id) => {
            if (!confirm(`Pin ${slot.id} to '${id}'?\n\nThis slot will stop following page changes until you click "Follow page". The pin is saved in Ulanzi Studio.`)) return;
            send({ type: "assign-slot", slot: slot.id, controlId: id });
            setPicking(false);
          }}
        />
      )}
      {!control ? (
        <p class="muted">{slot.controlId ? `Unknown control '${slot.controlId}'` : "No control on this slot for the current page."}</p>
      ) : (
        <>
          <div class="row ctl-head">
            <ControlIcon control={control} scope={scope} size={72} />
            <div class="grow">
              <b>{control.label}</b>
              <div class="muted wrap-any">{control.id}</div>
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
                    <td class="mono wrap-any">{v.name}</td>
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
                  <code class="grow wrap-any">{describeAction(a)}</code>
                  <button type="button" class="sm" title="Send this action to the sim now" onClick={() => send({ type: "fire-action", action: a, control: control.id })}>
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
        <div key={i} class={(e.ok ? "ok-line" : "bad-line") + " wrap-any"}>
          {e.ok ? "✔" : "✖"} {describeAction(e.action)} {e.error ? `— ${e.error}` : ""}
        </div>
      ))}
    </>
  );
}
