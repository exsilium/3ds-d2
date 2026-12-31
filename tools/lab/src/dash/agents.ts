// The lab's side of its agents (#195): machines that register, ask for work, run an experiment with
// the session script as this one does, and send what it left. src/agent/main.ts is the other side.
//
// Who calls (#224): a machine has a token of its own, made on the lab's machine for its name
// (build/lab/agent-tokens/<name>, src/dash/agent-token.ts) and copied to it by hand, once. An
// agent's process shows it once, at its start, and is given a session's token for it: every call
// after that carries the session's, and the lab knows from it which machine calls and which of
// its sessions. An agent's name is the credential's: one in a request that is another's is
// refused. A machine is put out by removing its file, its sessions with it. A machine renamed
// keeps its history: every row that holds its name moves to the new one, its token's file with
// it (rename, below), and its live sessions end.
//
// The dashboard has no notion of a user, and an agent takes work and writes files here. Nothing
// an agent is told is a command line: a job is a profile's name, a target, a time and the like,
// the words the page itself can ask for.
//
// An experiment's files come into its own folder as they are made (the bot's record and the
// pictures while it runs, the logs at its end), so the pages read a far run as a near one.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { AGENT_NAME } from "./experiments.ts";
import type { Core, Experiment } from "./experiments.ts";
import type { Tests, TestsJob } from "./tests.ts";
import { Refused } from "./refused.ts";
import type { PackageHeld, PackageText, Packages } from "./package.ts";
import type { TaskJob, ViewJob, Work } from "./work.ts";
import { CHARACTER, PROFILE_NAME, ownProfilesDir } from "./solo.ts";

export const PROTOCOL = 1;
/** An agent not heard from this long while it runs an experiment: the experiment has failed. */
export const SILENT_S = 120;
const SILENT = "the agent went silent";
/** A file's path in an experiment's folder or a character's, as an agent names it. */
const REL = /^[A-Za-z0-9._-][A-Za-z0-9._ -]{0,119}(\/[A-Za-z0-9._-][A-Za-z0-9._ -]{0,119}){0,5}$/;
const FILE_MOST = 1 << 30, FOLDER_MOST = 4 * 2 ** 30, CHARACTER_MOST = 64 << 20;

/**
 * The single files of dist/ the lab gives an agent that has none, beside the saves: what a run needs
 * and a clone does not have, which is the keeper's own and not the game's. dspfirm.cdc: the sound
 * firmware an emulated console plays with (scripts/run-game-azahar.sh puts it on the card); without
 * it the game there is silent and its sounds' figures say nothing.
 */
export const GIVEN = ["dspfirm.cdc"];

export interface Job {
  id: number; target: string; profile: string; mode: string; seconds: number; runs: number;
  entry: string | null; cia: string | null; character: string | null; fresh: boolean; commit: string | null;
  /** A profile made in the lab's page, which the agent's checkout does not have: its file, to be checked again there. */
  profile_def: Record<string, unknown> | null;
}
export interface CharacterFiles { name: string; files: { path: string; b64: string }[] }

