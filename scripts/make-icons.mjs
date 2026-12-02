// Generates the plugin's PNG icons with no dependencies (zlib + hand-written PNG encoder).
// Usage: node scripts/make-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "com.ulanzi.a32nx.ulanziPlugin", "assets", "icons");
mkdirSync(out, { recursive: true });

function crc32(buf) {
  let c,
    crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Draws an A32NX-style pushbutton: dark face, amber FAULT bar, blue ON bar. */
function drawIcon(size) {
  const px = Buffer.alloc(size * size * 4);
  const s = size / 144;
  const put = (x, y, c, a = 255) => {
    const i = (y * size + x) * 4;
    px[i] = c[0];
    px[i + 1] = c[1];
    px[i + 2] = c[2];
    px[i + 3] = a;
  };
  const inRound = (x, y, x0, y0, x1, y1, r) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r);
    const cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const X = x / s,
        Y = y / s;
      if (!inRound(X, Y, 4, 4, 140, 140, 18)) continue;
      put(x, y, [13, 15, 18]);
      if (inRound(X, Y, 12, 12, 132, 132, 12)) {
        const t = (Y - 12) / 120;
        put(x, y, [54 - 20 * t, 59 - 21 * t, 67 - 23 * t].map(Math.round));
      }
      if (inRound(X, Y, 24, 22, 120, 52, 5)) put(x, y, [255, 176, 0]);
      if (inRound(X, Y, 24, 92, 120, 122, 5)) put(x, y, [46, 168, 255]);
      // legend bars (stand-in for text)
      if (X > 44 && X < 100 && Y > 68 && Y < 76) put(x, y, [232, 236, 241]);
    }
  return png(size, size, px);
}

writeFileSync(join(out, "icon.png"), drawIcon(144));
writeFileSync(join(out, "actionIcon.png"), drawIcon(40));
writeFileSync(join(out, "categoryIcon.png"), drawIcon(196));
console.log("icons written to", out);
