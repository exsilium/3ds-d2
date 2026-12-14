// Logs into the database:
//   node src/dash/ingest.ts <log file or directory> [--label X] [--source console|azahar|lane] [--events file] [--db file]
// A directory gives every game.log under it. One line is printed for each session.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { openDb, insertSession, parseArgs } from "./db.ts";
import { parseLog, parseEventLines } from "./parse.ts";
import type { Source } from "./parse.ts";
import { summarize } from "./metrics.ts";
import type { Summary } from "./metrics.ts";

export interface Ingested {
  file: string;
  id: number | null;
  label: string;
  /** "new", "again" (the same file path, changed since), or "same" (this content is in already). */
  status: "new" | "again" | "same" | "empty";
  summary: Summary | null;
  events: number;
}

const SOURCES = ["console", "azahar", "lane", "unknown"];

// A Sentry report's folder is named by the report (5d202e8b): that name is the label. A lane's
// err.txt sits in a folder named for the role (bot), under the run's: both make the label.
function defaultLabel(file: string): string {
  const dir = path.dirname(file);
  const base = path.basename(file);
  if (base === "game.log") return path.basename(dir) || base;
  return `${path.basename(path.dirname(dir))}/${path.basename(dir)}`;
}

// A bot's annotations, where there are any: `events.jsonl`, or `<log>.events.jsonl`, next to the log.
function eventsFileFor(file: string): string | null {
  for (const f of [path.join(path.dirname(file), "events.jsonl"), file + ".events.jsonl", file.replace(/\.[^.]+$/, "") + ".events.jsonl"])
    if (fs.existsSync(f)) return f;
  return null;
}

export function ingestFile(db: DatabaseSync, fileArg: string, opts: { label?: string; source?: string; events?: string } = {}): Ingested {
  const file = path.resolve(fileArg);
  const bytes = fs.readFileSync(file);
  const eventsFile = opts.events ? path.resolve(opts.events) : eventsFileFor(file);
  const eventBytes = eventsFile ? fs.readFileSync(eventsFile) : null;
  const h = crypto.createHash("sha256").update(bytes);
  if (eventBytes) h.update("\0events\0").update(eventBytes);
  const hash = h.digest("hex");
  const label = opts.label ?? defaultLabel(file);

  const same = db.prepare("SELECT id, label FROM sessions WHERE file_hash = ?").get(hash) as { id: number; label: string } | undefined;
  if (same) return { file, id: same.id, label: same.label, status: "same", summary: null, events: 0 };

  // (A log is not always clean text: a cut-off write leaves bytes that are no character.)
  const parsed = parseLog(bytes.toString("utf8"), path.basename(file));
  if (opts.source) {
    if (!SOURCES.includes(opts.source)) throw new Error(`--source is one of ${SOURCES.join(", ")}`);
    parsed.source = opts.source as Source;
  }
  if (eventBytes) {
    parsed.events.push(...parseEventLines(eventBytes.toString("utf8")));
    parsed.events.sort((a, b) => a.t - b.t);
  }
  if (!parsed.windows.length && !parsed.build_id) return { file, id: null, label, status: "empty", summary: null, events: 0 };

  const again = !!db.prepare("SELECT 1 FROM sessions WHERE file_path = ?").get(file);
  const id = insertSession(db, parsed, { path: file, size: bytes.length, hash }, label);
  const kept = db.prepare("SELECT label FROM sessions WHERE id = ?").get(id) as { label: string };
  return { file, id, label: kept.label, status: again ? "again" : "new", summary: summarize(parsed.windows), events: parsed.events.length };
}

/** Every game.log under a directory, or the file itself. */
export function logsUnder(p: string): string[] {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return [p];
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 6 && e.name !== "node_modules" && !e.name.startsWith(".")) walk(f, depth + 1); }
      else if (e.name === "game.log") out.push(f);
    }
  };
  walk(p, 0);
  return out.sort();
}

export function ingestPath(db: DatabaseSync, p: string, opts: { label?: string; source?: string; events?: string } = {}): Ingested[] {
  const files = logsUnder(path.resolve(p));
  // A label names one session: given with a directory of several, it would name them all alike.
  const one = files.length === 1;
  return files.map((f) => ingestFile(db, f, one ? opts : { source: opts.source }));
}

export function describe(r: Ingested): string {
  const n = (v: number | null, d = 0) => (v == null ? "-" : v.toLocaleString("en-US", { maximumFractionDigits: d }));
  if (r.status === "same") return `#${r.id} ${r.label}: in already (the same content), nothing done — ${r.file}`;
  if (r.status === "empty") return `- ${r.label}: no session line and no statistics, nothing ingested — ${r.file}`;
  const s = r.summary!;
  return `#${r.id} ${r.label}${r.status === "again" ? " (replaced)" : ""}: ${s.windows} windows (${s.blocks} blocks), ${n(s.play_s / 60, 1)} min; ` +
    `frames/10 s median ${n(s.frames_median, 1)} p10 ${n(s.frames_p10, 1)}; within 50 ms ${n(s.share50, 1)}%; over 250 ms ${n(s.over250_total)}; ` +
    `pool free median ${n(s.pool_free_median)} KiB; ${r.events} events`;
}

if (import.meta.main) {
  const { opts, rest } = parseArgs(process.argv.slice(2));
  if (!rest.length) {
    console.error("usage: node src/dash/ingest.ts <log file or directory>... [--label X] [--source console|azahar|lane] [--events file] [--db file]");
    process.exit(2);
  }
  const db = openDb(opts.db);
  let failed = 0;
  for (const p of rest) {
    try {
      const got = ingestPath(db, p, opts);
      if (!got.length) console.log(`${p}: no game.log under it`);
      for (const r of got) console.log(describe(r));
    } catch (e) {
      failed++;
      console.error(`${p}: ${(e as Error).message}`);
    }
  }
  db.close();
  process.exit(failed ? 1 : 0);
}
