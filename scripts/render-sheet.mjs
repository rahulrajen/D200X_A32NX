// Renders every catalog control in an "all off" and an "all on" state into docs/icon-sheet.html
// so icon design can be reviewed in a browser without the sim or the device.
//   npm run build -w @a32nx-d200x/shared && node scripts/render-sheet.mjs
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { renderControlIcon } = await import(pathToFileURL(join(root, "packages/shared/dist/index.js")).href);
const dir = join(root, "catalog", "controls");
const controls = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .flatMap((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));

const scopeOf = (c, v) => Object.fromEntries(Object.keys(c.vars).map((a) => [a, typeof v === "function" ? v(a) : v]));
const sample = (a) => (/mach|d$|dash/.test(a) ? 0 : 1);
const byPanel = new Map();
for (const c of controls) (byPanel.get(c.panel) ?? byPanel.set(c.panel, []).get(c.panel)).push(c);

let html = `<!doctype html><meta charset="utf-8"><title>A32NX icon sheet</title>
<style>body{background:#0d0f12;color:#cfd6df;font:13px Arial;margin:20px}h2{margin:28px 0 8px;border-bottom:1px solid #2a2d33}
.c{display:inline-block;width:150px;margin:6px;vertical-align:top;font-size:11px}.c svg{width:72px;height:72px;display:block}
.pair{display:flex;gap:4px}small{color:#7d8591}</style><h1>A32NX icon sheet (${controls.length} controls)</h1>
<p>Each control is shown twice: all variables 0 (left) and all variables 1 (right).</p>`;
for (const [panel, list] of byPanel) {
  html += `<h2>${panel} (${list.length})</h2>`;
  for (const c of list) {
    let off, on;
    try {
      off = renderControlIcon(c, scopeOf(c, 0));
      on = renderControlIcon(c, scopeOf(c, sample));
    } catch (e) {
      off = on = `<pre>${e.message}</pre>`;
    }
    html += `<div class="c"><div class="pair">${off.replace("width=\"144\" height=\"144\"", 'width="72" height="72"')}${on.replace("width=\"144\" height=\"144\"", 'width="72" height="72"')}</div>${c.label}<br><small>${c.id} · ${c.confidence}</small></div>`;
  }
}
mkdirSync(join(root, "docs"), { recursive: true });
writeFileSync(join(root, "docs", "icon-sheet.html"), html);
console.log(`docs/icon-sheet.html written (${controls.length} controls)`);
