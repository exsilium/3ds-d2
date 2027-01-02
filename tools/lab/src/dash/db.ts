// The dashboard's database: one SQLite file, outside the tracked tree (build/ is ignored by git),
// created and brought up to date when it is opened.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { WINDOW_COLUMNS } from "./parse.ts";
import type { LogEvent, ParsedSession, Window } from "./parse.ts";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");
export const DEFAULT_DB = path.join(REPO_ROOT, "build/lab/data/lab.db");

/** The value after `--name` in a command line, and the words that are not options. */
export function parseArgs(argv: string[], flags: string[] = []): { opts: Record<string, string>; rest: string[] } {
  const opts: Record<string, string> = {}, rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { rest.push(a); continue; }
    const name = a.slice(2);
    if (flags.includes(name)) opts[name] = "1";
    else if (i + 1 < argv.length) opts[name] = argv[++i];
    else throw new Error(`--${name} wants a value`);
  }
  return { opts, rest };
}

// Each step takes the database from one version to the next; the version is SQLite's own
// user_version. A new step is appended, never an old one changed.
const MIGRATIONS: ((db: DatabaseSync) => void)[] = [
  (db) => {
    db.exec(`
      CREATE TABLE sessions (
        id INTEGER PRIMARY KEY,
        label TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'unknown',   -- console | azahar | lane | unknown
        build_id TEXT,                            -- 3fba7444c48b-aot495cd2
        source_id TEXT,                           -- 3fba7444c48b
        aot_id TEXT,                              -- 495cd2; null for an x86 build
        version TEXT,
        cpu TEXT,
        environment TEXT,
        started_at INTEGER,                       -- unix seconds, as the game logged it
        duration_s INTEGER NOT NULL DEFAULT 0,    -- the last block's time
        outcome TEXT,                             -- closed | fatal exit | out of memory | crash
        layout TEXT,
        heap_kib INTEGER, linear_kib INTEGER, app_memory_kib INTEGER,
        beyond_arena_kib INTEGER, sprite_cache_kib INTEGER, sound_memory_kib INTEGER,
        settings TEXT NOT NULL DEFAULT '{}',      -- JSON: what the game said at its start
        file_path TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        file_hash TEXT NOT NULL UNIQUE,           -- sha256 of the file (and of its events file)
        ingested_at INTEGER NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '[]'           -- JSON array of strings
      );
      CREATE INDEX sessions_build ON sessions (build_id);
      CREATE TABLE windows (
        session_id INTEGER NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,                     -- the block's place in the log
        t INTEGER NOT NULL,                       -- seconds on the game's clock
        ${WINDOW_COLUMNS.map(([n, ty]) => `${n} ${ty}`).join(", ")},
        PRIMARY KEY (session_id, seq)
      ) WITHOUT ROWID;
      CREATE TABLE events (
        id INTEGER PRIMARY KEY,
        session_id INTEGER NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
        t REAL NOT NULL,                          -- seconds on the game's clock
        kind TEXT NOT NULL,
        text TEXT NOT NULL DEFAULT '',
        data TEXT                                 -- JSON, or null
      );
      CREATE INDEX events_session ON events (session_id, t);
      CREATE VIEW builds AS
        SELECT coalesce(build_id, '') AS build_id, max(source_id) AS source_id, max(aot_id) AS aot_id,
               max(version) AS version, max(cpu) AS cpu, count(*) AS sessions,
               min(started_at) AS first_started, max(started_at) AS last_started
        FROM sessions GROUP BY coalesce(build_id, '');
      -- The experiments: bot sessions asked for from the page, run one at a time (experiments.ts).
      -- (AUTOINCREMENT: a number is never given twice, so a removed row's folder is never another's.
      -- session_id is no reference: a session ingested again is taken out and put back under its id.)
      CREATE TABLE experiments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created INTEGER NOT NULL,                 -- unix seconds, as started and ended
        label TEXT NOT NULL,
        target TEXT NOT NULL,                     -- lane | azahar | console
        profile TEXT NOT NULL,                    -- a file of tools/lab/profiles, without .json
        mode TEXT NOT NULL,                       -- held | free
        seconds INTEGER NOT NULL,
        runs INTEGER NOT NULL,
        entry TEXT,                               -- kolbot's entry script, if not the profile's
        cia TEXT,                                 -- azahar: the CIA, if not the newest
        host TEXT,                                -- console: the address of its bot port
        port INTEGER,
        character TEXT,                           -- a character of the lab's own (build/lab/chars)
        fresh INTEGER,                            -- 1: it begins anew
        status TEXT NOT NULL DEFAULT 'queued',    -- queued | running | done | failed | cancelled
        started INTEGER,
        ended INTEGER,
        exit_status INTEGER,                      -- the runner's
        out_dir TEXT,
        session_id INTEGER,                       -- the session it became, once ingested
        error TEXT
      );
      CREATE INDEX experiments_status ON experiments (status);
    `);
  },
  // Agents (#195): the machines that run experiments for the lab, this one among them. An
  // experiment names the one it is for and keeps what that machine was when it ran; a session says
  // which machine it was measured on.
  (db) => {
    db.exec(`
      CREATE TABLE agents (
        name TEXT PRIMARY KEY,
        local INTEGER NOT NULL DEFAULT 0,         -- 1: the server's own machine, run by the server itself
        protocol INTEGER NOT NULL DEFAULT 0,
        spec TEXT NOT NULL DEFAULT '{}',          -- JSON: the machine (src/agent/spec.ts)
        can TEXT NOT NULL DEFAULT '{}',           -- JSON: the targets it can run, and why not the others
        baseline TEXT,                            -- JSON: its fixed sample run, once measured
        registered INTEGER NOT NULL,
        last_seen INTEGER NOT NULL
      );
      ALTER TABLE experiments ADD COLUMN agent TEXT;        -- the machine it is for (null: the server's own)
      ALTER TABLE experiments ADD COLUMN agent_spec TEXT;   -- JSON: that machine as it was when the run began
      ALTER TABLE experiments ADD COLUMN commit_asked TEXT; -- the commit the machine is to run (null: its checkout as it stands)
      ALTER TABLE experiments ADD COLUMN ran_commit TEXT;   -- what it ran, as it said
      ALTER TABLE experiments ADD COLUMN ran_dirty INTEGER; -- 1: with changes not committed
      ALTER TABLE sessions ADD COLUMN agent TEXT;           -- the machine it was measured on (null: not known)
    `);
  },
  // Tests jobs (#210): a commit's test lanes, run by an agent. What each lane did is in the job's
  // folder (results.jsonl and the lanes' own output), as an experiment's record is in its own.
  (db) => {
    db.exec(`
      CREATE TABLE test_jobs (
        id INTEGER PRIMARY KEY,
        created INTEGER NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        agent TEXT NOT NULL,                      -- the machine it is for
        commit_asked TEXT NOT NULL,               -- the commit whose lanes are run
        lanes TEXT NOT NULL,                      -- JSON: the lanes' names (src/lanes.ts), in the order they run
        status TEXT NOT NULL DEFAULT 'queued',    -- queued, running, done, failed, cancelled
        started INTEGER,
        ended INTEGER,
        exit_status INTEGER,
        out_dir TEXT,
        error TEXT
      );
    `);
  },
  // A tests job the lab queued by itself for a branch it follows (#210): the branch's name.
  (db) => {
    db.exec("ALTER TABLE test_jobs ADD COLUMN auto TEXT");
  },
  // What an experiment the lab queued by itself is for (#210): "baseline" (a machine's fixed sample
  // run) or "commit:<branch>" (a followed branch's commit, played in Azahar). Null: asked for by hand.
  (db) => {
    db.exec("ALTER TABLE experiments ADD COLUMN purpose TEXT");
  },
  // The package (#224): what a registered agent is given before any work, a version a change. A
  // scope is '' for the text every agent has, or an agent's name for one of its own; an agent's
  // row says which versions it was last given.
  (db) => {
    db.exec(`
      CREATE TABLE packages (
        id INTEGER PRIMARY KEY,
        scope TEXT NOT NULL,
        version INTEGER NOT NULL,
        text TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created INTEGER NOT NULL,
        UNIQUE (scope, version)
      );
      ALTER TABLE agents ADD COLUMN package TEXT;   -- JSON: {common, own, at}: the versions it was given, and when
    `);
  },
  // An agent asked to update itself (#224): to pull its checkout and start again. When it was
  // asked (null: not, or done), and what it said of the last time.
  (db) => {
    db.exec(`
      ALTER TABLE agents ADD COLUMN update_asked INTEGER;
      ALTER TABLE agents ADD COLUMN updated TEXT;   -- JSON: {at, ok, from, to, said, restarts}
    `);
  },
  // The message board and the tasks (#224): work given to an agent on another machine, and what is
  // said about it. A message belongs to a thread (general, task-<n>, issue-<n>, experiment-<n>,
  // commit-<hash>) and has an author (owner, chief, or an agent's name).
  (db) => {
    db.exec(`
      CREATE TABLE messages (
        id INTEGER PRIMARY KEY,
        thread TEXT NOT NULL,
        author TEXT NOT NULL,
        text TEXT NOT NULL,
        created INTEGER NOT NULL
      );
      CREATE INDEX messages_thread ON messages (thread, id);
      CREATE TABLE tasks (
        id INTEGER PRIMARY KEY,
        created INTEGER NOT NULL,
        title TEXT NOT NULL,
        goal TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT '',
        done_when TEXT NOT NULL DEFAULT '',
        branch TEXT NOT NULL,                     -- the task's own, which its worker pushes
        base TEXT NOT NULL DEFAULT 'development', -- what it is cut from
        issue INTEGER,
        agent TEXT NOT NULL,                      -- the machine whose coding agent works on it
        turns INTEGER NOT NULL,                   -- the most its coding agent takes
        status TEXT NOT NULL DEFAULT 'offered',   -- offered, working, waiting, done, failed, cancelled
        round INTEGER NOT NULL DEFAULT 0,         -- how many times it was taken
        started INTEGER,
        ended INTEGER,
        exit_status INTEGER,
        out_dir TEXT,
        error TEXT,
        result TEXT                               -- JSON: {branch, commit, pushed, commits}
      );
    `);
  },
  // The issue a task is for, as its guidance (#224): its title, its address and its text as they
  // were when the task was given. The worker is given them with the task.
  (db) => {
    db.exec(`
      ALTER TABLE tasks ADD COLUMN issue_title TEXT;
      ALTER TABLE tasks ADD COLUMN issue_url TEXT;
      ALTER TABLE tasks ADD COLUMN issue_text TEXT;
    `);
  },
  // An agent's session (#224): each start of an agent's process has one, given by the lab, and
  // what it does says which: a message it wrote, a task or an experiment it took.
  (db) => {
    db.exec(`
      ALTER TABLE messages ADD COLUMN session TEXT;
      ALTER TABLE tasks ADD COLUMN session TEXT;
      ALTER TABLE experiments ADD COLUMN session TEXT;
      ALTER TABLE agents ADD COLUMN session TEXT;
    `);
  },
  // The issue a thread of the board's is about (#224): the larger piece of work a discussion
  // adds to, as a task has one. A task's thread has its task's; these are the other threads'.
  (db) => {
    db.exec(`
      CREATE TABLE thread_issues (
        thread TEXT PRIMARY KEY,
        issue INTEGER NOT NULL,
        title TEXT,
        url TEXT
      );
    `);
  },
  // Proposals (#224): what an agent, the chief or the owner thinks the lab or the port should
  // have. The chief accepts or declines one, or passes it to the owner, whose word is the last.
  (db) => {
    db.exec(`
      CREATE TABLE proposals (
        id INTEGER PRIMARY KEY,
        created INTEGER NOT NULL,
        author TEXT NOT NULL,                     -- an agent's name, 'chief' or 'owner'
        session TEXT,
        about TEXT NOT NULL,                      -- 'lab' or '3ds-d2'
        title TEXT NOT NULL,
        text TEXT NOT NULL,
        task INTEGER,                             -- the task it came up in
        issue INTEGER,
        status TEXT NOT NULL DEFAULT 'proposed',  -- proposed, escalated, accepted, declined
        decided_by TEXT,
        decided INTEGER,
        reason TEXT
      );
    `);
  },
  // What the proposals of 2026-12-27 asked for (#224): an agent that updates by itself when it is
  // not at the lab's commit (a switch an agent, on unless said), the task clones it holds and one
  // asked to be dropped, its sessions kept, and what the chief is to be told of.
  (db) => {
    db.exec(`
      ALTER TABLE agents ADD COLUMN auto_update INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE agents ADD COLUMN auto_tried TEXT;
      ALTER TABLE agents ADD COLUMN clones TEXT;
      ALTER TABLE tasks ADD COLUMN drop_clone INTEGER;
      CREATE TABLE agent_sessions (
        id TEXT PRIMARY KEY,
        agent TEXT NOT NULL,
        opened INTEGER NOT NULL,
        last INTEGER NOT NULL,
        ended INTEGER,
        commit_at TEXT
      );
      CREATE TABLE chief_events (
        id INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        ref TEXT NOT NULL,
        text TEXT NOT NULL
      );
    `);
  },
  // What a task cost its coding agent (#224, proposal 20): tokens and time, a round at a time. And
  // what became of an accepted proposal: the tasks given for it, or that it was built without one.
  (db) => {
    db.exec(`
      ALTER TABLE tasks ADD COLUMN usage TEXT;
      ALTER TABLE proposals ADD COLUMN built INTEGER;
      ALTER TABLE proposals ADD COLUMN built_note TEXT;
      CREATE TABLE proposal_tasks (
        proposal INTEGER NOT NULL,
        task INTEGER NOT NULL,
        PRIMARY KEY (proposal, task)
      );
    `);
  },
  // A task's own time limit (#224): the most minutes a round's coding agent takes.
  (db) => {
    db.exec("ALTER TABLE tasks ADD COLUMN minutes INTEGER NOT NULL DEFAULT 60");
  },
  // The arena's address in a session (#224, proposal 25): two launches of one build must show the
  // same (issue #219's 64 KiB boundary), so it is kept beside the sizes the log lines give.
  (db) => {
    db.exec("ALTER TABLE sessions ADD COLUMN arena_address TEXT");
  },
  // The lanes a followed commit is given, by what it changed (proposal 88): why a job has the
  // lanes it has, kept with it and shown beside it on the Tests page.
  (db) => {
    db.exec("ALTER TABLE test_jobs ADD COLUMN lane_note TEXT");
  },
  // The agents' word on a proposal of the chief's (#224): each agent with a coding agent is asked
  // for its view between its tasks, and the views are kept with the proposal, advice only. A row
  // is made when the view is asked and filled when the answer comes; what the round cost its
  // coding agent is kept as a task's round's is.
  (db) => {
    db.exec(`
      CREATE TABLE proposal_views (
        id INTEGER PRIMARY KEY,
        proposal INTEGER NOT NULL,
        agent TEXT NOT NULL,                     -- the machine asked
        session TEXT,                            -- the agent's session that was asked
        status TEXT NOT NULL DEFAULT 'asked',   -- asked, answered, failed
        stance TEXT,                             -- for, against, unsure; null: none said
        text TEXT,                               -- the answer, a few lines
        kind TEXT,                               -- the coding agent's kind, where known
        model TEXT,                              -- its model, where known
        usage TEXT,                              -- JSON: what the round cost (a task's RoundUsage)
        out_dir TEXT,                            -- the round's folder here
        asked INTEGER NOT NULL,
        answered INTEGER,
        error TEXT,
        UNIQUE (proposal, agent)
      );
    `);
  },
  // A task sent on after an interruption (task 84): the round's words say the clone was left in
  // the middle and to look at git status first. Set when an interrupted task is offered again,
  // read and cleared when it is taken. And quiet_since (a task, a tests job): when the agent was
  // last heard from before it went quiet — the watch keeps it, so that the call that says the
  // work is still running can say how long the agent was away, however many calls came in
  // between (a note relayed, a file sent).
  (db) => {
    db.exec(`
      ALTER TABLE tasks ADD COLUMN was_interrupted INTEGER;
      ALTER TABLE tasks ADD COLUMN quiet_since INTEGER;
      ALTER TABLE test_jobs ADD COLUMN quiet_since INTEGER;
    `);
  },
  // A task recovered after its machine started again in the middle of a round (task 85):
  // recoveries — how many times the lab recovered it by itself since the last round ended (the
  // once-only limit: a second interruption with no round ending in between waits for the chief);
  // recovery — the mark set when the task is offered for a recovery, read and cleared when it is
  // taken ({at, outcome, reason, by, what}); scan — the last scan and the outcome chosen, kept so
  // the Tasks page shows what the scan found beside the three choices.
  (db) => {
    db.exec(`
      ALTER TABLE tasks ADD COLUMN recoveries INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tasks ADD COLUMN recovery TEXT;
      ALTER TABLE tasks ADD COLUMN scan TEXT;
    `);
  },
];
export const SCHEMA_VERSION = MIGRATIONS.length;

