// Tests jobs (#210): a commit's test lanes, run by an agent while work goes on elsewhere. The lanes
// are the cloud's CI's, by name (src/lanes.ts); a job is a commit and some of those names, and what
// a name runs is the agent's own script's to say (scripts/tests-at.sh), not this side's.
//
// A job's folder (build/lab/tests/<id>) gets what the agent sends as it is made: results.jsonl, a
// line as a lane begins and one as it ends, and each lane's own output. What is shown of a job is
// read from there.
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { AGENT_NAME, COMMIT, tailLines } from "./experiments.ts";
import type { Core } from "./experiments.ts";
import { putFile, SILENT_S } from "./agents.ts";
import { Refused } from "./refused.ts";
import { howLong } from "../time.ts";
import { LANES, LANE_NAMES, readResults, usualLanes } from "../lanes.ts";
import type { LaneResult } from "../lanes.ts";

export interface TestsRow {
  id: number; created: number; label: string; agent: string; commit_asked: string; lanes: string;
  status: "queued" | "running" | "quiet" | "done" | "failed" | "cancelled";
  started: number | null; ended: number | null; exit_status: number | null; out_dir: string | null; error: string | null;
  /** When the agent was last heard from before the job went quiet; null: not quiet. */
  quiet_since: number | null;
  /** The branch it was queued for by the lab itself (follow.ts); null: asked for by hand. */
  auto: string | null;
  /** Why these lanes: the rule of the table (src/lanes.ts) that chose them; null: the usual ones, or asked by hand. */
  lane_note: string | null;
}
/** A job of a followed branch set against the one before it on the same machine: the lanes that came out otherwise. */
export interface Since { id: number; commit: string; changed: { lane: string; was: string; now: string }[] }
/** What an agent is told of one: words, as with an experiment. */
export interface TestsJob { id: number; commit: string; lanes: string[] }
export type TestsShown = Omit<TestsRow, "lanes" | "out_dir" | "quiet_since"> & { lanes: string[]; results: LaneResult[]; passed: number; failed: number; all_passed: boolean; since: Since | null };

export interface Tests {
  lanes(): typeof LANES;
  list(): TestsShown[];
  detail(id: number, lane: string | null, tail: number): { job: TestsShown; lane: string | null; log: string[] };
  create(b: Record<string, unknown>): TestsShown;
  cancel(id: number): { removed: boolean; job: TestsShown | null };
  remove(id: number): { removed: boolean };
  // ---- the agent's side (the caller has seen to its token and its name) ----
  /** The oldest one waiting for this agent, now its to run. */
  take(agent: string): TestsJob | null;
  /** Whether the one it runs is to stop: cancelled here, or not its own any more. A quiet job
   * whose agent's call says it is still running goes back to running. `heard` is when the agent
   * was last heard from before this call. */
  stopAsked(agent: string, id: number, heard?: number): boolean;
  /**
   * A followed branch is at this commit: its lanes queued for an agent, unless they were
   * already. One of the branch's that still waits is for a commit overtaken, and is dropped.
   * `choice` is what the files that differ from the last commit tested give, by the table in
   * src/lanes.ts (follow.ts works it out); none: the usual lanes, as before.
   */
  follow(branch: string, commit: string, agent: string | null, choice?: { lanes: string[]; note: string | null }): { id: number | null; agent: string | null; why: string | null };
  /** The commit the branch's last tests job that ran was for, or nothing where it has had none. */
  lastFollowed(branch: string): string | null;
  /** The agent began again: one it ran has ended there without a word — its machine started
   * again in the middle of it, and an unfinished lane's result means nothing. */
  lost(agent: string): void;
  file(agent: string, id: number, rel: string, offset: number, bytes: Buffer): { size: number };
  done(agent: string, id: number, b: Record<string, unknown>): { status: string };
  stop(): void;
}

const SILENT = "the agent went silent";

