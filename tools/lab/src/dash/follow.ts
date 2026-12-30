// A branch followed (#210): the lab asks the repository's remote for the branch's newest commit at
// an interval, and queues that commit's usual test lanes for an agent. Nothing in the repository's
// CI knows of the lab; nothing is asked of the remote but where the branch is.
//   node src/dash/server.ts ... --follow development [--follow-agent <name>] [--follow-every <seconds>] [--follow-play <seconds>]
import { execFile } from "node:child_process";
import { REPO_ROOT } from "./db.ts";
import { lanesForFiles } from "../lanes.ts";
import type { Tests } from "./tests.ts";
import type { Experiments } from "./experiments.ts";

export const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/;
export interface FollowOpts {
  branch: string;
  /** The agent the lanes are for; none: one that runs tests jobs, the ones heard from first. */
  agent?: string;
  everyMs?: number;
  /** Each commit is also played in Azahar on the agent for this many seconds (its package built there); none: the lanes alone. */
  playSeconds?: number;
  /** The files that differ between two commits of the branch, in place of asking git (a test's). Null: it cannot be said. */
  changed?: (from: string, to: string) => Promise<string[] | null>;
  /** The branch's newest commit, in place of asking the remote (a test's). */
  head?: (branch: string) => Promise<string | null>;
  log?: (line: string) => void;
}
export interface FollowState { branch: string; agent: string | null; head: string | null; checked: number | null; error: string | null; queued: number | null; play_s: number | null; played: number | null; /** The newest commit, where it was given no lanes: all that changed since the last tested one is the lab's or the documents'. */ skipped: { commit: string; files: number } | null }
export interface Follow { state(): FollowState; check(): Promise<void>; stop(): void }

const lsRemote = (remote: string, branch: string) => new Promise<string | null>((done, fail) => {
  // (No prompt for a name or a passphrase: a remote that wants one is one that is not reached.)
  execFile("git", ["-C", REPO_ROOT, "ls-remote", remote, `refs/heads/${branch}`], { timeout: 30000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=10" } },
    (e, out) => (e ? fail(e) : done(/^([0-9a-f]{40})\s/.exec(out)?.[1] ?? null)));
});
const originUrl = () => new Promise<string>((done) => {
  execFile("git", ["-C", REPO_ROOT, "remote", "get-url", "origin"], { timeout: 5000 }, (_e, out) => done(String(out ?? "").trim()));
});
/** The branch's newest commit at origin; where origin is reached over SSH and that fails, asked over HTTPS (a public repository answers there). */
export async function remoteHead(branch: string): Promise<string | null> {
  try {
    return await lsRemote("origin", branch);
  } catch (e) {
    const m = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?$/.exec(await originUrl());
    if (!m) throw e;
    return lsRemote(`https://${m[1]}/${m[2]}.git`, branch);
  }
}

/** What the test lanes do not test is one row of the table in src/lanes.ts (LANE_RULES), which
 * says the lanes a commit is given by the files that differ from the last commit tested. */
const filesBetween = (branch: string) => (from: string, to: string) => new Promise<string[] | null>((done) => {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=10" };
  // (The two commits are had first: the lab's own checkout may be behind the branch.)
  execFile("git", ["-C", REPO_ROOT, "fetch", "--quiet", "origin", branch], { timeout: 60000, env }, () => {
    execFile("git", ["-C", REPO_ROOT, "diff", "--name-only", from, to], { timeout: 20000, maxBuffer: 8 << 20 }, (e, out) => done(e ? null : String(out).split("\n").map((l) => l.trim()).filter(Boolean)));
  });
});

export function startFollow(tests: Tests, now: () => number, o: FollowOpts, experiments?: Experiments): Follow {
  if (!BRANCH.test(o.branch)) throw new Error(`--follow: a branch's name, not ${o.branch.slice(0, 40)}`);
  const head = o.head ?? remoteHead;
  const st: FollowState = { branch: o.branch, agent: o.agent ?? null, head: null, checked: null, error: null, queued: null, play_s: o.playSeconds ?? null, played: null, skipped: null };
  const changed = o.changed ?? filesBetween(o.branch);
  let busy = false;
  async function check(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const h = await head(o.branch);
      st.checked = now();
      if (!h || !/^[0-9a-f]{40}$/.test(h)) { st.error = `the remote has no branch ${o.branch}`; return; }
      st.head = h;
      st.error = null;
      // A commit's lanes are chosen by the files that differ from the last commit tested
      // (proposal 88), by the one table in src/lanes.ts: a commit of the lab's own files or the
      // documents alone is given none, one of the red build's files alone the red lane and cia,
      // and one that changes more the usual lanes. The next commit that changes more is set
      // against the same last tested one, so nothing is passed over.
      if (st.skipped?.commit === h) return;
      const last = tests.lastFollowed(o.branch);
      let choice: { lanes: string[]; note: string | null } | null = null;
      if (last && last !== h) {
        const files = await changed(last, h).catch(() => null);
        choice = lanesForFiles(files);
        if (choice && !choice.lanes.length) {
          st.skipped = { commit: h, files: files?.length ?? 0 };
          o.log?.(`${o.branch} is at ${h.slice(0, 12)}: no lanes for it (${files?.length ?? 0} files since ${last.slice(0, 12)}, all the lab's or the documents')`);
          return;
        }
      }
      st.skipped = null;
      const made = tests.follow(o.branch, h, o.agent ?? null, choice ?? undefined);
      if (made.id != null) { st.queued = made.id; o.log?.(`${o.branch} is at ${h.slice(0, 12)}: tests job ${made.id} for ${made.agent}`); }
      else if (made.why) st.error = made.why;
      if (o.playSeconds && experiments) {
        const p = experiments.followPlay(o.branch, h, o.agent ?? null, o.playSeconds);
        if (p.id != null) { st.played = p.id; o.log?.(`${o.branch} is at ${h.slice(0, 12)}: experiment ${p.id} plays it in Azahar`); }
        else if (p.why) st.error = p.why;
      }
    } catch (e) {
      st.checked = now();
      st.error = `the remote was not reached: ${String((e as Error).message).split("\n")[0].slice(0, 160)}`;
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(() => { void check(); }, Math.max(5000, o.everyMs ?? 300000));
  timer.unref();
  const first = setTimeout(() => { void check(); }, 2000);
  first.unref();
  return { state: () => ({ ...st }), check, stop() { clearInterval(timer); clearTimeout(first); } };
}
