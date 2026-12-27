// The experiments: bot sessions asked for from the page. They wait in a queue kept in the database
// and run one at a time (a session needs the lane's container or the emulator, and a machine has
// one of each): the server starts tools/lab/scripts/session.sh for the first in the queue, and when
// that ends takes its game.log and the bot's record into the sessions.
//
// The runner can be another executable taking the same arguments (startServer's `sessionCmd`, or
// LAB_SESSION_CMD): test/fake-session.mjs is one, so all of this works without the game.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import { REPO_ROOT, editSession, getSession, getWindows } from "./db.ts";
import { METRICS, PLAY_NOISE_PCT, judge, played, stats } from "./metrics.ts";
import type { Verdict } from "./metrics.ts";
import { ingestFile } from "./ingest.ts";
import { mediaFile, readShots, shotOf } from "./shots.ts";
import type { RawShot, Shot } from "./shots.ts";
import { Refused } from "./refused.ts";
import { CHARACTER, listCharacters, ownProfilesDir } from "./solo.ts";

const PROFILES = path.resolve(import.meta.dirname, "../../profiles");
const SESSION_SH = path.resolve(import.meta.dirname, "../../scripts/session.sh");
const PACKAGE_SH = path.resolve(import.meta.dirname, "../../scripts/package-at.sh");

/**
 * A machine's baseline (#210): the same few minutes on every machine, so that its figures say what
 * the machine is and not what was played. One package (a commit's, built on each machine), the
 * paladin of the DuringCh5Mid save, the Baal script with the game at its own speed, in Azahar.
 */
export const BASELINE = { target: "azahar", profile: "hammerdin-baal-free", mode: "free", seconds: 300, runs: 1 };
/** What of a machine a baseline was measured on: when one of these is another, it is measured again. */
export function machineMark(spec: Record<string, any>): string {
  return [spec?.azahar?.version, spec?.cpu?.model, spec?.os?.version, (spec?.gpus ?? []).join("+") || spec?.gpu].map((x) => String(x ?? "?")).join(" | ");
}
/** A run of a followed branch's commit against the commit before it on the same machine: the frames per 10 s. */
export interface PlayedSince { experiment: number; commit: string | null; was: number | null; now: number | null; verdict: Verdict }

export const TARGETS = ["lane", "azahar", "console"];
/** A console's address as a command's word: a name or a number of the network's, never an option. */
export const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
export const PORT = [1, 65535], BOT_PORT = 4777;
export const MODES = ["held", "free"];
export const SECONDS = [30, 14400], RUNS = [1, 50];

export { Refused };

export interface Experiment {
  id: number; created: number; label: string; target: string; profile: string; mode: string;
  seconds: number; runs: number; entry: string | null; cia: string | null;
  host: string | null; port: number | null;   // console: where its bot port is
  character: string | null; fresh: number | null;   // a character of the lab's own (build/lab/chars), and whether it begins anew
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  started: number | null; ended: number | null; exit_status: number | null; out_dir: string | null;
  session_id: number | null; error: string | null;
  agent: string | null;          // the machine it is for (null: the server's own, as before there were agents)
  agent_spec: string | null;     // JSON: that machine as it was when the run began
  commit_asked: string | null;   // the commit the machine is to run (null: its checkout as it stands)
  ran_commit: string | null; ran_dirty: number | null;
  purpose: string | null;        // "baseline", "commit:<branch>" (queued by the lab itself), or null
}

/** A machine that runs experiments for the lab (#195): the server's own, or one that registered. */
export interface Agent {
  name: string; local: boolean; protocol: number;
  spec: Record<string, unknown>; can: { targets?: string[]; why_not?: Record<string, string> };
  baseline: Record<string, unknown> | null;
  /** The baseline was measured on what this machine no longer is (another Azahar, another system). */
  baseline_stale: boolean;
  registered: number; last_seen: number;
  running: number | null;        // the experiment it runs now
  online: boolean;               // heard from in the last minute (the server's own: always)
}
export const COMMIT = /^[0-9a-f]{7,40}$/;
export const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

export interface Profile {
  name: string;
  about: string;
  mode: "held" | "free" | null;   // the way of holding the game it is made for
  otherwise: string;              // what happens in the other way, said plainly
  like: string | null;            // the profile it is a variant of
  class: string | null;
  entry: string | null;
  config: Record<string, unknown>;
  append: string[];
  solo: { build: string; prefix: string; name: string } | null;   // kolbot-SoloPlay's: the final build, the mode's prefix, the character's name
  own: boolean;                    // made in the page (build/lab/profiles), not the repository's
}

