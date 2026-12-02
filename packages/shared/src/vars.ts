import type { VarRef } from "./schema.js";

export interface ParsedVar {
  /** Canonical key, used everywhere as the variable id (e.g. `L:A32NX_FCU_HEALTHY`, `A:AUTOPILOT MASTER,Bool`). */
  key: string;
  kind: "L" | "A" | "B";
  /** Variable name without prefix/unit. */
  name: string;
  unit: string;
}

/** Parse `L:NAME`, `A:NAME,unit`, or a VarRef. Bare names are treated as L: vars. */
export function parseVar(v: string | VarRef): ParsedVar {
  const raw = typeof v === "string" ? v : v.name;
  const extraUnit = typeof v === "string" ? undefined : v.unit;
  let kind: "L" | "A" | "B" = "L";
  let rest = raw.trim();
  const m = /^([LAB]):(.*)$/s.exec(rest);
  if (m) {
    kind = m[1] as "L" | "A" | "B";
    rest = m[2];
  } else if (rest.includes(",")) {
    kind = "A";
  }
  let name = rest;
  let unit = kind === "L" ? "number" : extraUnit ?? "number";
  const comma = rest.indexOf(",");
  if (comma >= 0) {
    name = rest.slice(0, comma).trim();
    unit = rest.slice(comma + 1).trim() || unit;
  }
  if (kind !== "A") unit = "number";
  const key = kind === "A" ? `A:${name},${unit}` : `${kind}:${name}`;
  return { key, kind, name, unit };
}
