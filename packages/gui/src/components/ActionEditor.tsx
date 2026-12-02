import type { Action } from "@a32nx-d200x/shared";
import { useState } from "preact/hooks";
import { splitTopLevel, val } from "../util";

const TYPES = ["event", "lvar-set", "lvar-toggle", "calc", "sequence", "if", "page"] as const;
type T = (typeof TYPES)[number];

const typeOf = (a: Action): T =>
  a.type === "lvar" ? (a.op === "set" ? "lvar-set" : "lvar-toggle") : (a.type as T);

function make(t: T): Action {
  switch (t) {
    case "event":
      return { type: "event", name: "A32NX.", param: 0 };
    case "lvar-set":
      return { type: "lvar", name: "L:", op: "set", value: 1 };
    case "lvar-toggle":
      return { type: "lvar", name: "L:", op: "toggle" };
    case "calc":
      return { type: "calc", code: "" };
    case "sequence":
      return { type: "sequence", steps: [], delayMs: 50 };
    case "if":
      return { type: "if", cond: "", then: [] };
    case "page":
      return { type: "page", op: "next" };
  }
}

export function ActionList({
  actions,
  onChange,
  onTest,
}: {
  actions: Action[];
  onChange: (a: Action[]) => void;
  onTest?: (a: Action) => void;
}) {
  const set = (i: number, a: Action) => onChange(actions.map((x, n) => (n === i ? a : x)));
  return (
    <div class="actions">
      {actions.map((a, i) => (
        <div class="action" key={i}>
          <div class="row">
            <select
              value={typeOf(a)}
              onChange={(e) => set(i, make(val(e) as T))}
              aria-label="Action type"
            >
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <span class="grow" />
            {onTest && (
              <button type="button" class="sm" onClick={() => onTest(a)} title="Send this action to the sim now">
                Test
              </button>
            )}
            <button type="button" class="sm" disabled={i === 0} onClick={() => onChange(swap(actions, i, i - 1))}>
              ↑
            </button>
            <button type="button" class="sm" disabled={i === actions.length - 1} onClick={() => onChange(swap(actions, i, i + 1))}>
              ↓
            </button>
            <button type="button" class="sm danger" onClick={() => onChange(actions.filter((_, n) => n !== i))}>
              ✕
            </button>
          </div>
          <ActionFields a={a} onChange={(n) => set(i, n)} onTest={onTest} />
        </div>
      ))}
      <button type="button" class="sm" onClick={() => onChange([...actions, make("event")])}>
        + action
      </button>
    </div>
  );
}

function swap<T>(arr: T[], a: number, b: number): T[] {
  const c = [...arr];
  [c[a], c[b]] = [c[b], c[a]];
  return c;
}

const numOrExpr = (s: string): number | string => (s.trim() !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);

/** Extra event parameters (data1..data4), edited as comma separated text. */
function ParamsInput({ params, onCommit }: { params?: (number | string)[]; onCommit: (p: (number | string)[] | undefined) => void }) {
  const [text, setText] = useState((params ?? []).join(", "));
  const parts = splitTopLevel(text);
  const tooMany = parts.length > 4;
  return (
    <label>
      extra params (comma separated, max 4)
      <input
        value={text}
        class={tooMany ? "invalid" : ""}
        placeholder="e.g. 1, 0"
        onInput={(e) => {
          const t = val(e);
          setText(t);
          const p = splitTopLevel(t);
          if (p.length <= 4) onCommit(p.length ? p.map(numOrExpr) : undefined);
        }}
      />
      {tooMany && <small class="bad">at most 4 extra parameters</small>}
    </label>
  );
}

function ActionFields({ a, onChange, onTest }: { a: Action; onChange: (a: Action) => void; onTest?: (a: Action) => void }) {
  switch (a.type) {
    case "event":
      return (
        <div class="row wrap">
          <label>
            name
            <input value={a.name} onInput={(e) => onChange({ ...a, name: val(e) })} placeholder="A32NX.FCU_HDG_PUSH" />
          </label>
          <label>
            param (number or expr)
            <input value={String(a.param ?? "")} onInput={(e) => onChange({ ...a, param: val(e) === "" ? undefined : numOrExpr(val(e)) })} />
          </label>
          <ParamsInput params={a.params} onCommit={(params) => onChange({ ...a, params })} />
        </div>
      );
    case "lvar":
      return (
        <div class="row wrap">
          <label>
            variable
            <input value={a.name} onInput={(e) => onChange({ ...a, name: val(e) })} placeholder="L:A32NX_…" />
          </label>
          {a.op === "set" && (
            <label>
              value (number or expr)
              <input value={String(a.value)} onInput={(e) => onChange({ ...a, value: numOrExpr(val(e)) })} />
            </label>
          )}
        </div>
      );
    case "calc":
      return (
        <label>
          RPN calculator code (needs MobiFlight WASM)
          <input value={a.code} onInput={(e) => onChange({ ...a, code: val(e) })} placeholder="1 (>L:MY_VAR)" />
        </label>
      );
    case "sequence":
      return (
        <div class="nested">
          <label>
            delay between steps (ms)
            <input type="number" value={a.delayMs ?? 0} onInput={(e) => onChange({ ...a, delayMs: Number(val(e)) })} />
          </label>
          <ActionList actions={a.steps} onChange={(steps) => onChange({ ...a, steps })} onTest={onTest} />
        </div>
      );
    case "if":
      return (
        <div class="nested">
          <label>
            condition (expr)
            <input value={a.cond} onInput={(e) => onChange({ ...a, cond: val(e) })} />
          </label>
          <div class="muted">then</div>
          <ActionList actions={a.then} onChange={(then) => onChange({ ...a, then })} onTest={onTest} />
          <div class="muted">else</div>
          <ActionList actions={a.else ?? []} onChange={(el) => onChange({ ...a, else: el })} onTest={onTest} />
        </div>
      );
    case "page":
      return (
        <div class="row wrap">
          <label>
            op
            <select value={a.op} onChange={(e) => onChange({ ...a, op: val(e) as "next" | "prev" | "goto" })}>
              <option>next</option>
              <option>prev</option>
              <option>goto</option>
            </select>
          </label>
          {a.op === "goto" && (
            <label>
              page id
              <input value={a.page ?? ""} onInput={(e) => onChange({ ...a, page: val(e) })} />
            </label>
          )}
        </div>
      );
  }
}