/** The profiles of tools/lab/profiles. One that is not JSON is left out: it could not be run. */
export function listProfiles(dir: string = PROFILES, own: string | null = ownProfilesDir()): Profile[] {
  const files: [string, string, boolean][] = [];
  const seen = new Set<string>();
  for (const [d, mine] of [[dir, false], [own, true]] as [string | null, boolean][]) {
    if (!d) continue;
    let names: string[] = [];
    try { names = fs.readdirSync(d).filter((f) => f.endsWith(".json")).sort(); } catch { /* no profiles */ }
    for (const f of names) if (!seen.has(f)) { seen.add(f); files.push([d, f, mine]); }   // (the repository's own before one of the same name)
  }
  const out: Profile[] = [];
  for (const [d, f, mine] of files) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(d, f), "utf8"));
      if (!p || typeof p !== "object" || Array.isArray(p)) continue;
      out.push({
        // (what the profile is made for, what goes wrong the other way, and the profile it is a variant of)
        mode: p.mode === "held" || p.mode === "free" ? p.mode : null,
        otherwise: typeof p.otherwise === "string" ? p.otherwise : "",
        like: typeof p.like === "string" ? p.like : null,
        name: f.replace(/\.json$/, ""), about: typeof p.about === "string" ? p.about : "",
        class: typeof p.class === "string" ? p.class : null, entry: typeof p.entry === "string" ? p.entry : null,
        config: p.config && typeof p.config === "object" ? p.config : {},
        append: Array.isArray(p.append) ? p.append.filter((l: unknown) => typeof l === "string") : [],
        solo: p.solo && typeof p.solo === "object" ? { build: String(p.solo.build ?? ""), prefix: String(p.solo.prefix ?? "SCNL"), name: String(p.solo.name ?? "") } : null,
        own: mine,
      });
    } catch {
      // not JSON
    }
  }
  return out;
}

// ---- the bot's record, read for the page ----

/** The bot's last line, as the page shows it. */
export interface BotState {
  t: number;                       // seconds on the game's clock
  area: number | null; x: number | null; y: number | null;
  hp: number | null; hpmax: number | null; mp: number | null; mpmax: number | null;
  near: number | null; champions: number | null; kills: number | null; dead: boolean;
}

export interface BotRecord {
  lines: number;                   // of the bot's, before the thinning
  latest: BotState | null;
  run: number | null;              // the run in hand, from the "run" lines
  deaths: number;
  /** The record as columns, thinned: life and mana as % of their most. */
  series: { t: number[]; area: (number | null)[]; hp: (number | null)[]; mp: (number | null)[]; near: (number | null)[]; kills: (number | null)[] };
  /** Each change of area, none thinned out. */
  areas: { t: number; area: number }[];
}

const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const share = (v: number | null, max: number | null): number | null => (v == null || !max ? null : Math.round((1000 * v) / max) / 10);

/**
 * An events.jsonl read into what the page draws. `points` is the most a series keeps: a stretch
 * thinned to one point keeps its least life and mana and its most monsters (a low is what a reader
 * looks for), and its last area and kills.
 */
export function readRecord(text: string, points = 600): BotRecord {
  const rows: BotState[] = [];
  const areas: { t: number; area: number }[] = [];
  let run: number | null = null, deaths = 0;
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    let o: Record<string, unknown>;
    try { o = JSON.parse(line); } catch { continue; }   // (the last line may be half written)
    if (!o || typeof o.t !== "number") continue;
    if (o.kind === "run") { if (typeof o.run === "number") run = o.run; continue; }
    if (o.kind !== "bot" || typeof o.hp !== "number") continue;
    const r: BotState = {
      t: o.t / 1000, area: numOrNull(o.area), x: numOrNull(o.x), y: numOrNull(o.y), hp: numOrNull(o.hp), hpmax: numOrNull(o.hpmax),
      mp: numOrNull(o.mp), mpmax: numOrNull(o.mpmax), near: numOrNull(o.near), champions: numOrNull(o.champions),
      kills: numOrNull(o.kills), dead: o.dead === true,
    };
    if (o.died === true) deaths++;
    if (r.area != null && (!areas.length || areas[areas.length - 1].area !== r.area)) areas.push({ t: r.t, area: r.area });
    rows.push(r);
  }
  const series: BotRecord["series"] = { t: [], area: [], hp: [], mp: [], near: [], kills: [] };
  const step = Math.max(1, Math.ceil(rows.length / points));
  const least = (a: number | null, b: number | null) => (a == null ? b : b == null ? a : Math.min(a, b));
  const most = (a: number | null, b: number | null) => (a == null ? b : b == null ? a : Math.max(a, b));
  for (let i = 0; i < rows.length; i += step) {
    const part = rows.slice(i, i + step), last = part[part.length - 1];
    series.t.push(last.t);
    series.area.push(last.area);
    series.kills.push(last.kills);
    series.hp.push(part.reduce<number | null>((v, r) => least(v, share(r.hp, r.hpmax)), null));
    series.mp.push(part.reduce<number | null>((v, r) => least(v, share(r.mp, r.mpmax)), null));
    series.near.push(part.reduce<number | null>((v, r) => most(v, r.near), null));
  }
  return { lines: rows.length, latest: rows.length ? rows[rows.length - 1] : null, run, deaths, series, areas };
}

/** A file's last `n` lines. Only its last half MiB is read: a log of an hour is not read whole every two seconds. */
export function tailLines(file: string, n: number): string[] {
  let fd: number;
  try { fd = fs.openSync(file, "r"); } catch { return []; }
  try {
    const size = fs.fstatSync(fd).size, want = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(want);
    fs.readSync(fd, buf, 0, want, size - want);
    const lines = buf.toString("utf8").split("\n");
    if (want < size) lines.shift();                       // cut in its middle
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    return lines.slice(-n).map((l) => (l.length > 2000 ? l.slice(0, 1999) + "…" : l));
  } finally {
    fs.closeSync(fd);
  }
}

// ---- the line to the game, as the lab's log says it ----

/** How far the game is and what crosses the line: from lab.log's "a round trip" line and its last "the line" one. */
export interface Link {
  far: boolean; roundTripMs: number | null; carryMs: number | null;   // the smallest asking, and 64 KiB read at once
  upKBs: number | null; downKBs: number | null; most: string;         // of the last half minute; what brought most down
}

