import type { Action, ControlDef } from "./schema.js";
import { aliasesOf } from "./expr.js";

const ICON_KINDS = new Set([
  "pb",
  "fcu-button",
  "master",
  "switch",
  "selector",
  "fcu-knob",
  "baro-knob",
  "readout",
  "nav",
]);

/** Returns a list of human readable problems (empty = OK). */
export function validateControl(c: ControlDef): string[] {
  const p: string[] = [];
  const id = c?.id ?? "<no id>";
  const err = (m: string) => p.push(`${id}: ${m}`);
  if (!c || typeof c !== "object") return [`${id}: not an object`];
  if (!c.id || typeof c.id !== "string") err("missing id");
  if (!c.label) err("missing label");
  if (!c.panel) err("missing panel");
  if (!["key", "dial", "both"].includes(c.input)) err(`bad input '${c.input}'`);
  if (!c.icon || !ICON_KINDS.has(c.icon.kind)) err(`bad icon.kind '${c.icon?.kind}'`);
  if (!c.vars || typeof c.vars !== "object") err("missing vars");
  const aliases = new Set(Object.keys(c.vars ?? {}));

  const checkExpr = (label: string, e: unknown) => {
    if (e === undefined || e === null || typeof e === "number") return;
    if (typeof e !== "string") return err(`${label}: expression must be string`);
    try {
      for (const a of aliasesOf(e)) if (!aliases.has(a)) err(`${label}: unknown alias '${a}' in '${e}'`);
    } catch (ex) {
      err(`${label}: ${(ex as Error).message}`);
    }
  };
  const checkAction = (label: string, a: Action) => {
    switch (a.type) {
      case "event":
        if (!a.name) err(`${label}: event without name`);
        checkExpr(`${label}.param`, a.param);
        if (a.params && (!Array.isArray(a.params) || a.params.length > 4)) err(`${label}: params must be an array of at most 4`);
        a.params?.forEach((x, k) => checkExpr(`${label}.params[${k}]`, x));
        break;
      case "lvar":
        if (!a.name) err(`${label}: lvar without name`);
        if (a.op === "set") checkExpr(`${label}.value`, a.value);
        break;
      case "calc":
        if (!a.code) err(`${label}: calc without code`);
        break;
      case "sequence":
        a.steps.forEach((s, i) => checkAction(`${label}.steps[${i}]`, s));
        break;
      case "if":
        checkExpr(`${label}.cond`, a.cond);
        a.then.forEach((s, i) => checkAction(`${label}.then[${i}]`, s));
        a.else?.forEach((s, i) => checkAction(`${label}.else[${i}]`, s));
        break;
      case "page":
        break;
      default:
        err(`${label}: unknown action type '${(a as { type: string }).type}'`);
    }
  };

  for (const [k, list] of Object.entries(c.inputs ?? {})) {
    if (!Array.isArray(list)) {
      err(`inputs.${k} must be an array`);
      continue;
    }
    list.forEach((a, i) => checkAction(`inputs.${k}[${i}]`, a));
  }
  const i = c.icon;
  if (i) {
    checkExpr("icon.position", i.position);
    checkExpr("icon.latched", i.latched);
    checkExpr("icon.disabled", i.disabled);
    i.lights?.forEach((l, n) => {
      checkExpr(`icon.lights[${n}].on`, l.on);
      checkExpr(`icon.lights[${n}].flash`, l.flash);
    });
    if (i.value) {
      checkExpr("icon.value.expr", i.value.expr);
      checkExpr("icon.value.dashes", i.value.dashes);
      checkExpr("icon.value.managed", i.value.managed);
    }
  }
  return p;
}
