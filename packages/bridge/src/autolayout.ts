import type { ControlDef, Layout, LayoutPage } from "@a32nx-d200x/shared";
import { navControl, panelRank } from "./catalog.js";

export interface AutoLayoutResult {
  layout: Layout;
  /** Extra navigation controls referenced by the layout (to add to the control index). */
  navControls: ControlDef[];
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  if (n <= 0) return out;
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/**
 * Build a paged layout from the catalog: a MENU page that jumps to each panel, followed by
 * pages per panel. The last three key slots on every page are PREV / MENU / NEXT.
 * Layouts use ordinal slot refs (`key:N`, `dial:N`) so they work whatever the key ids are.
 */
export function buildAutoLayout(controls: ControlDef[], keyCount: number, dialCount: number): AutoLayoutResult {
  const navControls: ControlDef[] = [];
  // 3 nav keys (prev/menu/next) when there is room, else menu+next, else none
  const navKeys = keyCount >= 6 ? 3 : keyCount >= 3 ? 2 : 0;
  const usable = Math.max(1, keyCount - navKeys);

  // group by panel in a stable, sensible order
  const panels = new Map<string, ControlDef[]>();
  for (const c of controls) {
    if (c.id.startsWith("nav.")) continue;
    if (!panels.has(c.panel)) panels.set(c.panel, []);
    panels.get(c.panel)!.push(c);
  }
  const panelNames = [...panels.keys()].sort((a, b) => panelRank(a) - panelRank(b) || a.localeCompare(b));

  const pages: LayoutPage[] = [];
  const firstPageOfPanel = new Map<string, string>();

  const addNav = (slots: Record<string, string>) => {
    if (navKeys === 0) return;
    if (navKeys === 3) slots[`key:${keyCount - 3}`] = "nav.prev";
    slots[`key:${keyCount - 2}`] = "nav.menu";
    slots[`key:${keyCount - 1}`] = "nav.next";
  };

  for (const panel of panelNames) {
    const list = panels.get(panel)!;
    const keyControls = list.filter((c) => c.input !== "dial");
    const dialControls = list.filter((c) => c.input === "dial");
    const keyPages = chunk(keyControls, usable);
    const dialPages = dialCount > 0 ? chunk(dialControls, dialCount) : [];
    // dials that don't fit anywhere go on keys when no dial slots exist
    if (dialCount === 0) keyPages.push(...chunk(dialControls, usable));
    const n = Math.max(1, keyPages.length, dialPages.length);
    for (let i = 0; i < n; i++) {
      let id = `${slug(panel)}-${i + 1}`;
      for (let n = 2; pages.some((p) => p.id === id); n++) id = `${slug(panel)}-${n}-${i + 1}`;
      const slots: Record<string, string> = {};
      (keyPages[i] ?? []).forEach((c, k) => (slots[`key:${k}`] = c.id));
      (dialPages[i] ?? []).forEach((c, k) => (slots[`dial:${k}`] = c.id));
      addNav(slots);
      pages.push({ id, title: n > 1 ? `${panel} (${i + 1}/${n})` : panel, slots });
      if (!firstPageOfPanel.has(panel)) firstPageOfPanel.set(panel, id);
    }
  }

  // menu pages
  const menuEntries = panelNames.map((p) => {
    const gid = `nav.goto.${firstPageOfPanel.get(p)}`;
    const short = p.replace(/^Glareshield \/ /, "").replace(/^Overhead \/ /, "OVHD ").replace(/^Pedestal \/ /, "PED ");
    navControls.push(
      navControl(gid, `Go to ${p}`, short.split(/\s+/).length > 1 ? short.split(/\s+/).slice(0, 2) : [short], {
        type: "page",
        op: "goto",
        page: firstPageOfPanel.get(p)!,
      }),
    );
    return gid;
  });
  const menuPages = chunk(menuEntries, usable);
  const menu: LayoutPage[] = (menuPages.length ? menuPages : [[]]).map((entries, i, all) => {
    const slots: Record<string, string> = {};
    entries.forEach((id, k) => (slots[`key:${k}`] = id));
    addNav(slots);
    return { id: i === 0 ? "menu" : `menu-${i + 1}`, title: all.length > 1 ? `Menu (${i + 1}/${all.length})` : "Menu", slots };
  });
  // on menu pages PREV/NEXT should walk menu pages only; the engine handles page order, so
  // keep it simple: menu pages are first in the page order.
  const all = [...menu, ...pages];
  return {
    layout: {
      version: 1,
      name: "auto",
      pages: all,
      startPage: firstPageOfPanel.get("Glareshield / FCU") ?? pages[0]?.id ?? "menu",
    },
    navControls,
  };
}
