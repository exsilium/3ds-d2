// The game's own pictures of its items, for a character's sheet: an item's inventory sprite
// (data\global\items\<name>.dc6 in the game's archives) made a PNG the first time it is asked for
// and kept under build/lab/cache. They are the game's art: read from the game files that are here
// (dist/game), never part of the repository, and served to whoever the dashboard is served to.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { REPO_ROOT } from "./db.ts";
import { pngClear } from "../png.ts";

const ARCHIVES = ["patch_d2.mpq", "d2exp.mpq", "d2data.mpq"];   // the later one's file before the earlier's
const cacheDir = (root: string) => path.join(root, "build/lab/cache/items");

/** A file out of the game's archives (tools/mpq_extract.py), or null. */
function fromArchives(root: string, name: string, out: string): boolean {
  const tool = path.join(root, "tools/mpq_extract.py");
  for (const a of ARCHIVES) {
    const mpq = path.join(root, "dist/game", a);
    if (!fs.existsSync(mpq)) continue;
    try {
      execFileSync("python3", ["-I", tool, mpq, name, out], { stdio: "ignore", timeout: 60000 });
      if (fs.existsSync(out) && fs.statSync(out).size > 0) return true;
    } catch { /* not in this one */ }
  }
  return false;
}

/** A DC6's first frame as rows of palette indexes, the top row first; 0 where nothing is drawn. */
export function dc6Frame(b: Buffer): { width: number; height: number; pixels: Buffer } | null {
  if (b.length < 24 + 4 || b.readUInt32LE(0) !== 6) return null;
  const at = b.readUInt32LE(24);
  if (at + 32 > b.length) return null;
  const width = b.readUInt32LE(at + 4), height = b.readUInt32LE(at + 8), length = b.readUInt32LE(at + 28);
  if (!width || !height || width > 512 || height > 512 || at + 32 + length > b.length) return null;
  const pixels = Buffer.alloc(width * height);
  // (its lines come the bottom one first: a byte of 0x80 ends a line, one with its top bit set
  // skips so many see-through pixels, any other says how many pixels follow)
  let x = 0, y = height - 1;
  for (let i = at + 32, end = at + 32 + length; i < end && y >= 0;) {
    const c = b[i++];
    if (c === 0x80) { x = 0; y--; }
    else if (c & 0x80) x += c & 0x7f;
    else {
      for (let k = 0; k < c && i < end; k++, i++, x++) if (x < width) pixels[y * width + x] = b[i];
    }
  }
  return { width, height, pixels };
}

let palette: Buffer | null = null;
/** The game's colours (data\global\palette\ACT1\pal.dat: blue, green, red), as red, green, blue. */
function gamePalette(root: string): Buffer | null {
  if (palette) return palette;
  const f = path.join(cacheDir(root), "pal.dat");
  fs.mkdirSync(cacheDir(root), { recursive: true });
  if (!fs.existsSync(f) && !fromArchives(root, "data\\global\\palette\\ACT1\\pal.dat", f)) return null;
  const raw = fs.readFileSync(f);
  if (raw.length < 768) return null;
  const rgb = Buffer.alloc(768);
  for (let i = 0; i < 256; i++) { rgb[3 * i] = raw[3 * i + 2]; rgb[3 * i + 1] = raw[3 * i + 1]; rgb[3 * i + 2] = raw[3 * i]; }
  return (palette = rgb);
}

const missing = new Set<string>();
/** An item's inventory picture by its name in the game's tables (invsbk): the PNG's file, or null. */
export function itemSprite(name: string, root: string = REPO_ROOT): string | null {
  if (!/^[a-z0-9_]{1,31}$/.test(name) || missing.has(name)) return null;
  const out = path.join(cacheDir(root), `${name}.png`);
  if (fs.existsSync(out)) return out;
  const rgb = gamePalette(root);
  if (!rgb) return null;
  const dc6 = path.join(cacheDir(root), `${name}.dc6`);
  const frame = fromArchives(root, `data\\global\\items\\${name}.dc6`, dc6) ? dc6Frame(fs.readFileSync(dc6)) : null;
  fs.rmSync(dc6, { force: true });
  if (!frame) { missing.add(name); return null; }
  fs.writeFileSync(out, pngClear({ width: frame.width, height: frame.height, rgb, pixels: frame.pixels }));
  return out;
}