export function linkOf(file: string): Link | null {
  let head = "";
  try {
    const fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(8192);
    head = buf.toString("utf8", 0, fs.readSync(fd, buf, 0, buf.length, 0));
    fs.closeSync(fd);
  } catch { return null; }
  const trip = /a round trip to the game: ([\d.]+) ms(?:, 64 KiB in ([\d.]+) ms)?(: far away)?/.exec(head);
  if (!trip) return null;
  const out: Link = { far: !!trip[3], roundTripMs: Number(trip[1]), carryMs: trip[2] ? Number(trip[2]) : null, upKBs: null, downKBs: null, most: "" };
  const lines = tailLines(file, 80);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /the line: (\d+) KiB up, (\d+) KiB down(?: in (\d+) s)? \(([^)]*)\)/.exec(lines[i]);
    if (!m) continue;
    const secs = m[3] ? Number(m[3]) : 30;
    out.upKBs = Math.round((10 * Number(m[1])) / secs) / 10;
    out.downKBs = Math.round((10 * Number(m[2])) / secs) / 10;
    out.most = m[4];
    break;
  }
  return out;
}

// ---- what is asked for ----

interface Asked { label: string; target: string; profile: string; mode: string; seconds: number; runs: number; entry: string | null; cia: string | null; host: string | null; port: number | null; character: string | null; fresh: boolean }

function whole(b: Record<string, unknown>, key: string, [lo, hi]: number[], otherwise: number): number {
  const v = b[key];
  if (v === undefined || v === null) return otherwise;
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw new Refused(400, `${key}: a whole number from ${lo} to ${hi}`);
  return v;
}

/** Every field of a request to queue an experiment, checked; what was left out is filled in. */
export function checkAsked(b: Record<string, unknown>, profiles: Profile[]): Asked {
  if (typeof b.target !== "string" || !TARGETS.includes(b.target)) throw new Refused(400, `target: one of ${TARGETS.join(", ")}`);
  const target = b.target;
  if (typeof b.profile !== "string" || !b.profile) throw new Refused(400, "profile: the name of one of tools/lab/profiles");
  const profile = b.profile;
  if (!profiles.some((p) => p.name === profile)) throw new Refused(400, `profile: there is no ${profile.slice(0, 80)} (there ${profiles.length === 1 ? "is" : "are"}: ${profiles.map((p) => p.name).join(", ") || "none"})`);
  // The lane's clock is virtual and a held game runs the same each time; the emulator's is real,
  // and a game held there is a slow one (docs/bot-lab.md): each has its own way unless one is asked for.
  // A console is on the real clock as the emulator is, and further away.
  let mode = target === "lane" ? "held" : "free";
  if (b.mode !== undefined && b.mode !== null && b.mode !== "") {
    if (typeof b.mode !== "string" || !MODES.includes(b.mode)) throw new Refused(400, `mode: one of ${MODES.join(", ")}`);
    mode = b.mode;
  }
  const seconds = whole(b, "seconds", SECONDS, 600), runs = whole(b, "runs", RUNS, 1);
  // These two end up as words of a command line: a name of a script, and a file that is there.
  let entry: string | null = null;
  if (b.entry !== undefined && b.entry !== null && b.entry !== "") {
    if (typeof b.entry !== "string" || !/^[A-Za-z0-9_][\w.-]{0,79}$/.test(b.entry)) throw new Refused(400, "entry: a script's file name (default.dbj), no folders");
    entry = b.entry;
  }
  let cia: string | null = null;
  if (b.cia !== undefined && b.cia !== null && b.cia !== "") {
    if (target !== "azahar") throw new Refused(400, "cia: only azahar runs a CIA");
    if (typeof b.cia !== "string" || !path.isAbsolute(b.cia) || !/\.cia$/i.test(b.cia)) throw new Refused(400, "cia: the absolute path of a .cia file");
    if (!fs.existsSync(b.cia) || !fs.statSync(b.cia).isFile()) throw new Refused(400, `cia: no such file: ${b.cia.slice(0, 300)}`);
    cia = b.cia;
  }
  // A console: the address its OPTIONS page shows beside "test: bot port", and the port (4777 there).
  let host: string | null = null, port: number | null = null;
  if (target === "console") {
    if (typeof b.host !== "string" || !HOST.test(b.host.trim())) throw new Refused(400, "host: the console's address (192.168.1.20, or a name), as its options page shows it beside the bot port");
    host = b.host.trim();
    port = whole(b, "port", PORT, BOT_PORT);
  } else if ((b.host !== undefined && b.host !== null && b.host !== "") || (b.port !== undefined && b.port !== null)) {
    throw new Refused(400, "host, port: only a console is at an address");
  }
  let label = `${profile} · ${target === "console" ? `console ${host}` : target} ${mode} · ${Math.round(seconds / 60)} min${runs > 1 ? ` · ${runs} runs` : ""}`;
  if (b.label !== undefined && b.label !== null) {
    if (typeof b.label !== "string") throw new Refused(400, "label: text");
    if (b.label.length > 200) throw new Refused(400, "label: 200 characters at most");
    if (b.label.trim()) label = b.label.trim();
  }
  // A character of the lab's own: its save kept from run to run (session.sh --character). The lane's so far.
  let character: string | null = null;
  const fresh = b.fresh === true;
  if (b.character !== undefined && b.character !== null && b.character !== "") {
    if (typeof b.character !== "string" || !CHARACTER.test(b.character)) throw new Refused(400, "character: a name of letters, digits, - and _, beginning with a letter");
    if (target !== "lane") throw new Refused(400, "character: a character of the lab's own is played in the lane so far");
    character = b.character;
  } else if (fresh) throw new Refused(400, "fresh: of which character?");
  return { label, target, profile, mode, seconds, runs, entry, cia, host, port, character, fresh };
}

