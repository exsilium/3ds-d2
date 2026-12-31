// Work given to an agent on another machine (#224): the message board and the tasks.
//
// The board is threads of messages, each tied to something of the lab's or the project's (a task,
// an issue, a commit, an experiment) or to nothing ("general"). Who writes there: the owner (from
// the lab's own machine), the chief (the agent on the lab's machine, which says so), and a
// worker, by its machine's name, in the threads of its own tasks. What is written there is kept.
// It is information for whoever reads it: an agent acts on its task and its package.
//
// A task is a goal, its scope, the branch to work on and what done means, given to one agent.
// Only the lab's own machine makes one. Its states: offered (it waits for the agent), working
// (the agent has taken it: its coding agent runs), quiet (its agent has not been heard from for
// a while: the round may be going on — not failed, and back to working at the agent's next call
// that says the task is still running), interrupted (its machine started again in the middle of
// a round: what the agent says is in the clone is kept in the thread, and the chief or the owner
// sends it on or lets it go), waiting (the worker asked for a decision and stopped; an
// answer in its thread and "resume" offer it again), done (sent back the same way, with a note on
// what was wrong, where the review found the work unverified), failed, cancelled.
// What the worker leaves is in the task's folder (build/lab/tasks/<id>): what it said, its
// REPORT.md or QUESTION.md, and result.json (the branch, its last commit, whether it is pushed).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import { Refused } from "./refused.ts";
import { putFile, SILENT_S } from "./agents.ts";
import { readCost, readMark } from "../kinds.ts";
import { howLong } from "../time.ts";
import { recovery, type RecoveryScan, type RecoveryTask } from "./recover.ts";
import type { Core } from "./experiments.ts";

export const THREAD = /^(general|task-[1-9]\d{0,8}|proposal-[1-9]\d{0,8}|issue-[1-9]\d{0,6}|experiment-[1-9]\d{0,8}|commit-[0-9a-f]{7,40})$/;
/** A branch a task may name: a feature's, never one of the two the project is released from. */
export const TASK_BRANCH = /^(feature|fix|docs|task)\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const BASE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,80}$/;
export const MESSAGE_MOST = 16000, FIELD_MOST = 8000;
/** A worker's report or question, which it wrote in a file and may be long (a review, a plan, an inventory): kept whole up to this. */
export const REPORT_MOST = 400000;
export const TURNS = { least: 1, most: 300, usual: 60 };
/** The most time a round's coding agent takes, in minutes: an hour unless said, ten hours at most (a task that runs lanes waits for them). */
export const MINUTES = { least: 5, most: 600, usual: 60 };
/** A view round's own limits (#224): a few turns, a few minutes — it is advice, not a task. */
export const VIEW_TURNS = 15, VIEW_MINUTES = 5;
const SILENT = "the agent went silent";

export interface Message { id: number; thread: string; author: string; text: string; created: number; /** The agent's session that wrote it (#224); none for the owner and the chief. */ session: string | null }
export interface ThreadMark { thread: string; messages: number; last: number; last_author: string; /** The last message's first words. */ last_text: string; title: string | null; /** A task's state, for a task's thread. */ status: string | null;
  /** The issue the thread adds to: a task's own, an issue's thread's, or the one it was tied to. Fixed: not one that can be changed here. */
  issue: number | null; issue_title: string | null; issue_url: string | null; issue_fixed: boolean }
export interface ThreadIssue { issue: number | null; issue_title: string | null; issue_url: string | null; issue_fixed: boolean }
export interface TaskRow {
  id: number; created: number; title: string; goal: string; scope: string; done_when: string; branch: string; base: string;
  issue: number | null; issue_title: string | null; issue_url: string | null; issue_text: string | null;
  agent: string; turns: number; status: string; round: number; /** The agent's session that took it last. */ session: string | null;
  started: number | null; ended: number | null; exit_status: number | null; out_dir: string | null; error: string | null; result: string | null;
  drop_clone: number | null; usage: string | null; minutes: number;
  /** Set when an interrupted task is offered again, read and cleared when it is taken: the round's words say the clone was left in the middle. */
  was_interrupted: number | null;
  /** When the agent was last heard from before the task went quiet; null: not quiet. Kept so the call that says the round is still running can say how long the agent was away. */
  quiet_since: number | null;
  /** How many times the lab recovered this task by itself since the last round ended (task 85): the once-only limit. */
  recoveries: number;
  /** The mark set when the task is offered for a recovery, read and cleared when it is taken: JSON {at, outcome, reason, by, what}. */
  recovery: string | null;
  /** The last scan and the outcome chosen, kept for the Tasks page: JSON {at, outcome, reason, by, scan}. */
  scan: string | null;
}
/** What an agent says it left for a task, in words (task 84, part 3, with the soundness facts
 * of task 85): the worker gone or none started, the clone there or not with its branch, last
 * commit, commits not at the remote and uncommitted changes (their names, not their contents),
 * and — where the agent's scan carries them — whether git answers in it, a stale index lock
 * removed, fsck, detached, the remote reached, its tip and how far behind, and whether REPORT.md
 * or NOTES.md were written. `scanned` false: an agent of an older checkout, whose clone entry
 * says none of the soundness facts. */
export interface LeftSeen { worker: string; clone: { scanned: boolean; branch: string; detached: boolean; commit: string;
  statusOk: boolean; lockStale: boolean; lockHeld: boolean; fsckOk: boolean; fetched: boolean;
  remoteTip: string | null; behind: number | null; unpushed: number; dirty: number; files: string[] } | null; report: boolean; notes: boolean }

export type TaskShown = Omit<TaskRow, "out_dir" | "result" | "issue_text" | "usage" | "was_interrupted" | "quiet_since" | "recoveries" | "recovery" | "scan"> & {
  /** What each of its rounds cost its coding agent, where the round's folder said. */
  usage: RoundUsage[];
  thread: string; result: { branch?: string; commit?: string; pushed?: boolean; commits?: number } | null;
  /** Its thread: how many messages, and the last of them (its first lines). */
  messages: number; last: { author: string; text: string; created: number } | null;
  /** Its clone on its agent's machine, as the agent last said: how large, and whether its branch is at the remote. None: there is none. */
  clone: { bytes: number; pushed: boolean } | null; drop_clone: number | null;
  /** An earlier clone put aside when the task was started again (task 85), as the agent last said. */
  clone_aside: { bytes: number; pushed: boolean; name: string } | null;
  /** The last recovery of this task (task 85): the outcome chosen, its reason, by whom, and what the scan found — shown beside the three choices while it waits. */
  recovery: { at: number; outcome: string; reason: string; by: string; scan: LeftSeen | null } | null;
};
/** What an agent is given of a task: its words, and what was said in its thread so far. */
export interface TaskJob {
  id: number; round: number; title: string; goal: string; scope: string; done_when: string; branch: string; base: string; issue: number | null; turns: number;
  /** The most minutes its coding agent takes this round. */
  minutes: number;
  /** The last round was interrupted (its machine started again in the middle of it): the clone was left in the middle, and the round's words say to look at git status first. */
  interrupted?: boolean;
  /** A recovery (task 85): the lab's rule chose what becomes of the task now that its machine started again mid-round — continue in the same clone or start again from the remote — with the reason, who chose (the lab by itself, or the chief or the owner overriding), what the scan found in words, and the scan's facts. */
  recovery?: { outcome: string; reason: string; by: string; what: string; scan: LeftSeen | null };
  /** The issue the task is for, as it was when the task was given: the guidance its work is part of. */
  issue_title: string | null; issue_url: string | null; issue_text: string | null;
  thread: { author: string; text: string; created: number }[];
}

/** Something the lab or the port should have, as an agent, the chief or the owner sees it. */
export interface Proposal {
  id: number; created: number; author: string; session: string | null; about: string; title: string; text: string;
  task: number | null; issue: number | null; status: string; decided_by: string | null; decided: number | null; reason: string | null;
  thread: string; messages: number;
  /** What became of it once accepted: the tasks given for it, and whether it is built (when, and a word on it). */
  tasks: { id: number; status: string; title: string; agent: string }[]; built: number | null; built_note: string | null;
  /** The agents' word on it, where it is the chief's (#224): each view asked, advice only. */
  views: ProposalView[];
  /** The agents with a coding agent that have not answered yet; empty where views are not gathered. */
  awaiting: string[];
}
/** An agent's view of a proposal of the chief's (#224): its answer, its coding agent's kind and model where known, and what the round cost. */
export interface ProposalView {
  agent: string; status: string; stance: string | null; text: string | null;
  kind: string | null; model: string | null; created: number; usage: RoundUsage | null;
}
/** What an agent is given to answer with its coding agent: the proposal's words and the small round's limits. */
export interface ViewJob { proposal: number; title: string; text: string; about: string; turns: number; minutes: number }
/** What a round of a task cost its coding agent: tokens as its own count has them, and its time apart from the time its commands ran. */
export interface RoundUsage { round: number; input: number; cached: number; output: number; steps: number | null; wall_s: number; tools_s: number; model: string | null;
  /** The kind of coding agent that ran the round (vibe, codex), and its command with its version, as the round's folder says. */
  kind: string; worker: string | null }
