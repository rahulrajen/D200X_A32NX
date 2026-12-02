// Installs (copies or links) the Ulanzi Studio plugin folder.
//
//   node scripts/install-plugin.mjs [--target <PluginsDir>] [--link]
//
// Default targets (Ulanzi Studio's plugin folder; override with --target if yours differs):
//   Windows: %APPDATA%\Ulanzi\UlanziDeck\Plugins
//   macOS:   ~/Library/Application Support/Ulanzi/UlanziDeck/Plugins
// --link creates a junction/symlink instead of copying (handy while developing).
// Restart Ulanzi Studio afterwards.
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const name = "com.ulanzi.a32nx.ulanziPlugin";
const src = join(root, "plugin", name);

const argv = process.argv.slice(2);
const targetArg = argv.includes("--target") ? argv[argv.indexOf("--target") + 1] : undefined;
const defaultTarget =
  process.platform === "win32"
    ? join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Ulanzi", "UlanziDeck", "Plugins")
    : join(homedir(), "Library", "Application Support", "Ulanzi", "UlanziDeck", "Plugins");
const target = resolve(targetArg ?? defaultTarget);

if (!existsSync(target)) {
  console.error(`Plugins folder not found: ${target}`);
  console.error("Start Ulanzi Studio once, or pass --target <folder> (see README, 'Install the plugin').");
  process.exit(1);
}
const dest = join(target, name);
rmSync(dest, { recursive: true, force: true });
if (argv.includes("--link")) {
  symlinkSync(src, dest, process.platform === "win32" ? "junction" : "dir");
  console.log(`Linked ${dest} -> ${src}`);
} else {
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true });
  console.log(`Copied plugin to ${dest}`);
}
console.log("Restart Ulanzi Studio to load it.");
