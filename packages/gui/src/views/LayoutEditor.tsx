import { useEffect, useRef, useState } from "preact/hooks";
import type { Layout, LayoutPage } from "@a32nx-d200x/shared";
import { IconById } from "../components/Icon";
import { Palette } from "../components/Palette";
import { controlMap, notify, useStore } from "../store";
import { copyText, download, scopeOf, slug, val } from "../util";
import { send } from "../ws";

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

export function LayoutEditor() {
  const s = useStore((x) => x);
  const cm = controlMap(s);
  const [draft, setDraft] = useState<Layout | null>(null);
  const [pageId, setPageId] = useState<string>("");
  const [armed, setArmed] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState("");

  const remote = s.layout;
  const remoteJson = JSON.stringify(remote);
  const dirty = !!draft && !!remote && JSON.stringify(draft) !== remoteJson;

  // adopt remote layout when we have no unsaved edits
  useEffect(() => {
    if (remote && (!draft || !dirty)) {
      setDraft(clone(remote));
      if (!pageId || !remote.pages.some((p) => p.id === pageId)) setPageId(remote.startPage || remote.pages[0]?.id || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteJson]);

  if (!draft) return <div class="view"><h2>Layout</h2><p class="muted">Waiting for layout from the bridge…</p></div>;

  const page = draft.pages.find((p) => p.id === pageId) ?? draft.pages[0];
  const keyCount = Math.max(14, ...(s.bridge?.slots.filter((x) => x.controller === "Keypad").map((x) => (x.ordinal ?? 0) + 1) ?? [0]));
  const dialCount = Math.max(3, ...(s.bridge?.slots.filter((x) => x.controller === "Encoder").map((x) => (x.ordinal ?? 0) + 1) ?? [0]));

  const mut = (fn: (d: Layout) => void) => {
    const d = clone(draft);
    fn(d);
    setDraft(d);
  };
  const setSlot = (ref: string, id: string | null) =>
    mut((d) => {
      const p = d.pages.find((x) => x.id === page?.id);
      if (!p) return;
      if (id) p.slots[ref] = id;
      else delete p.slots[ref];
    });

  const uniqueId = (base: string) => {
    let id = base || "page";
    let n = 2;
    while (draft.pages.some((p) => p.id === id)) id = `${base}-${n++}`;
    return id;
  };
  const addPage = () => {
    const title = prompt("Page title", "New page");
    if (!title) return;
    const id = uniqueId(slug(title));
    mut((d) => d.pages.push({ id, title, slots: {} }));
    setPageId(id);
  };
  const dupPage = () => {
    if (!page) return;
    const id = uniqueId(page.id + "-copy");
    mut((d) => d.pages.push({ ...clone(page), id, title: page.title + " (copy)" }));
    setPageId(id);
  };
  const delPage = () => {
    if (!page) return;
    if (draft.pages.length <= 1) return notify("A layout needs at least one page.", "warn");
    if (!confirm(`Delete page '${page.title}' from the draft? (Nothing is saved until you press Save.)`)) return;
    mut((d) => (d.pages = d.pages.filter((p) => p.id !== page.id)));
    setPageId(draft.pages.find((p) => p.id !== page.id)?.id ?? "");
  };
  const renamePage = () => {
    if (!page) return;
    const t = prompt("Page title", page.title);
    if (t) mut((d) => (d.pages.find((p) => p.id === page.id)!.title = t));
  };
  const move = (dir: number) =>
    mut((d) => {
      const i = d.pages.findIndex((p) => p.id === page?.id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= d.pages.length) return;
      [d.pages[i], d.pages[j]] = [d.pages[j], d.pages[i]];
    });

  const lookup = (id: string) => cm.get(id)?.control;
  const cellRender = (ref: string, label: string) => {
    const id = page?.slots[ref];
    return (
      <div
        key={ref}
        class={"lcell" + (dragOver === ref ? " over" : "") + (armed ? " armed" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(ref);
        }}
        onDragLeave={() => setDragOver(null)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(null);
          const cid = e.dataTransfer?.getData("text/control");
          if (cid) setSlot(ref, cid);
        }}
        onClick={() => armed && setSlot(ref, armed)}
      >
        <div class="lcell-ref">{label}</div>
        {id ? <IconById id={id} lookup={lookup} scope={(c) => scopeOf(c, s)} size={64} /> : <div class="svg empty" style={{ width: 64, height: 64 }} />}
        <div class="lcell-id" title={id}>{id ?? "empty"}</div>
        {id && (
          <button type="button" class="sm danger x" onClick={(e) => { e.stopPropagation(); setSlot(ref, null); }} aria-label={`Clear ${ref}`}>
            ✕
          </button>
        )}
      </div>
    );
  };

  const otherEntries = page ? Object.entries(page.slots).filter(([k]) => !/^(key|dial):\d+$/.test(k)) : [];
  const extraKeys = page ? Object.keys(page.slots).filter((k) => /^key:\d+$/.test(k) && Number(k.slice(4)) >= keyCount) : [];

  const isAuto = /\(auto\)\s*$/.test(s.bridge?.layoutName ?? "");
  const unknownIds = [...new Set(draft.pages.flatMap((p) => Object.values(p.slots)).filter((id) => !cm.has(id) && !id.startsWith("nav.")))];
  const filled = draft.pages.reduce((n, p) => n + Object.keys(p.slots).length, 0);
  const save = () => {
    if (!draft.pages.length || !draft.pages.some((p) => p.id === draft.startPage)) return notify("The layout needs pages and a valid start page.", "error");
    if (filled === 0) return notify("Refusing to save a layout with no controls assigned anywhere: every key would be empty.", "error");
    const ask = ["Save this layout?", "", "It becomes the saved CUSTOM layout (data/layout.json) and is applied to the device immediately."];
    if (isAuto) ask.push("", "The automatic layout is replaced: from now on it will NOT adapt when keys/knobs or the catalog change. You can always go back with 'Delete saved layout'.");
    if (unknownIds.length)
      ask.push("", `WARNING: ${unknownIds.length} control id(s) do not exist in the catalog and will show as '?': ${unknownIds.slice(0, 8).join(", ")}`);
    if (!confirm(ask.join("\n"))) return;
    // a layout saved from the automatic one must not keep the name "auto" (it is a custom layout now)
    const toSave = isAuto && draft.name.trim().toLowerCase() === "auto" ? { ...draft, name: "custom" } : draft;
    send({ type: "save-layout", layout: toSave });
    setMsg("Saved.");
  };
  const exportJson = () => download(`layout-${slug(draft.name) || "layout"}.json`, JSON.stringify(draft, null, 2), "application/json");
  const importJson = async (f: File) => {
    try {
      const l = JSON.parse(await f.text()) as Layout;
      if (!l || !Array.isArray(l.pages) || l.pages.length === 0) throw new Error("no pages[]");
      const ids = new Set<string>();
      for (const p of l.pages) {
        if (!p || typeof p.id !== "string" || !p.id || ids.has(p.id)) throw new Error("every page needs a unique string id");
        ids.add(p.id);
        if (!p.slots || typeof p.slots !== "object") throw new Error(`page '${p.id}' has no slots object`);
        p.title = typeof p.title === "string" ? p.title : p.id;
        for (const v of Object.values(p.slots)) if (typeof v !== "string") throw new Error(`page '${p.id}' has a non-string control id`);
      }
      l.version = 1;
      l.name = typeof l.name === "string" ? l.name : "imported";
      if (!ids.has(l.startPage)) l.startPage = l.pages[0].id;
      setDraft(l);
      setPageId(l.startPage || l.pages[0]?.id || "");
      setMsg(`Imported ${l.pages.length} pages (not saved yet).`);
    } catch (e) {
      setMsg(`Import failed: ${(e as Error).message}`);
    }
  };

  return (
    <div class="view layout-view">
      <div class="layout-head">
        <h2>
          Layout {dirty && <span class="badge warn" title="Unsaved changes">● unsaved</span>}
        </h2>
        <div class={"notice " + (isAuto ? "info" : "warn")}>
          {isAuto ? (
            <>Active layout: <b>AUTOMATIC</b> (generated from the catalog and the keys Studio reports). Editing here changes only a draft until you press Save.</>
          ) : (
            <>Active layout: <b>CUSTOM</b> “{s.bridge?.layoutName}” (saved in data/layout.json). It does not adapt to new keys or catalog changes.</>
          )}
          {unknownIds.length > 0 && <> <b class="bad">{unknownIds.length} unknown control id(s) in the draft.</b></>}
        </div>
        <div class="row wrap">
          <label class="inline">
            name <input value={draft.name} onInput={(e) => mut((d) => (d.name = val(e)))} />
          </label>
          <label class="inline">
            start page
            <select value={draft.startPage} onChange={(e) => mut((d) => (d.startPage = val(e)))}>
              {draft.pages.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
          </label>
          <button type="button" class="primary" disabled={!dirty} onClick={save}>Save</button>
          <button type="button" disabled={!dirty} onClick={() => remote && setDraft(clone(remote))}>Revert</button>
          <button
            type="button"
            class="danger"
            disabled={isAuto}
            title={isAuto ? "The automatic layout is already active" : "Deletes the saved layout; the automatic layout is used again"}
            onClick={() => {
              if (confirm("Delete the saved custom layout?\n\nThe automatic layout is used again (your unsaved draft is discarded).")) send({ type: "reset-layout" });
            }}
          >
            Delete saved layout (back to auto)
          </button>
          <button type="button" onClick={exportJson}>Export</button>
          <button type="button" onClick={() => fileRef.current?.click()}>Import…</button>
          <button type="button" onClick={() => copyText(JSON.stringify(draft, null, 2))}>Copy JSON</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void importJson(f); (e.target as HTMLInputElement).value = ""; }} />
          <span class="muted">{msg}</span>
        </div>
      </div>

      <div class="layout-body">
        <div class="pages card">
          <h3>Pages</h3>
          <div class="pagelist" role="listbox" aria-label="Pages">
            {draft.pages.map((p: LayoutPage) => (
              <button type="button" key={p.id} role="option" aria-selected={p.id === page?.id} class={"pgitem" + (p.id === page?.id ? " sel" : "")} onClick={() => setPageId(p.id)}>
                {p.title}
                <span class="muted"> {Object.keys(p.slots).length}</span>
              </button>
            ))}
          </div>
          <div class="row wrap">
            <button type="button" class="sm" onClick={addPage}>+ Add</button>
            <button type="button" class="sm" onClick={dupPage}>Duplicate</button>
            <button type="button" class="sm" onClick={renamePage}>Rename</button>
            <button type="button" class="sm" onClick={() => move(-1)}>↑</button>
            <button type="button" class="sm" onClick={() => move(1)}>↓</button>
            <button type="button" class="sm danger" onClick={delPage}>Delete</button>
          </div>
        </div>

        <div class="grid-wrap card">
          <h3>{page?.title ?? "—"} <span class="muted">{page?.id}</span></h3>
          {page && (
            <>
              <div class="muted">Drag a control from the palette onto a slot, or click a palette item and then a slot. Keys are laid out by ordinal (key:0 … key:{keyCount - 1}).</div>
              <div class="lgrid keys">
                {Array.from({ length: keyCount }, (_, i) => cellRender(`key:${i}`, `key:${i}`))}
              </div>
              <div class="lgrid dials">
                {Array.from({ length: dialCount }, (_, i) => cellRender(`dial:${i}`, `dial:${i}`))}
              </div>
              {(otherEntries.length > 0 || extraKeys.length > 0) && (
                <details open>
                  <summary>Other slot entries ({otherEntries.length + extraKeys.length})</summary>
                  {[...otherEntries, ...extraKeys.map((k) => [k, page.slots[k]] as [string, string])].map(([k, v]) => (
                    <div class="row" key={k}>
                      <code>{k}</code> → <code class="grow">{v}</code>
                      <button type="button" class="sm danger" onClick={() => setSlot(k, null)}>✕</button>
                    </div>
                  ))}
                </details>
              )}
              <div class="row wrap">
                <label class="inline">
                  free entry
                  <input placeholder="slot ref (k0_1, d2, key:3)" id="freeref" />
                  <input placeholder="control id" id="freeid" />
                </label>
                <button type="button" class="sm" onClick={() => {
                  const r = (document.getElementById("freeref") as HTMLInputElement).value.trim();
                  const c = (document.getElementById("freeid") as HTMLInputElement).value.trim();
                  if (r && c) setSlot(r, c);
                }}>Set</button>
              </div>
            </>
          )}
        </div>

        <div class="card palette-card">
          <h3>Controls {armed && <span class="badge info">placing {armed} <button type="button" class="sm" onClick={() => setArmed(null)}>cancel</button></span>}</h3>
          <Palette onPick={(id) => setArmed(armed === id ? null : id)} selected={armed} />
        </div>
      </div>
    </div>
  );
}