/** Read from what the round left in its folder (the coding agent's export or its JSON events, and worker.json); nothing where it left none. tools/lab/src/kinds.ts knows each kind's reading. */
export function roundUsage(dir: string, round: number): RoundUsage | null {
  const c = readCost(dir);
  if (!c) return null;
  return { round, input: c.input, cached: c.cached, output: c.output, steps: c.steps, wall_s: c.wall_s, tools_s: c.tools_s, model: c.model, kind: c.kind, worker: c.worker };
}
export interface Work {
  proposals(): Proposal[];
  /** A proposal made: by an agent (its name), or from the lab's own machine by the owner or the chief. One of the same author and title that waits is not made twice. A proposal of the chief's or the owner's is with the owner from its making. */
  propose(author: string, b: Record<string, unknown>): Proposal;
  /** A task given for a proposal, or a proposal said to be built (by the chief or the owner, from the lab's own machine). */
  follow(id: number, b: Record<string, unknown>): Proposal;
  /** Decided, from the lab's own machine: the chief accepts or declines an agent's that waits, or passes it to the owner; the owner accepts or declines any that is not decided, their own included — the owner's word is the last. The chief decides no proposal of its own or of the owner's. */
  decide(id: number, b: Record<string, unknown>): Proposal;
  threads(): ThreadMark[];
  thread(name: string): { thread: string; messages: Message[] } & ThreadIssue;
  /** A thread tied to the issue it is about, from the lab's own machine (issue: null unties it). A task's thread has its task's, and is not tied here. */
  link(b: Record<string, unknown>): { thread: string } & ThreadIssue;
  /** A message from the lab's own machine: the owner's, or the chief's where it says so. */
  post(b: Record<string, unknown>): Message;
  tasks(): TaskShown[];
  task(id: number, tail: number): { task: TaskShown; issue_text: string | null; messages: Message[]; log: string[]; report: string | null; question: string | null };
  create(b: Record<string, unknown>): TaskShown;
  cancel(id: number): { removed: boolean; task: TaskShown | null };
  /** A task that waits for a decision, that failed, or that is done, is offered again: the worker reads its thread, the answer in it. A done task is sent back with a note (what the review found wrong), said in its thread. */
  /** (minutes: another limit for the round to come, where the last one was too short; turns: the same.) */
  resume(id: number, b?: Record<string, unknown>): TaskShown;
  /** A recovery chosen by the chief or the owner for an interrupted task (task 85), overriding the
   * rule: continue in the same clone, start again from the remote, or let go — said in the thread
   * with what the last scan found beside it. */
  recover(id: number, b: Record<string, unknown>): TaskShown;
  // ---- the agent's side (the caller has seen to its token and its name) ----
  /** What the chief is to be told of, after one it has: a task that ended or waits, a proposal, the owner's word. */
  events(since: number): { id: number; at: number; kind: string; ref: string; text: string }[];
  /** A task's clone on its agent's machine is to be removed (work that was not pushed goes with it): the agent is told at its next call. */
  dropClone(id: number): { task: number; agent: string };
  /** The tasks whose clones an agent is to remove, and those it has removed (no longer among what it holds). */
  drops(agent: string, held: number[] | null): number[];
  /** An agent's session, as its call has just said: what the agent writes from here on is that session's. */
  calls(agent: string, session: string): void;
  take(agent: string): TaskJob | null;
  /** Whether the one it runs is to stop; a quiet task whose agent's call says it is still
   * running goes back to working, said in its thread and to the chief. `heard` is when the agent
   * was last heard from before this call. */
  stopAsked(agent: string, id: number, heard?: number): boolean;
  /** The agent began again and says what it left (task 84, part 3, and the rule of task 85): for
   * each task of its the lab holds as working or quiet whose worker is not alive, and each task
   * the scan names, the rule in src/dash/recover.ts chooses the outcome — continue in the same
   * clone, start again from the remote, let go, or waits for the chief or the owner (a second
   * interruption with no round ending in between) — said in the task's thread with its reason,
   * and the chief told once. An entry whose worker is alive is left alone (the agent takes that
   * round up). */
  began(agent: string, left: unknown): void;
  lost(agent: string): void;
  file(agent: string, id: number, rel: string, offset: number, bytes: Buffer): { size: number };
  done(agent: string, id: number, b: Record<string, unknown>): { status: string };
  /** A worker's message, in the thread of a task of its own. */
  say(agent: string, b: Record<string, unknown>): Message;
  // ---- the agents' word on a proposal of the chief's (#224) ----
  /** A view of a proposal of the chief's, asked of this agent between its tasks: none where one waits for it, or none is waiting. */
  viewFor(agent: string): ViewJob | null;
  /** Whether the view round it runs is to stop: the proposal was decided meanwhile. */
  viewStopAsked(agent: string, proposal: number): boolean;
  viewFile(agent: string, proposal: number, rel: string, offset: number, bytes: Buffer): { size: number };
  viewDone(agent: string, proposal: number, b: Record<string, unknown>): { status: string };
  stop(): void;
}

const words = (v: unknown, what: string, most: number, needed = true): string => {
  if (v == null && !needed) return "";
  if (typeof v !== "string") throw new Refused(400, `${what}: words`);
  const t = v.replace(/\r\n/g, "\n").trim();
  if (needed && !t) throw new Refused(400, `${what}: it is empty`);
  if (t.length > most) throw new Refused(413, `${what}: more than ${most} characters`);
  return t;
};

/** An issue as the project's host has it: asked with the "gh" command where the machine has it. */
export interface IssueSeen { title: string; url: string; text: string }
function ghIssue(root: string, n: number): IssueSeen | null {
  try {
    const j = JSON.parse(execFileSync("gh", ["issue", "view", String(n), "--json", "title,url,body"], { cwd: root, encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "ignore"] })) as Record<string, unknown>;
    return { title: String(j.title ?? "").slice(0, 300), url: String(j.url ?? "").slice(0, 300), text: String(j.body ?? "").slice(0, 40000) };
  } catch { return null; }
}

/** Whether a branch is already merged into a base at the remote, as the lab's checkout has the
 * remote's branches (task 85): merge-base --is-ancestor of refs/remotes/origin/… . No fetch here —
 * the check runs inside the lab's calls and must not stall them — so it is as fresh as the
 * checkout's refs are; null (a ref missing, git not answering) is not known, and the rule takes
 * not known as not merged, the safe direction. */
export function mergedAtRemote(root: string, branch: string, base: string): boolean | null {
  const git = (args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: ["ignore", "pipe", "ignore"], timeout: 20000 });
  try {
    git(["rev-parse", "-q", "--verify", `refs/remotes/origin/${branch}^{commit}`]);
    git(["rev-parse", "-q", "--verify", `refs/remotes/origin/${base}^{commit}`]);
    git(["merge-base", "--is-ancestor", `refs/remotes/origin/${branch}`, `refs/remotes/origin/${base}`]);
    return true;
  } catch (e) {
    return (e as { status?: number }).status === 1 ? false : null;
  }
}

