import { renderControlIcon, renderEmpty, renderMissing, type ControlDef, type Scope } from "@a32nx-d200x/shared";
import { navDef } from "../util";

const uriCache = new Map<string, string>();
/**
 * Icons are shown through <img src="data:image/svg+xml"> instead of inline <svg>. The shared
 * renderer uses fixed ids for gradients/filters (face, knob, glow); with dozens of inline SVGs
 * in one document those ids collide, and as soon as the first SVG is hidden (closed <details>,
 * another tab, display:none) every other icon silently loses its fills. An <img> is an
 * isolated document, so this can never happen.
 */
function toUri(svg: string): string {
  let u = uriCache.get(svg);
  if (!u) {
    u = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    if (uriCache.size > 3000) uriCache.clear();
    uriCache.set(svg, u);
  }
  return u;
}

/** width / height of the SVG's viewBox (icons are square for keys, portrait for knob displays). */
function aspectOf(svg: string): number {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const a = m ? Number(m[1]) / Number(m[2]) : 1;
  return Number.isFinite(a) && a > 0 ? a : 1;
}

/** Fixed-size square tile; the icon is fitted inside it and centred, so tiles never change size. */
export function Svg({ svg, size = 84, title }: { svg: string; size?: number; title?: string }) {
  const a = aspectOf(svg);
  const w = a >= 1 ? size : Math.round(size * a);
  const h = a >= 1 ? Math.round(size / a) : size;
  return (
    <div class="svg" title={title} style={{ width: size, height: size }}>
      <img
        src={toUri(svg)}
        width={w}
        height={h}
        alt=""
        draggable={false}
        onError={(e) => {
          // an SVG the browser cannot decode would also fail in the Studio plugin (same decoder)
          (e.currentTarget as HTMLImageElement).classList.add("broken");
          console.warn("icon failed to decode", title);
        }}
      />
    </div>
  );
}

export function ControlIcon({
  control,
  scope = {},
  size = 84,
  flashOn = true,
}: {
  control: ControlDef | undefined;
  scope?: Scope;
  size?: number;
  flashOn?: boolean;
}) {
  let svg: string;
  try {
    svg = control ? renderControlIcon(control, scope, { flashOn }) : renderEmpty("");
  } catch (e) {
    svg = renderMissing(control?.id ?? "?");
    console.warn("icon render failed", e);
  }
  return <Svg svg={svg} size={size} title={control?.label} />;
}

export function IconById({
  id,
  lookup,
  scope,
  size,
}: {
  id: string;
  lookup: (id: string) => ControlDef | undefined;
  scope?: (c: ControlDef) => Scope;
  size?: number;
}) {
  const c = lookup(id) ?? (id.startsWith("nav.") ? navDef(id) : undefined);
  if (!c) {
    let svg = "";
    try {
      svg = renderMissing(id);
    } catch {
      /* ignore */
    }
    return <Svg svg={svg} size={size} title={`Unknown control ${id}`} />;
  }
  return <ControlIcon control={c} scope={scope?.(c) ?? {}} size={size} />;
}
