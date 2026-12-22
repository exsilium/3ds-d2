// What each area and each kind of monster had the game read (issue #190): from a bot's session in
// the lane, the game's own record of its thread's reads by name (reads.txt: M4_FRAME_READS) put
// beside the bot's record of where it was and what it first saw then (events.jsonl). The reads the
// frame waits for are the ones a read-ahead has to make before they are needed.
//
//   node src/reads.ts <session folder>... [--out build/lab/reads/<name>.json] [--area <no>]
//
// A file counts for the area the bot was in at the file's first read in the session, and for a
// kind of monster when it is a monster's sprite first read within a few seconds of that kind's
// first sight. Several sessions are added together (a file is an area's if any session has it so).
import fs from "node:fs";
import path from "node:path";

const AFTER_MS = 6000, BEFORE_MS = 2000;   // around a kind's first sight: its sprites come as it is drawn
const args = process.argv.slice(2);
const flag = (name: string): string => {
  const i = args.indexOf("--" + name);
  return i >= 0 && args[i + 1] ? args.splice(i, 2)[1] : "";
};
const outFile = flag("out"), onlyArea = flag("area");
if (!args.length) {
  console.error("usage: node src/reads.ts <session folder>... [--out file.json] [--area <no>]");
  process.exit(2);
}

interface FileUse { bytes: number; reads: number }
interface Kind { classid: number; name: string; token: string; files: Record<string, FileUse> }
interface Area { area: number; seconds: number; files: Record<string, FileUse>; kinds: Record<string, Kind> }
const areas = new Map<number, Area>();
const areaOf = (no: number): Area => {
  let a = areas.get(no);
  if (!a) areas.set(no, (a = { area: no, seconds: 0, files: {}, kinds: {} }));
  return a;
};
const classOf = (name: string): string => {
  const n = name.toLowerCase();
  if (n.endsWith(".ds1")) return "presets";
  if (n.includes("\\tiles\\") || n.endsWith(".dt1")) return "tiles";
  for (const c of ["monsters", "objects", "chars", "missiles", "items", "overlays"]) if (n.includes(`\\${c}\\`)) return c;
  if (n.endsWith(".wav")) return "sound";
  return n.includes("\\ui\\") ? "ui" : "other";
};
/** A monster's sprite's token: DATA\GLOBAL\MONSTERS\<XX>\... */
const tokenOf = (name: string): string => /\\monsters\\([^\\]+)\\/i.exec(name)?.[1].toUpperCase() ?? "";