export function startWork(db: DatabaseSync, core: Core, o: { secrets?: () => string[]; issue?: (n: number) => IssueSeen | null;
  /** Whether a task's branch is already merged into its base at the remote, in place of asking git in the lab's checkout (a test's). */
  merged?: (branch: string, base: string) => boolean | null } = {}): Work {
  const row = (id: number) => (Number.isInteger(id) ? (db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as unknown as TaskRow | undefined) : undefined);
  const set = (id: number, f: Partial<TaskRow>) => {
    const keys = Object.keys(f);
    if (keys.length) db.prepare(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => (f as Record<string, string | number | null>)[k]), id);
  };
  const folder = (id: number) => path.join(core.root, "build/lab/tasks", String(id));
  const shown = (r: TaskRow): TaskShown => {
    const { out_dir: _o, issue_text: _t, result, usage: kept, was_interrupted: _w, quiet_since: _q, recoveries: _rc, recovery: _rm, scan: _sc, ...rest } = r;
    let usage: RoundUsage[] = [];
    try { usage = JSON.parse(kept ?? "[]") as RoundUsage[]; } catch { /* none */ }
    let res: TaskShown["result"] = null;
    try { res = result ? JSON.parse(result) : null; } catch { /* none */ }
    const n = (db.prepare("SELECT COUNT(*) AS n FROM messages WHERE thread = ?").get(`task-${r.id}`) as { n: number }).n;
    const last = db.prepare("SELECT author, substr(text, 1, 400) AS text, created FROM messages WHERE thread = ? ORDER BY id DESC LIMIT 1").get(`task-${r.id}`) as { author: string; text: string; created: number } | undefined;
    let clone: { bytes: number; pushed: boolean } | null = null, cloneAside: { bytes: number; pushed: boolean; name: string } | null = null;
    try {
      const held = JSON.parse((db.prepare("SELECT clones FROM agents WHERE name = ?").get(r.agent) as { clones: string | null } | undefined)?.clones ?? "null") as { list?: { task: number; bytes: number; pushed: boolean; aside?: string }[] } | null;
      const own = held?.list?.filter((x) => x.task === r.id) ?? [];
      const c = own.find((x) => !x.aside) ?? own[0];
      if (c) clone = { bytes: c.bytes, pushed: c.pushed };
      const a = own.find((x) => x.aside);
      if (a?.aside) cloneAside = { bytes: a.bytes, pushed: a.pushed, name: a.aside };
    } catch { /* none said */ }
    let rec: TaskShown["recovery"] = null;
    try {
      const s = r.scan ? JSON.parse(r.scan) as { at: number; outcome: string; reason: string; by: string; scan: LeftSeen | null } : null;
      if (s && typeof s.outcome === "string") rec = { at: s.at, outcome: s.outcome, reason: s.reason, by: s.by, scan: s.scan ?? null };
    } catch { /* none kept */ }
    // (While its agent is not heard from, what is known is said where the task is shown: not
    // failed — the round may be going on. The time is counted from when the agent was last heard
    // before it went quiet, kept in quiet_since.)
    let error = r.error;
    if (r.status === "quiet") {
      const since = r.quiet_since ?? (db.prepare("SELECT last_seen FROM agents WHERE name = ?").get(r.agent) as { last_seen: number } | undefined)?.last_seen ?? core.now();
      error = `its agent has not been heard from for ${howLong(core.now() - since)}: the round may be going on`;
    }
    return { ...rest, error, thread: `task-${r.id}`, result: res, messages: n, last: last ?? null, clone, clone_aside: cloneAside, recovery: rec, usage };
  };
  // What a message, a task or a package must never carry: checked for what the lab itself holds.
  const clean = (text: string, what: string) => {
    for (const s of o.secrets?.() ?? []) if (s.length >= 16 && text.includes(s)) throw new Refused(400, `${what}: it holds the lab's token, which is never written anywhere`);
    return text;
  };
  // What a worker leaves in a file is its own words, not looked at before it came: the lab's
  // token in it is taken out before it is kept in a thread (a text given here is refused whole).
  const scrub = (text: string) => {
    for (const s of o.secrets?.() ?? []) if (s.length >= 16) text = text.split(s).join("[the lab's token: taken out]");
    return text;
  };
  // (An agent's messages say which of its sessions wrote them: the one its last call came with.)
  const calling = new Map<string, string>();
  const add = (thread: string, author: string, text: string): Message => {
    const id = Number(db.prepare("INSERT INTO messages (thread, author, text, created, session) VALUES (?, ?, ?, ?, ?)").run(thread, author, text, core.now(), calling.get(author) ?? null).lastInsertRowid);
    return db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as unknown as Message;
  };
  // What the chief is to be told of: written as it happens, read by the chief's wait.
  const tell = (kind: string, ref: string, text: string) => { db.prepare("INSERT INTO chief_events (at, kind, ref, text) VALUES (?, ?, ?, ?)").run(core.now(), kind, ref, text.slice(0, 300)); };
  /** What the agent says it left, in words for the thread (task 84, with task 85's soundness facts appended). */
  const describeLeft = (e: LeftSeen | undefined): string => {
    if (!e) return "nothing is left of it on the machine";
    const parts = [e.worker === "gone" ? "its worker is gone" : "no worker was started for it"];
    if (e.clone) {
      const c = e.clone;
      let s = `the clone is there, on ${c.branch || "a branch not known"} at ${c.commit || "a commit not known"}`;
      if (c.unpushed) s += `, ${c.unpushed} commit${c.unpushed === 1 ? "" : "s"} not at the remote`;
      if (c.dirty) s += `, ${c.dirty} uncommitted change${c.dirty === 1 ? "" : "s"}${c.files.length ? ` (${c.files.join(", ")})` : ""}`;
      parts.push(s);
    } else parts.push("the clone is not there");
    if (e.report) parts.push("REPORT.md was written");
    if (e.notes) parts.push("NOTES.md was written");
    // (The soundness facts, where the scan carries them — appended after the words task 84 had.)
    if (e.clone?.scanned) {
      const c = e.clone;
      const extra: string[] = [];
      if (c.detached) extra.push("its HEAD is detached");
      if (!c.statusOk) extra.push("git does not answer in it");
      if (c.lockStale) extra.push("a stale index lock was removed");
      if (c.lockHeld) extra.push("a live process holds its index lock");
      if (!c.fsckOk) extra.push("git fsck does not pass");
      if (c.behind != null && c.behind > 0) extra.push(`${c.behind} commit${c.behind === 1 ? "" : "s"} behind its remote`);
      if (c.remoteTip) extra.push(`its remote's branch is at ${c.remoteTip}`);
      if (!c.fetched) extra.push("the remote was not reached at the scan");
      if (extra.length) parts.push(extra.join("; "));
    }
    return parts.join("; ");
  };
  type ProposalRow = Omit<Proposal, "thread" | "messages" | "tasks" | "views" | "awaiting">;
  interface ViewRow { id: number; proposal: number; agent: string; session: string | null; status: string; stance: string | null; text: string | null; kind: string | null; model: string | null; usage: string | null; out_dir: string | null; asked: number; answered: number | null; error: string | null }
  const viewRow = (proposal: number, agent: string) => db.prepare("SELECT * FROM proposal_views WHERE proposal = ? AND agent = ?").get(proposal, agent) as unknown as ViewRow | undefined;
  const shownProposal = (p: ProposalRow): Proposal => {
    // The agents' word, where it is gathered (a proposal of the chief's): each view asked, and
    // the agents with a coding agent that have not answered yet.
    const views: ProposalView[] = (db.prepare("SELECT * FROM proposal_views WHERE proposal = ? ORDER BY id").all(p.id) as unknown as ViewRow[]).map((v) => {
      let usage: RoundUsage | null = null;
      try { usage = v.usage ? (JSON.parse(v.usage) as RoundUsage) : null; } catch { /* none kept */ }
      return { agent: v.agent, status: v.status, stance: v.stance, text: v.text, kind: v.kind, model: v.model, created: v.answered ?? v.asked, usage };
    });
    const answered = new Set(views.filter((v) => v.status === "answered").map((v) => v.agent));
    const awaiting = p.author === "chief"
      ? (db.prepare("SELECT name, can FROM agents WHERE local = 0").all() as { name: string; can: string }[])
        .filter((a) => { try { return (JSON.parse(a.can) as { work?: boolean }).work === true; } catch { return false; } })
        .map((a) => a.name).filter((n) => !answered.has(n))
      : [];
    return { ...p, thread: `proposal-${p.id}`,
      messages: (db.prepare("SELECT COUNT(*) AS n FROM messages WHERE thread = ?").get(`proposal-${p.id}`) as { n: number }).n,
      tasks: db.prepare("SELECT t.id, t.status, t.title, t.agent FROM proposal_tasks l JOIN tasks t ON t.id = l.task WHERE l.proposal = ? ORDER BY t.id").all(p.id) as unknown as Proposal["tasks"],
      views, awaiting };
  };
  const proposalRow = (id: number) => db.prepare("SELECT * FROM proposals WHERE id = ?").get(id) as unknown as ProposalRow | undefined;
  // (A task is given for proposals: tied to each, and said in each one's thread.)
  const tie = (proposal: number, task: number, by: string) => {
    const p = proposalRow(proposal), t = row(task);
    if (!p) throw new Refused(404, `no proposal ${proposal}`);
    if (!t) throw new Refused(404, `no task ${task}`);
    if (p.status !== "accepted") throw new Refused(409, `proposal ${proposal} is ${p.status}: a task is given for one that is accepted`);
    if (db.prepare("INSERT OR IGNORE INTO proposal_tasks (proposal, task) VALUES (?, ?)").run(proposal, task).changes)
      add(`proposal-${proposal}`, by, `Task ${task} is given for this, to ${t.agent}: ${t.title}`);
  };
  // What a task's rounds cost, read from their folders when the lab starts (for those that ended before this was kept).
  for (const r of db.prepare("SELECT id, round FROM tasks WHERE usage IS NULL AND round > 0 AND status IN ('done', 'failed', 'waiting', 'cancelled')").all() as { id: number; round: number }[]) {
    const all: RoundUsage[] = [];
    for (let k = 1; k <= r.round; k++) {
      const u = roundUsage(path.join(core.root, "build/lab/tasks", String(r.id), `round-${k}`), k) ?? (k === 1 ? roundUsage(path.join(core.root, "build/lab/tasks", String(r.id)), k) : null);
      if (u) all.push(u);
    }
    db.prepare("UPDATE tasks SET usage = ? WHERE id = ?").run(JSON.stringify(all), r.id);
  }
  const lookIssue = (n: number) => (o.issue ?? ((x: number) => ghIssue(core.root, x)))(n);
  // Whether a task's branch is already merged into its base at the remote (task 85), asked at
  // most once in five minutes for the same pair.
  const mergedCache = new Map<string, { at: number; v: boolean | null }>();
  const mergedOf = (branch: string, base: string): boolean | null => {
    if (o.merged) return o.merged(branch, base);
    const key = `${branch}\n${base}`;
    const hit = mergedCache.get(key);
    if (hit && core.now() - hit.at < 300) return hit.v;
    const v = mergedAtRemote(core.root, branch, base);
    mergedCache.set(key, { at: core.now(), v });
    return v;
  };
  // The issue a thread adds to: a task's thread has its task's, an issue's thread is about that
  // issue, and any other has the one it was tied to here.
  const issueOf = (thread: string): ThreadIssue => {
    const task = /^task-(\d+)$/.exec(thread)?.[1];
    if (task) { const t = row(Number(task)); return { issue: t?.issue ?? null, issue_title: t?.issue_title ?? null, issue_url: t?.issue_url ?? null, issue_fixed: true }; }
    const prop = /^proposal-(\d+)$/.exec(thread)?.[1];
    if (prop) { const n = (db.prepare("SELECT issue FROM proposals WHERE id = ?").get(Number(prop)) as { issue: number | null } | undefined)?.issue ?? null; return { issue: n, issue_title: null, issue_url: null, issue_fixed: true }; }
    const tied = db.prepare("SELECT issue, title, url FROM thread_issues WHERE thread = ?").get(thread) as { issue: number; title: string | null; url: string | null } | undefined;
    const own = Number(/^issue-(\d+)$/.exec(thread)?.[1]);
    if (own) return { issue: own, issue_title: tied?.title ?? null, issue_url: tied?.url ?? null, issue_fixed: true };
    return { issue: tied?.issue ?? null, issue_title: tied?.title ?? null, issue_url: tied?.url ?? null, issue_fixed: false };
  };
  const messages = (thread: string) => db.prepare("SELECT * FROM messages WHERE thread = ? ORDER BY id").all(thread) as unknown as Message[];
  const read = (dir: string | null, name: string): string | null => {
    if (!dir) return null;
    try { const t = scrub(fs.readFileSync(path.join(dir, name), "utf8")).trim(); return t ? t.slice(0, REPORT_MOST) : null; } catch { return null; }
  };
  const mine = (agent: string, id: number): TaskRow => {
    const r = row(id);
    if (!r || r.agent !== agent) throw new Refused(404, `no task ${id} of ${agent}'s`);
    const late = r.status === "failed" && r.error === SILENT;
    if (r.status !== "working" && r.status !== "quiet" && r.status !== "cancelled" && !late) throw new Refused(409, `task ${id} is ${r.status}`);
    return r;
  };

  // An agent not heard from while it worked on one: the task is quiet — not failed, for the
  // round may be going on (the machine slept, the network dropped). It goes back to working at
  // the agent's next call that says the task is still running (stopAsked), and becomes failed
  // only when the agent returns without it or the owner or the chief says so. The chief is told
  // once, when it goes quiet.
  const watch = setInterval(() => {
    const rows = db.prepare(`
      SELECT t.id, t.agent, a.last_seen FROM tasks t JOIN agents a ON a.name = t.agent
      WHERE t.status = 'working' AND a.local = 0 AND a.last_seen < ?`).all(core.now() - SILENT_S) as { id: number; agent: string; last_seen: number }[];
    for (const r of rows) {
      set(r.id, { status: "quiet", quiet_since: r.last_seen });
      tell("task-quiet", `task-${r.id}`, `Task ${r.id} on ${r.agent}: the agent has not been heard from for ${howLong(core.now() - r.last_seen)}; the round may be going on.`);
    }
  }, 5000);
  watch.unref();

  // ---- a task whose machine started again mid-round: the rule's outcome applied (task 85) ----
  // (Clone removals asked for tasks the lab no longer has a row of — let go, with nothing unique
  // in the clone — kept here until the agent's clone list no longer has them; and the let-go said
  // once for such a task, so a machine that starts again and again does not say it every time.)
  const pendingDrops = new Map<string, Set<number>>();
  const letGoSaid = new Set<string>();
  /** The rule applied to one task whose machine started again: the outcome chosen, said in the
   * thread, the chief told once, and the task put where the outcome puts it — offered again with
   * the recovery's mark (continue, start again), let go (marked done where its branch is already
   * merged, cancelled or done kept as they are), or interrupted to wait for the chief or the
   * owner (a second interruption with no round ending in between, both said). */
  const recoverOne = (agent: string, r: TaskRow | null, e: (LeftSeen & { task: number }) | null): void => {
    const id = r?.id ?? e!.task;
    const thread = `task-${id}`;
    const now = core.now();
    const scan: RecoveryScan | null = e ? { worker: e.worker === "alive" ? "alive" : e.worker === "gone" ? "gone" : "none", clone: e.clone, report: e.report, notes: e.notes } : null;
    const task: RecoveryTask | null = r ? { status: r.status, branch: r.branch, base: r.base, recoveries: r.recoveries, merged: mergedOf(r.branch, r.base) } : null;
    const { outcome, reason } = recovery(scan, task);
    if (outcome === "leave") return;   // (no round was running: nothing to recover, nothing said)
    const what = describeLeft(e ?? undefined);
    const kept = JSON.stringify({ at: now, outcome, reason, by: "lab", scan: e ? { worker: e.worker, clone: e.clone, report: e.report, notes: e.notes } : null });
    if (outcome === "continue" || outcome === "start-again") {
      if (!r) return;   // (the rule answers let-go where there is no task)
      // (Offered again with the recovery's mark: the agent takes it at its next call and starts
      // the new round — in the same clone, or in a new one from the remote tip, the earlier clone
      // put aside and not deleted. The mark is read and cleared at the take; a recovery by the lab
      // itself spends the once-only budget there.)
      set(r.id, { status: "offered", started: null, ended: null, error: null, exit_status: null, quiet_since: null,
        was_interrupted: null, recovery: JSON.stringify({ at: now, outcome, reason, by: "lab", what }), scan: kept });
      add(thread, "chief", scrub(`Its machine started again in the middle of the round: ${what}. The rule chooses to ${outcome === "continue" ? "continue in the same clone" : "start again from the remote"}: ${reason}. Offered again by itself: round ${r.round + 1} starts ${outcome === "continue" ? "in the same clone" : "in a new clone from the branch's remote tip, the earlier one put aside and not deleted"}.`));
      tell("task-recovered", thread, `Task ${id} on ${agent}: recovered by itself — ${outcome}: ${reason}.`);
      return;
    }
    if (outcome === "let-go") {
      const unique = !!e?.clone && (e.clone.unpushed > 0 || e.clone.dirty > 0);
      const cloneWord = unique ? "Its clone is kept on the machine: it holds work that is nowhere else." : "Its clone is let go of.";
      if (r) {
        // (A task still held as at work whose branch is already merged: its work is in the base — done.)
        const wasWorking = r.status === "working" || r.status === "quiet" || r.status === "interrupted";
        set(r.id, { ...(wasWorking ? { status: "done", ended: now, error: null } : {}), quiet_since: null, scan: kept, ...(unique ? {} : { drop_clone: 1 }) });
        add(thread, "chief", scrub(`Its machine started again${wasWorking ? " in the middle of the round" : ""}: ${what}. ${reason}: let go — ${wasWorking ? `the task is marked done, its work being in ${r.base}` : `the task is ${r.status} at the lab`}. ${cloneWord}`));
        tell("task-let-go", thread, `Task ${id} on ${agent}: let go — ${reason}.${unique ? " Its clone is kept: it holds work nowhere else." : ""}`);
      } else {
        letGoSaid.add(`${agent}:${id}`);
        if (!unique) { const s = pendingDrops.get(agent) ?? new Set<number>(); s.add(id); pendingDrops.set(agent, s); }
        tell("task-let-go", thread, `Task ${id} on ${agent} is not at the lab any more: let go — ${reason}.${unique ? " Its clone is kept: it holds work nowhere else." : " Its clone is asked to be removed."}`);
      }
      return;
    }
    // (waits: recovered by itself once already and no round has ended since — both interruptions
    // said, and the chief or the owner chooses.)
    if (!r) return;
    let first: { at: number; outcome: string; reason: string } | null = null;
    try { first = r.scan ? JSON.parse(r.scan) as { at: number; outcome: string; reason: string } : null; } catch { first = null; }
    set(r.id, { status: "interrupted", ended: now, quiet_since: null, error: scrub(`interrupted: its machine started again; ${what}; ${reason}`), scan: kept });
    add(thread, "chief", scrub(`Its machine started again in the middle of the round again: ${what}. ${reason}. Both interruptions are said here: the first ${first ? `(${new Date(first.at * 1000).toISOString().replace("T", " ").slice(0, 16)}) was recovered by itself as ${first.outcome} — ${first.reason}` : "is said above"}, and no round has ended since. The chief or the owner chooses: continue in the same clone, start again from the remote, or let go.`));
    tell("task-interrupted", thread, `Task ${id} on ${agent}: interrupted again — ${reason} It waits for the chief or the owner.`);
  };

  return {
    threads() {
      const rows = db.prepare(`
        SELECT thread, COUNT(*) AS messages, MAX(created) AS last,
               (SELECT author FROM messages m2 WHERE m2.thread = m.thread ORDER BY id DESC LIMIT 1) AS last_author,
               (SELECT substr(text, 1, 300) FROM messages m2 WHERE m2.thread = m.thread ORDER BY id DESC LIMIT 1) AS last_text
        FROM messages m GROUP BY thread ORDER BY MAX(id) DESC LIMIT 500`).all() as unknown as Pick<ThreadMark, "thread" | "messages" | "last" | "last_author" | "last_text">[];
      return rows.map((t) => {
        const id = /^task-(\d+)$/.exec(t.thread)?.[1];
        const task = id ? row(Number(id)) : undefined;
        const prop = /^proposal-(\d+)$/.exec(t.thread)?.[1];
        const pr = prop ? (db.prepare("SELECT title, status FROM proposals WHERE id = ?").get(Number(prop)) as { title: string; status: string } | undefined) : undefined;
        return { ...t, title: task?.title ?? pr?.title ?? null, status: task?.status ?? pr?.status ?? null, ...issueOf(t.thread) };
      });
    },
    thread(name) {
      if (!THREAD.test(name)) throw new Refused(400, "thread: general, task-<n>, proposal-<n>, issue-<n>, experiment-<n> or commit-<hash>");
      return { thread: name, messages: messages(name), ...issueOf(name) };
    },
    link(b) {
      const thread = typeof b.thread === "string" ? b.thread : "";
      if (!THREAD.test(thread)) throw new Refused(400, "thread: general, task-<n>, proposal-<n>, issue-<n>, experiment-<n> or commit-<hash>");
      if (/^task-/.test(thread)) throw new Refused(409, "a task's thread adds to its task's issue: it is said when the task is given");
      if (/^issue-/.test(thread)) throw new Refused(409, "an issue's thread is about that issue");
      if (/^proposal-/.test(thread)) throw new Refused(409, "a proposal's thread has its proposal's issue");
      if (b.issue == null || b.issue === "") db.prepare("DELETE FROM thread_issues WHERE thread = ?").run(thread);
      else {
        const n = Number(String(b.issue).replace(/^#/, ""));
        if (!Number.isInteger(n) || n < 1 || n > 9999999) throw new Refused(400, "issue: its number");
        const seen = lookIssue(n);
        db.prepare("INSERT INTO thread_issues (thread, issue, title, url) VALUES (?, ?, ?, ?) ON CONFLICT (thread) DO UPDATE SET issue = excluded.issue, title = excluded.title, url = excluded.url")
          .run(thread, n, seen?.title ?? null, seen?.url ?? null);
      }
      return { thread, ...issueOf(thread) };
    },
    post(b) {
      const thread = typeof b.thread === "string" ? b.thread : "general";
      if (!THREAD.test(thread)) throw new Refused(400, "thread: general, task-<n>, proposal-<n>, issue-<n>, experiment-<n> or commit-<hash>");
      const id = /^task-(\d+)$/.exec(thread)?.[1];
      if (id && !row(Number(id))) throw new Refused(404, `no task ${id}`);
      const pid = /^proposal-(\d+)$/.exec(thread)?.[1];
      if (pid && !db.prepare("SELECT 1 FROM proposals WHERE id = ?").get(Number(pid))) throw new Refused(404, `no proposal ${pid}`);
      if (b.as != null && b.as !== "chief" && b.as !== "owner") throw new Refused(400, "as: chief, or nothing for the owner");
      const text = clean(words(b.text, "text", MESSAGE_MOST), "text");
      // (An issue's thread, begun: the issue's title and address are asked for once, to show with it.)
      const n = Number(/^issue-(\d+)$/.exec(thread)?.[1]);
      if (n && !db.prepare("SELECT 1 FROM thread_issues WHERE thread = ?").get(thread)) {
        const seen = lookIssue(n);
        if (seen) db.prepare("INSERT INTO thread_issues (thread, issue, title, url) VALUES (?, ?, ?, ?)").run(thread, n, seen.title, seen.url);
      }
      if (b.as !== "chief") tell("owner-wrote", thread, `The owner wrote in ${thread}: ${text.replace(/\s+/g, " ").slice(0, 200)}`);
      return add(thread, b.as === "chief" ? "chief" : "owner", text);
    },
    tasks() {
      return (db.prepare("SELECT * FROM tasks ORDER BY id DESC LIMIT 300").all() as unknown as TaskRow[]).map(shown);
    },
    task(id, tail) {
      const r = row(id);
      if (!r) throw new Refused(404, `no task ${id}`);
      let log: string[] = [];
      if (r.out_dir && tail > 0) {
        try { log = scrub(fs.readFileSync(path.join(r.out_dir, "worker.log"), "utf8")).split("\n").slice(-tail - 1).filter((l, i, a) => i < a.length - 1 || l); } catch { /* nothing has come yet */ }
      }
      return { task: shown(r), issue_text: r.issue_text, messages: messages(`task-${id}`), log, report: read(r.out_dir, "REPORT.md"), question: read(r.out_dir, "QUESTION.md") };
    },
    create(b) {
      const agent = typeof b.agent === "string" ? b.agent : "";
      const a = db.prepare("SELECT can, local FROM agents WHERE name = ?").get(agent) as { can: string; local: number } | undefined;
      if (!a) throw new Refused(404, `no agent ${agent || "named"} has registered`);
      if (a.local) throw new Refused(409, `${agent} is the lab's own machine: a task is for an agent on another`);
      let can: { work?: boolean; why_not?: Record<string, string> } = {};
      try { can = JSON.parse(a.can); } catch { /* says nothing */ }
      if (!can.work) throw new Refused(409, `${agent} has no coding agent to work with${can.why_not?.work ? ` (${can.why_not.work})` : ""}`);
      const title = clean(words(b.title, "title", 160), "title").replace(/\s+/g, " ");
      const goal = clean(words(b.goal, "goal", FIELD_MOST), "goal");
      const scope = clean(words(b.scope, "scope", FIELD_MOST, false), "scope");
      const done_when = clean(words(b.done_when, "done_when", FIELD_MOST), "done_when");
      if (typeof b.branch !== "string" || !TASK_BRANCH.test(b.branch) || b.branch.includes("..")) throw new Refused(400, "branch: the task's own, feature/…, fix/…, docs/… or task/…");
      const base = b.base == null ? "development" : b.base;
      if (typeof base !== "string" || !BASE.test(base) || base.includes("..")) throw new Refused(400, "base: the branch the task's is cut from");
      // (One agent to a branch: no other task that is not over has it.)
      const other = db.prepare("SELECT id FROM tasks WHERE branch = ? AND status IN ('offered', 'working', 'waiting')").get(b.branch) as { id: number } | undefined;
      if (other) throw new Refused(409, `branch: task ${other.id} has ${b.branch}, and is not over`);
      const issue = b.issue == null || b.issue === "" ? null : Number(b.issue);
      if (issue != null && (!Number.isInteger(issue) || issue < 1 || issue > 9999999)) throw new Refused(400, "issue: its number");
      const turns = b.turns == null || b.turns === "" ? TURNS.usual : Number(b.turns);
      if (!Number.isInteger(turns) || turns < TURNS.least || turns > TURNS.most) throw new Refused(400, `turns: the most the worker's coding agent takes, ${TURNS.least} to ${TURNS.most}`);
      const minutes = b.minutes == null || b.minutes === "" ? MINUTES.usual : Number(b.minutes);
      if (!Number.isInteger(minutes) || minutes < MINUTES.least || minutes > MINUTES.most) throw new Refused(400, `minutes: the most time a round takes, ${MINUTES.least} to ${MINUTES.most}`);
      // The issue it is for is its guidance: as it reads now, kept with the task and given to the
      // worker with it. (Where it cannot be asked for, the number alone.)
      const seen = issue != null ? lookIssue(issue) : null;
      // (Everything that can refuse is checked before anything is written — proposal 89, as a
      // resume does (proposal 70): a create that is refused leaves no row. The proposals it names
      // are checked here, and tied once the row is in.)
      const props = (Array.isArray(b.proposals) ? (b.proposals as unknown[]).slice(0, 20) : []).map((p) => Number(p));
      for (const p of props) {
        const pr = proposalRow(p);
        if (!pr) throw new Refused(404, `no proposal ${p}`);
        if (pr.status !== "accepted") throw new Refused(409, `proposal ${p} is ${pr.status}: a task is given for one that is accepted`);
      }
      const id = Number(db.prepare("INSERT INTO tasks (created, title, goal, scope, done_when, branch, base, issue, issue_title, issue_url, issue_text, agent, turns, minutes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(core.now(), title, goal, scope, done_when, b.branch, base, issue, seen?.title ?? null, seen?.url ?? null, seen ? scrub(seen.text) : null, agent, turns, minutes).lastInsertRowid);
      add(`task-${id}`, b.as === "owner" ? "owner" : "chief", `Task ${id} for ${agent}, on ${b.branch} (from ${base})${issue ? `, for #${issue}` : ""}: ${title}`);
      // (Given for proposals, where it says so: each is tied to it.)
      for (const p of props) tie(p, id, b.as === "owner" ? "owner" : "chief");
      return shown(row(id)!);
    },
    cancel(id) {
      const r = row(id);
      if (!r) throw new Refused(404, `no task ${id}`);
      if (r.status === "offered" || r.status === "waiting" || r.status === "interrupted") { set(id, { status: "cancelled", ended: core.now(), quiet_since: null, recoveries: 0 }); add(`task-${id}`, "chief", "Cancelled."); }
      else if (r.status === "working" || r.status === "quiet") { set(id, { status: "cancelled", ended: core.now(), quiet_since: null, recoveries: 0 }); add(`task-${id}`, "chief", "Cancelled: the worker is told to stop."); }
      else throw new Refused(409, `task ${id} is ${r.status}`);
      return { removed: false, task: shown(row(id)!) };
    },
    resume(id, b = {}) {
      const r = row(id);
      if (!r) throw new Refused(404, `no task ${id}`);
      // Everything is checked before anything is changed (proposal 70): a resume that is refused —
      // of a task that is working or cancelled, say — changes nothing, the minutes it names included.
      let minutes: number | null = null;
      if (b.minutes != null && b.minutes !== "") {
        minutes = Number(b.minutes);
        if (!Number.isInteger(minutes) || minutes < MINUTES.least || minutes > MINUTES.most) throw new Refused(400, `minutes: the most time a round takes, ${MINUTES.least} to ${MINUTES.most}`);
      }
      // More turns for the rounds to come (a task that ended on its turns), and a word for the
      // worker, said in the task's thread, where it reads what was said since its last round.
      let turns: number | null = null;
      if (b.turns != null && b.turns !== "") {
        turns = Number(b.turns);
        if (!Number.isInteger(turns) || turns < TURNS.least || turns > TURNS.most) throw new Refused(400, `turns: the most the worker's coding agent takes, ${TURNS.least} to ${TURNS.most}`);
      }
      const note = words(b.note, "note", 16000, false);
      if (r.status !== "waiting" && r.status !== "failed" && r.status !== "done" && r.status !== "interrupted") throw new Refused(409, `task ${id} is ${r.status}: one that waits for a decision, that failed or was interrupted, or that is done, is offered again`);
      // (A done task is sent back with a note: what the review found unverified or wrong, in its thread for the worker's next round to read.)
      if (r.status === "done" && !note) throw new Refused(400, "a done task is sent back with a note: what was wrong or unverified, in its thread");
      if (minutes != null) db.prepare("UPDATE tasks SET minutes = ? WHERE id = ?").run(minutes, id);
      if (turns != null) db.prepare("UPDATE tasks SET turns = ? WHERE id = ?").run(turns, id);
      if (note) add(`task-${id}`, b.as === "owner" ? "owner" : "chief", note);
      // (The last round's started is cleared with its ended: a task offered again is not being
      // worked on and must not look like it is — the round's times live in its folder. A task
      // sent on after an interruption keeps the mark, for the round's words to say the clone was
      // left in the middle.)
      set(id, { status: "offered", started: null, ended: null, error: null, exit_status: null, quiet_since: null, was_interrupted: r.status === "interrupted" ? 1 : null });
      return shown(row(id)!);
    },
    recover(id, b) {
      const r = row(id);
      if (!r) throw new Refused(404, `no task ${id}`);
      if (r.status !== "interrupted") throw new Refused(409, `task ${id} is ${r.status}: a recovery is chosen for an interrupted task`);
      if (b.as != null && b.as !== "chief" && b.as !== "owner") throw new Refused(400, "as: chief, or nothing for the owner");
      const by = b.as === "chief" ? "chief" : "owner";
      const choice = b.choice === "continue" || b.choice === "start-again" || b.choice === "let-go" ? b.choice : null;
      if (!choice) throw new Refused(400, "choice: continue, start-again or let-go");
      const now = core.now();
      const thread = `task-${id}`;
      // (What the last scan found, kept with the task, said beside the choice.)
      let kept: LeftSeen | null = null;
      try { const s = r.scan ? JSON.parse(r.scan) as { scan?: LeftSeen } : null; kept = s?.scan ?? null; } catch { kept = null; }
      const what = describeLeft(kept ?? undefined);
      const reason = `chosen by the ${by}, overriding the rule`;
      if (choice === "let-go") {
        const unique = !!kept?.clone && (kept.clone.unpushed > 0 || kept.clone.dirty > 0);
        set(id, { status: "cancelled", ended: now, quiet_since: null, error: null, recoveries: 0,
          scan: JSON.stringify({ at: now, outcome: choice, reason, by, scan: kept }), ...(unique ? {} : { drop_clone: 1 }) });
        add(thread, by, scrub(`Let go, chosen over the rule — ${unique ? "the clone is kept on the machine: it holds work that is nowhere else" : "the clone is let go of"}. What the last scan found: ${what}.`));
        return shown(row(id)!);
      }
      // (Offered again with the recovery's mark: the agent takes it at its next call. A choice of
      // the chief or the owner does not spend the once-only budget — that is the lab's alone.)
      set(id, { status: "offered", started: null, ended: null, error: null, exit_status: null, quiet_since: null, was_interrupted: null,
        recovery: JSON.stringify({ at: now, outcome: choice, reason, by, what }),
        scan: JSON.stringify({ at: now, outcome: choice, reason, by, scan: kept }) });
      add(thread, by, scrub(choice === "continue"
        ? `Continue in the same clone, chosen over the rule. Offered again: round ${r.round + 1} starts in the same clone. What the last scan found: ${what}.`
        : `Start again from the remote, chosen over the rule. Offered again: the earlier clone is put aside (not deleted) and round ${r.round + 1} starts in a new clone from the branch's remote tip. What the last scan found: ${what}.`));
      return shown(row(id)!);
    },

    calls(agent, session) { calling.set(agent, session); },
    events(since) {
      return db.prepare("SELECT * FROM chief_events WHERE id > ? ORDER BY id LIMIT 100").all(Number.isInteger(since) ? since : 0) as unknown as { id: number; at: number; kind: string; ref: string; text: string }[];
    },
    dropClone(id) {
      const r = row(id);
      if (!r) throw new Refused(404, `no task ${id}`);
      if (r.status === "working" || r.status === "offered" || r.status === "quiet") throw new Refused(409, `task ${id} is ${r.status}: its clone is in use`);
      db.prepare("UPDATE tasks SET drop_clone = 1 WHERE id = ?").run(id);
      return { task: id, agent: r.agent };
    },
    drops(agent, held) {
      const asked = (db.prepare("SELECT id FROM tasks WHERE drop_clone = 1 AND agent = ?").all(agent) as { id: number }[]).map((r) => r.id);
      // (And the removals asked for tasks the lab no longer has a row of — task 85, let go.)
      const extra = [...(pendingDrops.get(agent) ?? [])];
      if (!held) return [...asked, ...extra];
      for (const id of asked.filter((x) => !held.includes(x))) db.prepare("UPDATE tasks SET drop_clone = NULL WHERE id = ?").run(id);
      const still = extra.filter((x) => held.includes(x));
      if (still.length) pendingDrops.set(agent, new Set(still)); else pendingDrops.delete(agent);
      return [...asked.filter((x) => held.includes(x)), ...still];
    },
    take(agent) {
      const next = db.prepare("SELECT * FROM tasks WHERE status = 'offered' AND agent = ? ORDER BY id LIMIT 1").get(agent) as unknown as TaskRow | undefined;
      if (!next) return null;
      // (A round's folder is its own: what an earlier round left is kept beside it.)
      const round = next.round + 1;
      const dir = path.join(folder(next.id), `round-${round}`);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      // (Taken up after an interruption: the round's words say the clone was left in the middle
      // and to look at git status before anything else.)
      const interrupted = next.was_interrupted ? true : undefined;
      // (A recovery's mark (task 85), read and cleared here: the round's words say what happened
      // and what the rule chose. A recovery by the lab itself spends the once-only budget; the
      // chief's or the owner's choice does not.)
      let mark: { at: number; outcome: string; reason: string; by: string; what: string } | null = null;
      try { mark = next.recovery ? JSON.parse(next.recovery) as typeof mark : null; } catch { mark = null; }
      let keptScan: LeftSeen | null = null;
      try { const s = next.scan ? JSON.parse(next.scan) as { scan?: LeftSeen } : null; keptScan = s?.scan ?? null; } catch { keptScan = null; }
      set(next.id, { status: "working", started: core.now(), ended: null, out_dir: dir, round, session: calling.get(agent) ?? null, was_interrupted: null, recovery: null,
        ...(mark?.by === "lab" ? { recoveries: next.recoveries + 1 } : {}) });
      add(`task-${next.id}`, agent, round === 1 ? "Taken." : `Taken again (round ${round}).`);
      return {
        id: next.id, round, title: next.title, goal: next.goal, scope: next.scope, done_when: next.done_when, branch: next.branch, base: next.base, issue: next.issue, turns: next.turns, minutes: next.minutes,
        interrupted,
        recovery: mark ? { outcome: mark.outcome, reason: mark.reason, by: mark.by, what: mark.what, scan: keptScan } : undefined,
        issue_title: next.issue_title, issue_url: next.issue_url, issue_text: next.issue_text,
        thread: messages(`task-${next.id}`).map((m) => ({ author: m.author, text: m.text, created: m.created })),
      };
    },
    stopAsked(agent, id, heard) {
      const r = row(id);
      if (!r || r.agent !== agent) return true;
      // (The agent's call says the task is still running: a quiet task is working again, and the
      // thread says how long the agent was away — counted from when it was last heard before it
      // went quiet (quiet_since), not from this call, which other calls may have refreshed. The
      // chief is told once, not at every poll.)
      if (r.status === "quiet" && (typeof heard === "number" || r.quiet_since != null)) {
        const away = Math.max(0, core.now() - (r.quiet_since ?? heard!));
        set(id, { status: "working", error: null, quiet_since: null });
        add(`task-${id}`, "chief", `The agent was not heard from for ${howLong(away)}; its call says the round is still running: working again.`);
        tell("task-back", `task-${id}`, `Task ${id} on ${agent}: the agent was away for ${howLong(away)}; the round goes on.`);
      }
      return r.status === "cancelled";
    },
    lost(agent) {
      for (const r of db.prepare("SELECT id FROM tasks WHERE status = 'working' AND agent = ?").all(agent) as { id: number }[]) {
        set(r.id, { status: "failed", ended: core.now(), error: "the agent began again without it" });
        tell("task-failed", `task-${r.id}`, `Task ${r.id} failed: ${agent} began again without it.`);
        add(`task-${r.id}`, "chief", "The agent began again without it: failed. It can be offered again.");
      }
    },
    began(agent, left) {
      // (What the agent says it left, each field looked at: it is the agent's word, kept in a
      // thread, and never a command.)
      const entries: (LeftSeen & { task: number })[] = (Array.isArray(left) ? left : []).slice(0, 200).map((x) => {
        const e = (x ?? {}) as Record<string, unknown>;
        const task = Number(e.task);
        if (!Number.isInteger(task) || task < 1) return null;
        const c = e.clone && typeof e.clone === "object" ? e.clone as Record<string, unknown> : null;
        const clean = (v: unknown, most: number) => (typeof v === "string" ? v.replace(/[^\x20-\x7e]/g, "?").slice(0, most) : "");
        return {
          task,
          worker: e.worker === "alive" || e.worker === "gone" ? e.worker : "none",
          clone: c ? {
            // (scanned: the soundness facts are said at all — an older agent's entry says none.)
            scanned: typeof c.statusOk === "boolean",
            branch: clean(c.branch, 120),
            detached: c.detached === true,
            commit: typeof c.commit === "string" && /^[0-9a-f]{7,40}$/.test(c.commit) ? c.commit : "",
            statusOk: c.statusOk === true,
            lockStale: c.lockStale === true,
            lockHeld: c.lockHeld === true,
            fsckOk: c.fsckOk === true,
            fetched: c.fetched === true,
            remoteTip: typeof c.remoteTip === "string" && /^[0-9a-f]{7,40}$/.test(c.remoteTip) ? c.remoteTip : null,
            behind: Number.isInteger(c.behind) ? Math.max(0, c.behind as number) : null,
            unpushed: Number.isInteger(c.unpushed) ? Math.max(0, c.unpushed as number) : 0,
            dirty: Number.isInteger(c.dirty) ? Math.max(0, c.dirty as number) : 0,
            files: (Array.isArray(c.files) ? c.files : []).filter((f): f is string => typeof f === "string").slice(0, 20).map((f) => clean(f, 120)),
          } : null,
          report: e.report === true, notes: e.notes === true,
        };
      }).filter((x): x is LeftSeen & { task: number } => !!x);
      // (Each task the lab holds as working or quiet, and each the scan names: the rule chooses
      // what becomes of it. A live worker is taken up by the agent — its running_task calls say
      // the round goes on — and is left alone here, as task 84 had it.)
      const seen = new Set<number>();
      for (const r of db.prepare("SELECT * FROM tasks WHERE agent = ? AND status IN ('working', 'quiet')").all(agent) as unknown as TaskRow[]) {
        seen.add(r.id);
        const e = entries.find((x) => x.task === r.id);
        if (e?.worker === "alive") continue;
        recoverOne(agent, r, e ?? null);
      }
      for (const e of entries) {
        if (seen.has(e.task) || e.worker === "alive") continue;
        const r = row(e.task);
        if (r && r.agent !== agent) continue;   // (another agent's task: not this machine's to say)
        // (Already said for this interruption — the task sits where the last choice put it, and a
        // machine that starts again and again does not say it every time. A new interruption comes
        // through the loop above, the task being working or quiet again.)
        if (r?.scan) continue;
        if (!r && letGoSaid.has(`${agent}:${e.task}`)) continue;
        recoverOne(agent, r ?? null, e);
      }
    },
    file(agent, id, rel, offset, bytes) {
      // (A file with the lab's token in it is not kept: it is never written anywhere.)
      for (const s of o.secrets?.() ?? []) if (s.length >= 16 && bytes.includes(s)) throw new Refused(400, "the file holds the lab's token, which is never written anywhere");
      return putFile(mine(agent, id).out_dir!, rel, offset, bytes);
    },
    done(agent, id, b) {
      const r = mine(agent, id);
      // (A round ended — done, failed, waiting, cancelled while it worked: the once-only recovery
      // budget starts again from here (task 85).)
      db.prepare("UPDATE tasks SET recoveries = 0 WHERE id = ?").run(id);
      const code = Number.isInteger(b.code) ? (b.code as number) : null;
      const thread = `task-${id}`;
      let result: string | null = null;
      try {
        const j = JSON.parse(fs.readFileSync(path.join(r.out_dir!, "result.json"), "utf8")) as Record<string, unknown>;
        result = JSON.stringify({
          branch: typeof j.branch === "string" ? j.branch.slice(0, 120) : undefined, commit: typeof j.commit === "string" && /^[0-9a-f]{7,40}$/.test(j.commit) ? j.commit : undefined,
          pushed: j.pushed === true, commits: Number.isInteger(j.commits) ? j.commits : undefined,
        });
      } catch { /* the script did not get that far */ }
      const report = read(r.out_dir, "REPORT.md"), question = read(r.out_dir, "QUESTION.md");
      // What the round cost its coding agent, beside the rounds before it.
      try {
        const u = roundUsage(r.out_dir!, r.round);
        if (u) {
          let all: RoundUsage[] = [];
          try { all = (JSON.parse(r.usage ?? "[]") as RoundUsage[]).filter((x) => x.round !== r.round); } catch { /* none kept */ }
          db.prepare("UPDATE tasks SET usage = ? WHERE id = ?").run(JSON.stringify([...all, u]), id);
        }
      } catch { /* its folder says nothing of it */ }
      if (r.status === "cancelled") {
        // Cancelled while it worked: it stays cancelled, and what it had done by then is kept all
        // the same (a report written, a branch pushed, as the cancel crossed them).
        set(id, { exit_status: code, result });
        if (report) add(thread, agent, `It was cancelled, and this had been written by then:\n\n${report}`);
        return { status: "cancelled" };
      }
      if (typeof b.problem === "string" && b.problem) {
        set(id, { status: "failed", ended: core.now(), exit_status: code, error: `on ${agent}: ${b.problem.slice(0, 400)}`, result });
        add(thread, agent, `Failed: ${b.problem.slice(0, 400)}`);
      } else if (question) {
        // It asked for a decision and stopped: the question in the thread, the task waiting.
        set(id, { status: "waiting", ended: core.now(), exit_status: code, error: null, result });
        add(thread, agent, `A decision is needed before this goes on:\n\n${question}`);
      } else if (report) {
        set(id, { status: "done", ended: core.now(), exit_status: code, error: null, result });
        add(thread, agent, report);
      } else {
        set(id, { status: "failed", ended: core.now(), exit_status: code, error: `on ${agent}: the worker left no report (status ${code ?? "none"}; worker.log has what it said)`, result });
        add(thread, agent, `Failed: the worker ended with no report (status ${code ?? "none"}).`);
      }
      const now = row(id)!;
      tell(`task-${now.status}`, thread, `Task ${id} (${now.title.slice(0, 80)}) on ${agent}: ${now.status === "waiting" ? "waits for a decision" : now.status}${now.error ? `: ${now.error.slice(0, 120)}` : ""}.`);
      return { status: now.status };
    },
    proposals() {
      return (db.prepare("SELECT * FROM proposals ORDER BY id DESC LIMIT 500").all() as unknown as ProposalRow[]).map(shownProposal);
    },
    propose(author, b) {
      const about = b.about === "lab" || b.about === "3ds-d2" ? b.about : null;
      if (!about) throw new Refused(400, "about: lab, or 3ds-d2");
      const title = clean(words(b.title, "title", 160), "title"), text = clean(words(b.text, "text", FIELD_MOST), "text");
      const num = (v: unknown, what: string) => { if (v == null || v === "") return null; const n = Number(String(v).replace(/^#/, "")); if (!Number.isInteger(n) || n < 1) throw new Refused(400, `${what}: its number`); return n; };
      const task = num(b.task, "task"), issue = num(b.issue, "issue") ?? (task ? row(task)?.issue ?? null : null);
      const same = db.prepare("SELECT * FROM proposals WHERE author = ? AND title = ? AND status IN ('proposed', 'escalated')").get(author, title) as unknown as ProposalRow | undefined;
      if (same) return shownProposal(same);
      // (A proposal of the chief's or the owner's is with the owner from its making: the state the
      // lab has for one passed to the owner. The chief decides neither — see decide below.)
      const status = author === "chief" || author === "owner" ? "escalated" : "proposed";
      const id = Number(db.prepare("INSERT INTO proposals (created, author, session, about, title, text, task, issue, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(core.now(), author, calling.get(author) ?? null, about, title, text, task, issue, status).lastInsertRowid);
      if (author !== "chief") tell("proposal", `proposal-${id}`, `${author} proposes, for ${about === "lab" ? "the lab" : "3ds-d2"}: ${title}`);
      add(`proposal-${id}`, author, `**${title}** (for ${about === "lab" ? "the lab" : "3ds-d2"}${task ? `, from task ${task}` : ""})\n\n${text}`);
      return shownProposal(db.prepare("SELECT * FROM proposals WHERE id = ?").get(id) as unknown as ProposalRow);
    },
    follow(id, b) {
      if (b.as != null && b.as !== "chief" && b.as !== "owner") throw new Refused(400, "as: chief, or nothing for the owner");
      const by = b.as === "chief" ? "chief" : "owner";
      const p = proposalRow(id);
      if (!p) throw new Refused(404, `no proposal ${id}`);
      if (b.task != null) tie(id, Number(b.task), by);
      if (b.built === true) {
        if (p.status !== "accepted") throw new Refused(409, `proposal ${id} is ${p.status}`);
        const note = clean(words(b.note, "note", 600, false), "note");
        db.prepare("UPDATE proposals SET built = ?, built_note = ? WHERE id = ?").run(core.now(), note || null, id);
        add(`proposal-${id}`, by, `Built.${note ? ` ${note}` : ""}`);
      } else if (b.built === false) db.prepare("UPDATE proposals SET built = NULL, built_note = NULL WHERE id = ?").run(id);
      return shownProposal(proposalRow(id)!);
    },
    decide(id, b) {
      const p = db.prepare("SELECT * FROM proposals WHERE id = ?").get(id) as unknown as ProposalRow | undefined;
      if (!p) throw new Refused(404, `no proposal ${id}`);
      if (b.as != null && b.as !== "chief" && b.as !== "owner") throw new Refused(400, "as: chief, or nothing for the owner");
      const by = b.as === "chief" ? "chief" : "owner";
      const decision = b.decision === "accept" || b.decision === "decline" || b.decision === "escalate" ? b.decision : null;
      if (!decision) throw new Refused(400, "decision: accept, decline or escalate");
      if (p.status === "accepted" || p.status === "declined") throw new Refused(409, `proposal ${id} is ${p.status}`);
      // (The owner's word is the last on every proposal: the owner decides any that is not
      // decided, their own included. The rule against deciding one's own is the chief's alone:
      // the chief does not decide a proposal the chief wrote, nor one the owner wrote — both are
      // with the owner from their making. An agent's proposal the chief decides as before.)
      if (by === "chief" && p.author === "chief") throw new Refused(409, `proposal ${id} is the chief's own: the chief does not decide a proposal of its own`);
      if (by === "chief" && p.author === "owner") throw new Refused(409, `proposal ${id} is the owner's: with the owner from its making`);
      // (What was passed to the owner is the owner's: the chief does not take it back.)
      if (by === "chief" && p.status === "escalated") throw new Refused(409, `proposal ${id} is with the owner`);
      if (by === "owner" && decision === "escalate") throw new Refused(400, "decision: the owner accepts or declines");
      const reason = clean(words(b.reason, "reason", FIELD_MOST, decision !== "accept"), "reason");
      const status = decision === "accept" ? "accepted" : decision === "decline" ? "declined" : "escalated";
      db.prepare("UPDATE proposals SET status = ?, decided_by = ?, decided = ?, reason = ? WHERE id = ?").run(status, by, core.now(), reason || null, id);
      if (by === "owner") tell(`proposal-${status}`, `proposal-${id}`, `The owner ${status} proposal ${id} (${p.title.slice(0, 80)})${reason ? `: ${reason.slice(0, 160)}` : "."}`);
      add(`proposal-${id}`, by, `${decision === "accept" ? "Accepted." : decision === "decline" ? "Declined." : "This is the owner's to decide: passed on."}${reason ? ` ${reason}` : ""}`);
      return shownProposal(db.prepare("SELECT * FROM proposals WHERE id = ?").get(id) as unknown as ProposalRow);
    },
    say(agent, b) {
      const thread = typeof b.thread === "string" ? b.thread : "";
      const id = Number(/^task-(\d+)$/.exec(thread)?.[1]);
      const r = row(id);
      if (!r || r.agent !== agent) throw new Refused(404, `thread: a task of ${agent}'s own`);
      // (A round taken up after its agent died writes on after the silence failure, as its end is;
      // and while its agent is not heard from, the round may be going on.)
      const late = r.status === "failed" && r.error === SILENT;
      if (r.status !== "working" && r.status !== "quiet" && !late) throw new Refused(409, `task ${id} is ${r.status}: a worker writes in its thread while it works on it`);
      return add(thread, agent, clean(words(b.text, "text", MESSAGE_MOST), "text"));
    },
    // ---- the agents' word on a proposal of the chief's (#224) ----
    viewFor(agent) {
      // The oldest proposal of the chief's that waits for the owner and this agent has not been
      // asked about. (The caller asks only an agent with a coding agent and no task waiting.)
      const p = db.prepare("SELECT * FROM proposals WHERE author = 'chief' AND status = 'escalated' AND id NOT IN (SELECT proposal FROM proposal_views WHERE agent = ?) ORDER BY id LIMIT 1").get(agent) as unknown as ProposalRow | undefined;
      if (!p) return null;
      const dir = path.join(core.root, "build/lab/views", String(p.id), agent);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      db.prepare("INSERT INTO proposal_views (proposal, agent, session, out_dir, asked) VALUES (?, ?, ?, ?, ?)").run(p.id, agent, calling.get(agent) ?? null, dir, core.now());
      return { proposal: p.id, title: p.title, text: p.text, about: p.about, turns: VIEW_TURNS, minutes: VIEW_MINUTES };
    },
    viewStopAsked(agent, proposal) {
      const v = viewRow(proposal, agent);
      if (!v || v.status !== "asked") return true;
      // (The owner may decide before all have answered: a decided proposal ends the round.)
      const p = db.prepare("SELECT status FROM proposals WHERE id = ?").get(proposal) as { status: string } | undefined;
      return !p || p.status !== "escalated";
    },
    viewFile(agent, proposal, rel, offset, bytes) {
      // (A file with the lab's token in it is not kept: it is never written anywhere.)
      for (const s of o.secrets?.() ?? []) if (s.length >= 16 && bytes.includes(s)) throw new Refused(400, "the file holds the lab's token, which is never written anywhere");
      const v = viewRow(proposal, agent);
      if (!v) throw new Refused(404, `no view of proposal ${proposal} asked of ${agent}`);
      if (v.status !== "asked") throw new Refused(409, `the view of proposal ${proposal} is ${v.status}`);
      return putFile(v.out_dir!, rel, offset, bytes);
    },
    viewDone(agent, proposal, b) {
      const v = viewRow(proposal, agent);
      if (!v) throw new Refused(404, `no view of proposal ${proposal} asked of ${agent}`);
      if (v.status !== "asked") throw new Refused(409, `the view of proposal ${proposal} is ${v.status}`);
      const code = Number.isInteger(b.code) ? (b.code as number) : null;
      const fail = (error: string) => {
        db.prepare("UPDATE proposal_views SET status = 'failed', answered = ?, error = ? WHERE id = ?").run(core.now(), error.slice(0, 400), v.id);
        return { status: "failed" };
      };
      if (typeof b.problem === "string" && b.problem) return fail(`on ${agent}: ${b.problem.slice(0, 400)}`);
      // The answer is read from the round's folder here, as a task's report is.
      const answer = read(v.out_dir, "ANSWER.md");
      if (!answer) return fail(`on ${agent}: the worker left no answer (status ${code ?? "none"})`);
      // The stance is the answer's first word; the cost is read from the folder, as a task's round's.
      const stance = /^\s*(for|against|unsure)\b/i.exec(answer)?.[1].toLowerCase() ?? null;
      let usage: RoundUsage | null = null, kind: string | null = null;
      try {
        usage = roundUsage(v.out_dir!, 1);
        const mark = readMark(v.out_dir!);
        if (typeof mark?.kind === "string") kind = mark.kind;
      } catch { /* its folder says nothing of it */ }
      if (!kind) {
        // (The machine's own spec names its coding agent, where the round's folder does not.)
        try {
          const spec = JSON.parse((db.prepare("SELECT spec FROM agents WHERE name = ?").get(agent) as { spec: string }).spec) as { worker?: { kind?: unknown } };
          if (typeof spec.worker?.kind === "string") kind = spec.worker.kind;
        } catch { /* none said */ }
      }
      db.prepare("UPDATE proposal_views SET status = 'answered', stance = ?, text = ?, kind = ?, model = ?, usage = ?, answered = ? WHERE id = ?")
        .run(stance, answer, kind, usage?.model ?? null, usage ? JSON.stringify(usage) : null, core.now(), v.id);
      tell("proposal-view", `proposal-${proposal}`, `${agent} gives its view on proposal ${proposal}: ${stance ?? "no stance said"}.`);
      return { status: "answered" };
    },
    stop() { clearInterval(watch); },
  };
}
