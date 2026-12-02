import { build, context } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "bridge", "public");
const watch = process.argv.includes("--watch");
mkdirSync(out, { recursive: true });

const copyStatic = () => {
  copyFileSync(join(here, "static", "index.html"), join(out, "index.html"));
  copyFileSync(join(here, "src", "styles.css"), join(out, "app.css"));
};

const opts = {
  entryPoints: [join(here, "src", "main.tsx")],
  bundle: true,
  outfile: join(out, "app.js"),
  format: "esm",
  target: "es2022",
  sourcemap: true,
  minify: !watch,
  jsx: "automatic",
  jsxImportSource: "preact",
  logLevel: "info",
  plugins: [{ name: "static", setup(b) { b.onEnd(copyStatic); } }],
};

if (watch) {
  const ctx = await context(opts);
  await ctx.watch();
  console.log("watching...");
} else {
  await build(opts);
}