// ---- the queue and its one runner ----

export interface ExperimentsOpts {
  /** The runner, in place of tools/lab/scripts/session.sh: an executable (or a Node script) taking its arguments. */
  cmd?: string;
  /** The builder of a named commit's package for the server's own machine, in place of scripts/package-at.sh. */
  packageCmd?: string;
  /** Where build/lab/experiments and build/lab/run are: the repository, or a test's folder. */
  root?: string;
  /** The server's own machine as an agent: its name (the host's, unless said). */
  localName?: string;
  /** What that machine is, in place of asking it (src/agent/spec.ts, a few seconds): a test's. */
  localSpec?: { spec: Record<string, unknown>; can: Record<string, unknown> };
}

/** What agents.ts works the experiments with. */
export interface Core {
  root: string;
  localName: string;
  now(): number;
  row(id: number): Experiment | undefined;
  set(id: number, fields: Partial<Experiment>): void;
  /** A run on another machine is over: its files are in the experiment's folder. */
  finishRemote(id: number, code: number | null, signal: string | null): void;
  /** The folder a new run of the experiment gets. */
  folder(e: Experiment): string;
}

export type Listed = Experiment & { session_there: boolean; since?: PlayedSince | null; progress?: { elapsed_s: number; latest: BotState | null; run: number | null; deaths: number } };

export interface Experiments {
  cmd: string;
  /**
   * Called once the server listens: a second server started by mistake on the same port ends
   * there, and must not have touched the first one's experiment.
   */
  begin(): void;
  profiles(): Profile[];
  list(): Listed[];
  create(body: Record<string, unknown>, purpose?: string | null): Listed;
  /** A machine's baseline asked for: the fixed sample run, queued for it with the commit's package. */
  baseline(agent: string, body: Record<string, unknown>): Listed;
  /** A followed branch is at this commit: played in Azahar on an agent, unless it was; one that still waits for a commit overtaken is dropped. */
  followPlay(branch: string, commit: string, agent: string | null, seconds: number): { id: number | null; why: string | null };
  /**
   * `shot` is the last picture of the bot's record that is not a clip (what the bot sees, while it
   * runs); `shots` the last few of any kind, the oldest first.
   */
  detail(id: number, tail: number): { experiment: Listed; log: string[]; record: BotRecord; link: Link | null; shot: Shot | null; shots: Shot[] };
  /** A picture of the experiment's by its name: the file, and whether the run still goes (its pictures still come). Null: none of that name. */
  media(id: number, name: string): { file: string; running: boolean } | null;
  cancel(id: number): { removed: boolean; experiment: Listed | null };
  remove(id: number): { removed: boolean };
  /** For the server's end: the one running is stopped and said to have failed. */
  stop(): Promise<void>;
  agents(): Agent[];
  /** The characters that are out with an experiment, queued or running: each with which, and on which machine. */
  out(): Map<string, { experiment: number; agent: string; status: string }>;
  core: Core;
}

