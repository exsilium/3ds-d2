// A session's pictures: the PNGs of the game's picture a bot's run leaves in `shots/` beside its
// logs (a clip is an animated PNG among them), each named by a line of kind "shot" in the run's
// events.jsonl. Here: what such a line becomes for the page, and which file a request may have.
import fs from "node:fs";
import path from "node:path";

/** A picture as the page is given it. */
export interface Shot {
  t: number;                 // seconds on the game's clock, as the windows' and the events'
  why: string;               // "area 131", "death", "boss", "boss killed", "stood still", "every 30 s"
  file: string;              // its name in shots/, without the folder
  clip: boolean;             // an animated PNG of several frames
  frames: number | null;     // a clip's
  width: number | null;
  height: number | null;
  url: string;
}

// The only names served: a PNG directly in shots/. No separator can be in one, so no name leads
// out of the folder.
export const MEDIA_NAME = /^[A-Za-z0-9._-]+\.png$/;

/** A PNG's size from its first bytes (a clip's line does not say it). */
export function pngSize(file: string): { width: number; height: number } | null {
  let fd: number;
  try { fd = fs.openSync(file, "r"); } catch { return null; }
  try {
    const b = Buffer.alloc(24);
    if (fs.readSync(fd, b, 0, 24, 0) < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString("latin1", 12, 16) !== "IHDR") return null;
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/** The file of that name in the first of the folders that has it; null for a name that is not served. */
export function mediaFile(dirs: string[], name: string): string | null {
  if (!MEDIA_NAME.test(name)) return null;
  for (const d of dirs) {
    const f = path.join(d, name);
    // (A link is not followed: what is served is a file that is in the folder itself.)
    try { if (fs.lstatSync(f).isFile()) return f; } catch { /* not in this one */ }
  }
  return null;
}

const whole = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

/**
 * A "shot" event as a picture: `data` is what its line carried beyond t, kind and text. Null if
 * the line names no file that could be served. `dirs` are where the file may be, for a clip's size.
 */
export function shotOf(t: number, why: string, data: Record<string, unknown> | null, urlOf: (name: string) => string, dirs: string[]): Shot | null {
  const named = typeof data?.file === "string" ? data.file : "";
  const name = named.startsWith("shots/") ? named.slice(6) : named;
  if (!MEDIA_NAME.test(name)) return null;
  const clip = data?.clip === true;
  let width = whole(data?.width), height = whole(data?.height);
  if (width == null || height == null) {
    const f = mediaFile(dirs, name), size = f ? pngSize(f) : null;
    width = size?.width ?? null;
    height = size?.height ?? null;
  }
  return { t, why, file: name, clip, frames: clip ? whole(data?.frames) : null, width, height, url: urlOf(name) };
}

/** A "shot" line of an events.jsonl still being written, before it is given its address. */
export interface RawShot { t: number; why: string; data: Record<string, unknown> }

/** The shots named in an events.jsonl, in the file's order. Only their lines are parsed: the record's are many. */
export function readShots(text: string): RawShot[] {
  const out: RawShot[] = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("{") || !line.includes('"shot"')) continue;
    let o: Record<string, unknown>;
    try { o = JSON.parse(line); } catch { continue; }   // (the last line may be half written)
    if (!o || o.kind !== "shot" || typeof o.t !== "number") continue;
    const { t, kind: _kind, text: why, ...data } = o;
    out.push({ t: t / 1000, why: typeof why === "string" ? why : "", data });
  }
  return out;
}