export interface Agents {
  /** Where the machines' tokens are, a file a machine, named as it is. */
  tokensDir: string;
  /** A token for a machine, made and written to its file (an old one of its is replaced): the lab's owner's to copy there. */
  mint(name: string): { file: string; token: string };
  /** The machines that have a token: by name, with the token's fingerprint (never the token) and when it was made. */
  tokens(): { name: string; fingerprint: string; made: number; sessions: number }[];
  /** A machine put out: its token's file removed, its sessions with it. */
  revoke(name: string): { removed: boolean };
  /**
   * An agent renamed, its history with it (#224): every row that holds its name moves to the new
   * one, its token's file with it, its live sessions ended. One transaction, all of it or none.
   * Refused while the old name has work running, for the lab's own machine, and for a name that
   * is not an agent's. The new name is nobody's (a plain rename) or an agent's already (the two
   * are one machine: the old one's history goes to it and its record is removed).
   */
  rename(from: string, to: unknown): { from: string; to: string; merged: boolean; moved: Record<string, number>; token: string };
  /** Whether an agent updates by itself when it is not at the lab's commit (#224): set from the lab's own machine. */
  setAuto(name: string, on: boolean): { name: string; auto_update: boolean };
  /** The agents' sessions the lab has seen, the latest first. */
  sessionsKept(): SessionKept[];
  /** A machine's token, shown at an agent's start: a session of its own, or nothing if the token is no machine's. */
  openSession(given: string | undefined): { agent: string; session: string; token: string; expires: number } | null;
  /** Who calls with these words after "Bearer ": a live session's machine and the session, or nothing. */
  identify(given: string | undefined): { name: string; session: string } | null;
  /** Every token the lab holds, the machines' and the live sessions': what is never written anywhere. */
  secrets(): string[];
  register(b: Record<string, unknown>): { name: string; protocol: number; silent_s: number };
  /** An agent asks: its job if it has none, and whether the one it runs is to stop. */
  poll(b: Record<string, unknown>): { job: Job | null; cancel: boolean; tests?: TestsJob | null; package?: PackageHeld; update?: boolean; auto?: string; drop?: number[]; task?: TaskJob | null; view?: ViewJob | null };
  /** An agent is asked to pull its checkout and start again (#224): told the next time it has no work. */
  askUpdate(name: string): { asked: number };
  /** What an agent says of an update it was asked for: it starts again after saying it, where it can;
   * refused: the new checkout did not start, and it stays on the code it has (#224). */
  updated(name: string, b: Record<string, unknown>): { ok: true };
  /** The package's texts for an agent (#224), which is noted as given them. */
  packageFor(name: string): { common: PackageText | null; own: PackageText | null };
  /** Whether an agent, by name, has registered and is not the lab's own machine: its name, or a refusal. */
  known(name: unknown): string;
  seen(name: string): void;
  file(name: string, id: number, rel: string, offset: number, bytes: Buffer): { size: number };
  characterOut(name: string, id: number): CharacterFiles;
  characterIn(name: string, id: number, b: Record<string, unknown>): { kept: number };
  done(name: string, id: number, b: Record<string, unknown>): { status: string };
  baseline(name: string, b: Record<string, unknown>): { ok: true };
  /** The save folders a session starts from (dist/save here), by name; and one's files, for a machine that has none. */
  saves(): { names: string[]; files: string[] };
  /** One of the single files the lab gives beside the saves (GIVEN), from its dist/. */
  given(name: string): { name: string; b64: string };
  save(name: string): CharacterFiles;
  /** The game's own files here (dist/game), for a machine of the lab's that has none: their names, sizes and sums. */
  game(): Promise<{ files: { name: string; size: number; sha256: string }[] }>;
  /** One of them, by name: where it is and how long. */
  gameFile(name: string): { file: string; size: number };
  stop(): void;
}

function safeRel(rel: unknown): string {
  if (typeof rel !== "string" || !REL.test(rel) || rel.split("/").some((p) => p === "." || p === ".." || p.startsWith(".."))) throw new Refused(400, "path: a file's name inside the folder");
  return rel;
}