export function startTests(db: DatabaseSync, core: Core): Tests {
  const row = (id: number) => (Number.isInteger(id) ? (db.prepare("SELECT * FROM test_jobs WHERE id = ?").get(id) as unknown as TestsRow | undefined) : undefined);
  const set = (id: number, f: Partial<TestsRow>) => {
    const keys = Object.keys(f);
    if (keys.length) db.prepare(`UPDATE test_jobs SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => (f as Record<string, string | number | null>)[k]), id);
  };
  const folder = (id: number) => path.join(core.root, "build/lab/tests", String(id));
  const results = (r: TestsRow, lanes: string[], over: boolean): LaneResult[] => {
    let text = "";
    if (r.out_dir) { try { text = fs.readFileSync(path.join(r.out_dir, "results.jsonl"), "utf8"); } catch { /* nothing has come yet */ } }
    return readResults(text, lanes, over);
  };
  const lanesOf = (r: TestsRow): string[] => { try { return (JSON.parse(r.lanes) as string[]).filter((l) => LANE_NAMES.includes(l)); } catch { return []; } };
  // The job before it of the same branch on the same machine, where both ran their lanes: what a
  // lane did there and does not do here (passed and now fails, or the other way).
  const since = (r: TestsRow, now: LaneResult[]): Since | null => {
    if (!r.auto || r.status !== "done") return null;
    const b = db.prepare("SELECT * FROM test_jobs WHERE auto = ? AND agent = ? AND status = 'done' AND id < ? ORDER BY id DESC LIMIT 1").get(r.auto, r.agent, r.id) as unknown as TestsRow | undefined;
    if (!b) return null;
    const was = new Map(results(b, lanesOf(b), true).map((x) => [x.lane, x.state]));
    return { id: b.id, commit: b.commit_asked, changed: now.filter((x) => was.has(x.lane) && was.get(x.lane) !== x.state).map((x) => ({ lane: x.lane, was: was.get(x.lane)!, now: x.state })) };
  };
  const shown = (r: TestsRow): TestsShown => {
    const lanes = lanesOf(r);
    const over = r.status !== "queued" && r.status !== "running" && r.status !== "quiet";
    const res = results(r, lanes, over);
    const passed = res.filter((x) => x.state === "pass").length, failed = res.filter((x) => x.state === "fail").length;
    const { lanes: _l, out_dir: _o, ...rest } = r;
    // (While its agent is not heard from, what is known is said where the job is shown: not
    // failed — the run may be going on. Counted from when the agent was last heard before it
    // went quiet, kept in quiet_since.)
    let error = r.error;
    if (r.status === "quiet") {
      const since = r.quiet_since ?? (db.prepare("SELECT last_seen FROM agents WHERE name = ?").get(r.agent) as { last_seen: number } | undefined)?.last_seen ?? core.now();
      error = `its agent has not been heard from for ${howLong(core.now() - since)}: the run may be going on`;
    }
    return { ...rest, error, lanes, results: res, passed, failed, all_passed: over && lanes.length > 0 && passed === lanes.length, since: since(r, res) };
  };
  const mine = (agent: string, id: number): TestsRow => {
    const r = row(id);
    if (!r || r.agent !== agent) throw new Refused(404, `no tests job ${id} of ${agent}'s`);
    const late = r.status === "failed" && r.error === SILENT;
    if (r.status !== "running" && r.status !== "quiet" && r.status !== "cancelled" && !late) throw new Refused(409, `tests job ${id} is ${r.status}`);
    return r;
  };

  // What the chief is to be told of, as work.ts tells it (the same table; tests jobs have no thread).
  const tell = (kind: string, ref: string, text: string) => { db.prepare("INSERT INTO chief_events (at, kind, ref, text) VALUES (?, ?, ?, ?)").run(core.now(), kind, ref, text.slice(0, 300)); };

  // An agent not heard from while it ran one: the job is quiet — not failed, for the run may be
  // going on. It goes back to running at the agent's next call that says the job is still running
  // (stopAsked). The chief is told once, when it goes quiet.
  const watch = setInterval(() => {
    const rows = db.prepare(`
      SELECT t.id, t.agent, a.last_seen FROM test_jobs t JOIN agents a ON a.name = t.agent
      WHERE t.status = 'running' AND a.local = 0 AND a.last_seen < ?`).all(core.now() - SILENT_S) as { id: number; agent: string; last_seen: number }[];
    for (const r of rows) {
      set(r.id, { status: "quiet", quiet_since: r.last_seen });
      tell("tests-quiet", `tests-${r.id}`, `Tests job ${r.id} on ${r.agent}: the agent has not been heard from for ${howLong(core.now() - r.last_seen)}; the run may be going on.`);
    }
  }, 5000);
  watch.unref();

  return {
    lanes: () => LANES,
    list() {
      return (db.prepare("SELECT * FROM test_jobs ORDER BY id DESC LIMIT 200").all() as unknown as TestsRow[]).map(shown);
    },
    detail(id, lane, tail) {
      const r = row(id);
      if (!r) throw new Refused(404, `no tests job ${id}`);
      const job = shown(r);
      if (lane != null && !job.lanes.includes(lane)) throw new Refused(404, `tests job ${id} has no lane ${lane.slice(0, 40)}`);
      // One lane's own output, or what the agent's script said of the whole job.
      const file = r.out_dir ? path.join(r.out_dir, lane ? `lane-${lane}.txt` : "tests.txt") : null;
      return { job, lane, log: file && fs.existsSync(file) ? tailLines(file, tail) : [] };
    },
    create(b) {
      if (typeof b.agent !== "string" || !AGENT_NAME.test(b.agent)) throw new Refused(400, "agent: the machine that is to run the lanes");
      const a = db.prepare("SELECT local, can FROM agents WHERE name = ?").get(b.agent) as { local: number; can: string } | undefined;
      if (!a) throw new Refused(404, `no agent ${b.agent} has registered`);
      // (The lab's own machine is where the work is done that the lanes are taken away from.)
      if (a.local) throw new Refused(409, `${b.agent} is the lab's own machine: a tests job is for another one`);
      let can: { tests?: boolean; why_not?: Record<string, string> } = {};
      try { can = JSON.parse(a.can); } catch { /* says nothing */ }
      if (!can.tests) throw new Refused(409, `${b.agent} does not run tests jobs: ${can.why_not?.tests ?? "its checkout is from before them (pull, and start the agent again)"}`);
      if (typeof b.commit !== "string" || !COMMIT.test(b.commit)) throw new Refused(400, "commit: the hash of a commit the agent can fetch (a pushed one)");
      const asked = b.lanes == null ? LANES.filter((l) => l.usual).map((l) => l.name) : b.lanes;
      if (!Array.isArray(asked) || !asked.length || asked.some((l) => typeof l !== "string" || !LANE_NAMES.includes(l)))
        throw new Refused(400, `lanes: some of ${LANE_NAMES.join(", ")}`);
      const lanes = LANE_NAMES.filter((l) => asked.includes(l));   // each once, in the order they run
      const label = typeof b.label === "string" ? b.label.trim().slice(0, 80) : "";
      const id = Number(db.prepare("INSERT INTO test_jobs (created, label, agent, commit_asked, lanes) VALUES (?, ?, ?, ?, ?)")
        .run(core.now(), label, b.agent, b.commit, JSON.stringify(lanes)).lastInsertRowid);
      return shown(row(id)!);
    },
    cancel(id) {
      const r = row(id);
      if (!r) throw new Refused(404, `no tests job ${id}`);
      if (r.status === "queued") { db.prepare("DELETE FROM test_jobs WHERE id = ?").run(id); return { removed: true, job: null }; }
      // (One that runs — or may be running, its agent not heard from — is the agent's to stop: it
      // is told at its next asking, and says when it has.)
      if (r.status === "running" || r.status === "quiet") set(id, { status: "cancelled", ended: core.now(), quiet_since: null });
      return { removed: false, job: shown(row(id)!) };
    },
    remove(id) {
      const r = row(id);
      if (!r) throw new Refused(404, `no tests job ${id}`);
      if (r.status === "queued" || r.status === "running" || r.status === "quiet") throw new Refused(409, `tests job ${id} is ${r.status}: cancel it first`);
      db.prepare("DELETE FROM test_jobs WHERE id = ?").run(id);
      // (Its folder is the lab's own, under build/lab/tests, by the job's number alone.)
      if (r.out_dir && path.resolve(r.out_dir) === folder(id)) fs.rmSync(r.out_dir, { recursive: true, force: true });
      return { removed: true };
    },

    take(agent) {
      const next = db.prepare("SELECT * FROM test_jobs WHERE status = 'queued' AND agent = ? ORDER BY id LIMIT 1").get(agent) as unknown as TestsRow | undefined;
      if (!next) return null;
      const dir = folder(next.id);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      set(next.id, { status: "running", started: core.now(), out_dir: dir });
      return { id: next.id, commit: next.commit_asked, lanes: JSON.parse(next.lanes) as string[] };
    },
    stopAsked(agent, id, heard) {
      const r = row(id);
      if (!r || r.agent !== agent) return true;
      // (The agent's call says the job is still running: a quiet job is running again. The chief
      // is told once, not at every poll; the away is counted from quiet_since, when the agent was
      // last heard before it went quiet.)
      if (r.status === "quiet" && (typeof heard === "number" || r.quiet_since != null)) {
        const away = Math.max(0, core.now() - (r.quiet_since ?? heard!));
        set(id, { status: "running", error: null, quiet_since: null });
        tell("tests-back", `tests-${id}`, `Tests job ${id} on ${agent}: the agent was away for ${howLong(away)}; the run goes on.`);
      }
      return r.status === "cancelled";
    },
    follow(branch, commit, agent, choice) {
      if (db.prepare("SELECT id FROM test_jobs WHERE auto = ? AND commit_asked = ? LIMIT 1").get(branch, commit)) return { id: null, agent: null, why: null };
      // The machine: the one named, or one that runs tests jobs, those heard from last first.
      const rows = db.prepare("SELECT name, can, last_seen FROM agents WHERE local = 0 ORDER BY last_seen DESC").all() as { name: string; can: string; last_seen: number }[];
      const able = rows.filter((a) => { try { return (JSON.parse(a.can) as { tests?: boolean }).tests === true; } catch { return false; } });
      const to = agent ? able.find((a) => a.name === agent) : able[0];
      if (!to) return { id: null, agent: null, why: agent ? `${agent} is not an agent that runs tests jobs` : "no agent that runs tests jobs has registered" };
      const asked = choice?.lanes ?? usualLanes();
      if (!asked.length || asked.some((l) => !LANE_NAMES.includes(l))) return { id: null, agent: null, why: "the lanes the changed files give are not lanes this lab knows" };
      // (A queued job of the branch's is for a commit overtaken: dropped, and the newer commit's
      // job is set against the last commit actually tested, so one run covers both.)
      db.prepare("DELETE FROM test_jobs WHERE auto = ? AND status = 'queued'").run(branch);
      const lanes = LANE_NAMES.filter((l) => asked.includes(l));   // each once, in the order they run
      const id = Number(db.prepare("INSERT INTO test_jobs (created, label, agent, commit_asked, lanes, auto, lane_note) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(core.now(), `${branch} at ${commit.slice(0, 12)}`, to.name, commit, JSON.stringify(lanes), branch, choice?.note ?? null).lastInsertRowid);
      return { id, agent: to.name, why: null };
    },
    lastFollowed(branch) {
      // (The last commit actually tested: a job that ran to an end, done or failed. One still
      // queued or running has tested nothing yet, and the next commit's lanes are chosen by what
      // differs from this one, so that nothing is passed over.)
      return (db.prepare("SELECT commit_asked FROM test_jobs WHERE auto = ? AND status IN ('done', 'failed') ORDER BY id DESC LIMIT 1").get(branch) as { commit_asked: string } | undefined)?.commit_asked ?? null;
    },
    lost(agent) {
      for (const r of db.prepare("SELECT id FROM test_jobs WHERE status = 'running' AND agent = ?").all(agent) as { id: number }[])
        set(r.id, { status: "failed", ended: core.now(), error: "its machine started again" });
    },
    file(agent, id, rel, offset, bytes) {
      return putFile(mine(agent, id).out_dir!, rel, offset, bytes);
    },
    done(agent, id, b) {
      const r = mine(agent, id);
      const code = Number.isInteger(b.code) ? (b.code as number) : null;
      if (r.status === "cancelled") return { status: "cancelled" };
      if (typeof b.problem === "string" && b.problem) {
        set(id, { status: "failed", ended: core.now(), exit_status: code, error: `on ${agent}: ${b.problem.slice(0, 400)}` });
        return { status: "failed" };
      }
      // Done: every lane asked for was run to its end, whatever each did (the lanes say that). A
      // script that ended otherwise (the commit not there, stopped from outside) did not get there.
      const all = shown({ ...r, status: "done" }).results.every((x) => x.state === "pass" || x.state === "fail");
      if (all) set(id, { status: "done", ended: core.now(), exit_status: code, error: null });
      else set(id, { status: "failed", ended: core.now(), exit_status: code, error: `on ${agent}: the lanes were not all run (status ${code ?? "none"}; tests.txt has what the script said)` });
      return { status: row(id)!.status };
    },
    stop() { clearInterval(watch); },
  };
}
