// The dashboard's server: a JSON API over the database, and the files of web/.
//   node src/dash/server.ts [--port 4780] [--db file] [--host 0.0.0.0] [--allow-remote-control] [--no-give-game] [--session-cmd file]
//                           [--follow <branch> [--follow-agent <name>] [--follow-every <seconds>] [--follow-play <seconds>]]
// It listens on 127.0.0.1 unless told otherwise: it reads any log path it is given, starts bot
// sessions on this machine (experiments.ts) and has no notion of a user.
import http from "node:http";
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import os from "node:os";
import crypto from "node:crypto";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import type { AddressInfo } from "node:net";
import { selfRestart } from "../restart.ts";
import { DEFAULT_DB, REPO_ROOT, SCHEMA_VERSION, editSession, getEvents, getSession, getWindows, listSessions, openDb, parseArgs } from "./db.ts";
import type { SessionRow } from "./db.ts";
import { WINDOW_COLUMNS } from "./parse.ts";
import type { Window } from "./parse.ts";
import { METRICS, histogram, judge, played, publicMetrics, stats, summarize } from "./metrics.ts";
import type { Summary } from "./metrics.ts";
import { describe, ingestPath } from "./ingest.ts";
import { Refused, startExperiments } from "./experiments.ts";
import { startAgents } from "./agents.ts";
import { startTests } from "./tests.ts";
import { startPackages } from "./package.ts";
import { startWork } from "./work.ts";
import { floorAnswer, ghOpenPrs } from "./floor.ts";
import type { FloorPr } from "./floor.ts";
import { startFollow } from "./follow.ts";
import type { Follow, FollowOpts } from "./follow.ts";
import { itemSprite } from "./sprites.ts";
import { characterDetail, characterMedia, listCharacters, removeProfile, saveProfile, soloInfo } from "./solo.ts";
import { mediaFile, shotOf } from "./shots.ts";
import type { Shot } from "./shots.ts";

const WEB = path.resolve(import.meta.dirname, "../../web");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** A series cut down to at most `n` points (each the mean of its share), for a sparkline. */
function thin(values: number[], n: number): number[] {
  if (values.length <= n) return values;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * values.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * values.length) / n));
    let sum = 0;
    for (let j = a; j < b; j++) sum += values[j];
    out.push(Math.round(sum / (b - a)));
  }
  return out;
}

export interface Dash {
  server: http.Server;
  port: number;
  /** The branch followed, if one is (a test asks it to look now). */
  follow: Follow | null;
  close: () => Promise<void>;
}

export interface DashOpts {
  port?: number;
  db?: string;
  host?: string;
  /** Experiments may be started and cancelled by whoever reaches the port, though it listens beyond this machine. */
  allowRemoteControl?: boolean;
  /** Whether a machine of the lab's that has no game files is given the lab's (#224). False: --no-give-game. */
  giveGame?: boolean;
  /** The commit the lab's checkout is at (12 characters), in place of asking git (a test's). */
  head?: () => string | null;
  /** The branch the lab's checkout is on, in place of asking git (a test's). */
  branch?: () => string | null;
  /** The lab's own checkout pulled, in place of git (a test's). */
  pull?: () => { ok: boolean; from: string; to: string; said: string };
  /** The checkout's new code started on a spare port to see it comes up, before this server
   * starts again on it (#224); the command line's is spareStartCheck below. A test's own. */
  checkStart?: () => Promise<{ ok: boolean; said: string }>;
  /** How this server is started again on the code its checkout has now (the command line's own way; none: it is not). */
  restart?: () => void;
  /** Whether a request from the machine itself may always start and cancel (true unless said: a test's way of being "elsewhere"). */
  localControl?: boolean;
  /** The experiments' runner in place of tools/lab/scripts/session.sh (LAB_SESSION_CMD says the same). */
  sessionCmd?: string;
  /** The builder of a named commit's package for the server's own machine, in place of scripts/package-at.sh. */
  packageCmd?: string;
  /** An issue as the project's host has it, in place of asking "gh" (a test's). */
  issue?: (n: number) => { title: string; url: string; text: string } | null;
  /** Whether a task's branch is already merged into its base at the remote, in place of asking git in the lab's checkout (a test's). */
  merged?: (branch: string, base: string) => boolean | null;
  /** The repository's open pull requests and their checks, in place of asking "gh" (a test's).
   * Asked at most once in five minutes either way; a failure is kept as not known. */
  prs?: () => FloorPr[] | null;
  /** The first common package's text (#224) where the lab has none: build/lab/package/common.md if the machine has one, unless said; "": none. */
  packageSeed?: string;
  /** Where the experiments' folders are made (build/lab/experiments under it): the repository unless a test says. */
  root?: string;
  /** The server's own machine as an agent: its name, and what it is in place of asking it (a test's). */
  localName?: string;
  localSpec?: { spec: Record<string, unknown>; can: Record<string, unknown> };
  /** A branch whose every new commit gets its test lanes on an agent (follow.ts); none: the lab asks no remote. */
  follow?: FollowOpts;
}

/** An answer that sets a cookie with it. */
class WithCookie {
  body: unknown; cookie: string;
  constructor(body: unknown, cookie: string) { this.body = body; this.cookie = cookie; }
}
/** An answer that is a file's bytes from a place on, not JSON. */
class Stream {
  file: string; from: number; size: number;
  constructor(file: string, from: number, size: number) { this.file = file; this.from = from; this.size = size; }
}
/** The checkout's new code started on a spare port for a moment, to see it comes up before this
 * server starts again on it (#224): with a database of its own in a folder of its own — a spare
 * must not touch the lab's own, whose running work begin() would fail — and ended again either
 * way. One that does not come up (it exits, or does not answer within the wait) is a refusal,
 * with the first line of what it said; the old server stays on the code it has. */