/** The files of a folder, the small ones' bytes with them. */
export function readTree(dir: string, most = CHARACTER_MOST): { path: string; b64: string }[] {
  const out: { path: string; b64: string }[] = [];
  let total = 0;
  const walk = (rel: string) => {
    for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) walk(r);
      else if (d.isFile() && REL.test(r)) {
        const bytes = fs.readFileSync(path.join(dir, r));
        total += bytes.length;
        if (total > most) throw new Refused(413, "the character's folder is larger than is sent");
        out.push({ path: r, b64: bytes.toString("base64") });
      }
    }
  };
  if (fs.existsSync(dir)) walk("");
  return out;
}
/** Such files written under a folder that is not there yet. */
export function writeTree(dir: string, files: unknown): number {
  if (!Array.isArray(files) || files.length > 4000) throw new Refused(400, "files: a list of {path, b64}");
  let total = 0;
  for (const f of files as { path?: unknown; b64?: unknown }[]) {
    const rel = safeRel(f?.path);
    if (typeof f.b64 !== "string") throw new Refused(400, "files: each with its bytes in b64");
    const bytes = Buffer.from(f.b64, "base64");
    total += bytes.length;
    if (total > CHARACTER_MOST) throw new Refused(413, "more than a character's folder holds");
    const to = path.join(dir, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, bytes);
  }
  return files.length;
}
/** An agent's file into a job's folder: from its start (replacing what was there) or on from where the last sending ended. */
export function putFile(outDir: string, relGiven: unknown, offset: number, bytes: Buffer): { size: number } {
  const rel = safeRel(relGiven);
  if (!Number.isInteger(offset) || offset < 0 || offset + bytes.length > FILE_MOST) throw new Refused(400, "offset: where the bytes go in the file");
  const to = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const size = (() => { try { return fs.statSync(to).size; } catch { return 0; } })();
  // A file from its start replaces what was there; more of one goes where the last ended.
  if (offset !== 0 && offset !== size) throw new Refused(409, `offset: ${rel} is ${size} bytes here`);
  if (offset === 0) {
    const tmp = `${to}.part`;
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, to);   // (a picture is never read half written)
  } else fs.appendFileSync(to, bytes);
  let total = 0;
  const sum = (d: string) => { for (const x of fs.readdirSync(d, { withFileTypes: true })) { if (x.isDirectory()) sum(path.join(d, x.name)); else total += fs.statSync(path.join(d, x.name)).size; } };
  if (offset === 0 && bytes.length > (8 << 20)) { sum(outDir); if (total > FOLDER_MOST) throw new Refused(413, "the job's folder is full"); }
  return { size: offset + bytes.length };
}
/** A machine's token, made and written to its file under a lab's root (build/lab/agent-tokens/<name>, its owner's alone). */
export function mintToken(root: string, name: string): { file: string; token: string } {
  if (!AGENT_NAME.test(name)) throw new Refused(400, "name: the machine's, of letters, digits, ., - and _");
  const dir = path.join(root, "build/lab/agent-tokens");
  const token = crypto.randomBytes(32).toString("base64url");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // (Written beside and moved over: the folder is seen to have changed, and an old token of its is out.)
  const file = path.join(dir, name), tmp = path.join(dir, `.${name}.${process.pid}`);
  fs.writeFileSync(tmp, token + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { file, token };
}
/** How long a session's token holds (an agent asks for another by itself), and how many a machine has at once. */
export const SESSION_S = 12 * 3600, SESSIONS_MOST = 8;
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

/** A file of the game's folder: a plain name, not hidden. */
const GAME_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export interface AgentsOpts {
  /** Whether a machine with no game files is given the lab's. */
  giveGame?: boolean;
  /** The commit the lab's own checkout is at now (12 characters), or nothing where that cannot be said. */
  head?: () => string | null;
}
export interface SessionKept { id: string; agent: string; opened: number; last: number; ended: number | null; commit_at: string | null }
export function startAgents(db: DatabaseSync, core: Core, tests?: Tests, packages?: Packages, work?: Work, o: AgentsOpts = {}): Agents {
  const giveGame = o.giveGame !== false;
  const sums = new Map<string, string>();
  const tokensDir = path.join(core.root, "build/lab/agent-tokens");
  const sha = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
  // The machines' tokens as their folder has them: read again when the folder has changed (a
  // file added, replaced or removed), so that a machine put out is out at its next call.
  let held = { stamp: -1, byHash: new Map<string, string>(), tokens: [] as string[] };
  const machines = () => {
    let stamp = 0;
    try { stamp = fs.statSync(tokensDir).mtimeMs; } catch { /* no machine yet */ }
    if (stamp === held.stamp) return held;
    const next = { stamp, byHash: new Map<string, string>(), tokens: [] as string[] };
    if (stamp) for (const f of fs.readdirSync(tokensDir)) {
      if (!AGENT_NAME.test(f) || f === core.localName) continue;
      let t = "";
      try { t = fs.readFileSync(path.join(tokensDir, f), "utf8").trim(); } catch { continue; }
      if (t.length < 32) continue;
      next.byHash.set(sha(t), f);
      next.tokens.push(t);
    }
    return (held = next);
  };
  // Sessions: in memory alone. A lab that starts again has none, and its agents ask anew.
  // (A session is of the machine's token that opened it: that token gone, by its file's removal
  // or another made for the name, the session is over, whatever the name has since.)
  interface Session { agent: string; id: string; token: string; expires: number; of: string }
  const sessions = new Map<string, Session>();
  const live = (x: Session) => x.expires > core.now() && machines().byHash.get(x.of) === x.agent;
  const sweep = () => { for (const [k, x] of sessions) if (!live(x)) sessions.delete(k); };
  const secrets = () => { sweep(); return [...machines().tokens, ...[...sessions.values()].map((x) => x.token)]; };

  const seen = (name: string) => db.prepare("UPDATE agents SET last_seen = ? WHERE name = ?").run(core.now(), name);
  const known = (name: unknown): string => {
    if (typeof name !== "string" || !AGENT_NAME.test(name)) throw new Refused(400, "name: the agent's, of letters, digits, ., - and _");
    const r = db.prepare("SELECT local FROM agents WHERE name = ?").get(name) as { local: number } | undefined;
    if (!r) throw new Refused(404, `no agent ${name} has registered: register first`);
    if (r.local) throw new Refused(409, `${name} is the lab's own machine, which the server runs itself`);
    return name;
  };
  // Its experiment, running there; or one that failed for the agent's silence, which it may still bring.
  const mine = (name: string, id: number): Experiment => {
    const e = Number.isInteger(id) ? core.row(id) : undefined;
    if (!e || e.agent !== name) throw new Refused(404, `no experiment ${id} of ${name}'s`);
    const late = e.status === "failed" && e.error === SILENT;
    if (e.status !== "running" && e.status !== "cancelled" && !late) throw new Refused(409, `experiment ${id} is ${e.status}`);
    return e;
  };
  const charDir = (name: string) => path.join(core.root, "build/lab/chars", name);

  // An agent that stopped asking while it ran an experiment: the experiment is failed, its
  // character back with the lab as it was. What the agent brings later is still taken.
  const watch = setInterval(() => {
    const rows = db.prepare(`
      SELECT e.id FROM experiments e JOIN agents a ON a.name = e.agent
      WHERE e.status = 'running' AND a.local = 0 AND a.last_seen < ?`).all(core.now() - SILENT_S) as { id: number }[];
    for (const r of rows) core.set(r.id, { status: "failed", ended: core.now(), error: SILENT });
  }, 5000);
  watch.unref();

  return {
    tokensDir,
    secrets,
    mint(name) {
      if (typeof name !== "string" || !AGENT_NAME.test(name)) throw new Refused(400, "name: the machine's, of letters, digits, ., - and _");
      if (name === core.localName) throw new Refused(409, `${name} is the lab's own machine, which needs no token`);
      const made = mintToken(core.root, name);
      held.stamp = -1;
      return made;
    },
    tokens() {
      sweep();
      const out: { name: string; fingerprint: string; made: number; sessions: number }[] = [];
      for (const [hash, name] of machines().byHash) {
        let made = 0;
        try { made = Math.floor(fs.statSync(path.join(tokensDir, name)).mtimeMs / 1000); } catch { /* removed meanwhile */ }
        out.push({ name, fingerprint: hash.slice(0, 12), made, sessions: [...sessions.values()].filter((x) => x.agent === name).length });
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    },
    revoke(name) {
      if (typeof name !== "string" || !AGENT_NAME.test(name)) throw new Refused(400, "name: the machine's, of letters, digits, ., - and _");
      const file = path.join(tokensDir, name);
      const removed = fs.existsSync(file);
      fs.rmSync(file, { force: true });
      held.stamp = -1;
      sweep();
      return { removed };
    },
    rename(from, to) {
      const word = (v: unknown, what: string): string => {
        if (typeof v !== "string" || !AGENT_NAME.test(v)) throw new Refused(400, `${what}: the agent's, of letters, digits, ., - and _`);
        return v;
      };
      const a = word(from, "name"), b = word(to, "to");
      if (a === b) throw new Refused(400, "to: another name than the agent's own");
      if (b === core.localName) throw new Refused(409, `${b} is the lab's own machine, which the server runs itself`);
      const old = db.prepare("SELECT * FROM agents WHERE name = ?").get(a) as Record<string, unknown> | undefined;
      if (!old) throw new Refused(404, `no agent ${a} has registered`);
      if (old.local === 1) throw new Refused(409, `${a} is the lab's own machine, which the server runs itself`);
      // Work in flight is not moved under it: an experiment running, a tests job running, a task
      // being worked on. (Queued and offered work goes with the name, and is taken when the agent
      // is started again under the new one.)
      const busy = [
        ...(db.prepare("SELECT id FROM experiments WHERE agent = ? AND status = 'running'").all(a) as { id: number }[]).map((r) => `experiment ${r.id}`),
        ...(db.prepare("SELECT id FROM test_jobs WHERE agent = ? AND status IN ('running', 'quiet')").all(a) as { id: number }[]).map((r) => `tests job ${r.id}`),
        ...(db.prepare("SELECT id FROM tasks WHERE agent = ? AND status IN ('working', 'quiet')").all(a) as { id: number }[]).map((r) => `task ${r.id}`),
      ];
      if (busy.length) throw new Refused(409, `${a} has work running (${busy.slice(0, 3).join(", ")}${busy.length > 3 ? ", …" : ""}): it ends before the name is changed`);
      const target = db.prepare("SELECT * FROM agents WHERE name = ?").get(b) as Record<string, unknown> | undefined;
      if (target?.local === 1) throw new Refused(409, `${b} is the lab's own machine, which the server runs itself`);
      const merged = !!target;
      const fileOf = (n: string) => path.join(tokensDir, n);
      // A token file with no agent behind it speaks for the name too: the new name is nobody's
      // only where neither an agent nor a file of it is.
      if (!merged && fs.existsSync(fileOf(b))) throw new Refused(409, `${b} has a token but no agent under it: the name is spoken for`);
      // The token's file goes with the name, so that the agent started again with the new --name
      // is let in: the token's text is unchanged, and the lab knows it by the file's name. In a
      // merge the new name has its own file already: the old one's is removed, and the agent
      // working under the new name keeps its token. A name with no file has nothing to move.
      const fromFile = fileOf(a), toFile = fileOf(b);
      let token = "none", undo: () => void = () => {};
      if (fs.existsSync(fromFile)) {
        if (merged && fs.existsSync(toFile)) {
          const bytes = fs.readFileSync(fromFile);
          fs.rmSync(fromFile);
          token = "removed";
          undo = () => fs.writeFileSync(fromFile, bytes, { mode: 0o600 });
        } else {
          fs.renameSync(fromFile, toFile);
          token = "renamed";
          undo = () => fs.renameSync(toFile, fromFile);
        }
      }
      const moved: Record<string, number> = {};
      db.exec("BEGIN");
      try {
        // Its live sessions end: the kept rows say so (the in-memory ones are dropped below).
        db.prepare("UPDATE agent_sessions SET ended = last WHERE agent = ? AND ended IS NULL").run(a);
        const move = (table: string, column: string) => { moved[table] = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(b, a).changes; };
        move("experiments", "agent");
        move("sessions", "agent");
        move("test_jobs", "agent");
        move("tasks", "agent");
        move("messages", "author");
        move("proposals", "author");
        move("agent_sessions", "agent");
        // A label made from the name goes with it ("baseline of <name> at <commit>"); free text
        // that mentions a name is left as it is. (GLOB: a name holds no * ? [ ].)
        moved.labels = db.prepare(`UPDATE experiments SET label = 'baseline of ' || ? || substr(label, length('baseline of ' || ?) + 1)
          WHERE agent = ? AND label GLOB 'baseline of ' || ? || ' at *'`).run(b, a, b, a).changes;
        // The package's own texts are scoped by the name. In a merge, a version the new name has
        // already is the new name's text; the old one's row of that version is dropped.
        db.prepare("DELETE FROM packages WHERE scope = ? AND version IN (SELECT version FROM packages WHERE scope = ?)").run(a, b);
        moved.packages = db.prepare("UPDATE packages SET scope = ? WHERE scope = ?").run(b, a).changes;
        if (merged) {
          // The two are one machine: the new name's record stands, with the old one's history
          // moved to it. Its own baseline if it has one, else the old one's; the earlier of the
          // two first seen, the later last heard from.
          const t = target!;
          db.prepare("UPDATE agents SET baseline = ?, registered = ?, last_seen = ? WHERE name = ?").run(
            (t.baseline as string | null) ?? (old.baseline as string | null),
            Math.min(t.registered as number, old.registered as number),
            Math.max(t.last_seen as number, old.last_seen as number),
            b);
          db.prepare("DELETE FROM agents WHERE name = ?").run(a);
        } else {
          // A plain rename: the same record under the new name, its live session ended.
          db.prepare("UPDATE agents SET name = ?, session = NULL WHERE name = ?").run(b, a);
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        undo();
        throw e;
      }
      for (const [k, x] of sessions) if (x.agent === a) sessions.delete(k);
      held.stamp = -1;
      return { from: a, to: b, merged, moved, token };
    },
    openSession(given) {
      if (!given) return null;
      // (Looked up by its hash: nothing is compared a character at a time.)
      const agent = machines().byHash.get(sha(given));
      if (!agent) return null;
      sweep();
      // (A machine's sessions are few: an agent that starts over and over does not fill the lab.)
      const own = [...sessions.entries()].filter(([, x]) => x.agent === agent);
      for (const [k] of own.slice(0, Math.max(0, own.length - (SESSIONS_MOST - 1)))) sessions.delete(k);
      const x: Session = { agent, id: `s${crypto.randomBytes(4).toString("hex")}`, token: `s.${crypto.randomBytes(32).toString("base64url")}`, expires: core.now() + SESSION_S, of: sha(given) };
      sessions.set(sha(x.token), x);
      db.prepare("UPDATE agents SET session = ? WHERE name = ?").run(x.id, agent);
      // (Kept: when it began, and when the one before it was last heard.)
      db.prepare("UPDATE agent_sessions SET ended = last WHERE agent = ? AND ended IS NULL").run(agent);
      db.prepare("INSERT INTO agent_sessions (id, agent, opened, last) VALUES (?, ?, ?, ?)").run(x.id, agent, core.now(), core.now());
      return { agent, session: x.id, token: x.token, expires: x.expires };
    },
    identify(given) {
      const x = given ? sessions.get(sha(given)) : undefined;
      if (!x || !live(x)) return null;
      db.prepare("UPDATE agent_sessions SET last = ? WHERE id = ? AND last < ?").run(core.now(), x.id, core.now() - 20);
      return { name: x.agent, session: x.id };
    },
    setAuto(name, on) {
      const n = known(name);
      db.prepare("UPDATE agents SET auto_update = ?, auto_tried = NULL WHERE name = ?").run(on ? 1 : 0, n);
      return { name: n, auto_update: on };
    },
    sessionsKept() {
      return db.prepare("SELECT * FROM agent_sessions ORDER BY opened DESC, rowid DESC LIMIT 200").all() as unknown as SessionKept[];
    },
    known,
    seen(name) { seen(name); },
    askUpdate(name) {
      const n = known(name);
      const at = core.now();
      db.prepare("UPDATE agents SET update_asked = ? WHERE name = ?").run(at, n);
      return { asked: at };
    },
    updated(name, b) {
      const n = known(name);
      seen(n);
      const word = (v: unknown, most: number) => (typeof v === "string" ? v.replace(/[^\x20-\x7e]/g, " ").slice(0, most) : "");
      const scrub = (t: string) => secrets().reduce((s, x) => s.split(x).join("[the lab's token: taken out]"), t);
      const refused = word(b.refused, 300);
      db.prepare("UPDATE agents SET update_asked = NULL, updated = ? WHERE name = ?").run(JSON.stringify({
        at: core.now(), ok: b.ok === true, from: word(b.from, 40), to: word(b.to, 40), said: scrub(word(b.said, 300)), restarts: b.restarts === true,
        ...(refused ? { refused: scrub(refused) } : {}),
      }), n);
      return { ok: true };
    },
    packageFor(name) {
      const n = known(name);
      seen(n);
      if (!packages) throw new Refused(404, "this lab has no package");
      return packages.give(n);
    },
    register(b) {
      if (typeof b.name !== "string" || !AGENT_NAME.test(b.name)) throw new Refused(400, "name: the agent's, of letters, digits, ., - and _");
      if (b.protocol !== PROTOCOL) throw new Refused(409, `protocol: this lab speaks ${PROTOCOL}, the agent ${String(b.protocol).slice(0, 12)}: the two checkouts are of different times`);
      if (b.name === core.localName) throw new Refused(409, `name: ${b.name} is the lab's own machine; another name (--name)`);
      const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
      const spec = JSON.stringify(obj(b.spec)), can = JSON.stringify(obj(b.can));
      if (spec.length > 65536 || can.length > 8192) throw new Refused(413, "spec: more than a machine's description");
      // (last_seen is not refreshed here: it is when the agent was last heard from *asking*, and
      // a call that says a running task is still running says how long the agent was away — from
      // before it started again, not from this register. The first poll after refreshes it.)
      db.prepare(`
        INSERT INTO agents (name, local, protocol, spec, can, registered, last_seen) VALUES (?, 0, ?, ?, ?, ?, ?)
        ON CONFLICT (name) DO UPDATE SET protocol = excluded.protocol, spec = excluded.spec, can = excluded.can`)
        .run(b.name, PROTOCOL, spec, can, core.now(), core.now());
      if (typeof b.session === "string") {
        db.prepare("UPDATE agents SET session = ? WHERE name = ?").run(b.session, b.name);
        const at = (obj(b.spec) as { repo?: { commit?: unknown } }).repo?.commit;
        db.prepare("UPDATE agent_sessions SET commit_at = ? WHERE id = ?").run(typeof at === "string" ? at.slice(0, 40) : null, b.session);
      }
      return { name: b.name, protocol: PROTOCOL, silent_s: SILENT_S };
    },
    poll(b) {
      const name = known(b.name);
      // (When the agent was last heard from before this call: a quiet task or job its call says
      // is still running goes back to working, and the thread says how long it was away.)
      const heard = (db.prepare("SELECT last_seen FROM agents WHERE name = ?").get(name) as { last_seen: number }).last_seen;
      seen(name);
      // (A tests job it runs, #210: asked the same way whether to stop.)
      if (b.running_tests != null) return { job: null, cancel: tests ? tests.stopAsked(name, Number(b.running_tests), heard) : true };
      // (A task its coding agent works on, #224: the same.)
      if (b.running_task != null) return { job: null, cancel: work ? work.stopAsked(name, Number(b.running_task), heard) : true };
      // (A view round on a proposal of the chief's, #224: the same; a decided proposal ends it.)
      if (b.running_view != null) return { job: null, cancel: work ? work.viewStopAsked(name, Number(b.running_view)) : true };
      if (b.running != null) {
        const e = core.row(Number(b.running));
        // (One it does not know of any more, removed here meanwhile, is to stop as well.)
        return { job: null, cancel: !e || e.agent !== name || e.status === "cancelled" };
      }
      // A run of its own the lab still holds as running, which the agent no longer has: it ended
      // there without a word (the agent was restarted, its machine with it). An unfinished run's
      // result means nothing; it may be queued again by whoever asked for it.
      for (const r of db.prepare("SELECT id FROM experiments WHERE status = 'running' AND agent = ?").all(name) as { id: number }[])
        core.set(r.id, { status: "failed", ended: core.now(), error: "its machine started again" });
      tests?.lost(name);
      // (A task is taken up only from what the agent says it left: one that says what it found
      // gets the interrupted flow (task 84); one that says nothing — an agent of an older
      // checkout — keeps the old answer. A poll with nothing running is also what an agent sends
      // between taking a task and starting on it, so this is asked only of one that says it has
      // just begun.)
      if (b.began === true) {
        if (Array.isArray(b.left)) work?.began(name, b.left);
        else work?.lost(name);
      }
      // The task clones it holds, when it says (#224), and the ones it is to remove.
      let held: number[] | null = null;
      if (Array.isArray(b.clones)) {
        const list = (b.clones as Record<string, unknown>[]).slice(0, 200).filter((c) => Number.isInteger(c?.task) && Number.isFinite(c?.bytes))
          .map((c) => ({ task: c.task as number, bytes: Math.max(0, Math.round(c.bytes as number)), pushed: c.pushed === true,
            ...(typeof c.aside === "string" && c.aside ? { aside: c.aside.replace(/[^\x20-\x7e]/g, "?").slice(0, 120) } : {}) }));
        db.prepare("UPDATE agents SET clones = ? WHERE name = ?").run(JSON.stringify({ at: core.now(), list }), name);
        held = list.map((c) => c.task);
      }
      const drop = work ? work.drops(name, held) : [];
      // Asked to update itself: before any more work, so that the work is done by the new one.
      const me = db.prepare("SELECT update_asked, auto_update, auto_tried, spec FROM agents WHERE name = ?").get(name) as { update_asked: number | null; auto_update: number; auto_tried: string | null; spec: string };
      if (me.update_asked != null) return { job: null, cancel: false, update: true, drop };
      // Not at the lab's commit, and it updates by itself: told once for each commit of the lab's
      // (one it cannot reach, the lab's not being pushed, is not asked for again and again).
      const head = o.head?.() ?? null;
      if (head && me.auto_update && me.auto_tried !== head) {
        let at: string | null = null;
        try { at = (JSON.parse(me.spec) as { repo?: { commit?: string } }).repo?.commit ?? null; } catch { /* none said */ }
        if (at && at !== head) {
          db.prepare("UPDATE agents SET auto_tried = ? WHERE name = ?").run(head, name);
          return { job: null, cancel: false, update: true, auto: head, drop };
        }
      }
      const can = JSON.parse((db.prepare("SELECT can FROM agents WHERE name = ?").get(name) as { can: string }).can) as { targets?: string[] };
      const next = (db.prepare("SELECT * FROM experiments WHERE status = 'queued' AND agent = ? ORDER BY id").all(name) as unknown as Experiment[])
        .find((e) => (can.targets ?? []).includes(e.target));
      // No experiment waits for it: a commit's test lanes, if it runs those (an agent of a checkout
      // from before them never said so, and is not given one).
      // (The package's versions in force, #224: told while it has no work, which is when it reads them.)
      if (!next) {
        const t = (can as { tests?: boolean }).tests && tests ? tests.take(name) : null;
        // No experiment and no lanes: a task for its coding agent (#224), if it has one. Given with
        // the package's versions, which it brings up to date before it starts on it.
        const task = !t && (can as { work?: boolean }).work && work ? work.take(name) : null;
        // No task either: a view of a proposal of the chief's (#224), asked between its pieces of
        // work and never in place of a task that waits — a task comes first.
        const view = !t && !task && (can as { work?: boolean }).work && work ? work.viewFor(name) : null;
        return { job: null, cancel: false, tests: t, package: packages?.held(name), task, view, drop };
      }
      const dir = core.folder(next);
      fs.mkdirSync(dir, { recursive: true });
      let profile_def: Record<string, unknown> | null = null;
      if (PROFILE_NAME.test(next.profile)) {
        try { profile_def = JSON.parse(fs.readFileSync(path.join(ownProfilesDir(core.root), `${next.profile}.json`), "utf8")); } catch { /* one of the repository's */ }
      }
      const spec = (db.prepare("SELECT spec FROM agents WHERE name = ?").get(name) as { spec: string }).spec;
      core.set(next.id, { status: "running", started: core.now(), out_dir: dir, agent_spec: spec });
      return {
        cancel: false,
        job: {
          id: next.id, target: next.target, profile: next.profile, mode: next.mode, seconds: next.seconds, runs: next.runs,
          entry: next.entry, cia: next.cia, character: next.character, fresh: next.fresh === 1, commit: next.commit_asked,
          profile_def,
        },
      };
    },
    file(name, id, relGiven, offset, bytes) {
      known(name);
      seen(name);
      const e = mine(name, id);
      return putFile(e.out_dir!, relGiven, offset, bytes);
    },
    characterOut(name, id) {
      known(name);
      const e = mine(name, id);
      if (!e.character || !CHARACTER.test(e.character)) throw new Refused(404, `experiment ${id} plays no character of the lab's`);
      return { name: e.character, files: e.fresh ? [] : readTree(charDir(e.character)) };
    },
    characterIn(name, id, b) {
      known(name);
      seen(name);
      const e = mine(name, id);
      if (!e.character || !CHARACTER.test(e.character) || b.name !== e.character) throw new Refused(409, `experiment ${id} does not play that character`);
      // One that came out again meanwhile (the agent was silent, the experiment failed, another began):
      // what is brought late is kept beside it, not over it.
      const again = db.prepare("SELECT id FROM experiments WHERE character = ? AND id > ? LIMIT 1").get(e.character, id) as { id: number } | undefined;
      const dir = charDir(e.character);
      if (again) return { kept: writeTree(`${dir}.late-${id}.${stamp()}`, b.files) };
      const fresh = `${dir}.incoming-${id}`;
      fs.rmSync(fresh, { recursive: true, force: true });
      const kept = writeTree(fresh, b.files);
      if (!kept) { fs.rmSync(fresh, { recursive: true, force: true }); return { kept: 0 }; }   // (nothing came of the run: the lab's is as it was)
      if (fs.existsSync(dir)) fs.renameSync(dir, `${dir}.${stamp()}`);   // (kept aside, as a fresh start keeps the one before)
      fs.renameSync(fresh, dir);
      return { kept };
    },
    done(name, id, b) {
      known(name);
      seen(name);
      const e = mine(name, id);
      const code = Number.isInteger(b.code) ? (b.code as number) : null;
      const signal = typeof b.signal === "string" ? b.signal.slice(0, 16) : null;
      const ran: Partial<Experiment> = {};
      if (typeof b.commit === "string" && /^[0-9a-f]{7,40}$/.test(b.commit)) ran.ran_commit = b.commit;
      if (typeof b.dirty === "boolean") ran.ran_dirty = b.dirty ? 1 : 0;
      if (Object.keys(ran).length) core.set(id, ran);
      if (e.status === "failed") core.set(id, { status: "running", error: null });   // late, after its silence: taken all the same
      if (e.status !== "cancelled" && typeof b.problem === "string" && b.problem) {
        // What the agent could not do before the session began (a commit not there, a tree with changes).
        core.set(id, { status: "failed", ended: core.now(), exit_status: code, error: `on ${name}: ${b.problem.slice(0, 400)}` });
        return { status: "failed" };
      }
      core.finishRemote(id, code, signal);
      return { status: core.row(id)?.status ?? "gone" };
    },
    baseline(name, b) {
      known(name);
      seen(name);
      const text = JSON.stringify(b && typeof b === "object" ? b : {});
      if (text.length > 16384) throw new Refused(413, "baseline: a sample run's figures");
      db.prepare("UPDATE agents SET baseline = ? WHERE name = ?").run(text, name);
      return { ok: true };
    },
    // The saves are the lab's keeper's own, like its characters: given to an agent, which has the
    // game's files of its own but not these, under the token and to no one else.
    saves() {
      const dir = path.join(core.root, "dist/save");
      const files = GIVEN.filter((f) => fs.existsSync(path.join(core.root, "dist", f)));
      try {
        return { names: fs.readdirSync(dir).filter((f) => CHARACTER.test(f) && fs.existsSync(path.join(dir, f, "save/registry.txt"))).sort(), files };
      } catch {
        return { names: [], files };
      }
    },
    // The game's own files, to a machine of the lab's that has none (#224): to a session of a
    // machine the owner gave a token, and to no one else. They are in no answer but these two, no
    // log, no thread and no folder of the lab's; a lab started with --no-give-game has neither.
    async game() {
      if (!giveGame) throw new Refused(404, "this lab does not give the game's files (--no-give-game): they are put on the machine by hand");
      const dir = path.join(core.root, "dist/game");
      if (!fs.existsSync(path.join(dir, "Game.exe"))) throw new Refused(404, "the lab's machine has no game files in dist/game");
      const files: { name: string; size: number; sha256: string }[] = [];
      for (const name of fs.readdirSync(dir).filter((f) => GAME_FILE.test(f)).sort()) {
        const st = fs.statSync(path.join(dir, name));
        if (!st.isFile()) continue;
        const key = `${name}:${st.size}:${st.mtimeMs}`;
        let sum = sums.get(key);
        if (!sum) {
          const h = crypto.createHash("sha256");
          for await (const chunk of fs.createReadStream(path.join(dir, name))) h.update(chunk as Buffer);
          sums.set(key, (sum = h.digest("hex")));
        }
        files.push({ name, size: st.size, sha256: sum });
      }
      return { files };
    },
    gameFile(name) {
      if (!giveGame) throw new Refused(404, "this lab does not give the game's files (--no-give-game)");
      if (!GAME_FILE.test(name)) throw new Refused(400, "name: a file of the game's folder");
      const file = path.join(core.root, "dist/game", name);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Refused(404, `no ${name} in the lab's dist/game`);
      return { file, size: fs.statSync(file).size };
    },
    given(name) {
      if (!GIVEN.includes(name)) throw new Refused(404, `the lab gives no file ${name.slice(0, 60)}`);
      const f = path.join(core.root, "dist", name);
      if (!fs.existsSync(f) || fs.statSync(f).size > (16 << 20)) throw new Refused(404, `no ${name} here`);
      return { name, b64: fs.readFileSync(f).toString("base64") };
    },
    save(name) {
      if (!CHARACTER.test(name)) throw new Refused(400, "a save folder's name");
      const dir = path.join(core.root, "dist/save", name);
      if (!fs.existsSync(path.join(dir, "save/registry.txt"))) throw new Refused(404, `no save folder ${name} here`);
      return { name, files: readTree(dir) };
    },
    stop() { clearInterval(watch); },
  };
}
