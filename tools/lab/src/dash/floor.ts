// The Floor page's answer (#224): the whole lab at a glance, assembled in one call from what the
// lab already keeps — the agents, the tasks and their threads, the tests jobs, the experiments,
// the proposals. The page (web/pages/floor.ts) draws it and makes its rows with pure functions
// tested without a browser; this side only reads and says what is kept. A working task's round
// cost so far is read from its round's folder, as a round's end reads it (src/kinds.ts) — the
// worker's files arrive there as they are made.
//
// What is kept is what is shown: a task's started and ended are its last round's (earlier rounds
// are not kept apart), so a task's span in the timeline is its last round's, and how long it took
// in today's work is ended minus started (minus created, where it never started). A machine is
// online as /api/agents says it: heard from in the last minute.
import type { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { readCost } from "../kinds.ts";

/** A stretch of a machine's time inside the timeline's window: at a task, a tests job or an experiment. */
export interface FloorSpan { from: number; to: number; kind: "task" | "tests" | "experiment"; ref: number }
export interface FloorTaskLast { author: string; text: string; created: number }
export interface FloorWorkingTask {
  id: number; title: string; issue: number | null; issue_url: string | null;
  /** working, or quiet: its agent has not been heard from for a while and the round may be going on. */
  status: string;
  started: number; minutes: number; round: number; last: FloorTaskLast | null;
  /** The round's cost so far, as its folder says it; null: not known yet (a Vibe round's export is written only when the round ends). */
  cost: { input: number; output: number } | null;
}
/** A machine that takes tasks, as the floor shows it. */
export interface FloorMachine {
  name: string; online: boolean;
  /** The last update refused: the new checkout did not start, and the agent stays on the code it
   * has — shown as "could not update: <why>"; null: none. */
  could_not_update: string | null;
  /** Its coding agent, as its spec says it (kind, command, version); null: none named. */
  worker: { kind: string | null; command: string | null; version: string | null } | null;
  /** The renderer its Azahar runs with, as its spec says it (software, opengl, vulkan); null: none said. */
  renderer: string | null;
  /** The task it is at now; null: none. */
  task: FloorWorkingTask | null;
  /** The tasks queued behind it, in the order they are taken. */
  queued: { id: number; title: string }[];
  /** The tests job it runs now; null: none. status: running, or quiet (its agent not heard from). */
  tests: { id: number; commit_asked: string; label: string; started: number | null; status: string } | null;
  /** Tests jobs queued for it. */
  tests_queued: number;
  /** The experiment it runs now; null: none. */
  experiment: { id: number; label: string; target: string } | null;
}
/** What the lab's host runs now: an experiment (its target: lane, azahar, console) or a tests job. */
export interface FloorRun { kind: "experiment" | "tests"; id: number; target: string | null; label: string }
/** An open pull request of the repository, as the Floor shows it: its number, title, branch and
 * address, and its checks' state as one phrase ("checks passing", "checks failing", "checks
 * pending", "no checks"). */
export interface FloorPr { number: number; title: string; branch: string; url: string; checks: string }
export interface FloorWaitProposal { id: number; title: string; status: string; about: string; author: string }
export interface FloorWaitTask { id: number; title: string; status: string; agent: string }
export interface FloorDoneTask {
  id: number; title: string; agent: string; branch: string; status: string;
  created: number; started: number | null; ended: number;
  /** What its rounds cost its coding agent, summed; null: no round's cost was kept. */
  cost: { input: number; output: number } | null;
}
/** The day's sum for one machine: its ended tasks, their time, and the cost where it is known. */
export interface FloorSum { agent: string; tasks: number; done: number; failed: number; seconds: number; input: number; output: number; costed: number }
export interface FloorTimeRow { machine: string; local: boolean; spans: FloorSpan[] }
export interface FloorAnswer {
  /** Now, and the start of the 24-hour window the today and timeline parts cover. */
  now: number; from: number;
  /** The machines that take tasks (an agent beside the lab with a coding agent). */
  machines: FloorMachine[];
  /** The lab's own machine, and what it runs now. could_not_update: its own last update refused
   * (the new code did not come up on a spare port), and the old server stays on its code.
   * updated: its last update, when and to which commit; null: none is kept. */
  host: { name: string; running: FloorRun[]; could_not_update: string | null;
    updated: { at: number; from: string; to: string; ok: boolean } | null };
  /** The repository's open pull requests and their checks' state, for the line at the top;
   * null: not known (the ask failed). */
  prs: FloorPr[] | null;
  /** An update asked to wait, holding now: since when, its limit in seconds, and what holds it.
   * Null: no update is waiting. */
  update_waiting: { since: number; limit_s: number; held_by: string[] } | null;
  /** What waits for a decision: proposals not decided, tasks failed or waiting for an answer. */
  waits: { proposals: FloorWaitProposal[]; tasks: FloorWaitTask[] };
  /** Tasks ended in the last 24 hours, and the day's sum by machine. */
  today: { tasks: FloorDoneTask[]; by_machine: FloorSum[] };
  /** A row a registered machine (the host among them, marked local), its spans in the window. */
  timeline: { rows: FloorTimeRow[] };
}

/** The lab keeps a day of work for the floor: 24 hours back from now. */
export const FLOOR_DAY_S = 24 * 3600;

const parse = <T>(text: unknown, fallback: T): T => {
  try { return typeof text === "string" && text ? (JSON.parse(text) as T) : fallback; } catch { return fallback; }
};

/** The running round's cost so far, read from its folder as a round's end reads it (src/kinds.ts);
 * null where the folder says nothing yet. */
function roundCostSoFar(dir: string | null): { input: number; output: number } | null {
  if (!dir) return null;
  const c = readCost(dir);
  return c ? { input: c.input, output: c.output } : null;
}

export function floorAnswer(db: DatabaseSync, o: { localName: string; now: number;
  /** An update asked to wait, holding now (the server's own state). */
  updateWaiting?: () => { since: number; limit_s: number; held_by: string[] } | null;
  /** The lab's own last update, as lab-update.json has it (for its refused why, and when and to
   * which commit it went). */
  labUpdated?: () => unknown;
  /** The repository's open pull requests and their checks (the server's, asked at most once in
   * five minutes); null: not known. */
  prs?: () => FloorPr[] | null }): FloorAnswer {
  const now = o.now, from = now - FLOOR_DAY_S, localName = o.localName;
  const agents = db.prepare("SELECT * FROM agents ORDER BY local DESC, name").all() as Record<string, unknown>[];

  // ---- the machines that take tasks ----
  const machines: FloorMachine[] = [];
  for (const r of agents) {
    if (r.local === 1) continue;
    // (As the Tasks page's form lists them: an agent beside the lab with a coding agent.)
    if (!parse<{ work?: boolean }>(r.can, {}).work) continue;
    const name = r.name as string;
    const spec = parse<{ worker?: { kind?: string | null; command?: string | null; version?: string | null } | null;
      azahar?: { renderer?: { name?: string } | null } | null }>(r.spec, {});
    const w = spec.worker ?? null;
    // (A quiet task — its agent not heard from — is shown as at, for the round may be going on.)
    const t = db.prepare("SELECT * FROM tasks WHERE agent = ? AND status IN ('working', 'quiet') ORDER BY id DESC LIMIT 1").get(name) as Record<string, unknown> | undefined;
    const last = t
      ? (db.prepare("SELECT author, substr(text, 1, 400) AS text, created FROM messages WHERE thread = ? ORDER BY id DESC LIMIT 1").get(`task-${t.id}`) as FloorTaskLast | undefined) ?? null
      : null;
    machines.push({
      name,
      online: now - (r.last_seen as number) <= 60,
      could_not_update: parse<{ refused?: string } | null>(r.updated, null)?.refused ?? null,
      worker: w ? { kind: w.kind ?? null, command: w.command ?? null, version: w.version ?? null } : null,
      renderer: spec.azahar?.renderer?.name ?? null,
      task: t ? {
        id: t.id as number, title: t.title as string, issue: (t.issue as number | null) ?? null, issue_url: (t.issue_url as string | null) ?? null,
        status: t.status as string,
        started: t.started as number, minutes: t.minutes as number, round: t.round as number, last,
        // (Known while the round runs where its kind's own record carries the tokens — Codex's
        // events — and not yet where they are written only when it ends — Vibe's export.)
        cost: roundCostSoFar((t.out_dir as string | null) ?? null),
      } : null,
      queued: db.prepare("SELECT id, title FROM tasks WHERE agent = ? AND status = 'offered' ORDER BY id").all(name) as { id: number; title: string }[],
      tests: (db.prepare("SELECT id, commit_asked, label, started, status FROM test_jobs WHERE agent = ? AND status IN ('running', 'quiet') ORDER BY id DESC LIMIT 1").get(name) as { id: number; commit_asked: string; label: string; started: number | null; status: string } | undefined) ?? null,
      tests_queued: (db.prepare("SELECT COUNT(*) AS n FROM test_jobs WHERE agent = ? AND status = 'queued'").get(name) as { n: number }).n,
      experiment: (db.prepare("SELECT id, label, target FROM experiments WHERE agent = ? AND status = 'running' ORDER BY id DESC LIMIT 1").get(name) as { id: number; label: string; target: string } | undefined) ?? null,
    });
  }

  // ---- the host: what the lab's own machine runs now (a lane or an Azahar run is an experiment
  // of its own; a tests job of its own is not given, but said where one is) ----
  const running: FloorRun[] = [
    ...(db.prepare("SELECT id, label, target FROM experiments WHERE status = 'running' AND (agent IS NULL OR agent = ?) ORDER BY id").all(localName) as { id: number; label: string; target: string }[])
      .map((e) => ({ kind: "experiment" as const, id: e.id, target: e.target, label: e.label })),
    ...(db.prepare("SELECT id, label, commit_asked FROM test_jobs WHERE status = 'running' AND agent = ? ORDER BY id").all(localName) as { id: number; label: string; commit_asked: string }[])
      .map((t) => ({ kind: "tests" as const, id: t.id, target: null, label: t.label || t.commit_asked.slice(0, 12) })),
  ];

  // ---- what waits for a decision ----
  const waits = {
    proposals: db.prepare("SELECT id, title, status, about, author FROM proposals WHERE status IN ('proposed', 'escalated') ORDER BY id").all() as FloorWaitProposal[],
    tasks: db.prepare("SELECT id, title, status, agent FROM tasks WHERE status IN ('failed', 'waiting', 'interrupted') ORDER BY id DESC").all() as FloorWaitTask[],
  };

  // ---- today: tasks ended in the last 24 hours, and the sum by machine ----
  const ended = db.prepare("SELECT * FROM tasks WHERE ended >= ? AND status IN ('done', 'failed') ORDER BY ended DESC, id DESC").all(from) as Record<string, unknown>[];
  const tasks: FloorDoneTask[] = ended.map((r) => {
    const usage = parse<{ input?: number; output?: number }[]>(r.usage, []);
    const cost = usage.length
      ? { input: usage.reduce((n, u) => n + (u.input ?? 0), 0), output: usage.reduce((n, u) => n + (u.output ?? 0), 0) }
      : null;
    return {
      id: r.id as number, title: r.title as string, agent: r.agent as string, branch: r.branch as string, status: r.status as string,
      created: r.created as number, started: (r.started as number | null) ?? null, ended: r.ended as number, cost,
    };
  });
  const sums = new Map<string, FloorSum>();
  for (const t of tasks) {
    const s = sums.get(t.agent) ?? { agent: t.agent, tasks: 0, done: 0, failed: 0, seconds: 0, input: 0, output: 0, costed: 0 };
    s.tasks++;
    if (t.status === "done") s.done++; else if (t.status === "failed") s.failed++;
    s.seconds += t.ended - (t.started ?? t.created);
    if (t.cost) { s.input += t.cost.input; s.output += t.cost.output; s.costed++; }
    sums.set(t.agent, s);
  }

  // ---- the timeline: a row a registered machine, its spans clipped to the window ----
  const clip = (s: number, e: number | null): [number, number] | null => {
    const a = Math.max(s, from), b = Math.min(e ?? now, now);
    return b > a ? [a, b] : null;
  };
  const spanRows = (sql: string, kind: FloorSpan["kind"], ...args: (string | number)[]): FloorSpan[] => {
    const out: FloorSpan[] = [];
    for (const r of db.prepare(sql).all(...args) as { id: number; started: number; ended: number | null }[]) {
      const c = clip(r.started, r.ended);
      if (c) out.push({ from: c[0], to: c[1], kind, ref: r.id });
    }
    return out;
  };
  const IN_WINDOW = "started IS NOT NULL AND started <= ? AND (ended IS NULL OR ended >= ?)";
  const rows: FloorTimeRow[] = agents.map((r) => {
    const name = r.name as string, local = r.local === 1;
    const spans = [
      // (Not an offered task's: a resumed one keeps its last round's started with ended cleared,
      // and a machine is not at a task that waits for it.)
      ...spanRows(`SELECT id, started, ended FROM tasks WHERE agent = ? AND status <> 'offered' AND ${IN_WINDOW}`, "task", name, now, from),
      ...spanRows(`SELECT id, started, ended FROM test_jobs WHERE agent = ? AND ${IN_WINDOW}`, "tests", name, now, from),
      ...(local
        ? spanRows(`SELECT id, started, ended FROM experiments WHERE (agent IS NULL OR agent = ?) AND ${IN_WINDOW}`, "experiment", name, now, from)
        : spanRows(`SELECT id, started, ended FROM experiments WHERE agent = ? AND ${IN_WINDOW}`, "experiment", name, now, from)),
    ].sort((a, b) => a.from - b.from || a.to - b.to);
    return { machine: name, local, spans };
  });

  // (The lab's own last update, as lab-update.json has it: the refused why, and when and to
  // which commit it went.)
  const labUpd = (o.labUpdated?.() ?? null) as { at?: unknown; ok?: unknown; from?: unknown; to?: unknown; refused?: unknown } | null;
  const updated = labUpd && typeof labUpd.at === "number" && typeof labUpd.to === "string"
    ? { at: labUpd.at, from: typeof labUpd.from === "string" ? labUpd.from : "", to: labUpd.to, ok: labUpd.ok !== false }
    : null;
  return { now, from, machines, host: { name: localName, running, could_not_update: typeof labUpd?.refused === "string" ? labUpd.refused : null, updated },
    prs: o.prs?.() ?? null,
    update_waiting: o.updateWaiting?.() ?? null,
    waits, today: { tasks, by_machine: [...sums.values()] }, timeline: { rows } };
}

/** One pull request's checks as a phrase: "checks failing" where any check failed, "checks
 * pending" where any is still to run, "checks passing" where all that ran succeeded (a skipped
 * check is fine), "no checks" where the rollup is empty. */
export function checksWord(rollup: unknown): string {
  const checks = (Array.isArray(rollup) ? rollup : []) as Record<string, unknown>[];
  if (!checks.length) return "no checks";
  const state = (c: Record<string, unknown>) => String(c.conclusion ?? c.state ?? c.status ?? "").toUpperCase();
  if (checks.some((c) => ["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "ERROR", "STARTUP_FAILURE"].includes(state(c)))) return "checks failing";
  if (checks.some((c) => ["QUEUED", "IN_PROGRESS", "PENDING", "WAITING", "REQUESTED", "EXPECTED"].includes(state(c)))) return "checks pending";
  return "checks passing";
}

/** The repository's open pull requests and their checks' state, asked of the "gh" command the
 * lab's machine has (in the checkout, so gh knows the repository); null: not known — gh not
 * there, not signed in, or the ask failed. */
export function ghOpenPrs(root: string): FloorPr[] | null {
  try {
    const j = JSON.parse(execFileSync("gh", ["pr", "list", "--state", "open", "--limit", "30",
      "--json", "number,title,headRefName,url,statusCheckRollup"], { cwd: root, encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "ignore"] })) as Record<string, unknown>[];
    return j.map((p) => ({
      number: Number(p.number) || 0,
      title: String(p.title ?? "").slice(0, 200),
      branch: String(p.headRefName ?? "").slice(0, 120),
      url: String(p.url ?? "").slice(0, 300),
      checks: checksWord(p.statusCheckRollup),
    })).filter((p) => p.number > 0);
  } catch { return null; }
}