export async function spareStartCheck(root: string): Promise<{ ok: boolean; said: string }> {
  const entry = path.join(root, "tools/lab/src/dash/server.ts");
  if (!fs.existsSync(entry)) return { ok: false, said: "the new checkout has no tools/lab/src/dash/server.ts" };
  // (A spare port: asked of the system and let go; a moment's race with another taker answers as
  // the check's own failure, which keeps the old server.)
  const port = await new Promise<number>((done, fail) => {
    const s = net.createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => { const p = (s.address() as AddressInfo).port; s.close(() => done(p)); });
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-spare-"));
  const out: string[] = [];
  const c = spawn(process.execPath, [entry, "--port", String(port), "--db", path.join(dir, "spare.db")], { stdio: ["ignore", "pipe", "pipe"] });
  c.stdout.on("data", (d) => out.push(String(d)));
  c.stderr.on("data", (d) => out.push(String(d)));
  const exited = new Promise<boolean>((done) => { c.once("exit", () => done(true)); c.once("error", () => done(true)); });
  let up = false;
  try {
    const until = Date.now() + 20000;
    while (Date.now() < until && !up) {
      if (await Promise.race([exited, sleep(250).then(() => false)])) break;
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/meta`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) up = true;
      } catch { /* not up yet */ }
    }
  } finally {
    try { c.kill("SIGTERM"); } catch { /* gone */ }
    await Promise.race([exited, sleep(3000).then(() => false)]);
    try { c.kill("SIGKILL"); } catch { /* gone */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (up) return { ok: true, said: "" };
  const lines = out.join("").split("\n").map((l) => l.trim()).filter(Boolean);
  const why = lines.find((l) => /error/i.test(l)) ?? lines[0] ?? "the new code did not come up on a spare port";
  return { ok: false, said: why.slice(0, 300) };
}

export function startServer(opts: DashOpts = {}): Promise<Dash> {
  const open = !!opts.host && !["127.0.0.1", "localhost", "::1"].includes(opts.host);   // listening beyond this machine
  const dbFile = opts.db ?? DEFAULT_DB;
  const db: DatabaseSync = openDb(dbFile);
  const experiments = startExperiments(db, { cmd: opts.sessionCmd, packageCmd: opts.packageCmd, root: opts.root, localName: opts.localName, localSpec: opts.localSpec });
  const tests = startTests(db, experiments.core);
  // (What a package never carries is checked against what this lab holds: its machines' tokens
  // and their sessions'.)
  let secrets: () => string[] = () => [];
  const packages = startPackages(db, {
    now: experiments.core.now,
    seedFile: opts.packageSeed === undefined ? path.join(experiments.core.root, "build/lab/package/common.md") : opts.packageSeed || undefined,
    secrets: () => secrets(),
  });
  const work = startWork(db, experiments.core, { secrets: () => secrets(), issue: opts.issue, merged: opts.merged });
  // The lab's own checkout (#224): the commit it is at now, and the one this server was started
  // on. An agent that is at another updates by itself; a lab whose two differ runs older code
  // than it has, and is started again from its own machine.
  const git = (...a: string[]) => spawnSync("git", a, { cwd: experiments.core.root, encoding: "utf8", timeout: 180000 });
  let headSeen = { at: 0, commit: null as string | null };
  const head = opts.head ?? (() => {
    if (Date.now() - headSeen.at > 5000) {
      const r = git("rev-parse", "--short=12", "HEAD");
      headSeen = { at: Date.now(), commit: r.status === 0 && /^[0-9a-f]{12}$/.test(r.stdout.trim()) ? r.stdout.trim() : null };
    }
    return headSeen.commit;
  });
  const startedOn = head();
  // The checkout's branch, for the host's block on the Agents page (#224).
  let branchSeen = { at: 0, branch: null as string | null };
  const branch = opts.branch ?? (() => {
    if (Date.now() - branchSeen.at > 5000) {
      const r = git("rev-parse", "--abbrev-ref", "HEAD");
      const b = r.status === 0 ? r.stdout.trim() : "";
      branchSeen = { at: Date.now(), branch: b && b !== "HEAD" && b.length <= 80 ? b : null };
    }
    return branchSeen.branch;
  });
  // What this server serves, for the host's block (#224): the address it was started on and the
  // port it bound (known once it listens).
  const served = { address: opts.host ?? "127.0.0.1", port: opts.port ?? 4780 };
  const labUpdateFile = path.join(experiments.core.root, "build/lab/lab-update.json");
  const labPull = opts.pull ?? (() => {
    const from = head() ?? "";
    const r = git("pull", "--ff-only");
    headSeen.at = 0;
    const lines = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.split("\n").map((l) => l.trim()).filter(Boolean);
    return { ok: r.status === 0, from, to: head() ?? from, said: (lines[lines.length - 1] ?? (r.status === 0 ? "pulled" : "git pull failed")).slice(0, 300) };
  });
  // The repository's open pull requests, for the Floor's line at the top: asked of gh at most
  // once in five minutes (the page redraws every ten seconds), and a failure kept as not known
  // for the same five minutes, so a gh that fails is not asked on every redraw.
  let prsSeen = { at: 0, value: null as FloorPr[] | null };
  const openPrs = (): FloorPr[] | null => {
    if (Date.now() - prsSeen.at > 300000) {
      let value: FloorPr[] | null = null;
      try { value = (opts.prs ?? (() => ghOpenPrs(experiments.core.root)))(); } catch { value = null; }
      prsSeen = { at: Date.now(), value };
    }
    return prsSeen.value;
  };
  const labState = () => {
    let updated: unknown = null;
    try { updated = JSON.parse(fs.readFileSync(labUpdateFile, "utf8")); } catch { /* never */ }
    const now = head();
    return { started_on: startedOn, head: now, stale: !!startedOn && !!now && startedOn !== now, can_restart: !!opts.restart, updated, update_waiting: updateWaiting,
      root: experiments.core.root, branch: branch(), address: served.address, port: served.port };
  };
  // ---- an update that waits until nothing would be disturbed (#224) ----
  /** Uploads in flight: a file or a character coming in from an agent (counted in agentApi). */
  let inFlight = 0;
  /** An update asked to wait, holding now: since when, its limit in seconds, and what holds it. */
  let updateWaiting: { since: number; limit_s: number; held_by: string[] } | null = null;
  /** What an update would disturb, as the lab can see it: an upload in flight, an agent between
   * taking a task and starting on it (its round's folder here has no worker.log yet, and the
   * agent is heard from — one long gone is not between anything), and the host's own experiment
   * running (a restart ends it). A round already running outlives the lab's restart (proposal
   * 82), and another machine's work goes on there. */
  const disturbedBy = (): string[] => {
    const why: string[] = [];
    if (inFlight > 0) why.push(`${inFlight} upload${inFlight === 1 ? "" : "s"} in flight`);
    for (const t of db.prepare("SELECT t.id, t.agent, t.out_dir FROM tasks t JOIN agents a ON a.name = t.agent WHERE t.status = 'working' AND a.last_seen >= ?").all(experiments.core.now() - 60) as { id: number; agent: string; out_dir: string | null }[]) {
      if (!t.out_dir) continue;
      let started = false;
      try { started = fs.existsSync(path.join(t.out_dir, "worker.log")); } catch { /* nothing has come yet */ }
      if (!started) why.push(`${t.agent} between taking task ${t.id} and starting on it`);
    }
    for (const e of db.prepare("SELECT id, label FROM experiments WHERE status = 'running' AND (agent IS NULL OR agent = ?)").all(experiments.core.localName) as { id: number; label: string }[])
      why.push(`the host runs experiment ${e.id}${e.label ? ` (${e.label})` : ""}`);
    return why;
  };
  let closing = false;
  const agents = startAgents(db, experiments.core, tests, packages, work, { giveGame: opts.giveGame !== false, head });
  // The owner, from another of their machines (#224): the lab's owner key, a file on the lab's
  // machine alone (build/lab/owner-key, never shown by the lab), given once in a browser, which
  // then holds a cookie of its own. Such a browser is the owner's as the lab's own machine is.
  // The cookies' sums are kept, so that the lab starting again does not sign anyone out.
  const ownerKeyFile = path.join(experiments.core.root, "build/lab/owner-key"), ownerSeenFile = path.join(experiments.core.root, "build/lab/owner-browsers.json");
  let ownerKey = "";
  try { ownerKey = fs.readFileSync(ownerKeyFile, "utf8").trim(); } catch { /* made below */ }
  if (ownerKey.length < 32) {
    ownerKey = crypto.randomBytes(24).toString("base64url");
    fs.mkdirSync(path.dirname(ownerKeyFile), { recursive: true });
    fs.writeFileSync(ownerKeyFile, ownerKey + "\n", { mode: 0o600 });
  }
  const sum = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
  let ownerBrowsers: { sum: string; at: number; from: string }[] = [];
  try { ownerBrowsers = JSON.parse(fs.readFileSync(ownerSeenFile, "utf8")); } catch { /* none yet */ }
  const keepBrowsers = () => fs.writeFileSync(ownerSeenFile, JSON.stringify(ownerBrowsers), { mode: 0o600 });
  const cookieOf = (req: http.IncomingMessage) => /(?:^|;\s*)lab_owner=([A-Za-z0-9_-]{20,80})/.exec(req.headers.cookie ?? "")?.[1];
  const signedIn = (req: http.IncomingMessage) => { const c = cookieOf(req); return !!c && ownerBrowsers.some((b) => b.sum === sum(c)); };
  const misses = new Map<string, number[]>();   // wrong keys, by where they came from
  secrets = () => [...agents.secrets(), ownerKey];
  const follow = opts.follow ? startFollow(tests, experiments.core.now, { log: (l) => console.log(`[follow] ${l}`), ...opts.follow }, experiments) : null;
  // Starting a session takes the machine's emulator or its container for up to hours: not for a
  // network's visitors, unless the one who started the server said so.
  // (Asked from the machine itself, they are always taken, whatever the server listens on.)
  const fromHere = (req: http.IncomingMessage) => {
    const a = req.socket.remoteAddress ?? "";
    // (Behind a proxy on this machine every request comes from it: one it passed on is from elsewhere.)
    if (req.headers["x-forwarded-for"] || req.headers.forwarded) return false;
    return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
  };
  const mayControl = (req: http.IncomingMessage) => !open || !!opts.allowRemoteControl || (opts.localControl !== false && fromHere(req));
  // What gives work to an agent that writes and runs code (#224: the package, the tasks, the
  // board, an agent's update) is the lab's own machine's alone. --allow-remote-control opens the
  // experiments to whoever reaches the port, and does not open these.
  const isOwn = (req: http.IncomingMessage) => !open || (opts.localControl !== false && fromHere(req)) || signedIn(req);
  const ownMachine = (req: http.IncomingMessage) => {
    if (!isOwn(req)) throw new HttpError(403, "the package, the tasks and the board are written from the lab's own machine, or from a browser signed in with the lab's owner key (the page's \"Sign in\"), whatever --allow-remote-control says");
  };
  const controlled = (req: http.IncomingMessage) => {
    if (!mayControl(req)) throw new HttpError(403, "experiments are started and cancelled from the machine itself: this server listens beyond it (--host), and was not started with --allow-remote-control");
  };

  // A session's windows do not change once it is in: its summary is worked out once, and again
  // only if the session is ingested again.
  // (So are its pictures counted once: the events' lines that name one, and those of them that are clips.)
  const cache = new Map<string, { summary: Summary; spark: number[]; shots: number; clips: number }>();
  const digest = (s: SessionRow) => {
    const key = `${s.id}:${s.file_hash}`;
    let d = cache.get(key);
    if (!d) {
      const w = getWindows(db, s.id);
      const n = db.prepare("SELECT count(*) AS shots, coalesce(sum(json_extract(data, '$.clip') = 1), 0) AS clips FROM events WHERE session_id = ? AND kind = 'shot'")
        .get(s.id) as { shots: number; clips: number };
      d = { summary: summarize(w), spark: thin(played(w).map((x) => x.frames as number), 80), shots: n.shots, clips: n.clips };
      cache.set(key, d);
    }
    return d;
  };
  const withSummary = (s: SessionRow) => {
    const { settings: _settings, ...rest } = s;
    return { ...rest, ...digest(s) };
  };
  const need = (id: number): SessionRow => {
    const s = Number.isInteger(id) ? getSession(db, id) : null;
    if (!s) throw new HttpError(404, `no session ${id}`);
    return s;
  };

  // A session's pictures are in shots/ beside its log. They are taken out of the events the page
  // is given and listed on their own, each with its address: a picture is looked at, a line read.
  // (The address carries a part of the session's hash, which is of its events too: the files never
  // change under one address, so a browser may keep them.)
  const shotsDir = (s: SessionRow) => path.join(path.dirname(s.file_path), "shots");
  const apart = (s: SessionRow) => {
    const dirs = [shotsDir(s)], v = s.file_hash.slice(0, 12);
    const shots: Shot[] = [];
    const events = getEvents(db, s.id).filter((e) => {
      const shot = e.kind === "shot" ? shotOf(e.t, e.text, e.data, (name) => `/api/sessions/${s.id}/media/${name}?v=${v}`, dirs) : null;
      if (shot) shots.push(shot);
      return !shot;
    });
    return { events, shots };
  };

  // Windows go out as columns: a quarter of the bytes of an object a window, and what a chart wants.
  const columns = (w: Window[]) => {
    const out: Record<string, (number | null)[]> = { t: w.map((x) => x.t) };
    for (const [n] of WINDOW_COLUMNS) {
      const v = w.map((x) => x[n] ?? null);
      if (v.some((x) => x != null)) out[n] = v;
    }
    return out;
  };

  function compare(ids: number[]) {
    if (ids.length < 2) throw new HttpError(400, "a comparison wants two sessions or more: ?ids=1,2");
    if (ids.length > 8) throw new HttpError(400, "eight sessions at most in one comparison");
    const sessions = ids.map(need);
    const wins = sessions.map((s) => played(getWindows(db, s.id)));
    // A figure is better or worse than another only where both were measured on the same machine
    // (#195): between two machines the difference is shown and not judged. A console's session is
    // the console's own measure, whichever machine collected it.
    const machine = (s: SessionRow) => (s.source === "console" ? "console" : s.agent);
    const other = sessions.map((s) => machine(s) !== machine(sessions[0]));
    const metrics = METRICS.map((m) => {
      const values = wins.map((w) => w.map(m.get).filter((v): v is number => v != null));
      const per = values.map((v) => stats(v));
      const { get: _get, ...pub } = m;
      return {
        ...pub,
        per: per.map(({ sum: _sum, ...p }) => p),
        // Each against the first; the first's own entry is null.
        diff: per.map((p, i) => {
          if (i === 0) return null;
          const v = judge(m, per[0][m.agg], p[m.agg]);
          return other[i] ? { ...v, verdict: null } : v;
        }),
        hist: m.main ? histogram(values) : null,
      };
    }).filter((m) => m.per.some((p) => p.n > 0));
    return { sessions: sessions.map(withSummary), metrics, machines: sessions.map(machine), other_machine: other };
  }

  function builds() {
    const rows = db.prepare("SELECT * FROM builds ORDER BY last_started DESC").all() as Record<string, unknown>[];
    const all = listSessions(db);
    return rows.map((b) => {
      const mine = all.filter((s) => (s.build_id ?? "") === b.build_id);
      // The build's own figures: over every window of its sessions, as if they were one.
      const pooled = mine.flatMap((s) => getWindows(db, s.id));
      return { ...b, summary: summarize(pooled), sessions: mine.map(withSummary) };
    });
  }

  // A page of another site, open in the same browser, can post here: only our own page may,
  // and only as JSON, which such a page cannot send without asking first.
  function sameSite(req: http.IncomingMessage): void {
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, "not from this page");
  }

  async function body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    sameSite(req);
    if (!/^application\/json/.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "send JSON");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 1 << 20) throw new HttpError(413, "too much");
      chunks.push(c);
    }
    try {
      const o = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("not an object");
      return o;
    } catch (e) {
      throw new HttpError(400, `the body is not a JSON object: ${(e as Error).message}`);
    }
  }

  async function raw(req: http.IncomingMessage, most: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > most) throw new HttpError(413, "too much");
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }
  // The agents' calls (agents.ts), whatever machine they come from. A machine's own token opens a
  // session and does nothing else; every other call carries a session's token, and who calls is
  // what the token says: a name in the call that is another's is refused. Not a page's: no
  // browser sends that header to another site's address by itself.
  async function agentApi(req: http.IncomingMessage, url: URL): Promise<unknown> {
    const given = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    const p = url.pathname.replace(/\/+$/, "");
    if (p === "/api/agent/session" && req.method === "POST") {
      const s = agents.openSession(given);
      if (!s) throw new HttpError(401, "this machine's token (made on the lab's machine: node tools/lab/src/dash/agent-token.ts <name>), as Authorization: Bearer");
      return s;
    }
    const who = agents.identify(given);
    if (!who) throw new HttpError(401, "a session's token, as Authorization: Bearer: POST /api/agent/session with this machine's token gives one");
    work.calls(who.name, who.session);
    // (The name in a call is the caller's own, or the call is not made.)
    const own = (name: unknown): string => {
      if (name !== who.name) throw new HttpError(403, `this token is ${who.name}'s: it does not speak for ${String(name).slice(0, 64)}`);
      return who.name;
    };
    for (const part of p.split("/").slice(3, 4)) if (!["register", "poll", "saves", "given", "game"].includes(part)) own(decodeURIComponent(part));
    const json = async (most = 1 << 20) => {
      try {
        const o = JSON.parse((await raw(req, most)).toString("utf8") || "{}");
        if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("not an object");
        return o as Record<string, unknown>;
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(400, `the body is not a JSON object: ${(e as Error).message}`);
      }
    };
    const post = req.method === "POST";
    let m: RegExpExecArray | null;
    if (p === "/api/agent/register" && post) { const b = await json(); own(b.name); return agents.register({ ...b, session: who.session }); }
    if (p === "/api/agent/poll" && post) {
      const b = await json();
      own(b.name);
      const out = agents.poll(b);
      // (An experiment it is given is that session's, as a task is.)
      if (out.job) db.prepare("UPDATE experiments SET session = ? WHERE id = ?").run(who.session, (out.job as { id: number }).id);
      return out;
    }
    if (p === "/api/agent/saves" && req.method === "GET") return agents.saves();
    if (p === "/api/agent/game" && req.method === "GET") return agents.game();
    if ((m = /^\/api\/agent\/game\/([^/]+)$/.exec(p)) && req.method === "GET") {
      // (Its bytes as they are, from where the agent has them to: a copy broken off goes on.)
      const f = agents.gameFile(decodeURIComponent(m[1]));
      const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
      if (!Number.isSafeInteger(from) || from > f.size) throw new HttpError(416, "range: past the file's end");
      return new Stream(f.file, from, f.size);
    }
    if ((m = /^\/api\/agent\/given\/([A-Za-z0-9._-]{1,64})$/.exec(p)) && req.method === "GET") return agents.given(m[1]);
    if ((m = /^\/api\/agent\/saves\/([A-Za-z][A-Za-z0-9_-]{0,31})$/.exec(p)) && req.method === "GET") return agents.save(m[1]);
    if ((m = /^\/api\/agent\/([^/]+)\/baseline$/.exec(p)) && post) return agents.baseline(m[1], await json());
    if ((m = /^\/api\/agent\/([^/]+)\/package$/.exec(p)) && req.method === "GET") return agents.packageFor(m[1]);
    if ((m = /^\/api\/agent\/([^/]+)\/updated$/.exec(p)) && post) return agents.updated(m[1], await json());
    if ((m = /^\/api\/agent\/([^/]+)\/jobs\/(\d+)\/(file|character|done)$/.exec(p))) {
      const name = m[1], id = Number(m[2]);
      if (m[3] === "file" && req.method === "PUT")
        return agents.file(name, id, url.searchParams.get("path") ?? "", Number(url.searchParams.get("offset") ?? 0), await raw(req, 8 << 20));
      if (m[3] === "character" && req.method === "GET") return agents.characterOut(name, id);
      if (m[3] === "character" && post) return agents.characterIn(name, id, await json(96 << 20));
      if (m[3] === "done" && post) return agents.done(name, id, await json());
    }
    // A task's files and its end, and what its worker says in its thread (#224).
    if ((m = /^\/api\/agent\/([^/]+)\/tasks\/(\d+)\/(file|done)$/.exec(p))) {
      const name = agents.known(m[1]), id = Number(m[2]);
      agents.seen(name);
      if (m[3] === "file" && req.method === "PUT")
        return work.file(name, id, url.searchParams.get("path") ?? "", Number(url.searchParams.get("offset") ?? 0), await raw(req, 8 << 20));
      if (m[3] === "done" && post) return work.done(name, id, await json());
    }
    // What an agent thinks the lab or the port should have (#224): the chief's to decide, or the owner's.
    if ((m = /^\/api\/agent\/([^/]+)\/proposals$/.exec(p)) && post) {
      const name = agents.known(m[1]);
      agents.seen(name);
      return work.propose(name, await json());
    }
    // A view of a proposal of the chief's, and its end (#224): the round's files, as a task's.
    if ((m = /^\/api\/agent\/([^/]+)\/views\/(\d+)\/(file|done)$/.exec(p))) {
      const name = agents.known(m[1]), id = Number(m[2]);
      agents.seen(name);
      if (m[3] === "file" && req.method === "PUT")
        return work.viewFile(name, id, url.searchParams.get("path") ?? "", Number(url.searchParams.get("offset") ?? 0), await raw(req, 8 << 20));
      if (m[3] === "done" && post) return work.viewDone(name, id, await json());
    }
    if ((m = /^\/api\/agent\/([^/]+)\/board$/.exec(p)) && post) {
      const name = agents.known(m[1]);
      agents.seen(name);
      return work.say(name, await json());
    }
    // A tests job's files and its end (#210), as an experiment's.
    if ((m = /^\/api\/agent\/([^/]+)\/tests\/(\d+)\/(file|done)$/.exec(p))) {
      const name = agents.known(m[1]), id = Number(m[2]);
      agents.seen(name);
      if (m[3] === "file" && req.method === "PUT")
        return tests.file(name, id, url.searchParams.get("path") ?? "", Number(url.searchParams.get("offset") ?? 0), await raw(req, 8 << 20));
      if (m[3] === "done" && post) return tests.done(name, id, await json());
    }
    throw new HttpError(404, `no such route for an agent: ${req.method} ${p}`);
  }

  async function api(req: http.IncomingMessage, url: URL): Promise<unknown> {
    const p = url.pathname.replace(/\/+$/, "");
    const get = req.method === "GET", post = req.method === "POST", del = req.method === "DELETE";
    let m: RegExpExecArray | null;

    if (p === "/api/meta" && get)
      return { schema: SCHEMA_VERSION, db: dbFile, metrics: publicMetrics(), sources: ["console", "azahar", "lane", "unknown"], control: mayControl(req), own: isOwn(req), signed_in: signedIn(req), lab: labState(), local_agent: experiments.core.localName };
    if (p === "/api/sessions" && get) return listSessions(db).map(withSummary);
    if ((m = /^\/api\/sessions\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      if (post) {
        const b = await body(req);
        need(id);
        editSession(db, id, b as { label?: string; notes?: string; tags?: string[] });
      } else if (!get) throw new HttpError(405, "GET or POST");
      const s = need(id);
      const w = getWindows(db, id);
      return { session: s, summary: summarize(w), windows: columns(w), ...apart(s) };
    }
    if (p === "/api/compare" && get) {
      const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean).map(Number);
      return compare(ids);
    }
    if (p === "/api/builds" && get) return builds();
    // (Reading a path of this machine's is for this machine alone: not for a network's visitors.)
    if (p === "/api/ingest" && post && open) throw new HttpError(403, "ingest from the machine itself");
    if (p === "/api/ingest" && post) {
      const b = await body(req);
      if (typeof b.path !== "string" || !b.path) throw new HttpError(400, "path: a log file or a directory");
      if (!path.isAbsolute(b.path)) throw new HttpError(400, "path: an absolute one");
      if (!fs.existsSync(b.path)) throw new HttpError(404, `no such file or directory: ${b.path}`);
      try {
        const got = ingestPath(db, b.path, { label: typeof b.label === "string" && b.label ? b.label : undefined, source: typeof b.source === "string" && b.source ? b.source : undefined });
        return { ingested: got.map((r) => ({ id: r.id, label: r.label, status: r.status, file: r.file, line: describe(r) })) };
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
    }
    if (p === "/api/profiles" && get) return experiments.profiles();
    // kolbot-SoloPlay's classes and builds, the lab's characters, and the profiles made in the page.
    if (p === "/api/solo" && get) return soloInfo();
    if (p === "/api/characters" && get) {
      // (With which of them is out with an experiment: it is one run's at a time.)
      const out = experiments.out();
      return listCharacters(experiments.core.root).map((c) => ({ ...c, out: out.get(c.id) ?? null }));
    }
    if ((m = /^\/api\/characters\/([A-Za-z][A-Za-z0-9_-]{0,31})$/.exec(p)) && get) return characterDetail(m[1]);
    if (p === "/api/profiles" && post) {
      controlled(req);
      return saveProfile(await body(req), experiments.profiles().filter((x) => !x.own).map((x) => x.name), experiments.core.root);
    }
    if ((m = /^\/api\/profiles\/([a-z0-9-]+)$/.exec(p)) && del) {
      controlled(req);
      return removeProfile(m[1], experiments.core.root);
    }
    // The owner signs a browser in with the lab's key, and out.
    if (p === "/api/owner/signin" && post) {
      const from = req.socket.remoteAddress ?? "";
      const recent = (misses.get(from) ?? []).filter((t) => t > Date.now() - 300000);
      if (recent.length >= 5) throw new HttpError(429, "too many wrong keys from here: in five minutes");
      const given = String((await body(req)).key ?? "").trim();
      const a = Buffer.from(sum(given)), b = Buffer.from(sum(ownerKey));
      if (!given || !crypto.timingSafeEqual(a, b)) {
        misses.set(from, [...recent, Date.now()]);
        throw new HttpError(401, "not the lab's owner key (the file build/lab/owner-key in the lab's checkout, on its machine)");
      }
      const cookie = crypto.randomBytes(32).toString("base64url");
      ownerBrowsers = [...ownerBrowsers.slice(-19), { sum: sum(cookie), at: experiments.core.now(), from }];
      keepBrowsers();
      return new WithCookie({ own: true }, `lab_owner=${cookie}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`);
    }
    if (p === "/api/owner/signout" && post) {
      const c = cookieOf(req);
      if (c) { ownerBrowsers = ownerBrowsers.filter((b) => b.sum !== sum(c)); keepBrowsers(); }
      return new WithCookie({ own: isOwn(req) && !c }, "lab_owner=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict");
    }
    if (p === "/api/agents" && get) return experiments.agents();
    // The machines' tokens (#224): who has one, by its fingerprint. Made and removed from the
    // lab's own machine alone; a token itself is in its file and in no answer.
    if (p === "/api/agents/tokens" && get) return { tokens: agents.tokens(), dir: path.relative(experiments.core.root, agents.tokensDir), host: os.hostname().split(".")[0], own: isOwn(req) };
    if ((m = /^\/api\/agents\/([A-Za-z0-9][A-Za-z0-9._-]{0,62})\/token$/.exec(p)) && (post || del)) {
      ownMachine(req);
      if (del) return agents.revoke(m[1]);
      const made = agents.mint(m[1]);
      return { name: m[1], file: path.relative(experiments.core.root, made.file), fingerprint: crypto.createHash("sha256").update(made.token).digest("hex").slice(0, 12) };
    }
    // An agent renamed, its history with it (#224): every row that holds its name moves to the new
    // one, its token's file with it, its live sessions ended; one transaction. The new name is
    // nobody's (a plain rename) or an agent's already (the two are one machine). From the lab's
    // own machine alone; refused while the old name has work running.
    if ((m = /^\/api\/agents\/([^/]+)\/rename$/.exec(p)) && post) {
      ownMachine(req);
      let from = m[1];
      try { from = decodeURIComponent(from); } catch { /* not a name: refused below */ }
      return agents.rename(from, (await body(req)).to);
    }
    // The package (#224): what an agent that registers is given. Read by anyone who reads the lab;
    // changed from the lab's own machine alone (ownMachine: --allow-remote-control does not open it).
    if (p === "/api/package" && get) return packages.shown();
    if (p === "/api/package" && post) {
      ownMachine(req);
      return packages.put(await body(req));
    }
    if ((m = /^\/api\/package\/(common|[A-Za-z0-9][A-Za-z0-9._-]{0,62})\/(\d+)$/.exec(p)) && get) return packages.version(m[1] === "common" ? "" : m[1], Number(m[2]));
    // A machine asked to update itself (#224): to pull its checkout and start again. A word, as
    // every job is: what is pulled is its own branch from its own remote, and nothing is named.
    if ((m = /^\/api\/agents\/([A-Za-z0-9][A-Za-z0-9._-]{0,62})\/update$/.exec(p)) && post) {
      ownMachine(req);
      return agents.askUpdate(m[1]);
    }
    // A machine's baseline asked for (#210): its fixed sample run, queued as an experiment is.
    if ((m = /^\/api\/agents\/([A-Za-z0-9][A-Za-z0-9._-]{0,62})\/baseline$/.exec(p)) && post) {
      controlled(req);
      return experiments.baseline(m[1], await body(req));
    }
    if (p === "/api/experiments" && get) return experiments.list();
    if (p === "/api/experiments" && post) {
      controlled(req);
      return experiments.create(await body(req));
    }
    if ((m = /^\/api\/experiments\/(\d+)\/cancel$/.exec(p)) && post) {
      controlled(req);
      await body(req);   // (nothing is in it; the reading is what refuses another site's page)
      return experiments.cancel(Number(m[1]));
    }
    if ((m = /^\/api\/experiments\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      if (del) {
        sameSite(req);
        return experiments.remove(id);
      }
      if (!get) throw new HttpError(405, "GET or DELETE");
      const tail = Number(url.searchParams.get("tail") ?? 200);
      if (!Number.isInteger(tail) || tail < 0 || tail > 5000) throw new HttpError(400, "tail: lines of the log, 0 to 5000");
      return experiments.detail(id, tail);
    }
    // The message board and the tasks (#224). Read by anyone who reads the lab; written and given
    // from the lab's own machine alone.
    if (p === "/api/board" && get) return url.searchParams.get("thread") ? work.thread(url.searchParams.get("thread")!) : { threads: work.threads() };
    if (p === "/api/board" && post) {
      ownMachine(req);
      return work.post(await body(req));
    }
    // The lab itself (#224): its checkout pulled, and this server started again on what it has.
    // From the lab's own machine alone. A pull that brings nothing still starts it again when
    // the code it runs is not the code it has. Asked to wait, it is held until nothing would be
    // disturbed — no upload in flight, no agent between taking a task and starting on it, no work
    // of the host's own running — or its limit, and then it goes ahead and says so. Before
    // starting again on the checkout's new code, the new code is started on a spare port for a
    // moment: one that does not come up is a refusal, and this server stays on the code it has
    // and says why.
    if (p === "/api/lab/update" && post) {
      ownMachine(req);
      const b = await body(req);
      if (updateWaiting) throw new HttpError(409, "an update is already waiting: it goes ahead when nothing would be disturbed, or at its limit");
      let waitedS = 0, atLimit = false, heldBy: string[] = [];
      if (b.wait === true || typeof b.wait === "number") {
        const limitS = typeof b.wait === "number" ? b.wait : b.limit == null ? 120 : Number(b.limit);
        if (!Number.isInteger(limitS) || limitS < 1 || limitS > 300) throw new HttpError(400, "limit: seconds, 1 to 300");
        const since = Date.now();
        updateWaiting = { since: experiments.core.now(), limit_s: limitS, held_by: [] };
        try {
          for (;;) {
            heldBy = disturbedBy();
            updateWaiting.held_by = heldBy;
            if (!heldBy.length) break;
            if (Date.now() - since >= limitS * 1000) { atLimit = true; break; }
            if (closing) throw new HttpError(409, "the lab is closing");
            await sleep(500);
          }
        } finally { updateWaiting = null; }
        waitedS = Math.round((Date.now() - since) / 1000);
      }
      const u = b.pull === false ? { ok: true, from: head() ?? "", to: head() ?? "", said: "not pulled: started again on the checkout as it is" } : labPull();
      let restarts = !!opts.restart && (u.ok || b.pull === false) && (b.restart === true || u.to !== startedOn);
      let refused = "";
      if (restarts) {
        const check = await (opts.checkStart ?? (() => spareStartCheck(experiments.core.root)))();
        if (!check.ok) { restarts = false; refused = check.said; }
      }
      fs.mkdirSync(path.dirname(labUpdateFile), { recursive: true });
      fs.writeFileSync(labUpdateFile, JSON.stringify({ at: experiments.core.now(), ...u, restarts,
        ...(waitedS ? { waited_s: waitedS } : {}), ...(atLimit ? { at_limit: true, held_by: heldBy } : {}), ...(refused ? { refused } : {}) }));
      if (restarts) setTimeout(() => opts.restart!(), 300).unref();
      return { ...u, restarts, waited_s: waitedS, at_limit: atLimit, held_by: heldBy, ...(refused ? { refused } : {}) };
    }
    // What the chief is to be told of (#224), after the last it has: held until there is
    // something, or the time is up (300 seconds at most).
    if (p === "/api/chief/wait" && get) {
      const since = Number(url.searchParams.get("since") ?? 0), most = Math.min(300, Math.max(0, Number(url.searchParams.get("timeout") ?? 60)));
      const until = Date.now() + most * 1000;
      for (;;) {
        const events = work.events(since);
        if (events.length || Date.now() >= until || closing) return { events, last: events.length ? events[events.length - 1].id : since };
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (p === "/api/agents/sessions" && get) return { sessions: agents.sessionsKept() };
    if ((m = /^\/api\/agents\/([A-Za-z0-9][A-Za-z0-9._-]{0,62})\/auto$/.exec(p)) && post) {
      ownMachine(req);
      return agents.setAuto(m[1], (await body(req)).on !== false);
    }
    if ((m = /^\/api\/tasks\/(\d+)\/drop-clone$/.exec(p)) && post) {
      ownMachine(req);
      return work.dropClone(Number(m[1]));
    }
    if (p === "/api/proposals" && get) return work.proposals();
    if (p === "/api/proposals" && post) {
      ownMachine(req);
      const b = await body(req);
      if (b.as != null && b.as !== "chief" && b.as !== "owner") throw new HttpError(400, "as: chief, or nothing for the owner");
      return work.propose(b.as === "chief" ? "chief" : "owner", b);
    }
    if ((m = /^\/api\/proposals\/(\d+)\/follow$/.exec(p)) && post) {
      ownMachine(req);
      return work.follow(Number(m[1]), await body(req));
    }
    if ((m = /^\/api\/proposals\/(\d+)\/decide$/.exec(p)) && post) {
      ownMachine(req);
      return work.decide(Number(m[1]), await body(req));
    }
    if (p === "/api/board/link" && post) {
      ownMachine(req);
      return work.link(await body(req));
    }
    // The Floor page (#224): the whole lab at a glance, in one answer, from what the lab already
    // keeps (src/dash/floor.ts). Read by anyone who reads the lab, as the tasks are.
    if (p === "/api/floor" && get) return floorAnswer(db, { localName: experiments.core.localName, now: experiments.core.now(),
      updateWaiting: () => updateWaiting, labUpdated: () => labState().updated, prs: openPrs });
    if (p === "/api/tasks" && get) return work.tasks();
    if (p === "/api/tasks" && post) {
      ownMachine(req);
      return work.create(await body(req));
    }
    if ((m = /^\/api\/tasks\/(\d+)\/(cancel|resume|recover)$/.exec(p)) && post) {
      ownMachine(req);
      return m[2] === "cancel" ? work.cancel(Number(m[1])) : m[2] === "resume" ? work.resume(Number(m[1]), await body(req)) : work.recover(Number(m[1]), await body(req));
    }
    if ((m = /^\/api\/tasks\/(\d+)$/.exec(p)) && get) {
      const tail = Number(url.searchParams.get("tail") ?? 200);
      if (!Number.isInteger(tail) || tail < 0 || tail > 5000) throw new HttpError(400, "tail: lines of the log, 0 to 5000");
      return work.task(Number(m[1]), tail);
    }
    // Tests jobs (#210): a commit's test lanes on an agent. Asked for and cancelled as experiments are.
    if (p === "/api/lanes" && get) return tests.lanes();
    if (p === "/api/follow" && get) return follow ? follow.state() : null;
    if (p === "/api/tests" && get) return tests.list();
    if (p === "/api/tests" && post) {
      controlled(req);
      return tests.create(await body(req));
    }
    if ((m = /^\/api\/tests\/(\d+)\/cancel$/.exec(p)) && post) {
      controlled(req);
      await body(req);
      return tests.cancel(Number(m[1]));
    }
    if ((m = /^\/api\/tests\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      if (del) {
        sameSite(req);
        return tests.remove(id);
      }
      if (!get) throw new HttpError(405, "GET or DELETE");
      const tail = Number(url.searchParams.get("tail") ?? 200);
      if (!Number.isInteger(tail) || tail < 0 || tail > 5000) throw new HttpError(400, "tail: lines of the log, 0 to 5000");
      const lane = url.searchParams.get("lane");
      return tests.detail(id, lane, tail);
    }
    throw new HttpError(404, `no such route: ${req.method} ${p}`);
  }

  // A picture of a session's or of an experiment's, by its name: /api/(sessions|experiments)/<id>/media/<name>.
  // A name that is not a PNG's directly in the folder, and a file that is not there, are both "not found".
  function media(req: http.IncomingMessage, res: http.ServerResponse, url: URL, m: RegExpExecArray): void {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "GET");
    const id = Number(m[2]);
    let name = "";
    try { name = decodeURIComponent(m[3]); } catch { /* not a name */ }
    let f: string | null, keep: string;
    if (m[1] === "sessions") {
      f = mediaFile([shotsDir(need(id))], name);
      // Under an address with the session's hash the file is the same for ever; under a bare one, for an hour.
      keep = url.searchParams.get("v") ? "private, max-age=31536000, immutable" : "private, max-age=3600";
    } else {
      const got = experiments.media(id, name);
      f = got?.file ?? null;
      keep = got?.running ? "no-store" : "private, max-age=3600";
    }
    if (!f) throw new HttpError(404, `no such picture: ${name.slice(0, 120)}`);
    let bytes: Buffer;
    try { bytes = fs.readFileSync(f); } catch { throw new HttpError(404, `no such picture: ${name}`); }
    res.writeHead(200, { "content-type": "image/png", "content-length": bytes.length, "cache-control": keep, "x-content-type-options": "nosniff" });
    res.end(req.method === "HEAD" ? undefined : bytes);
  }

  // web/'s TypeScript goes to the browser as JavaScript, its types taken out here: no build step,
  // and a file's lines stay where they were (the types become blanks), so an error's line is true.
  const stripped = new Map<string, { mtime: number; js: string }>();
  // What is this machine's own and not the repository's (build/lab/dashboard.json): a stylesheet of
  // fonts the reader has a licence for ("fontCss": an https address, a web font service's kit) and
  // the family it gives for the game's own lettering ("gameFont"). Put into the page as it is
  // served; with none, the page's own faces.
  // Font files of the reader's own (build/lab/fonts: .woff2, .woff, .otf, .ttf), served from here
  // with no service asked: each a weight of the game's lettering, by the number in its name
  // (exocet-500.woff2) or the word (light 300, medium 500, bold 700, heavy or black 900, any other
  // 400; "italic" for the slanted). The formats of one weight are one face.
  const FONTS = path.join(REPO_ROOT, "build/lab/fonts");
  const FONT_TYPES: Record<string, [string, string]> = { ".woff2": ["font/woff2", "woff2"], ".woff": ["font/woff", "woff"], ".otf": ["font/otf", "opentype"], ".ttf": ["font/ttf", "truetype"] };
  function fontFiles(): string[] {
    try { return fs.readdirSync(FONTS).filter((f) => /^[A-Za-z0-9 ._-]{1,80}$/.test(f) && FONT_TYPES[path.extname(f).toLowerCase()]).sort(); } catch { return []; }
  }
  function localFonts(family: string): string {
    const files = fontFiles();
    if (!files.length) return "";
    // One face a weight and style, its files in the order a browser should try them (the smallest
    // first). The weight is the number in the file's name (exocet-500.woff2) or the word for it.
    const order = [".woff2", ".woff", ".otf", ".ttf"];
    const by = new Map<string, string[]>();
    for (const f of files) {
      const n = f.toLowerCase();
      const num = /(?:^|[^0-9])([1-9]00)(?:[^0-9]|$)/.exec(n);
      const weight = num ? Number(num[1]) : /light|thin/.test(n) ? 300 : /medium/.test(n) ? 500 : /heavy|black/.test(n) ? 900 : /bold/.test(n) ? 700 : 400;
      const key = `${weight} ${/italic|oblique/.test(n) ? "italic" : "normal"}`;
      by.set(key, [...(by.get(key) ?? []), f]);
    }
    const faces = [...by.entries()].sort().map(([key, list]) => {
      const [weight, style] = key.split(" ");
      const src = list.sort((x, y) => order.indexOf(path.extname(x).toLowerCase()) - order.indexOf(path.extname(y).toLowerCase()))
        .map((f) => `url("/fonts/${encodeURIComponent(f)}") format("${FONT_TYPES[path.extname(f).toLowerCase()][1]}")`).join(", ");
      return `@font-face { font-family: "${family}"; src: ${src}; font-weight: ${weight}; font-style: ${style}; font-stretch: normal; font-display: swap; }`;
    });
    return `  <style>${faces.join(" ")} :root { --game-font: "${family}"; }</style>\n`;
  }
  function withLocalLook(html: string): string {
    let conf: { fontCss?: unknown; gameFont?: unknown } = {};
    try { conf = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "build/lab/dashboard.json"), "utf8")); } catch { /* none: the files alone, if there are any */ }
    let add = localFonts(typeof conf.gameFont === "string" && /^[A-Za-z0-9 _-]{1,40}$/.test(conf.gameFont) ? conf.gameFont : "exocet");
    if (add) return html.replace("</head>", `${add}</head>`);   // (the files here before a service's stylesheet)
    if (typeof conf.fontCss === "string" && /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._~\/-]*$/.test(conf.fontCss)) add += `  <link rel="stylesheet" href="${conf.fontCss}">\n`;
    if (typeof conf.gameFont === "string" && /^[A-Za-z0-9 _-]{1,40}$/.test(conf.gameFont)) add += `  <style>:root { --game-font: "${conf.gameFont}"; }</style>\n`;
    return add ? html.replace("</head>", `${add}</head>`) : html;
  }
  function file(res: http.ServerResponse, urlPath: string): void {
    const rel = decodeURIComponent(urlPath === "/" ? "/index.html" : urlPath);
    const f = path.join(WEB, rel);
    if (f !== WEB && !f.startsWith(WEB + path.sep)) throw new HttpError(403, "outside web/");
    let st: fs.Stats;
    try { st = fs.statSync(f); } catch { throw new HttpError(404, `no such file: ${rel}`); }
    if (!st.isFile()) throw new HttpError(404, `no such file: ${rel}`);
    const ext = path.extname(f);
    let out: Buffer | string;
    if (ext === ".ts") {
      let c = stripped.get(f);
      if (!c || c.mtime !== st.mtimeMs) {
        c = { mtime: st.mtimeMs, js: stripTypeScriptTypes(fs.readFileSync(f, "utf8"), { mode: "strip" }) };
        stripped.set(f, c);
      }
      out = c.js;
    } else out = fs.readFileSync(f);
    if (rel === "/index.html") out = withLocalLook(out.toString());
    res.writeHead(200, { "content-type": TYPES[ext] ?? "application/octet-stream", "cache-control": "no-cache" });
    res.end(out);
  }

  const server = http.createServer(async (req, res) => {
    try {
      // (A name that resolves to 127.0.0.1 is not us: a page under such a name must not read the API.)
      const host = (req.headers.host ?? "").replace(/:\d+$/, "");
      if (!open && !["127.0.0.1", "localhost", "[::1]"].includes(host)) throw new HttpError(403, "ask for 127.0.0.1");
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const font = /^\/fonts\/([^/]+)$/.exec(url.pathname);
      if (font) {
        let name = "";
        try { name = decodeURIComponent(font[1]); } catch { /* not a name */ }
        if (!fontFiles().includes(name)) throw new HttpError(404, "no such font");
        const bytes = fs.readFileSync(path.join(FONTS, name));
        res.writeHead(200, { "content-type": FONT_TYPES[path.extname(name).toLowerCase()][0], "content-length": bytes.length, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" });
        res.end(req.method === "HEAD" ? undefined : bytes);
        return;
      }
      const sprite = /^\/api\/items\/([a-z0-9_]{1,31})\.png$/.exec(url.pathname);
      if (sprite) {
        if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "GET");
        const f = itemSprite(sprite[1]);
        if (!f) throw new HttpError(404, "no such item's picture (or the game's files are not in dist/game)");
        const bytes = fs.readFileSync(f);
        res.writeHead(200, { "content-type": "image/png", "content-length": bytes.length, "cache-control": "private, max-age=604800", "x-content-type-options": "nosniff" });
        res.end(req.method === "HEAD" ? undefined : bytes);
        return;
      }
      const cpic = /^\/api\/characters\/([A-Za-z][A-Za-z0-9_-]{0,31})\/media\/(.*)$/.exec(url.pathname);
      if (cpic) {
        if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "GET");
        let name = "";
        try { name = decodeURIComponent(cpic[2]); } catch { /* not a name */ }
        const f = characterMedia(cpic[1], name);
        if (!f) throw new HttpError(404, "no such picture");
        const bytes = fs.readFileSync(f);
        res.writeHead(200, { "content-type": "image/png", "content-length": bytes.length, "cache-control": url.searchParams.get("v") ? "private, max-age=31536000, immutable" : "no-store", "x-content-type-options": "nosniff" });
        res.end(req.method === "HEAD" ? undefined : bytes);
        return;
      }
      const pic = /^\/api\/(sessions|experiments)\/(\d+)\/media\/(.*)$/.exec(url.pathname);
      if (pic) media(req, res, url, pic);
      else if (url.pathname.startsWith("/api/")) {
        const agentCall = url.pathname.startsWith("/api/agent/");
        // (An upload in flight — a file or a character coming in from an agent — is what an
        // update that waits holds for.)
        const upload = agentCall && (req.method === "PUT" || (req.method === "POST" && /\/character$/.test(url.pathname)));
        if (upload) inFlight++;
        let out: unknown;
        try {
          out = agentCall ? await agentApi(req, url) : await api(req, url);
        } finally {
          if (upload) inFlight--;
        }
        if (out instanceof Stream) {
          res.writeHead(out.from ? 206 : 200, { "content-type": "application/octet-stream", "content-length": out.size - out.from, "cache-control": "no-store",
            ...(out.from ? { "content-range": `bytes ${out.from}-${out.size - 1}/${out.size}` } : {}) });
          if (out.from >= out.size) { res.end(); return; }
          fs.createReadStream(out.file, { start: out.from }).on("error", () => res.destroy()).pipe(res);
          return;
        }
        if (out instanceof WithCookie) {
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "set-cookie": out.cookie });
          res.end(JSON.stringify(out.body));
          return;
        }
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(out));
      } else if (req.method === "GET" || req.method === "HEAD") file(res, url.pathname);
      else throw new HttpError(405, "GET");
    } catch (e) {
      const status = e instanceof HttpError || e instanceof Refused ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: (e as Error).message }));
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 4780, opts.host ?? "127.0.0.1", () => {
      experiments.begin();
      served.port = (server.address() as AddressInfo).port;
      resolve({
        server,
        port: (server.address() as AddressInfo).port,
        follow,
        // (The experiment running is ended first: its end is written to the database.)
        close: () => (closing = true, follow?.stop(), agents.stop(), tests.stop(), work.stop(), experiments.stop()).then(() => new Promise<void>((done) => {
          server.close(() => { db.close(); done(); });
          server.closeAllConnections();
        })),
      });
    });
  });
}