export function startExperiments(db: DatabaseSync, opts: ExperimentsOpts = {}): Experiments {
  const cmd = opts.cmd || process.env.LAB_SESSION_CMD || SESSION_SH;
  const root = path.resolve(opts.root ?? REPO_ROOT);
  const now = () => Math.floor(Date.now() / 1000);
  const localName = (opts.localName ?? os.hostname().split(".")[0]).replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 63) || "local";
  const isLocal = (e: Experiment) => e.agent == null || e.agent === localName;
  let child: ChildProcess | null = null;
  let runningId = 0;
  let stopped = false;
  let ended: (() => void) | null = null;   // stop()'s wait for the child

  const row = (id: number) => db.prepare("SELECT * FROM experiments WHERE id = ?").get(id) as unknown as Experiment | undefined;
  const need = (id: number): Experiment => {
    const e = Number.isInteger(id) ? row(id) : undefined;
    if (!e) throw new Refused(404, `no experiment ${id}`);
    return e;
  };
  const set = (id: number, fields: Partial<Experiment>) => {
    const keys = Object.keys(fields) as (keyof Experiment)[];
    db.prepare(`UPDATE experiments SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => fields[k] ?? null), id);
  };

  // While a session runs the bot's record grows in the controller's own folder, named for the
  // session's; session.sh copies it beside the logs only at the end.
  const liveDir = (e: Experiment): string | null => {
    if (!e.out_dir) return null;
    const dir = path.join(root, "build/lab/run", `session-${path.basename(e.out_dir)}`);
    try {
      // (A record there from before this experiment began is another session's.)
      if (e.started && fs.statSync(path.join(dir, "events.jsonl")).mtimeMs >= e.started * 1000) return dir;
    } catch { /* not there yet */ }
    return null;
  };
  const recordFile = (e: Experiment): string | null => {
    if (!e.out_dir) return null;
    const kept = path.join(e.out_dir, "events.jsonl");
    if (fs.existsSync(kept)) return kept;
    const live = liveDir(e);
    return live && path.join(live, "events.jsonl");
  };
  // Where its pictures are: the controller's folder while it runs (the record is copied beside
  // the logs a moment before the pictures are), the copy beside the logs once it is over; the
  // controller's again for one that ended before anything was copied.
  const shotDirs = (e: Experiment): string[] => {
    if (!e.out_dir) return [];
    const kept = path.join(e.out_dir, "shots"), live = liveDir(e);
    const there = live ? [path.join(live, "shots")] : [];
    if (e.status === "running") return [...there, kept];
    return fs.existsSync(kept) ? [kept] : there;
  };
  // The list and the experiment's own page both ask every two seconds: a file that has not
  // changed is not read twice.
  let cached: { key: string; record: BotRecord; shots: RawShot[] } | null = null;
  const NONE: { record: BotRecord; shots: RawShot[] } = { record: readRecord(""), shots: [] };
  const read = (e: Experiment): { record: BotRecord; shots: RawShot[] } => {
    const f = recordFile(e);
    if (!f) return NONE;
    try {
      const st = fs.statSync(f), key = `${f}:${st.size}:${st.mtimeMs}`;
      if (cached?.key !== key) {
        const text = fs.readFileSync(f, "utf8");
        cached = { key, record: readRecord(text), shots: readShots(text) };
      }
      return cached;
    } catch {
      return NONE;
    }
  };
  const record = (e: Experiment): BotRecord => read(e).record;
  // The record's last pictures for the page: the last that is no clip, and the last few of any kind.
  const LAST = 8;
  const pictures = (e: Experiment): { shot: Shot | null; shots: Shot[] } => {
    const raw = read(e).shots, dirs = shotDirs(e);
    const made = (r: RawShot) => shotOf(r.t, r.why, r.data, (name) => `/api/experiments/${e.id}/media/${name}`, dirs);
    let shot: Shot | null = null;
    for (let i = raw.length - 1; i >= 0 && !shot; i--) if (raw[i].data.clip !== true) shot = made(raw[i]);
    return { shot, shots: raw.slice(-LAST).map(made).filter((s): s is Shot => s != null) };
  };

  const listed = (e: Experiment): Listed => {
    const out: Listed = { ...e, session_there: e.session_id != null && !!getSession(db, e.session_id) };
    if (e.purpose?.startsWith("commit:") && e.status === "done") out.since = playedSince(e);
    if (e.status === "running") {
      const r = record(e);
      out.progress = { elapsed_s: Math.max(0, now() - (e.started ?? now())), latest: r.latest, run: r.run, deaths: r.deaths };
    }
    return out;
  };

  // The frames per 10 s of a run's session: the median of its played windows, and how they spread.
  const framesOf = (sessionId: number | null) => {
    if (sessionId == null) return null;
    const f = stats(played(getWindows(db, sessionId)).map((w) => w.frames));
    return f.n ? f : null;
  };
  const FRAMES = METRICS.find((m) => m.key === "frames")!;
  // The run of the same branch's commit before this one, on the same machine: better and worse
  // are said within one machine only.
  const playedSince = (e: Experiment): PlayedSince | null => {
    const b = db.prepare("SELECT * FROM experiments WHERE purpose = ? AND agent IS ? AND status = 'done' AND id < ? ORDER BY id DESC LIMIT 1").get(e.purpose, e.agent, e.id) as unknown as Experiment | undefined;
    if (!b) return null;
    const was = framesOf(b.session_id)?.median ?? null, nowF = framesOf(e.session_id)?.median ?? null;
    return { experiment: b.id, commit: b.commit_asked, was, now: nowF, verdict: judge(FRAMES, was, nowF, PLAY_NOISE_PCT) };
  };
  // A baseline's run is over: its figures are the machine's, with what the machine was.
  const keepBaseline = (e: Experiment, sessionId: number): void => {
    const f = framesOf(sessionId);
    const name = e.agent ?? localName;
    if (!f) return;
    const spec = parse<Record<string, unknown>>(e.agent_spec ?? agentRow(name)?.spec, {});
    db.prepare("UPDATE agents SET baseline = ? WHERE name = ?").run(JSON.stringify({
      experiment: e.id, session: sessionId, commit: e.ran_commit ?? e.commit_asked, at: now(),
      frames_median: f.median, frames_p10: f.p10, frames_p90: f.p90, windows: f.n, seconds: e.seconds, profile: e.profile, of: machineMark(spec),
    }), name);
  };

  // The runner's last words, for the reason of a failure.
  const lastWords = (dir: string): string => {
    const l = tailLines(path.join(dir, "runner.log"), 3).map((x) => x.trim()).filter(Boolean);
    return l.length ? `: ${l[l.length - 1].slice(0, 300)}` : "";
  };

  /** The run is over: its logs into the sessions, and the row says how it went. */
  function finish(id: number, code: number | null, signal: string | null, spawnError?: string, remote = false): void {
    const e = row(id);
    if (!remote) {
      child = null;
      runningId = 0;
    }
    if (e && e.status === "running") {
      const dir = e.out_dir!;
      const fields: Partial<Experiment> = { ended: now(), exit_status: code };
      const how = spawnError ? `the runner did not start: ${spawnError}`
        : signal ? `the runner was ended by ${signal}` : code !== 0 ? `the runner ended with status ${code}${lastWords(dir)}` : null;
      if (stopped) {
        fields.status = "failed";
        fields.error = "the server stopped";
      } else {
        const gameLog = path.join(dir, "game.log");
        let problem = how;
        // (A run that ended badly is ingested all the same, if it left a log: a crash is what a
        // session is looked at for.)
        // (A console's log comes over the port: none of it came if the game was never reached, or
        // its build has no such request.)
        if (!fs.existsSync(gameLog) || !fs.statSync(gameLog).size) problem = `${how ? how + "; " : ""}no game.log in ${dir}${e.target === "console" ? " (the console's log comes over its bot port: was the port reached, and is its build one that sends it?)" : ""}`;
        else {
          try {
            const got = ingestFile(db, gameLog, { label: e.label, source: e.target });
            if (got.id == null) problem = `${how ? how + "; " : ""}game.log has no session line and no statistics`;
            else {
              fields.session_id = got.id;
              const s = getSession(db, got.id);
              if (s) editSession(db, got.id, { tags: [...s.tags, "bot", e.profile, e.mode] });
              db.prepare("UPDATE sessions SET agent = ? WHERE id = ?").run(e.agent ?? localName, got.id);
              if (e.purpose === "baseline" && !problem) keepBaseline(e, got.id);
            }
          } catch (err) {
            problem = `${how ? how + "; " : ""}game.log could not be ingested: ${(err as Error).message}`;
          }
        }
        fields.status = problem ? "failed" : "done";
        fields.error = problem;
      }
      set(id, fields);
    } else if (e && e.status === "cancelled") set(id, { exit_status: code });
    if (remote) return;
    if (ended) ended();
    pump();
  }

  // The folder is the experiment's number. Another database's experiment of the same number may
  // have been here: its files are left alone and this one goes beside them.
  const folder = (e: Experiment): string => {
    const base = path.join(root, "build/lab/experiments");
    let dir = path.join(base, String(e.id));
    for (let n = 2; fs.existsSync(dir) && fs.readdirSync(dir).length; n++) dir = path.join(base, `${e.id}-${n}`);
    return dir;
  };
  const agentRow = (name: string) => db.prepare("SELECT * FROM agents WHERE name = ?").get(name) as Record<string, unknown> | undefined;
  const parse = <T>(v: unknown, otherwise: T): T => { try { return typeof v === "string" ? JSON.parse(v) : otherwise; } catch { return otherwise; } };

  /** Starts the first in the queue, if nothing runs. */
  function pump(): void {
    if (child || stopped) return;
    // (Its own only: one for another machine waits for that machine to ask.)
    const e = db.prepare("SELECT * FROM experiments WHERE status = 'queued' AND (agent IS NULL OR agent = ?) ORDER BY id LIMIT 1").get(localName) as unknown as Experiment | undefined;
    if (!e) return;
    const dir = folder(e);
    const spec = agentRow(localName)?.spec as string | undefined;
    const args = ["--target", e.target, "--out", dir, "--experiment", e.profile, "--seconds", String(e.seconds), "--runs", String(e.runs), "--mode", e.mode];
    if (e.entry) args.push("--entry", e.entry);
    if (e.cia) args.push("--cia", e.cia);
    if (e.target === "console" && e.host) args.push("--host", e.host, "--port", String(e.port ?? BOT_PORT));
    if (e.character) args.push("--character", e.character, ...(e.fresh ? ["--fresh"] : []));
    let settled = false;
    const over = (code: number | null, signal: string | null, err?: string) => {
      if (settled) return;
      settled = true;
      finish(e.id, code, signal, err);
    };
    // A script of Node's is run by this Node, whether or not its file may be executed.
    // Its own process group: session.sh starts others (docker, the emulator's script), and a
    // cancel has to end them all.
    const start = (program: string, a: string[], then: (code: number | null, signal: string | null) => void) => {
      const said = fs.openSync(path.join(dir, "runner.log"), "a");
      const node = /\.(mjs|js|ts)$/.test(program);
      child = spawn(node ? process.execPath : program, node ? [program, ...a] : a, {
        cwd: REPO_ROOT, detached: true, stdio: ["ignore", said, said], env: { ...process.env, LAB_ROOT: root },
      });
      fs.closeSync(said);
      child.on("error", (err) => over(null, null, err.message));
      child.on("close", then);
    };
    try {
      fs.mkdirSync(dir, { recursive: true });
      runningId = e.id;
      set(e.id, { status: "running", started: now(), out_dir: dir, agent: localName, agent_spec: spec ?? null });
      if (e.commit_asked) {
        // A commit named for this machine: its package built beside the checkout first (an agent
        // does the same), then the session with that package.
        start(opts.packageCmd || process.env.LAB_PACKAGE_CMD || PACKAGE_SH, [e.commit_asked, dir], (code, signal) => {
          let built = "";
          try { built = fs.readFileSync(path.join(dir, "package-cia.txt"), "utf8").trim(); } catch { /* none */ }
          const still = row(e.id);
          if (stopped || !still || still.status !== "running") return over(code, signal);
          if (code !== 0 || !built || !fs.existsSync(built)) return over(code ?? 1, signal, `the package of ${e.commit_asked} was not built (status ${code}; package.txt has what the build said)`);
          set(e.id, { ran_commit: e.commit_asked, ran_dirty: 0 });
          try { start(cmd, [...args, "--cia", built], over); } catch (err) { over(null, null, (err as Error).message); }
        });
      } else start(cmd, args, over);
    } catch (err) {
      set(e.id, { status: "running", started: now(), out_dir: dir });
      over(null, null, (err as Error).message);
    }
  }

  // The whole group: TERM first (docker's client passes it on to its container), KILL for what is
  // still there five seconds on.
  function kill(c: ChildProcess): void {
    const group = (sig: NodeJS.Signals) => { try { if (c.pid) process.kill(-c.pid, sig); } catch { /* gone already */ } };
    group("SIGTERM");
    const t = setTimeout(() => { if (child === c) group("SIGKILL"); }, 5000);
    c.once("close", () => clearTimeout(t));
  }

  return {
    cmd,
    begin() {
      // An experiment a server before this one left running has no one waiting for its end
      // (its own: another machine's goes on there, and that machine says how it ended).
      db.prepare("UPDATE experiments SET status = 'failed', ended = ?, error = 'the server stopped' WHERE status = 'running' AND (agent IS NULL OR agent = ?)").run(now(), localName);
      // The server's own machine is an agent like the others: what it is, asked of it in a process
      // of its own (a few seconds), kept with each run it makes.
      const put = (spec: unknown, can: unknown) => db.prepare(`
        INSERT INTO agents (name, local, protocol, spec, can, registered, last_seen) VALUES (?, 1, 0, ?, ?, ?, ?)
        ON CONFLICT (name) DO UPDATE SET local = 1, spec = excluded.spec, can = excluded.can, last_seen = excluded.last_seen`)
        .run(localName, JSON.stringify(spec), JSON.stringify(can), now(), now());
      // (The sessions made before there were agents were this machine's: said so once, when it
      // first becomes one, so that they are still judged against its new ones.)
      if (!db.prepare("SELECT 1 FROM agents WHERE local = 1").get())
        db.prepare("UPDATE sessions SET agent = ? WHERE agent IS NULL AND source IN ('lane', 'azahar')").run(localName);
      db.prepare("UPDATE agents SET local = 0 WHERE local = 1 AND name <> ?").run(localName);
      if (!agentRow(localName)) put({}, { targets: TARGETS });
      if (opts.localSpec) put(opts.localSpec.spec, opts.localSpec.can);
      else execFile(process.execPath, [path.resolve(import.meta.dirname, "../agent/spec.ts")], { timeout: 60000, maxBuffer: 1 << 20 }, (err, out) => {
        if (err || stopped) return;
        try {
          const o = JSON.parse(out);
          put(o.spec, { ...o.can, targets: [...new Set([...(o.can?.targets ?? []), "console"])] });   // (a console is reached from here)
        } catch { /* it said nothing to keep */ }
      });
      pump();   // a queue left by that server goes on
    },
    profiles: () => listProfiles(PROFILES, ownProfilesDir(root)),
    list: () => (db.prepare("SELECT * FROM experiments ORDER BY id DESC").all() as unknown as Experiment[]).map(listed),
    create(body, purpose = null) {
      const profiles = listProfiles(PROFILES, ownProfilesDir(root));
      const a = checkAsked(body, profiles);
      // The machine it is for: the server's own unless another is named, and then one that has
      // registered and can run the target.
      let agent = localName;
      if (body.agent != null && body.agent !== "" && body.agent !== localName) {
        if (typeof body.agent !== "string" || !AGENT_NAME.test(body.agent)) throw new Refused(400, "agent: the name of a machine that has registered");
        const row = agentRow(body.agent);
        if (!row) throw new Refused(404, `agent: no machine named ${body.agent} has registered`);
        const can = parse<{ targets?: string[]; why_not?: Record<string, string> }>(row.can, {});
        if (a.target === "console") throw new Refused(400, "agent: a console is reached from the lab's own machine");
        if (!(can.targets ?? []).includes(a.target)) throw new Refused(409, `agent: ${body.agent} cannot run ${a.target}${can.why_not?.[a.target] ? ` (${can.why_not[a.target]})` : ""}`);
        if (profiles.find((p) => p.name === a.profile)?.solo && parse<{ soloplay?: boolean }>(row.spec, {}).soloplay === false)
          throw new Refused(409, `agent: ${body.agent} has no kolbot-SoloPlay, which ${a.profile} plays with (it fetches it when it is started again)`);
        agent = body.agent;
      }
      let commit: string | null = null;
      if (body.commit != null && body.commit !== "") {
        if (typeof body.commit !== "string" || !COMMIT.test(body.commit)) throw new Refused(400, "commit: a commit's hash, seven to forty of 0-9 and a-f");
        if (a.target !== "azahar") throw new Refused(400, "commit: a commit's package is built for a run in Azahar; the lane runs the machine's checkout as it stands");
        if (a.cia) throw new Refused(400, "commit: the package is the commit's own; no CIA beside it");
        commit = body.commit;
      }
      // A character is one machine's at a time: the lab keeps it, a run takes it out and brings it back.
      if (a.character) {
        // (And it is its profile's: another's settings are not run over its save, unless it begins anew.)
        const kept = listCharacters(root).find((c) => c.id === a.character);
        if (kept?.hasSave && !a.fresh && kept.profile && kept.profile !== a.profile)
          throw new Refused(409, `character: ${a.character} was made with the profile ${kept.profile}, not ${a.profile}; that profile, or fresh to begin it anew`);
        const out = db.prepare("SELECT id, agent FROM experiments WHERE character = ? AND status IN ('queued', 'running') LIMIT 1").get(a.character) as { id: number; agent: string | null } | undefined;
        if (out) throw new Refused(409, `character: ${a.character} is out with experiment ${out.id}${out.agent ? ` on ${out.agent}` : ""}; it is back when that one has ended`);
      }
      const r = db.prepare("INSERT INTO experiments (created, label, target, profile, mode, seconds, runs, entry, cia, host, port, character, fresh, agent, commit_asked, purpose) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(now(), a.label, a.target, a.profile, a.mode, a.seconds, a.runs, a.entry, a.cia, a.host, a.port, a.character, a.fresh ? 1 : 0, agent, commit, purpose);
      const id = Number(r.lastInsertRowid);
      pump();
      return listed(need(id));
    },
    detail(id, tail) {
      const e = need(id);
      return { experiment: listed(e), log: e.out_dir ? tailLines(path.join(e.out_dir, "lab.log"), tail) : [], record: record(e), link: e.out_dir ? linkOf(path.join(e.out_dir, "lab.log")) : null, ...pictures(e) };
    },
    media(id, name) {
      const e = need(id);
      const file = mediaFile(shotDirs(e), name);
      return file ? { file, running: e.status === "running" } : null;
    },
    cancel(id) {
      const e = need(id);
      if (e.status === "queued") {
        db.prepare("DELETE FROM experiments WHERE id = ?").run(id);
        return { removed: true, experiment: null };
      }
      if (e.status !== "running") throw new Refused(409, `experiment ${id} is ${e.status}: only one queued or running is cancelled`);
      // The row says so at once; the next in the queue waits for the process to be gone.
      set(id, { status: "cancelled", ended: now(), error: null });
      if (child && runningId === id) kill(child);   // (another machine's is told when it next asks)
      return { removed: false, experiment: listed(need(id)) };
    },
    remove(id) {
      const e = need(id);
      if (e.status === "queued" || e.status === "running") throw new Refused(409, `experiment ${id} is ${e.status}: cancel it first`);
      db.prepare("DELETE FROM experiments WHERE id = ?").run(id);
      return { removed: true };
    },
    stop() {
      stopped = true;
      const c = child;
      if (!c) return Promise.resolve();
      return new Promise<void>((done) => {
        ended = done;
        kill(c);
      });
    },
    agents() {
      const running = new Map((db.prepare("SELECT id, agent FROM experiments WHERE status = 'running'").all() as { id: number; agent: string | null }[]).map((r) => [r.agent ?? localName, r.id]));
      return (db.prepare("SELECT * FROM agents ORDER BY local DESC, name").all() as Record<string, unknown>[]).map((r) => ({
        name: r.name as string, local: r.local === 1, protocol: r.protocol as number,
        spec: parse(r.spec, {}), can: parse(r.can, {}), baseline: parse(r.baseline, null),
        baseline_stale: (() => { const b = parse<{ of?: string } | null>(r.baseline, null); return !!b?.of && b.of !== machineMark(parse(r.spec, {})); })(),
        registered: r.registered as number, last_seen: r.last_seen as number,
        update_asked: (r.update_asked as number | null) ?? null, updated: parse(r.updated, null),
        session: (r.session as string | null) ?? null,
        auto_update: r.auto_update !== 0, clones: parse(r.clones, null),
        running: running.get(r.name as string) ?? null,
        online: r.local === 1 || now() - (r.last_seen as number) <= 60,
      }));
    },
    baseline(agent, body) {
      if (typeof body.commit !== "string" || !COMMIT.test(body.commit)) throw new Refused(400, "commit: the hash of the commit whose package every machine's baseline is run with");
      if (db.prepare("SELECT 1 FROM experiments WHERE purpose = 'baseline' AND agent IS ? AND status IN ('queued', 'running')").get(agent))
        throw new Refused(409, `${agent}'s baseline is asked for already`);
      return this.create({ ...BASELINE, agent, commit: body.commit, label: `baseline of ${agent} at ${body.commit.slice(0, 12)}` }, "baseline");
    },
    followPlay(branch, commit, agent, seconds) {
      const purpose = `commit:${branch}`;
      if (db.prepare("SELECT 1 FROM experiments WHERE purpose = ? AND commit_asked = ? LIMIT 1").get(purpose, commit)) return { id: null, why: null };
      const rows = db.prepare("SELECT name, can FROM agents WHERE local = 0 ORDER BY last_seen DESC").all() as { name: string; can: string }[];
      const able = rows.filter((a) => (parse<{ targets?: string[] }>(a.can, {}).targets ?? []).includes("azahar"));
      const to = agent ? able.find((a) => a.name === agent) : able[0];
      if (!to) return { id: null, why: agent ? `${agent} is not an agent that runs Azahar` : "no agent that runs Azahar has registered" };
      // (One of the branch's that still waits is for a commit overtaken.)
      db.prepare("DELETE FROM experiments WHERE purpose = ? AND status = 'queued'").run(purpose);
      try {
        return { id: this.create({ ...BASELINE, seconds, agent: to.name, commit, label: `${branch} at ${commit.slice(0, 12)}` }, purpose).id, why: null };
      } catch (e) {
        return { id: null, why: (e as Error).message };
      }
    },
    out() {
      const rows = db.prepare("SELECT id, character, agent, status FROM experiments WHERE character IS NOT NULL AND status IN ('queued', 'running') ORDER BY id").all() as { id: number; character: string; agent: string | null; status: string }[];
      return new Map(rows.map((r) => [r.character, { experiment: r.id, agent: r.agent ?? localName, status: r.status }]));
    },
    core: { root, localName, now, row, set, folder, finishRemote: (id, code, signal) => finish(id, code, signal, undefined, true) },
  };
}