let sessions = 0;
for (const dir of args) {
  const readsFile = path.join(dir, "reads.txt"), eventsFile = path.join(dir, "events.jsonl");
  if (!fs.existsSync(readsFile) || !fs.existsSync(eventsFile)) {
    console.error(`${dir}: no reads.txt or events.jsonl (a lane session made with M4_FRAME_READS has both)`);
    continue;
  }
  sessions++;
  // where the bot was, second by second, and what it first saw
  const at: { t: number; area: number }[] = [];
  const sights: { t: number; area: number; classid: number; name: string; token: string }[] = [];
  for (const line of fs.readFileSync(eventsFile, "utf8").split("\n")) {
    if (!line.startsWith("{")) continue;
    let o: Record<string, unknown>;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.kind !== "bot" || typeof o.t !== "number" || typeof o.area !== "number") continue;
    if (at.length && at[at.length - 1].area === o.area) areaOf(o.area).seconds += Math.max(0, Math.min(5, (o.t - at[at.length - 1].t) / 1000));
    at.push({ t: o.t, area: o.area });
    if (Array.isArray(o.kinds)) for (const k of o.kinds as [number, string, string?][]) sights.push({ t: o.t, area: o.area, classid: k[0], name: k[1], token: k[2] ?? "" });
  }
  if (!at.length) continue;
  const areaAt = (t: number): number => {
    let lo = 0, hi = at.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (at[mid].t <= t) lo = mid; else hi = mid - 1;
    }
    return at[lo].area;
  };
  // the reads: a file's first in the session says whose it is; all of its reads are counted to it
  const first = new Map<string, { t: number; area: number }>();
  const use = new Map<string, FileUse>();
  for (const line of fs.readFileSync(readsFile, "utf8").split("\n")) {
    const m = /^(\d+) (\d+) (.+)$/.exec(line);
    if (!m) continue;
    const t = Number(m[1]), bytes = Number(m[2]), name = m[3];
    if (t < at[0].t) continue;   // before the bot was in the game: the game's own start
    if (!first.has(name)) first.set(name, { t, area: areaAt(t) });
    const u = use.get(name) ?? { bytes: 0, reads: 0 };
    u.bytes += bytes;
    u.reads++;
    use.set(name, u);
  }
  for (const [name, f] of first) {
    const a = areaOf(f.area), u = use.get(name)!;
    const had = a.files[name];
    a.files[name] = had ? { bytes: Math.max(had.bytes, u.bytes), reads: Math.max(had.reads, u.reads) } : u;
  }
  // a kind's files: the monsters' sprites first read around its first sight, of one token
  for (const s of sights) {
    if (s.token) {
      // The bot's record has the kind's token from the game's own table: its files are the
      // monsters' sprites of that folder first read in the area it was first seen in.
      const mine = [...first.entries()].filter(([name, f]) => classOf(name) === "monsters" && tokenOf(name) === s.token && f.area === s.area);
      const a = areaOf(s.area);
      const k: Kind = a.kinds[s.classid] ?? { classid: s.classid, name: s.name, token: s.token, files: {} };
      for (const [name] of mine) k.files[name] = use.get(name)!;
      a.kinds[s.classid] = k;
      continue;
    }
    const near = [...first.entries()].filter(([name, f]) => classOf(name) === "monsters" && f.t >= s.t - BEFORE_MS && f.t <= s.t + AFTER_MS);
    if (!near.length) continue;
    // (several kinds may come at once: the token most read then, among those no kind seen earlier has taken)
    const byToken = new Map<string, number>();
    for (const [name] of near) byToken.set(tokenOf(name), (byToken.get(tokenOf(name)) ?? 0) + 1);
    const a = areaOf(s.area);
    const takenTokens = new Set(Object.values(a.kinds).map((k) => k.token));
    const token = [...byToken.entries()].filter(([tk]) => tk && !takenTokens.has(tk)).sort((x, y) => y[1] - x[1])[0]?.[0];
    if (!token) continue;
    const k: Kind = a.kinds[s.classid] ?? { classid: s.classid, name: s.name, token, files: {} };
    for (const [name] of near) if (tokenOf(name) === token) k.files[name] = use.get(name)!;
    a.kinds[s.classid] = k;
  }
}
if (!sessions) process.exit(1);

const kib = (n: number) => `${(n / 1024).toFixed(0)} KiB`;
const list = [...areas.values()].filter((a) => !onlyArea || a.area === Number(onlyArea)).sort((a, b) => a.area - b.area);
for (const a of list) {
  const files = Object.entries(a.files);
  if (!files.length) continue;
  const by = new Map<string, { n: number; bytes: number }>();
  for (const [name, u] of files) {
    const c = classOf(name), x = by.get(c) ?? { n: 0, bytes: 0 };
    x.n++;
    x.bytes += u.bytes;
    by.set(c, x);
  }
  console.log(`area ${a.area} (${Math.round(a.seconds)} s there): ${files.length} files first read, ${kib(files.reduce((n, [, u]) => n + u.bytes, 0))}: ${[...by.entries()].sort((x, y) => y[1].bytes - x[1].bytes).map(([c, x]) => `${c} ${x.n} (${kib(x.bytes)})`).join(", ")}`);
  for (const k of Object.values(a.kinds)) {
    const fs2 = Object.values(k.files);
    console.log(`  monster ${k.classid} ${k.name || "?"}: token ${k.token}, ${fs2.length} files, ${kib(fs2.reduce((n, u) => n + u.bytes, 0))}`);
  }
}
if (outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ sessions, areas: list }, null, 1) + "\n");
  console.log(`written: ${outFile}`);
}