/** The command line's way of starting the server again on an update (#224), with the same cure
 * task 33 gave the agent (src/restart.ts): the server closed first (its experiment ended, its
 * port freed), then this process started again — under a waiter it ends with the "start me again"
 * status and the waiter above starts the next working process in its place, so no old process is
 * left behind and the chain does not grow with the updates; else it becomes the one thin waiter,
 * and whoever started the lab, a terminal or a service, still has the process it started. One at
 * a time: two asks must not start two. */
export function restartOnUpdate(getSelf: () => { close: () => Promise<void> } | null): () => void {
  const again = selfRestart();
  let restarting = false;
  return () => {
    if (restarting) return;
    restarting = true;
    console.log("lab dashboard: starting again on the checkout's code");
    void (getSelf()?.close() ?? Promise.resolve()).then(() => again());
  };
}

if (import.meta.main) {
  const { opts } = parseArgs(process.argv.slice(2), ["allow-remote-control", "no-give-game"]);
  const port = opts.port ? Number(opts.port) : 4780;
  // --host 0.0.0.0: for the networks this machine is on (nobody is asked who they are: sessions can be
  // read, and their labels, notes and tags changed, by whoever reaches the port). Experiments are
  // then started and cancelled only with --allow-remote-control as well.
  const every = Number(opts["follow-every"] ?? 300);
  if (opts.follow && (!Number.isFinite(every) || every < 30)) { console.error("--follow-every: seconds, 30 or more"); process.exit(2); }
  const play = opts["follow-play"] != null ? Number(opts["follow-play"]) : undefined;
  if (play != null && (!Number.isInteger(play) || play < 30 || play > 14400)) { console.error("--follow-play: seconds in Azahar for each commit, 30 to 14400"); process.exit(2); }
  const follow = opts.follow ? { branch: opts.follow, agent: opts["follow-agent"], everyMs: every * 1000, playSeconds: play } : undefined;
  // Started again (#224): restartOnUpdate above — this server closed, then this process started
  // again on the code the checkout has now, as src/restart.ts does (the same cure the agent has).
  let self: { close: () => Promise<void> } | null = null;
  const restart = restartOnUpdate(() => self);
  startServer({ port, db: opts.db, host: opts.host, allowRemoteControl: !!opts["allow-remote-control"], giveGame: !opts["no-give-game"], sessionCmd: opts["session-cmd"], follow, restart }).then(
    (d) => {
      self = d;
      console.log(`lab dashboard: http://${opts.host ?? "127.0.0.1"}:${d.port}/  (database ${opts.db ?? DEFAULT_DB})`);
      // Stopped by hand: the experiment running is not left without anyone waiting for it.
      for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => { if (self) d.close().then(() => process.exit(0)); });
    },
    (e) => { console.error(`lab dashboard: ${e.message}`); process.exit(1); },
  );
}
