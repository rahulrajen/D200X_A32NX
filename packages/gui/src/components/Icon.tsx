import { renderControlIcon, renderEmpty, renderMissing, type ControlDef, type Scope } from "@a32nx-d200x/shared";
import { navDef } from "../util";

export function Svg({ svg, size = 84, title }: { svg: string; size?: number; title?: string }) {
  return (
    <div
      class="svg"
      title={title}
      style={{ width: size, height: size }}
      // SVG generated locally by the shared renderer
      dangerouslySetInnerHTML={{ __html: svg.replace(/ width="144" height="144"/, ' width="100%" height="100%"') }}
    />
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