export function openDb(file: string = DEFAULT_DB): DatabaseSync {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;");
  const at = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (at > MIGRATIONS.length) throw new Error(`${file} is of schema ${at}; this dashboard knows up to ${MIGRATIONS.length}`);
  for (let v = at; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    try {
      MIGRATIONS[v](db);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  // (A database made before a console was a target: the two columns are added, empty.)
  const cols = new Set((db.prepare("PRAGMA table_info(experiments)").all() as { name: string }[]).map((c) => c.name));
  if (!cols.has("host")) db.exec("ALTER TABLE experiments ADD COLUMN host TEXT");
  if (!cols.has("port")) db.exec("ALTER TABLE experiments ADD COLUMN port INTEGER");
  if (!cols.has("character")) db.exec("ALTER TABLE experiments ADD COLUMN character TEXT");
  if (!cols.has("fresh")) db.exec("ALTER TABLE experiments ADD COLUMN fresh INTEGER");
  // A metric the parser has learnt since the table was made: its column is added here, empty for
  // the sessions already in, so a new line of the log costs no migration.
  const have = new Set((db.prepare("PRAGMA table_info(windows)").all() as { name: string }[]).map((r) => r.name));
  for (const [n, ty] of WINDOW_COLUMNS) if (!have.has(n)) db.exec(`ALTER TABLE windows ADD COLUMN ${n} ${ty}`);
  return db;
}

export interface SessionRow {
  id: number; label: string; source: string; build_id: string | null; source_id: string | null; aot_id: string | null;
  version: string | null; cpu: string | null; environment: string | null; started_at: number | null; duration_s: number;
  outcome: string | null; layout: string | null; heap_kib: number | null; linear_kib: number | null;
  app_memory_kib: number | null; beyond_arena_kib: number | null; arena_address: string | null; sprite_cache_kib: number | null;
  sound_memory_kib: number | null; settings: Record<string, string | string[]>; file_path: string; file_size: number;
  file_hash: string; ingested_at: number; notes: string; tags: string[];
  agent: string | null;   // the machine it was measured on, where that is known
}

function json<T>(s: unknown, otherwise: T): T {
  try { return typeof s === "string" ? JSON.parse(s) : otherwise; } catch { return otherwise; }
}

function toSession(r: Record<string, unknown>): SessionRow {
  return { ...(r as unknown as SessionRow), settings: json(r.settings, {}), tags: json(r.tags, []) };
}

export function listSessions(db: DatabaseSync): SessionRow[] {
  return (db.prepare("SELECT * FROM sessions ORDER BY started_at DESC, id DESC").all() as Record<string, unknown>[]).map(toSession);
}

export function getSession(db: DatabaseSync, id: number): SessionRow | null {
  const r = db.prepare("SELECT * FROM sessions WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return r ? toSession(r) : null;
}

export function getWindows(db: DatabaseSync, id: number): Window[] {
  return db.prepare("SELECT * FROM windows WHERE session_id = ? ORDER BY seq").all(id) as unknown as Window[];
}

export function getEvents(db: DatabaseSync, id: number): (LogEvent & { id: number })[] {
  const rows = db.prepare("SELECT id, t, kind, text, data FROM events WHERE session_id = ? ORDER BY t, id").all(id) as Record<string, unknown>[];
  return rows.map((r) => ({ id: r.id as number, t: r.t as number, kind: r.kind as string, text: r.text as string, data: json(r.data, null) }));
}

export interface FileFacts { path: string; size: number; hash: string }

/**
 * Puts a parsed session in. A session from the same file path (a log that has grown since) is
 * replaced, and keeps the label, notes and tags a person gave it.
 */
export function insertSession(db: DatabaseSync, s: ParsedSession, file: FileFacts, label: string): number {
  const old = db.prepare("SELECT id, label, notes, tags, agent FROM sessions WHERE file_path = ?").get(file.path) as
    { id: number; label: string; notes: string; tags: string; agent: string | null } | undefined;
  db.exec("BEGIN");
  try {
    if (old) db.prepare("DELETE FROM sessions WHERE id = ?").run(old.id);
    const r = db.prepare(`
      INSERT INTO sessions (id, label, source, build_id, source_id, aot_id, version, cpu, environment, started_at,
        duration_s, outcome, layout, heap_kib, linear_kib, app_memory_kib, beyond_arena_kib, arena_address, sprite_cache_kib,
        sound_memory_kib, settings, file_path, file_size, file_hash, ingested_at, notes, tags, agent)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      old?.id ?? null, old?.label ?? label, s.source, s.build_id, s.source_id, s.aot_id, s.version, s.cpu, s.environment,
      s.started_at, s.duration_s, s.outcome, s.layout, s.heap_kib, s.linear_kib, s.app_memory_kib, s.beyond_arena_kib,
      s.arena_address, s.sprite_cache_kib, s.sound_memory_kib, JSON.stringify(s.settings), file.path, file.size, file.hash,
      Math.floor(Date.now() / 1000), old?.notes ?? "", old?.tags ?? "[]", old?.agent ?? null);
    const id = Number(r.lastInsertRowid);
    const names = WINDOW_COLUMNS.map(([n]) => n);
    const win = db.prepare(`INSERT INTO windows (session_id, seq, t, ${names.join(", ")}) VALUES (?, ?, ?, ${names.map(() => "?").join(", ")})`);
    s.windows.forEach((w, i) => win.run(id, i, w.t, ...names.map((n) => w[n] ?? null)));
    const ev = db.prepare("INSERT INTO events (session_id, t, kind, text, data) VALUES (?, ?, ?, ?, ?)");
    for (const e of s.events) ev.run(id, e.t, e.kind, e.text, e.data ? JSON.stringify(e.data) : null);
    db.exec("COMMIT");
    return id;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function editSession(db: DatabaseSync, id: number, edit: { label?: string; notes?: string; tags?: string[] }): boolean {
  if (!getSession(db, id)) return false;
  if (typeof edit.label === "string" && edit.label.trim()) db.prepare("UPDATE sessions SET label = ? WHERE id = ?").run(edit.label.trim().slice(0, 200), id);
  if (typeof edit.notes === "string") db.prepare("UPDATE sessions SET notes = ? WHERE id = ?").run(edit.notes.slice(0, 20000), id);
  if (Array.isArray(edit.tags)) {
    const tags = [...new Set(edit.tags.filter((t) => typeof t === "string").map((t) => t.trim().slice(0, 40)).filter(Boolean))];
    db.prepare("UPDATE sessions SET tags = ? WHERE id = ?").run(JSON.stringify(tags), id);
  }
  return true;
}
