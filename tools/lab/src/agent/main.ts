// A lab agent (#195): this machine registers with a lab, asks it for work, runs an experiment with
// the session script as the lab's own machine does, and sends what the run leaves as it is made.
//   node src/agent/main.ts --server http://lab:4780 [--name <this machine's>] [--token-file <file>]
// The token is this machine's own, made on the lab's machine for its name (node
// src/dash/agent-token.ts <name>) and copied here as build/lab/agent-token, or given as
// LAB_AGENT_TOKEN. It is shown to the lab once, for a session; the calls carry the session's. The lab is reached over HTTP or, behind a proxy, HTTPS: the address says.
//
// What the lab can tell an agent is a job in words (a profile's name, a target, a time, a character,
// a commit): never a command. The profile is one of this checkout's own. The game's files are this
// machine's own: where it has none it is given the lab's at its start, over the same calls as the
// save folders (LAB_FETCH_GAME=0: not), and it sends them nowhere. The bot's submodules are
// fetched where they are missing, as on the lab's own machine (LAB_FETCH_SUBMODULES=0: not). On a
// Mac, GNU sed is installed where it is missing (LAB_INSTALL_GNU_SED=0: not).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { capabilities, hasKolbot, hasSoloPlay, spec } from "./spec.ts";
import { checkOwnProfile } from "../dash/solo.ts";
import { LANE_NAMES } from "../lanes.ts";
import { howLong } from "../time.ts";

export const PROTOCOL = 1;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../../..");
const SESSION_SH = path.resolve(HERE, "../../scripts/session.sh");
const PACKAGE_SH = path.resolve(HERE, "../../scripts/package-at.sh");
const TESTS_SH = path.resolve(HERE, "../../scripts/tests-at.sh");
const WORK_SH = path.resolve(HERE, "../../scripts/work.sh");
const VIEW_SH = path.resolve(HERE, "../../scripts/view.sh");

interface Job {
  id: number; target: string; profile: string; mode: string; seconds: number; runs: number;
  entry: string | null; cia: string | null; character: string | null; fresh: boolean; commit: string | null;
  profile_def?: Record<string, unknown> | null;
}
/** A commit's test lanes (#210): the commit and the lanes' names, which scripts/tests-at.sh turns into its own commands. */
interface TestsJob { id: number; commit: string; lanes: string[] }
/** The Docker containers of this agent's own images, as the daemon lists them (proposal 85): what
 * is running, and a way to stop some. A run's containers are the daemon's, not its process
 * group's, so they are tracked here to be stopped with a run that is stopped. */
export interface DockerContainers { running(): Set<string>; stop(ids: string[]): void }

/** The containers of one image tag's own (`3ds-d2/*:<tag>`, as scripts/docker.sh tags them with
 * D2_IMAGE_TAG): a machine with no Docker, or not reached, has none. */
function dockerOwn(tag: string): DockerContainers {
  const own = new RegExp(`^3ds-d2/[a-z0-9._-]+:${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  return {
    running() {
      const ids = new Set<string>();
      try {
        const out = execFileSync("docker", ["ps", "--no-trunc", "--format", "{{.ID}} {{.Image}}"], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "ignore"] });
        for (const line of out.split("\n")) {
          const m = /^(\S+)\s+(\S+)\s*$/.exec(line);
          if (m && own.test(m[2])) ids.add(m[1]);
        }
      } catch { /* no Docker here, or not reached: nothing tracked */ }
      return ids;
    },
    stop(ids) {
      if (!ids.length) return;
      try { execFileSync("docker", ["stop", ...ids], { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "ignore"] }); } catch { /* said by the caller's log line */ }
    },
  };
}

export interface AgentOpts {
  server: string; name: string; token: string;
  /** Where build/lab is (the repository, or a test's folder) and the runner in place of session.sh. */
  root?: string; cmd?: string;
  /** The builder of a named commit's package in place of scripts/package-at.sh (LAB_PACKAGE_CMD says the same). */
  packageCmd?: string;
  /** The runner of a commit's test lanes in place of scripts/tests-at.sh (LAB_TESTS_CMD says the same). */
  testsCmd?: string;
  /** What this machine is, in place of asking it (a test's). */
  described?: { spec: Record<string, unknown>; can: Record<string, unknown> };
  /** Whether the lab's save folders are fetched where this machine has none (yes, unless a test says what the machine is). */
  fetchSaves?: boolean;
  /** Whether the game's own files are fetched from the lab where this machine has none (false: --no-fetch-game). */
  fetchGame?: boolean;
  /** Whether the bot's submodules are fetched where they are missing (false: LAB_FETCH_SUBMODULES=0). */
  fetchSubmodules?: boolean;
  /** Whether GNU sed is installed on a Mac where it is missing (false: LAB_INSTALL_GNU_SED=0). */
  installGnuSed?: boolean;
  pollMs?: number; syncMs?: number;
  /** How often the "the lab was not reached" line is written while a run goes on (a minute by
   * default; a test's is shorter). The trying goes on every syncMs whatever this says. */
  retryLogMs?: number;
  /** The runner of a task's coding agent in place of scripts/work.sh (LAB_WORK_CMD says the same). */
  workCmd?: string;
  /** The runner of a view round in place of scripts/view.sh (LAB_VIEW_CMD says the same). */
  viewCmd?: string;
  /** How this agent starts again after it has updated itself (#224); the command line's is selfRestart below. None: it says so and runs on as it is. */
  restart?: () => void;
  /** The commit this agent's process began on, in place of asking git (a test's). */
  startedOn?: string;
  /** The update itself in place of "git pull --ff-only" in the checkout (a test's). */
  pull?: () => { ok: boolean; from: string; to: string; said: string };
  /** The check that the checkout's new code starts, before this process starts again on it (#224);
   * the command line's is checkEntryStart below. A test's own in place of it. */
  checkStart?: () => { ok: boolean; said: string };
  /** The Docker containers this agent's runs start, tracked so that a run that is stopped takes
   * them with it (proposal 85). The daemon's own asking by default; a test's fake, or null for
   * none. A described machine (a test's) has none unless one is given. */
  docker?: DockerContainers | null;
  log?: (line: string) => void;
}
export interface Running { stop(): Promise<void>; idle(): boolean }

const REL = /^[A-Za-z0-9._-][A-Za-z0-9._ -]{0,119}(\/[A-Za-z0-9._-][A-Za-z0-9._ -]{0,119}){0,5}$/;
const WORD = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const CHUNK = 4 << 20;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** An agent's name as a Docker tag: its letters and digits in lower case, anything else a dash. */
export function imageTag(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^[.-]+/, "").slice(0, 60) || "local";
}

/** The red build's object cache: a folder under a checkout's own build/ (scripts/docker.sh, D2_CCACHE_DIR). */
export function ccacheDir(root: string): string {
  return path.join(root, "build", "ccache");
}

/** What a program this agent starts is given of its own surroundings: all but the lab's token and
 * the waiter's mark. LAB_UNDER_WAITER (src/restart.ts) marks a process as a lab agent's or
 * server's working process under its waiter: one that merely inherited the mark ends on an
 * update, expecting the waiter above to start the next in its place, and there is none above
 * what this agent starts. Taken out here, the one place every child's environment is made;
 * work.sh takes it out too, as a second net (proposal 163). */
export function childEnv(root: string): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...process.env, LAB_ROOT: root };
  delete e.LAB_AGENT_TOKEN;
  delete e.LAB_UNDER_WAITER;
  return e;
}

/** The words of a recovery in the round's TASK.md (task 85): what happened, what the lab's rule
 * chose and why, what the scan found, and where to begin — in the same clone (continue), or in a
 * new one from the remote tip with the earlier clone put aside (start again). */
function recoveryWords(job: TaskJob, asideName: string | null): string {
  const r = job.recovery!;
  const c = r.scan?.clone ?? null;
  const who = r.by === "lab" ? "The lab's rule chose by itself" : r.by === "owner" ? "The owner chose" : "The chief chose";
  const found = r.what;
  if (r.outcome === "start-again") {
    return [
      `Its machine started again in the middle of the last round. What the scan found at the agent's start: ${found}.`, "",
      `${who} to **start again from the remote**: ${r.reason}`, "",
      asideName
        ? `The earlier clone was put aside, not deleted, as \`build/lab/agent/work/${asideName}\` — whatever was in it alone (commits not pushed, changes not committed) is there if anyone wants it. This round starts in a new clone made from the branch's remote tip, which has whatever was pushed${c?.remoteTip ? ` (at ${c.remoteTip})` : " — the branch is not at the remote yet"}.`
        : "There was no earlier clone to put aside: this round starts in a new clone made from the branch's remote tip, which has whatever was pushed.",
      "",
      "Begin by looking at `git status` and `git log`, and go on with the task from its thread and notes below — not from the top.",
    ].join("\n");
  }
  return [
    `Its machine started again in the middle of the last round. What the scan found at the agent's start: ${found}.`, "",
    `${who} to **continue in the same clone**: ${r.reason}`, "",
    `This round starts again here, in the same clone, as round ${job.round} of the same task.`,
    "",
    "Begin by looking at `git status` and `git log`, commit what is worth keeping, push, and then go on with the task from its thread and notes below — not from the top.",
  ].join("\n");
}

export function startAgent(o: AgentOpts): Running {
  const root = path.resolve(o.root ?? REPO_ROOT);
  const cmd = o.cmd ?? process.env.LAB_SESSION_CMD ?? SESSION_SH;
  const log = o.log ?? ((l: string) => console.log(`[agent] ${l}`));
  // The bot's submodules are fetched at register where they are missing (below), unless said not
  // to: LAB_FETCH_SUBMODULES=0, for a test that starts this entry in a clone where work.sh leaves
  // them out — a fetch its timeout kills mid-way would leave them half-initialized (proposal 69).
  const fetchSubmodules = o.fetchSubmodules ?? (process.env.LAB_FETCH_SUBMODULES !== "0");
  // GNU sed is installed on a Mac where it is missing (register, below), unless said not to:
  // LAB_INSTALL_GNU_SED=0, for a test that starts this entry — a test must not install a package
  // on the machine it runs on (proposal 76).
  const installGnuSed = o.installGnuSed ?? (process.env.LAB_INSTALL_GNU_SED !== "0");
  const base = o.server.replace(/\/+$/, "");
  // The Docker images this agent's work builds and runs are tagged with its own name
  // (scripts/docker.sh, D2_IMAGE_TAG): a machine may run two agents, each in a checkout of its
  // own, and neither builds over the other's images nor ends the other's containers. Everything
  // the agent starts inherits it. A tag set by whoever started the agent is left as it is.
  if (!o.described && !process.env.D2_IMAGE_TAG) process.env.D2_IMAGE_TAG = imageTag(o.name);
  // The red build's compiled objects are cached (scripts/docker.sh, D2_CCACHE_DIR): a folder
  // under this checkout's own build/, so every task clone the agent starts shares one cache
  // and two agents on a machine each have their own. A folder set by whoever started the
  // agent is left as it is.
  if (!o.described && !process.env.D2_CCACHE_DIR) process.env.D2_CCACHE_DIR = ccacheDir(root);
  // The sound firmware for the emulated console (scripts/azahar-dspfirm.sh reads DSPFIRM before
  // its own fallback): this checkout's own dist/dspfirm.cdc, where that file is there. A task
  // clone has no dist of its own, so without this every run in a clone would find no firmware
  // and the emulated console would have no sound. Set only where the file is there — where it is
  // not, nothing is set and a run says "no firmware file" as before — and left as it is where
  // whoever started the agent set it. The file is this machine's own: nothing here fetches,
  // copies or sends it, and its path is made from this root, not written into anything. (Unlike
  // the two above it is set for a described machine too — a test's: the setting is only a path
  // inside the agent's own root, and a test's root is a folder the test fills or leaves empty.)
  if (!process.env.DSPFIRM) {
    const firm = path.join(root, "dist", "dspfirm.cdc");
    if (fs.existsSync(firm)) process.env.DSPFIRM = firm;
  }
  // The Docker containers a run starts belong to the daemon, not to the run's process group: when
  // the run is stopped they keep running orphaned, and once two containers from a stopped run
  // compiled in the same build directory as a new run (proposal 85). They are this agent's own by
  // their image's tag (above), so another agent's containers, under its own tag, are never touched.
  const docker: DockerContainers | null = o.docker === undefined ? (o.described ? null : dockerOwn(process.env.D2_IMAGE_TAG ?? "local")) : o.docker;
  let stopped = false, busy = false;
  /** How many runs this agent has begun (each driveOne, and an orphaned round taken up): the
   * second sweep a stopped run schedules (proposal 93) fires only where no run has begun since,
   * so that a run still going is never touched by an earlier run's sweep. */
  let runsBegun = 0;
  let child: ChildProcess | null = null;
  /** The worker of a round this agent took up after its own death (proposal 84), to be ended with it. */
  let workerPid: number | null = null;

  // This machine's token is shown to the lab once, for a session of this process's own (#224):
  // every call carries the session's token, and what this agent does there says which session
  // did it. A session ends (its time, or the lab started again): another is asked for, by itself.
  let session: { id: string; token: string } | null = null;
  async function openSession(): Promise<void> {
    const res = await fetch(`${base}/api/agent/session`, { method: "POST", headers: { authorization: `Bearer ${o.token}` }, signal: AbortSignal.timeout(60000) });
    const j = (await res.json().catch(() => null)) as { agent?: string; session?: string; token?: string; error?: string } | null;
    if (!res.ok || !j?.token || !j.session) throw Object.assign(new Error(`POST /api/agent/session: ${res.status} ${j?.error ?? ""}`), { status: res.status, machine: true });
    if (j.agent !== o.name) throw Object.assign(new Error(`this machine's token is ${j.agent}'s at the lab, and this agent is named ${o.name}: start it with --name ${j.agent}, or have a token made for ${o.name}`), { status: 403 });
    if (session?.id !== j.session) log(`session ${j.session}`);
    session = { id: j.session, token: j.token };
  }
  async function call(method: string, p: string, body?: unknown, raw?: Buffer, tries = 3): Promise<any> {
    if (!session) await openSession();
    const res = await fetch(base + p, {
      method,
      headers: { authorization: `Bearer ${session!.token}`, ...(raw ? { "content-type": "application/octet-stream" } : body !== undefined ? { "content-type": "application/json" } : {}) },
      body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(60000),
    });
    // (The session was not known any more — the lab started again, say: another is asked for by
    // itself and the call made again, a few times, for a lab starting again repeatedly. A refused
    // machine token throws from openSession above and is not retried here.)
    if (res.status === 401 && tries > 1) { session = null; return call(method, p, body, raw, tries - 1); }
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not the lab's answer */ }
    if (!res.ok) throw Object.assign(new Error(`${method} ${p.split("?")[0]}: ${res.status} ${json?.error ?? text.slice(0, 200)}`), { status: res.status });
    return json;
  }
  const mine = (id: number, what: string, kind = "jobs") => `/api/agent/${encodeURIComponent(o.name)}/${kind}/${id}/${what}`;

  /** The lab not reached while a run goes on (task 84, part 2): the trying goes on as often as
   * before — every syncMs, so the work does not wait and a cancel arrives soon after the lab is
   * back — but said quietly: the first failure, then one line a minute with the count and how
   * long, and one line when the lab answers again, with how long it was gone. */
  const quietLog = (what: string, goesOn: string) => {
    let since = 0, count = 0, lastSaid = 0;
    const every = o.retryLogMs ?? 60000;
    return {
      failed(e: unknown) {
        const now = Date.now();
        if (!since) { since = now; count = 1; lastSaid = now; log(`${what}: the lab was not reached (${(e as Error).message}); ${goesOn}`); return; }
        count++;
        if (now - lastSaid >= every) { lastSaid = now; log(`${what}: the lab was not reached ${count} times in ${howLong((now - since) / 1000)}; ${goesOn}`); }
      },
      answered() {
        if (!since) return;
        log(`${what}: the lab answers again after ${howLong((Date.now() - since) / 1000)} (${count} ${count === 1 ? "failure" : "failures"})`);
        since = 0; count = 0;
      },
    };
  };

  // The save folders a session starts from are the lab's to give: this machine has the game's files
  // of its own, and what else a run needs it takes from the lab. One that is here is left as it is.
  // The game's own files, where this machine has none (#224): the lab's, file by file, each
  // checked against its sum before it is in place; one broken off goes on from where it was.
  // Game.exe comes last: the folder is the game's only once all of it is here.
  async function fetchGame(): Promise<number> {
    const dir = path.join(root, "dist/game");
    if (fs.existsSync(path.join(dir, "Game.exe")) || o.fetchGame === false) return 0;
    let list: { files: { name: string; size: number; sha256: string }[] };
    try { list = await call("GET", "/api/agent/game"); } catch (e) {
      if ((e as { status?: number }).status === 404) { log(`no game files here, and none from the lab: ${(e as Error).message.replace(/^.*?: 404 /, "")}`); return 0; }
      throw e;
    }
    const files = list.files.filter((f) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(f.name)).sort((a, b) => Number(a.name === "Game.exe") - Number(b.name === "Game.exe"));
    fs.mkdirSync(dir, { recursive: true });
    const need = files.filter((f) => !fs.existsSync(path.join(dir, f.name))).reduce((n, f) => n + f.size, 0);
    const free = (() => { try { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch { return Infinity; } })();
    if (free < need + (1 << 30)) { log(`the game's files were not fetched: ${(need / 2 ** 30).toFixed(1)} GB of them, and ${(free / 2 ** 30).toFixed(1)} GB free here`); return 0; }
    log(`no game files here: the lab's, ${files.length} files, ${(need / 2 ** 30).toFixed(1)} GB`);
    let got = 0;
    for (const f of files) {
      const to = path.join(dir, f.name), part = `${to}.part`;
      if (fs.existsSync(to)) continue;
      for (let tries = 0; ; tries++) {
        let have = 0;
        try { have = fs.statSync(part).size; } catch { /* from its start */ }
        if (have > f.size) { fs.rmSync(part); have = 0; }
        if (have < f.size) {
          if (!session) await openSession();
          const res = await fetch(`${base}/api/agent/game/${encodeURIComponent(f.name)}`, { headers: { authorization: `Bearer ${session!.token}`, ...(have ? { range: `bytes=${have}-` } : {}) } });
          if (res.status === 401) { session = null; if (tries < 2) continue; }
          if (!res.ok || !res.body) throw new Error(`the game's file ${f.name}: ${res.status}`);
          if (have && res.status !== 206) { fs.rmSync(part, { force: true }); have = 0; }
          const out = fs.createWriteStream(part, { flags: have ? "a" : "w" });
          try { await pipeline(Readable.fromWeb(res.body as never), out); } catch (e) { if (tries < 4) { log(`${f.name}: broken off (${(e as Error).message}): going on`); await sleep(2000); continue; } throw e; }
        }
        const h = createHash("sha256");
        for await (const chunk of fs.createReadStream(part)) h.update(chunk as Buffer);
        if (h.digest("hex") === f.sha256) break;
        fs.rmSync(part, { force: true });
        if (tries >= 2) throw new Error(`the game's file ${f.name} did not come whole`);
      }
      fs.renameSync(part, to);
      log(`${f.name} from the lab, into dist/game (${(f.size / 2 ** 20).toFixed(0)} MB)`);
      got++;
    }
    return got;
  }
  async function bootstrap(): Promise<number> {
    const dir = path.join(root, "dist/save");
    let got = await fetchGame();
    const { names, files } = (await call("GET", "/api/agent/saves")) as { names: string[]; files?: string[] };
    // (And the single files the lab gives: the sound firmware for the emulated console.)
    for (const name of files ?? []) {
      const to = path.join(root, "dist", name);
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(name) || name.startsWith(".") || fs.existsSync(to)) continue;
      const f = (await call("GET", `/api/agent/given/${name}`)) as { b64: string };
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(`${to}.part`, Buffer.from(f.b64, "base64"));
      fs.renameSync(`${to}.part`, to);
      log(`${name} from the lab, into dist`);
      got++;
    }
    for (const name of names) {
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(name) || fs.existsSync(path.join(dir, name))) continue;
      const t = (await call("GET", `/api/agent/saves/${name}`)) as { files: { path: string; b64: string }[] };
      const fresh = path.join(dir, `.${name}.incoming`);
      fs.rmSync(fresh, { recursive: true, force: true });
      for (const f of t.files ?? []) {
        if (!REL.test(f.path) || f.path.split("/").some((p) => p.startsWith(".."))) throw new Error(`the save ${name}'s file ${String(f.path).slice(0, 60)}: not a name inside its folder`);
        fs.mkdirSync(path.dirname(path.join(fresh, f.path)), { recursive: true });
        fs.writeFileSync(path.join(fresh, f.path), Buffer.from(f.b64, "base64"));
      }
      if (!fs.existsSync(path.join(fresh, "save/registry.txt"))) { fs.rmSync(fresh, { recursive: true, force: true }); continue; }
      fs.renameSync(fresh, path.join(dir, name));
      log(`the save folder ${name} from the lab, into dist/save`);
      got++;
    }
    return got;
  }

  async function register(): Promise<void> {
    // The bot's submodules, which an ordinary clone leaves out: checked out here, as the lab's
    // own machine has them (from where the repository names, nothing of the lab's).
    const last = (e: unknown) => String((e as { stderr?: Buffer }).stderr ?? (e as Error).message).trim().split("\n").pop();
    if (!o.described && fetchSubmodules && !hasKolbot()) {
      log("the bot's submodules are not checked out: fetching third_party/kolbot and third_party/d2bs (a few minutes the first time)");
      try {
        execFileSync("git", ["-C", REPO_ROOT, "submodule", "update", "--init", "--checkout", "third_party/kolbot", "third_party/d2bs"], { stdio: ["ignore", "ignore", "pipe"], timeout: 1800000 });
        log(hasKolbot() ? "the bot's submodules are here" : "the bot's submodules are still not here");
      } catch (e) {
        log(`they were not fetched: ${last(e)}`);
      }
    }
    // kolbot-SoloPlay is a submodule of kolbot's own (the profiles that play a character from the
    // game's start): asked for at every start it is missing at, not only with kolbot's own first
    // fetch (an agent had kolbot and not this, and a character's run ended at its start).
    if (!o.described && fetchSubmodules && hasKolbot() && !hasSoloPlay()) {
      log("kolbot-SoloPlay is not checked out: fetching it");
      try {
        execFileSync("git", ["-C", path.join(REPO_ROOT, "third_party/kolbot"), "submodule", "update", "--init", "--checkout", "d2bs/kolbot/libs/SoloPlay"], { stdio: ["ignore", "ignore", "pipe"], timeout: 1800000 });
        log(hasSoloPlay() ? "kolbot-SoloPlay is here" : "kolbot-SoloPlay is still not here: its profiles will not run on this machine");
      } catch (e) {
        log(`kolbot-SoloPlay was not fetched (its profiles will not run here): ${last(e)}`);
      }
    }
    // GNU sed on a Mac, which the emulator's script needs (a Mac's own sed is another): where
    // Homebrew is there it is asked for it, as the submodules are fetched above. No more than
    // that is installed for a machine: Homebrew itself, Node and Docker are the owner's to put
    // there, and Homebrew asks for no password for a package. LAB_INSTALL_GNU_SED=0 leaves it
    // uninstalled, as a test's spawned entry says: a test must not install a package (proposal 76).
    if (!o.described && process.platform === "darwin") {
      const has = (cmd: string) => { try { execFileSync("sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" }); return true; } catch { return false; } };
      if (!has("gsed")) {
        if (!installGnuSed) log("GNU sed is not installed: left uninstalled (LAB_INSTALL_GNU_SED=0), and the emulator's script will not run here");
        else if (!has("brew")) log("GNU sed is not installed and neither is Homebrew: the emulator's script will not run here (brew install gnu-sed, once Homebrew is there)");
        else {
          log("GNU sed is not installed: asking Homebrew for it (brew install gnu-sed)");
          try {
            execFileSync("brew", ["install", "gnu-sed"], { stdio: ["ignore", "ignore", "pipe"], timeout: 10 * 60 * 1000, env: { ...childEnv(root), HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_ENV_HINTS: "1" } });
            log(has("gsed") ? "GNU sed is here" : "GNU sed is still not here: the emulator's script will not run on this machine");
          } catch (e) {
            log(`GNU sed was not installed (the emulator's script will not run here): ${last(e)}`);
          }
        }
      }
    }
    if (o.fetchSaves ?? !o.described) {
      // (Asked before this machine says what it can run: with the saves it can run what it could not.)
      try { await bootstrap(); } catch (e) { if ((e as { status?: number }).status === 401) throw e; log(`the lab's save folders were not fetched: ${(e as Error).message}`); }
    }
    const d = o.described ?? (() => { const s = spec(); return { spec: s as unknown as Record<string, unknown>, can: capabilities(s) as unknown as Record<string, unknown> }; })();
    await call("POST", "/api/agent/register", { name: o.name, protocol: PROTOCOL, spec: d.spec, can: d.can });
    log(`registered with ${base} as ${o.name}: can run ${((d.can.targets as string[]) ?? []).join(", ") || "nothing"}`);
  }

  // ---- sending a run's files as they are made ----
  // A file that only grows (a log, the bot's record) is sent from where the last sending ended; any
  // other (a picture, a file written at the end) whole, once it has stood still a moment.
  const grows = (rel: string) => /\.(jsonl|log|txt)$/.test(rel);
  function sender(id: number, kind = "jobs") {
    const sent = new Map<string, { size: number; mtime: number }>();
    const walk = (dir: string, rel: string, out: string[]) => {
      let list: fs.Dirent[];
      try { list = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
      for (const d of list) {
        const r = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) walk(dir, r, out);
        else if (d.isFile() && REL.test(r) && !["pid", "worker.pid", "notes-sent"].includes(d.name)) out.push(r);
      }
    };
    async function one(dir: string, rel: string, last: boolean): Promise<void> {
      let st: fs.Stats;
      try { st = fs.statSync(path.join(dir, rel)); } catch { return; }
      const was = sent.get(rel);
      const append = grows(rel) && was != null && st.size >= was.size;
      if (was && st.size === was.size && (append || st.mtimeMs === was.mtime)) return;
      if (!append && !last && Date.now() - st.mtimeMs < 300) return;   // still being written
      let at = append ? was!.size : 0;
      const fd = fs.openSync(path.join(dir, rel), "r");
      try {
        do {
          const buf = Buffer.alloc(Math.min(CHUNK, st.size - at));
          const n = buf.length ? fs.readSync(fd, buf, 0, buf.length, at) : 0;
          await call("PUT", `${mine(id, "file", kind)}?path=${encodeURIComponent(rel)}&offset=${at}`, undefined, buf.subarray(0, n));
          at += n;
        } while (at < st.size);
      } finally {
        fs.closeSync(fd);
      }
      sent.set(rel, { size: at, mtime: st.mtimeMs });
    }
    return async (dirs: string[], last = false): Promise<void> => {
      for (const dir of dirs) {
        const files: string[] = [];
        walk(dir, "", files);
        for (const rel of files) {
          try { await one(dir, rel, last); } catch (e) {
            // (The lab's copy is not where this one thought: sent again from its start next time.)
            if ((e as { status?: number }).status === 409) sent.delete(rel);
            else throw e;
          }
        }
      }
    };
  }

  // A command of the lab's own run to its end, its files sent as they are made and the lab asked
  // meanwhile whether to stop. `st` is the run's state, which the caller reads after.
  /** The Docker containers a run started, stopped with it where the run is stopped (proposal 85).
   * `before` is the snapshot taken when the run began: what was already running is not the run's
   * and is left alone. Where no `before` is given — a round taken up after this agent's own death
   * (proposal 84), whose containers were started before this process began — every container of
   * this agent's tag is that round's own (this process runs nothing else), and all are stopped. */
  const stopRunContainers = (what: string, before?: Set<string>): void => {
    if (!docker) return;
    const ids = [...docker.running()].filter((id) => !before?.has(id));
    if (!ids.length) return;
    docker.stop(ids);
    log(`${what}: ${ids.length} Docker container${ids.length === 1 ? "" : "s"} the run started, stopped with it (${ids.map((id) => id.slice(0, 12)).join(", ")})`);
  };
  interface Driven { problem: string | null; code: number | null; signal: string | null; cancelled: boolean }
  async function driveOne(x: { program: string; args: string[]; dir: string; said: string; st: Driven; send: () => Promise<void>; running: Record<string, number>; what: string; /** The round's worker pid file, written at the start (proposal 84). */ pidFile?: string }): Promise<void> {
    const { st } = x;
    runsBegun++;
    const fd = fs.openSync(path.join(x.dir, x.said), "a");
    const node = /\.(mjs|js|ts)$/.test(x.program);
    // (The containers already running when the run begins are not its own: proposal 85.)
    const containersBefore = docker?.running() ?? new Set<string>();
    const c = spawn(node ? process.execPath : x.program, node ? [x.program, ...x.args] : x.args, { cwd: REPO_ROOT, detached: true, stdio: ["ignore", fd, fd], env: childEnv(root) });
    fs.closeSync(fd);
    // (The round's worker pid, for an agent that starts again to take the round up — proposal 84.
    // scripts/work.sh writes the same; the file is taken away once the round's end is at the lab.)
    if (x.pidFile && c.pid) { try { fs.writeFileSync(x.pidFile, `${c.pid}\n`); } catch { /* said at the round's end */ } }
    child = c;
    st.code = null; st.signal = null;
    const over = new Promise<void>((done) => {
      c.on("error", (e) => { st.problem = `${path.basename(x.program)} did not start: ${e.message}`; done(); });
      c.on("close", (k, sg) => { st.code = k; st.signal = sg; done(); });
    });
    const group = (sig: NodeJS.Signals) => { try { if (c.pid) process.kill(-c.pid, sig); } catch { /* gone */ } };
    let ended = false;
    void over.then(() => { ended = true; });
    let asked = 0;
    const quiet = quietLog(x.what, "the run goes on");
    while (!ended) {
      await Promise.race([over, sleep(o.syncMs ?? 1500)]);
      try {
        await x.send();
        if (Date.now() - asked > 3000 && !st.cancelled) {
          asked = Date.now();
          const a = await call("POST", "/api/agent/poll", { name: o.name, ...x.running });
          if (a.cancel || stopped) {
            st.cancelled = true;
            log(`${x.what}: ${stopped ? "the agent is stopping" : "cancelled by the lab"}`);
            group("SIGTERM");
            setTimeout(() => { if (!ended) group("SIGKILL"); }, 5000).unref();
          }
        }
        quiet.answered();
      } catch (e) {
        quiet.failed(e);
      }
    }
    child = null;
    // (A run that was stopped — cancelled by the lab, or the agent itself ending — takes the
    // Docker containers it started with it: proposal 85. A second sweep a few seconds later —
    // the delay the stop already schedules for its SIGKILL — catches a container whose
    // `docker run` client was killed mid-start and so appears in docker ps only after the
    // first sweep: proposal 93. Where a new run has begun since, the sweep is left alone:
    // that run's own snapshots govern its containers, and a run still going is never touched.)
    if (st.cancelled || stopped) {
      stopRunContainers(x.what, containersBefore);
      const seq = runsBegun;
      setTimeout(() => { if (runsBegun === seq) stopRunContainers(x.what, containersBefore); }, 5000).unref();
    }
  }

  // ---- a commit's test lanes (#210) ----
  async function runTests(job: TestsJob): Promise<void> {
    const dir = path.join(root, "build/lab/agent/tests", `${job.id}-${Date.now().toString(36)}`);
    const send = sender(job.id, "tests");
    const st: Driven = { problem: null, code: null, signal: null, cancelled: false };
    const what = `tests ${job.id}`;
    log(`${what}: ${(job.lanes ?? []).join(", ")} at ${job.commit}`);
    try {
      if (typeof job.commit !== "string" || !/^[0-9a-f]{7,40}$/.test(job.commit)) throw new Error("commit: a hash");
      // (Each a lane this checkout knows by name: the script refuses any other too.)
      if (!Array.isArray(job.lanes) || !job.lanes.length || job.lanes.some((l) => typeof l !== "string" || !LANE_NAMES.includes(l)))
        throw new Error(`lanes: some of ${LANE_NAMES.join(", ")}`);
      fs.mkdirSync(dir, { recursive: true });
      await driveOne({ program: o.testsCmd ?? process.env.LAB_TESTS_CMD ?? TESTS_SH, args: [job.commit, dir, ...job.lanes], dir, said: "runner.log", st, send: () => send([dir]), running: { running_tests: job.id }, what });
    } catch (e) {
      st.problem = (e as Error).message;
      log(`${what}: ${st.problem}`);
    }
    for (let attempt = 0; ; attempt++) {
      try {
        if (fs.existsSync(dir)) await send([dir], true);
        const d = await call("POST", mine(job.id, "done", "tests"), { code: st.code, signal: st.signal, problem: st.problem });
        log(`${what}: ${d.status}`);
        return;
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 404 || status === 409) { log(`${what}: the lab no longer wants it (${(e as Error).message})`); return; }
        if (stopped && attempt >= 2) { log(`${what}: not brought to the lab (${(e as Error).message}); its files are in ${dir}`); return; }
        await sleep(Math.min(30000, 2000 * (attempt + 1)));
      }
    }
  }

  // ---- a task for this machine's coding agent (#224) ----
  // The task's words and what was said of it go into a folder with the package, and
  // scripts/work.sh is given the folder, the task's number, its branch, the branch it is cut
  // from and the most turns: words, each looked at here and again by the script.

  /** A round's notes relayed to its thread, from where the last relay ended. What the worker
   * notes as it goes (NOTES.md in the folder, a note a paragraph) is put in the task's thread
   * while it works, by this agent: the coding agent is not given the lab's token (it is kept out
   * of what it is started with; the token's file is on this machine all the same, and the package
   * says it is not to be read). The offset reached is kept in the folder (notes-sent), so that an
   * agent that takes the round up after this one died (proposal 84) does not send the notes twice. */
  function makeRelay(dir: string, id: number): (all?: boolean) => Promise<void> {
    let noted = 0;
    try { noted = Number(fs.readFileSync(path.join(dir, "notes-sent"), "utf8").trim()) || 0; } catch { /* none yet */ }
    let seen = -1;
    return async (all = false) => {
      let text = "";
      try { text = fs.readFileSync(path.join(dir, "NOTES.md"), "utf8"); } catch { return; }
      // (A paragraph is whole once a blank line follows it, or the worker has ended.)
      // (...or, with no blank line, once the file ends a line and has not grown since the last look.)
      const end = text.lastIndexOf("\n\n");
      const settled = text.length === seen && text.endsWith("\n");
      seen = text.length;
      const upto = all || settled ? text.length : end < 0 ? 0 : end + 2;
      if (upto <= noted) return;
      const fresh = text.slice(noted, upto).split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
      // (Each is noted as sent once it is: one the lab does not take leaves the rest for the next time.)
      for (const note of fresh) {
        await call("POST", `/api/agent/${encodeURIComponent(o.name)}/board`, { thread: `task-${id}`, text: note.slice(0, 4000) });
        noted = text.indexOf(note, noted) + note.length;
        try { fs.writeFileSync(path.join(dir, "notes-sent"), `${noted}\n`); } catch { /* kept in memory */ }
      }
      noted = upto;
      try { fs.writeFileSync(path.join(dir, "notes-sent"), `${noted}\n`); } catch { /* kept in memory */ }
    };
  }

  /** What a round leaves for the lab once its worker has ended: the notes still unsent, what it
   * proposes, its files, and its end — tried until the lab has them. The round's pid file is
   * taken away once its end is at the lab (or the lab wants it no more): while it is there, an
   * agent that starts again takes the round up (proposal 84). */
  async function finishRound(id: number, dir: string, st: Driven, send: (dirs: string[], last?: boolean) => Promise<void>, what: string): Promise<void> {
    const relay = makeRelay(dir, id);
    try { await relay(true); } catch { /* the report says the rest */ }
    // What the worker thinks the lab or the port should have (PROPOSALS.md in the folder: a
    // "## " heading a proposal, "About: lab" or "About: 3ds-d2" under it) goes to the lab as
    // proposals: the chief's to decide, or the owner's.
    try {
      const text = fs.readFileSync(path.join(dir, "PROPOSALS.md"), "utf8");
      for (const part of text.split(/^## +/m).slice(1, 11)) {
        const [head, ...rest] = part.split("\n");
        const body = rest.join("\n");
        const about = /^\s*About:\s*(lab|3ds-d2)\s*$/im.exec(body)?.[1]?.toLowerCase() ?? "3ds-d2";
        const words = body.replace(/^\s*About:.*$/im, "").trim();
        if (!head.trim() || !words) continue;
        try { await call("POST", `/api/agent/${encodeURIComponent(o.name)}/proposals`, { title: head.trim().slice(0, 160), text: words.slice(0, 8000), about, task: id }); log(`${what}: proposed: ${head.trim().slice(0, 80)}`); }
        catch (e) { log(`${what}: a proposal was not taken: ${(e as Error).message}`); }
      }
    } catch { /* none */ }
    for (let attempt = 0; ; attempt++) {
      try {
        if (fs.existsSync(dir)) await send([dir], true);
        // (A coding agent that ends with another status has still said what it did, where it left a report.)
        const d = await call("POST", mine(id, "done", "tasks"), { code: st.code, signal: st.signal, problem: st.problem });
        log(`${what}: ${d.status}`);
        fs.rmSync(path.join(dir, "worker.pid"), { force: true });
        return;
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 404 || status === 409) { log(`${what}: the lab no longer wants it (${(e as Error).message})`); fs.rmSync(path.join(dir, "worker.pid"), { force: true }); return; }
        if (stopped && attempt >= 2) { log(`${what}: not brought to the lab (${(e as Error).message}); its files are in ${dir}`); return; }
        await sleep(Math.min(30000, 2000 * (attempt + 1)));
      }
    }
  }

  interface TaskJob { minutes?: number; issue_title?: string | null; issue_url?: string | null; issue_text?: string | null; id: number; round: number; title: string; goal: string; scope: string; done_when: string; branch: string; base: string; issue: number | null; turns: number; thread: { author: string; text: string; created: number }[];
    /** The last round was interrupted (its machine started again in the middle of it): the clone was left in the middle. */ interrupted?: boolean
    /** A recovery (task 85): the lab's rule chose what becomes of the task now that this machine started again mid-round — continue in the same clone, or start again from the remote with the earlier clone put aside — with the reason, who chose, what the scan found in words, and the scan's facts. */
    recovery?: { outcome: string; reason: string; by: string; what: string; scan: { worker: string; clone: { branch: string; remoteTip: string | null; unpushed: number; dirty: number } | null; report: boolean; notes: boolean } | null } }
  /** A view of a proposal of the chief's (#224): its words, and the small round's limits. */
  interface ViewJob { proposal: number; title: string; text: string; about: string; turns: number; minutes: number }
  async function runTask(job: TaskJob, want?: { common: number; own: number }): Promise<void> {
    const dir = path.join(root, "build/lab/agent/tasks", `${job.id}-${Date.now().toString(36)}`);
    const send = sender(job.id, "tasks");
    const st: Driven = { problem: null, code: null, signal: null, cancelled: false };
    const what = `task ${job.id}`;
    log(`${what}: ${job.title} (on ${job.branch}, round ${job.round})`);
    try {
      if (!Number.isInteger(job.id) || job.id < 1) throw new Error("id: the task's number");
      if (want) await takePackage(want);
      if (typeof job.branch !== "string" || !/^(feature|fix|docs|task)\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(job.branch) || job.branch.includes("..")) throw new Error("branch: the task's own");
      if (typeof job.base !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,80}$/.test(job.base) || job.base.includes("..")) throw new Error("base: a branch");
      if (!Number.isInteger(job.turns) || job.turns < 1 || job.turns > 300) throw new Error("turns: 1 to 300");
      let pkg = "";
      try { pkg = fs.readFileSync(path.join(packageDir, "PACKAGE.md"), "utf8"); } catch { /* said below */ }
      if (!pkg.trim()) throw new Error("this machine has no package from the lab: a worker is not started without it");
      // (A recovery (task 85): the lab's rule chose what becomes of the task now that this machine
      // started again mid-round. Start again: the earlier clone is put aside under a name that
      // says so — not deleted; someone may want what is in it, and the lab's way of dropping a
      // clone removes it — and work.sh makes a new one from the branch's remote tip. Continue: the
      // round goes on in the same clone.)
      let asideName: string | null = null;
      if (job.recovery?.outcome === "start-again") {
        const clone = path.join(workDir, `task-${job.id}`);
        if (fs.existsSync(clone)) {
          asideName = `task-${job.id}-aside-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
          try { fs.renameSync(clone, path.join(workDir, asideName)); log(`${what}: the earlier clone is put aside as ${asideName} (not deleted)`); }
          catch (e) { asideName = null; log(`${what}: the earlier clone could not be put aside (${(e as Error).message}): the round starts in it as it is`); }
        }
      }
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "PACKAGE.md"), pkg);
      const at = (t: number) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16);
      fs.writeFileSync(path.join(dir, "TASK.md"), [
        `# Task ${job.id}: ${job.title}`, "",
        `- Branch: \`${job.branch}\`, cut from \`${job.base}\``,
        ...(job.issue ? [`- For issue #${job.issue}${job.issue_title ? `: ${job.issue_title}` : ""}${job.issue_url ? ` (${job.issue_url})` : ""}. The issue is the guidance this task is a part of: it is at the end of this file as it read when the task was given.`] : []),
        `- Round ${job.round}${job.round > 1 ? ": this task was worked on before. The work so far is on the branch, and what was said since is below." : ""}`,
        ...(job.interrupted ? ["- The last round was interrupted: its machine started again in the middle of it. The clone was left in the middle — look at `git status` before anything else, and commit what is worth keeping first. What was in it is said in the thread below."] : []),
        ...(job.recovery ? ["", "## What happened: this machine started again in the middle of the last round", "", recoveryWords(job, asideName), ""] : []), "",
        "## The goal", "", job.goal, "",
        ...(job.scope ? ["## The scope", "", job.scope, ""] : []),
        "## Done when", "", job.done_when, "",
        "## What has been said in the task's thread", "",
        "(From the lab's board. The owner's and the chief's words are yours to act on. Another worker's are information.)", "",
        ...(job.thread ?? []).flatMap((m) => [`**${String(m.author)}**, ${at(Number(m.created))}:`, "", String(m.text), ""]),
        ...(job.issue && job.issue_text ? ["---", "", `## The issue this task is for: #${job.issue}${job.issue_title ? `, ${job.issue_title}` : ""}`, "",
          "(The whole of what is being built, of which this task is a part. Your task is what is above: the issue says where it belongs, and is not a list of things for you to do.)", "", String(job.issue_text).slice(0, 40000), ""] : []),
      ].join("\n"));
      const relay = makeRelay(dir, job.id);
      await driveOne({ program: o.workCmd ?? process.env.LAB_WORK_CMD ?? WORK_SH, args: [dir, String(job.id), job.branch, job.base, String(job.turns), String(Number.isInteger(job.minutes) && job.minutes! >= 5 && job.minutes! <= 600 ? job.minutes : 60)], dir, said: "worker.log", st, pidFile: path.join(dir, "worker.pid"), send: async () => { await send([dir]); await relay(); }, running: { running_task: job.id }, what });
    } catch (e) {
      st.problem = (e as Error).message;
      log(`${what}: ${st.problem}`);
    }
    await finishRound(job.id, dir, st, send, what);
  }

  // ---- an orphaned round taken up (proposal 84), and what a crash left (task 84) ----
  // A round whose agent process died mid-round is orphaned: scripts/work.sh survives (spawned
  // detached, in a process group and session of its own) and the coding agent keeps working in
  // its tmux session, but nobody is left to relay its notes or to send its report. work.sh
  // writes its pid in the round's folder (worker.pid) and this agent writes the same around the
  // run, and takes the file away only once the round's end is at the lab: a file still there at
  // this agent's start means a round whose end was not brought to the lab. One whose worker is
  // still alive is taken up — its notes relayed, its files sent as they are made, the lab asked
  // meanwhile whether to stop, and its end sent when the worker ends. One whose worker is gone
  // (the machine went down in the middle) is not ended by itself and not started again: it is
  // said at the agent's start (whatWasLeft, below), and the lab sets the task to interrupted
  // with what is in the clone, for the chief or the owner to send on or let go.
  const workProgram = o.workCmd ?? process.env.LAB_WORK_CMD ?? WORK_SH;
  interface Orphan { id: number; dir: string; pid: number; running: boolean }
  /** Whether a pid is a live process whose command line names the work command rounds run with
   * (a pid reused by another process is not the round's worker). */
  const workerAlive = (pid: number): boolean => {
    try { process.kill(pid, 0); } catch { return false; }
    try {
      const line = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
      return line.includes(path.basename(workProgram));
    } catch { return false; }
  };
  /** The rounds this machine left unfinished: a round folder under build/lab/agent/tasks whose
   * pid file is still there. A live pid that is not the work command's is another process's
   * (a pid reused): left alone. */
  function findOrphans(): Orphan[] {
    const tasks = path.join(root, "build/lab/agent/tasks");
    let names: string[] = [];
    try { names = fs.readdirSync(tasks); } catch { return []; }
    const out: Orphan[] = [];
    for (const n of names) {
      const m = /^(\d+)-/.exec(n);
      if (!m) continue;
      const dir = path.join(tasks, n);
      let pid = 0;
      try { pid = Number(fs.readFileSync(path.join(dir, "worker.pid"), "utf8").trim()); } catch { continue; }
      if (!Number.isInteger(pid) || pid <= 0) continue;
      let alive = false;
      try { process.kill(pid, 0); alive = true; } catch { /* ended */ }
      if (alive && !workerAlive(pid)) continue;
      out.push({ id: Number(m[1]), dir, pid, running: alive });
    }
    return out;
  }
  /** An orphaned round whose worker is still alive, taken up: its notes relayed (from where the
   * last agent's relay ended), its files sent as they are made, the lab asked meanwhile whether
   * to stop — and its end sent when the worker ends. */
  async function adoptRound(x: Orphan): Promise<void> {
    runsBegun++;
    const send = sender(x.id, "tasks");
    const st: Driven = { problem: null, code: null, signal: null, cancelled: false };
    const what = `task ${x.id} (taken up)`;
    const relay = makeRelay(x.dir, x.id);
    log(`${what}: an orphaned round, its worker still alive (pid ${x.pid}): taken up`);
    workerPid = x.pid;
    const group = (sig: NodeJS.Signals) => { try { process.kill(-x.pid, sig); } catch { /* gone */ } };
    const quiet = quietLog(what, "the round goes on");
    try {
      for (;;) {
        let alive = true;
        try { process.kill(x.pid, 0); } catch { alive = false; }
        if (!alive) break;
        await sleep(o.syncMs ?? 1500);
        try {
          await send([x.dir]);
          await relay();
          const a = await call("POST", "/api/agent/poll", { name: o.name, running_task: x.id });
          if (a.cancel || stopped) {
            st.cancelled = true;
            log(`${what}: ${stopped ? "the agent is stopping" : "cancelled by the lab"}: the worker is ended`);
            group("SIGTERM");
            // (Every container of this agent's tag is this round's own: proposal 85.)
            stopRunContainers(what);
            setTimeout(() => { try { process.kill(x.pid, 0); group("SIGKILL"); } catch { /* gone */ } }, 5000).unref();
          }
          quiet.answered();
        } catch (e) {
          quiet.failed(e);
        }
      }
    } finally { workerPid = null; }
    // (How the worker ended, where the round's folder says it.)
    try { const code = Number(fs.readFileSync(path.join(x.dir, "status"), "utf8").trim()); if (Number.isInteger(code)) st.code = code; } catch { /* not said */ }
    await finishRound(x.id, x.dir, st, send, what);
  }

  // ---- a view of a proposal of the chief's (#224) ----
  // A small round between this machine's tasks, never in place of one: the proposal's words and a
  // short prompt go into a folder, scripts/view.sh runs the coding agent there (in the folder
  // itself, not in a clone and not in this checkout), and the answer it leaves in ANSWER.md goes
  // to the lab with the round's files. It is advice: nothing is decided by it.
  async function runView(job: ViewJob, want?: { common: number; own: number }): Promise<void> {
    const dir = path.join(root, "build/lab/agent/views", `${job.proposal}-${Date.now().toString(36)}`);
    const send = sender(job.proposal, "views");
    const st: Driven = { problem: null, code: null, signal: null, cancelled: false };
    const what = `view of proposal ${job.proposal}`;
    log(`${what}: "${job.title}"`);
    try {
      if (!Number.isInteger(job.proposal) || job.proposal < 1) throw new Error("proposal: its number");
      if (!Number.isInteger(job.turns) || job.turns < 1 || job.turns > 300) throw new Error("turns: 1 to 300");
      if (!Number.isInteger(job.minutes) || job.minutes < 5 || job.minutes > 600) throw new Error("minutes: 5 to 600");
      if (want) await takePackage(want);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "PROMPT.md"), [
        `You are a worker of this project's lab, on the machine ${os.hostname().split(".")[0]}.`, "",
        "The chief has written a proposal of its own. It is the owner's to decide, and before that",
        "each agent with a coding agent is asked for its view. This round is that asking: a few",
        "minutes, a few turns, and it is advice only — nothing is decided by it, and no work is",
        "done in it.", "",
        `The proposal, for ${job.about === "lab" ? "the lab" : "3ds-d2"}:`, "",
        `**${job.title}**`, "",
        job.text, "",
        `Answer in a few lines, in ANSWER.md in this folder (${dir}):`, "",
        "- the first word: for, against or unsure,",
        "- why,",
        "- what you would change.", "",
        "Change nothing and build nothing: this is not a task. Do not start work, and write no",
        "report and no proposal of your own.", "",
      ].join("\n"));
      await driveOne({ program: o.viewCmd ?? process.env.LAB_VIEW_CMD ?? VIEW_SH, args: [dir, String(job.proposal), String(job.turns), String(job.minutes)], dir, said: "worker.log", st, send: () => send([dir]), running: { running_view: job.proposal }, what });
    } catch (e) {
      st.problem = (e as Error).message;
      log(`${what}: ${st.problem}`);
    }
    for (let attempt = 0; ; attempt++) {
      try {
        if (fs.existsSync(dir)) await send([dir], true);
        const d = await call("POST", mine(job.proposal, "done", "views"), { code: st.code, signal: st.signal, problem: st.problem });
        log(`${what}: ${d.status}`);
        return;
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 404 || status === 409) { log(`${what}: the lab no longer wants it (${(e as Error).message})`); return; }
        if (stopped && attempt >= 2) { log(`${what}: not brought to the lab (${(e as Error).message}); its files are in ${dir}`); return; }
        await sleep(Math.min(30000, 2000 * (attempt + 1)));
      }
    }
  }

  // ---- the commit the lab names ----
  const git = (...a: string[]) => execFileSync("git", ["-C", REPO_ROOT, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600000 }).trim();
  function ranNow(): { commit: string | null; dirty: boolean | null } {
    try { return { commit: git("rev-parse", "HEAD"), dirty: execFileSync("git", ["--no-optional-locks", "-C", REPO_ROOT, "status", "--porcelain"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().length > 0 }; } catch { return { commit: null, dirty: null }; }
  }
  async function run(job: Job): Promise<void> {
    const dir = path.join(root, "build/lab/agent/jobs", `${job.id}-${Date.now().toString(36)}`);
    const live = path.join(root, "build/lab/run", `session-${path.basename(dir)}`);
    const send = sender(job.id);
    let ranCommit: string | null = null;
    const st: Driven = { problem: null, code: null, signal: null, cancelled: false };
    const drive = (program: string, args: string[], said: string) =>
      driveOne({ program, args, dir, said, st, send: () => send([live, dir]), running: { running: job.id }, what: `experiment ${job.id}` });
    log(`experiment ${job.id}: ${job.profile} on ${job.target}, ${job.seconds} s${job.character ? `, the character ${job.character}` : ""}${job.commit ? `, at ${job.commit}` : ""}`);
    try {
      for (const [k, v] of Object.entries({ target: job.target, profile: job.profile, mode: job.mode, entry: job.entry, cia: job.cia, character: job.character }))
        if (v != null && !WORD.test(String(v))) throw new Error(`${k}: not a name (${String(v).slice(0, 40)})`);
      if (!Number.isInteger(job.seconds) || !Number.isInteger(job.runs)) throw new Error("seconds, runs: whole numbers");
      if (job.commit && (!/^[0-9a-f]{7,40}$/.test(job.commit) || job.target !== "azahar")) throw new Error("commit: a hash, for a run in Azahar");
      // A profile made in the lab's page: checked here as it was there (its settings become lines of
      // script on this machine), and kept with this machine's own of that kind.
      if (job.profile_def) {
        if (fs.existsSync(path.join(HERE, "../../profiles", `${job.profile}.json`))) throw new Error(`profile: ${job.profile} is one of this checkout's own; the lab's of that name is not taken over it`);
        const checked = checkOwnProfile(job.profile, job.profile_def);
        const to = path.join(root, "build/lab/profiles", `${job.profile}.json`);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, JSON.stringify(checked, null, 2) + "\n");
      }
      fs.mkdirSync(dir, { recursive: true });
      // The character comes from the lab, which keeps it: this machine's copy of the same name is put aside.
      const chars = path.join(root, "build/lab/chars");
      if (job.character && !job.fresh) {
        const got = await call("GET", mine(job.id, "character"));
        const to = path.join(chars, job.character);
        if (fs.existsSync(to)) fs.renameSync(to, `${to}.${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`);
        for (const f of (got.files ?? []) as { path: string; b64: string }[]) {
          if (!REL.test(f.path) || f.path.split("/").some((p) => p.startsWith(".."))) throw new Error(`the character's file ${String(f.path).slice(0, 60)}: not a name inside its folder`);
          fs.mkdirSync(path.dirname(path.join(to, f.path)), { recursive: true });
          fs.writeFileSync(path.join(to, f.path), Buffer.from(f.b64, "base64"));
        }
      }
      // A commit the lab names: its package built beside this checkout (scripts/package-at.sh, in a
      // clone of its own), an hour and more the first time, then the session with that package.
      let cia = job.cia ? path.join("dist/cia", job.cia) : null;
      if (job.commit) {
        log(`experiment ${job.id}: the package of ${job.commit} (built first where it is not yet)`);
        await drive(o.packageCmd ?? process.env.LAB_PACKAGE_CMD ?? PACKAGE_SH, [job.commit, dir], "runner.log");
        let built = "";
        try { built = fs.readFileSync(path.join(dir, "package-cia.txt"), "utf8").trim(); } catch { /* none */ }
        if (st.cancelled) throw new Error("cancelled while the package was built");
        if (st.code !== 0 || !built || !fs.existsSync(built)) throw new Error(`the package of ${job.commit} was not built (status ${st.code}; package.txt has what the build said)`);
        cia = built;
        ranCommit = job.commit;
      }
      const args = ["--target", job.target, "--out", dir, "--experiment", job.profile, "--seconds", String(job.seconds), "--runs", String(job.runs), "--mode", job.mode];
      if (job.entry) args.push("--entry", job.entry);
      if (cia) args.push("--cia", cia);
      if (job.character) args.push("--character", job.character, ...(job.fresh ? ["--fresh"] : []));
      await drive(cmd, args, "runner.log");
    } catch (e) {
      st.problem = (e as Error).message;
      log(`experiment ${job.id}: ${st.problem}`);
    }
    // (What ran: the commit whose package it was, or this checkout as it stands.)
    const ran = ranCommit ? { commit: ranCommit, dirty: false } : ranNow();
    // What the run left, the character as it is now, and how it ended: tried until the lab has them
    // (it takes them late too), unless this agent is told to stop.
    for (let attempt = 0; ; attempt++) {
      try {
        await send([live, dir], true);   // (also where it went wrong: what the build said is in the folder)
        if (job.character && !st.problem && !st.cancelled) {
          const from = path.join(root, "build/lab/chars", job.character);
          const files: { path: string; b64: string }[] = [];
          const walk = (rel: string) => {
            for (const d of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
              const r = rel ? `${rel}/${d.name}` : d.name;
              if (d.isDirectory()) walk(r);
              else if (d.isFile() && REL.test(r)) files.push({ path: r, b64: fs.readFileSync(path.join(from, r)).toString("base64") });
            }
          };
          if (fs.existsSync(path.join(from, "save"))) walk("");
          await call("POST", mine(job.id, "character"), { name: job.character, files });
        }
        const d = await call("POST", mine(job.id, "done"), { code: st.code, signal: st.signal, commit: ran.commit, dirty: ran.dirty, problem: st.problem });
        log(`experiment ${job.id}: ${d.status}`);
        return;
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 404 || status === 409) { log(`experiment ${job.id}: the lab no longer wants it (${(e as Error).message})`); return; }
        if (stopped && attempt >= 2) { log(`experiment ${job.id}: not brought to the lab (${(e as Error).message}); its files are in ${dir}`); return; }
        await sleep(Math.min(30000, 2000 * (attempt + 1)));
      }
    }
  }

  // Its own checkout brought up to its branch at the remote: fast-forward only, and not at all
  // over changes that are not committed (they are someone's work).
  let again = false;
  // The clones of tasks this machine holds (scripts/work.sh makes one a task under workDir and
  // removes it once its branch is at the remote): each with its size and whether its branch is there.
  const workDir = path.join(root, "build/lab/agent/work");
  let clonesSaid = 0;
  // (Measured beside the agent's calls, not in them: a clone is half a gigabyte to walk.)
  let clonesFound: { task: number; bytes: number; pushed: boolean; aside?: string }[] | null = null, measuring = false;
  const outOf = (cmd: string, args: string[]) => new Promise<string>((done) => {
    const c = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    c.stdout.on("data", (d) => { out += d; });
    c.on("error", () => done(""));
    c.on("close", () => done(out));
  });
  async function measureClones(): Promise<void> {
    if (measuring) return;
    measuring = true;
    try {
      const out: { task: number; bytes: number; pushed: boolean; aside?: string }[] = [];
      let names: string[] = [];
      try { names = fs.readdirSync(workDir); } catch { /* none */ }
      for (const n of names) {
        // (A clone put aside when its task was started again (task 85) is listed too, under its
        // task's number and its own name: the lab's way of dropping a clone removes it.)
        const m = /^task-(\d+)(?:-(aside-[A-Za0-9._-]+))?$/.exec(n);
        const id = Number(m?.[1]);
        if (!id) continue;
        const dir = path.join(workDir, n);
        const g = async (...a: string[]) => (await outOf("git", ["-C", dir, ...a])).trim();
        // ("pushed": nothing is in it alone: no commit that no remote branch has, no file changed or new.)
        const head = await g("rev-parse", "HEAD");
        const pushed = !!head && !(await g("log", "--oneline", "-1", "HEAD", "--not", "--remotes")) && !(await g("status", "--porcelain")).split("\n").some((l) => l.trim() && l.trim() !== "?? .lab-used");   // (.lab-used: work.sh's own mark)
        out.push({ task: id, bytes: (Number((await outOf("du", ["-sk", dir])).split(/\s/)[0]) || 0) * 1024, pushed, ...(m?.[2] ? { aside: n } : {}) });
      }
      clonesFound = out;
    } finally { measuring = false; }
  }
  // (The commit this process began on: its code is that commit's, whatever the checkout has since.)
  const startedOn = o.startedOn ?? spawnSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: root, encoding: "utf8", timeout: 20000 }).stdout.trim();
  function pull(): { ok: boolean; from: string; to: string; said: string } {
    const git = (...a: string[]) => spawnSync("git", a, { cwd: root, encoding: "utf8", timeout: 180000 });
    const head = () => git("rev-parse", "--short=12", "HEAD").stdout.trim();
    const from = head();
    if (git("status", "--porcelain", "--untracked-files=no").stdout.trim()) return { ok: false, from, to: from, said: "the checkout has changes that are not committed: nothing pulled" };
    const r = git("pull", "--ff-only");
    const lines = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.split("\n").map((l) => l.trim()).filter(Boolean);
    return { ok: r.status === 0, from, to: head(), said: (lines[lines.length - 1] ?? (r.status === 0 ? "pulled" : "git pull failed")).slice(0, 300) };
  }

  // The package the lab gives its agents (#224): kept in build/lab/agent/package as the lab has
  // it (common.md, own.md where this machine has one of its own, and PACKAGE.md, the two as the
  // one text a worker is started with), with the versions it is of. Asked for again only when the
  // lab's versions are others.
  const packageDir = path.join(root, "build/lab/agent/package");
  async function takePackage(want: { common: number; own: number }): Promise<void> {
    let have: { common?: number; own?: number } = {};
    try { have = JSON.parse(fs.readFileSync(path.join(packageDir, "versions.json"), "utf8")); } catch { /* none yet */ }
    if (have.common === want.common && have.own === want.own) return;
    const p = (await call("GET", `/api/agent/${encodeURIComponent(o.name)}/package`)) as { common: { version: number; text: string } | null; own: { version: number; text: string } | null };
    fs.mkdirSync(packageDir, { recursive: true });
    const common = p.common?.text ?? "", own = p.own?.text ?? "";
    fs.writeFileSync(path.join(packageDir, "common.md"), common);
    if (own) fs.writeFileSync(path.join(packageDir, "own.md"), own); else fs.rmSync(path.join(packageDir, "own.md"), { force: true });
    fs.writeFileSync(path.join(packageDir, "PACKAGE.md"), own ? `${common.trimEnd()}\n\n---\n\n# For this machine (${o.name})\n\n${own}` : common);
    const got = { common: p.common?.version ?? 0, own: p.own?.version ?? 0 };
    fs.writeFileSync(path.join(packageDir, "versions.json"), JSON.stringify(got) + "\n");
    log(`the lab's package: version ${got.common}${got.own ? `, with this machine's own (version ${got.own})` : ""}, in ${path.relative(root, packageDir)}`);
  }

  // ---- what a crash left on this machine, said at the agent's start (task 84, part 3) ----
  // For each task this machine has traces of — a round folder under build/lab/agent/tasks, a
  // clone under build/lab/agent/work — the agent says what is there: the worker alive (taken up,
  // above), gone, or none started; the clone there or not, its branch and last commit, commits
  // no remote branch has, the uncommitted changes (a count and the files' names, not their
  // contents); and whether REPORT.md or NOTES.md were written. The lab sets a task it holds as
  // working or quiet whose worker is not alive to "interrupted" with that said in its thread.
  interface LeftEntry {
    task: number;
    worker: "alive" | "gone" | "none";
    clone: { scanned: boolean; branch: string; detached: boolean; commit: string; statusOk: boolean; lockStale: boolean; lockHeld: boolean;
      fsckOk: boolean; fetched: boolean; remoteTip: string | null; behind: number | null;
      unpushed: number; dirty: number; files: string[] } | null;
    report: boolean; notes: boolean;
  }
  /** A task's clone as git has it, with the facts the recovery rule looks at (task 85): null: the
   * clone is not there. The scan is facts only — counts, names, commit ids, never file contents.
   * A stale index lock (one no live process holds) is removed here and said; a best-effort fetch
   * refreshes the remote's refs so "behind" is judged against the remote's tip as it is now. */
  async function cloneState(id: number): Promise<LeftEntry["clone"]> {
    const dir = path.join(workDir, `task-${id}`);
    if (!fs.existsSync(path.join(dir, ".git"))) return null;
    try { return await cloneScan(dir, id); } catch {
      // (There, but not readable at all: said as present and unanswering, which the rule takes as not sound.)
      return { scanned: true, branch: "", detached: false, commit: "", statusOk: false, lockStale: false, lockHeld: false,
        fsckOk: false, fetched: false, remoteTip: null, behind: null, unpushed: 0, dirty: 0, files: [] };
    }
  }
  /** The scan of one clone's folder (cloneState's try). */
  async function cloneScan(dir: string, id: number): Promise<NonNullable<LeftEntry["clone"]>> {
    const run = (args: string[], timeout = 60000): Promise<{ ok: boolean; out: string }> => new Promise((done) => {
      const c = spawn("git", ["-C", dir, ...args], { stdio: ["ignore", "pipe", "ignore"] });
      let out = "";
      c.stdout.on("data", (d) => { out += d; });
      const timer = setTimeout(() => { try { c.kill("SIGKILL"); } catch { /* gone */ } }, timeout);
      c.on("error", () => { clearTimeout(timer); done({ ok: false, out: "" }); });
      c.on("close", (code) => { clearTimeout(timer); done({ ok: code === 0, out }); });
    });
    const clean = (v: string, most = 120) => v.replace(/[^\x20-\x7e]/g, "?").slice(0, most);
    // (The index lock: held by a live process whose command line names this clone (git -C …, as
    // work.sh runs it), or stale — a dead process's — and removed, and said.)
    let lockStale = false, lockHeld = false;
    const lock = path.join(dir, ".git/index.lock");
    if (fs.existsSync(lock)) {
      let held = false;
      try {
        const ps = execFileSync("ps", ["axo", "command="], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "ignore"] });
        held = ps.split("\n").some((l) => /\bgit\b/.test(l) && l.includes(dir));
      } catch { /* not said: taken as stale */ }
      if (held) lockHeld = true;
      else { try { fs.rmSync(lock, { force: true }); lockStale = true; log(`task ${id}: a stale index lock in its clone was removed`); } catch { /* left, and said as held below */ lockHeld = true; } }
    }
    const status = await run(["status", "--porcelain"]);
    const statusOk = status.ok;
    // (.lab-used: work.sh's own mark, not a change. The porcelain lines keep their leading
    // status columns — the whole output is not trimmed, or the first file loses a letter.)
    const dirty = status.out.split("\n").filter((l) => l.trim() && l.trim() !== "?? .lab-used");
    const files = dirty.map((l) => { const f = l.slice(3).trim(); return clean(f.includes(" -> ") ? f.split(" -> ")[1] : f); }).slice(0, 20);
    const head = await run(["rev-parse", "--abbrev-ref", "HEAD"]);
    const branch = head.ok ? clean(head.out.trim()) : "";
    const detached = head.ok && head.out.trim() === "HEAD";
    const commit = (await run(["rev-parse", "--short=12", "HEAD"])).out.trim();
    const fsckOk = (await run(["fsck", "--connectivity-only"], 120000)).ok;
    // (The remote's refs, refreshed where it can be reached: no origin (a half-made clone, a
    // test's) means no fetch and nothing known of the remote.)
    const hasOrigin = (await run(["remote"])).out.split("\n").some((l) => l.trim() === "origin");
    const fetched = hasOrigin ? (await run(["fetch", "--quiet", "--prune", "origin"], 45000)).ok : false;
    let remoteTip: string | null = null, behind: number | null = null;
    if (!detached && branch) {
      const tip = await run(["rev-parse", "-q", "--verify", `refs/remotes/origin/${branch}`]);
      if (tip.ok && /^[0-9a-f]{7,40}$/.test(tip.out.trim())) {
        remoteTip = tip.out.trim().slice(0, 12);
        const b = await run(["rev-list", "--count", `HEAD..refs/remotes/origin/${branch}`]);
        behind = b.ok ? Number(b.out.trim()) || 0 : null;
      } else if (fetched) behind = 0;   // (fetched, and no such branch at the remote: nothing to be behind of)
    }
    const unpushed = Number((await run(["rev-list", "--count", "HEAD", "--not", "--remotes"])).out.trim()) || 0;
    return { scanned: true, branch, detached, commit, statusOk, lockStale, lockHeld, fsckOk, fetched, remoteTip, behind,
      unpushed, dirty: dirty.length, files };
  }
  /** What this machine left, for each task it has traces of. A live worker wins over a dead one
   * of the same task (two round folders), and a clone says its state beside the round's. */
  async function whatWasLeft(orphans: Orphan[]): Promise<LeftEntry[]> {
    const by = new Map<number, LeftEntry>();
    for (const x of orphans) {
      const was = by.get(x.id);
      if (was?.worker === "alive") continue;
      by.set(x.id, { task: x.id, worker: x.running ? "alive" : "gone", clone: was?.clone ?? null,
        report: fs.existsSync(path.join(x.dir, "REPORT.md")), notes: fs.existsSync(path.join(x.dir, "NOTES.md")) });
    }
    let names: string[] = [];
    try { names = fs.readdirSync(workDir); } catch { /* no clones */ }
    for (const n of names.slice(0, 100)) {
      const id = Number(/^task-(\d+)$/.exec(n)?.[1]);
      if (!id) continue;
      const e = by.get(id) ?? { task: id, worker: "none" as const, clone: null, report: false, notes: false };
      e.clone = await cloneState(id);
      by.set(id, e);
    }
    return [...by.values()].slice(0, 100);
  }
  /** The emulators running now, as ps lists them (work.sh's own asking, in Node): an Azahar
   * whose program hangs or faults does not end by itself, nor when asked. */
  function emulators(): { pid: number; line: string }[] {
    try {
      const out = execFileSync("ps", ["axo", "pid=,command="], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "ignore"] });
      return out.split("\n").map((l) => { const m = /^\s*(\d+)\s+(.*\S)\s*$/.exec(l); return m ? { pid: Number(m[1]), line: m[2] } : null; })
        .filter((x): x is { pid: number; line: string } => !!x && /azahar(\.app\/Contents\/MacOS\/|\.AppImage|\S*\.exe)/i.test(x.line));
    } catch { return []; }
  }
  /** An emulator a dead round left running — its command line names the round's folder or its
   * clone, so it is that round's without doubt — is ended, as work.sh ends one at a round's
   * end: asked, and killed if it has not ended after a few seconds. Any other emulator is
   * someone else's and is left alone. */
  async function endRoundEmulators(x: Orphan): Promise<void> {
    const clone = path.join(workDir, `task-${x.id}`);
    for (const e of emulators()) {
      if (!e.line.includes(x.dir) && !e.line.includes(clone)) continue;
      try { process.kill(e.pid, "SIGTERM"); } catch { continue; }
      let gone = false;
      for (let i = 0; i < 5 && !gone; i++) { await sleep(1000); try { process.kill(e.pid, 0); } catch { gone = true; } }
      if (!gone) { try { process.kill(e.pid, "SIGKILL"); } catch { /* gone */ } }
      log(`task ${x.id}: an emulator the round left running was ended (pid ${e.pid})`);
    }
  }

  const loop = (async () => {
    let registered = false;
    // (What this process found at its start, said once with its first poll: began stays true
    // until a poll carrying it has gone through, so a start whose first calls fail says it
    // still. A live worker is taken up first, as before; what was left is said with the poll.)
    let began = false, scanned = false, adopted = false;
    let orphans: Orphan[] = [], left: LeftEntry[] | null = null;
    while (!stopped) {
      try {
        // (began: this agent has just started or registered again, and runs nothing: what the lab
        // still holds as its running work ended without a word.)
        if (!registered) { await register(); registered = true; began = true; }
        if (began && !scanned) {
          scanned = true;
          orphans = findOrphans();
          left = await whatWasLeft(orphans);
          // (What a crash left running on this machine: an emulator of a dead round's folder or
          // clone is ended, as work.sh ends one at a round's end. And where no live round is
          // taken up, every container of this agent's own images outlived a round that is no
          // longer alive — this process runs nothing else — so they are stopped and said. Where
          // a live round is taken up its containers may be among them, and are left alone.)
          for (const x of orphans.filter((y) => !y.running)) await endRoundEmulators(x);
          if (docker && orphans.some((x) => !x.running) && !orphans.some((x) => x.running)) {
            const ids = [...docker.running()];
            if (ids.length) {
              docker.stop(ids);
              log(`at its start: ${ids.length} Docker container${ids.length === 1 ? "" : "s"} of rounds that are no longer alive, stopped (${ids.map((id) => id.slice(0, 12)).join(", ")})`);
            }
          }
        }
        // (An orphaned round whose worker is still alive is taken up before anything else —
        // proposal 84: the lab is told the round is running (running_task) at once, so the round
        // is not lost while its worker keeps working. What was left is said with the first poll
        // after, which says began and what the scan found — a live worker among them is left
        // alone by the lab, the dead ones are set to interrupted.)
        if (began && !adopted && orphans.some((x) => x.running)) {
          adopted = true;
          busy = true;
          try { for (const x of orphans.filter((y) => y.running)) await adoptRound(x); } finally { busy = false; clonesSaid = 0; }
        }
        // (The task clones this machine holds, said at its start and every few minutes: how large, and whether pushed.)
        const say: Record<string, unknown> = began ? { name: o.name, began: true, ...(left ? { left } : {}) } : { name: o.name };
        if (Date.now() - clonesSaid > 300000 && !clonesFound) void measureClones();
        const saying = Date.now() - clonesSaid > 300000 ? clonesFound : null;
        if (saying) say.clones = saying;
        const a = await call("POST", "/api/agent/poll", say);
        if (saying) { clonesSaid = Date.now(); clonesFound = null; }
        if (began) {
          // (The report is at the lab: a dead round's pid file is taken away, as a round's end
          // takes it — while it is there, a later start would say the round again. Nothing of
          // the round is thrown away: its folder and its clone stay as they are.)
          began = false;
          for (const x of orphans.filter((y) => !y.running)) fs.rmSync(path.join(x.dir, "worker.pid"), { force: true });
          left = null;
        }
        if (a.job) {
          busy = true;
          try { await run(a.job as Job); } finally { busy = false; }
          continue;
        }
        if (a.tests) {
          busy = true;
          try { await runTests(a.tests as TestsJob); } finally { busy = false; }
          continue;
        }
        // Asked to update itself (#224): its checkout pulled, the lab told, and this process
        // started again where it can be (the new one registers and says what it is of).
        // (The clones it was asked to remove: the task's folder under its work, and nothing else.)
        if (Array.isArray(a.drop) && a.drop.length) {
          for (const id of a.drop as unknown[]) {
            if (!Number.isInteger(id) || (id as number) < 1) continue;
            fs.rmSync(path.join(workDir, `task-${id}`), { recursive: true, force: true });
            // (And a clone put aside when the task was started again (task 85): the lab's way of
            // dropping a clone removes it too.)
            let names: string[] = [];
            try { names = fs.readdirSync(workDir); } catch { /* none */ }
            for (const n of names) if (n.startsWith(`task-${id}-aside-`)) fs.rmSync(path.join(workDir, n), { recursive: true, force: true });
            log(`task ${id}'s clone removed, as asked`);
          }
          clonesSaid = 0;
        }
        if (a.update) {
          const u = (o.pull ?? pull)();
          let restarts = !!o.restart && (a.auto ? !!u.to && u.to !== startedOn : u.ok);
          // (Before starting again on the checkout's new code, see that it starts — one bad commit
          // must not take the agents down. A start that ends in an error of its own is a refusal:
          // this process stays on the code it has and says so to the lab.)
          let refused = "";
          if (restarts) {
            const check = (o.checkStart ?? (() => checkEntryStart(root, o.name)))();
            if (!check.ok) { restarts = false; refused = check.said; }
          }
          // (Asked for by the lab's owner: started again whatever came, if the pull went. By itself,
          // for not being at the lab's commit: when the code here is no longer what this process
          // began on, pulled just now or committed here since, as for an agent in the lab's own checkout.)
          log(`${a.auto ? `not at the lab's commit (${String(a.auto)}): updating by itself` : "asked to update"}: ${u.from} to ${u.to}${u.ok ? "" : " (not updated)"}: ${u.said}${restarts ? "; starting again" : refused ? `; the new checkout does not start (${refused}): staying on the code this process has` : u.ok ? "; not started again (no way given to): the new code is used when this agent is next started" : ""}`);
          await call("POST", `/api/agent/${encodeURIComponent(o.name)}/updated`, { ...u, restarts, ...(refused ? { refused } : {}) });
          if (restarts) { again = true; stopped = true; break; }
          continue;
        }
        // The package (#224), if the lab's is not the one this machine has: before a task, and
        // whenever there is no work.
        if (a.task) {
          busy = true;
          // (The package first, inside the task's own run: if it cannot be taken the task is told so.)
          try { await runTask(a.task as TaskJob, a.package as { common: number; own: number } | undefined); } finally { busy = false; clonesSaid = 0; }
          continue;
        }
        // A view of a proposal of the chief's (#224): between the machine's tasks, never in place
        // of one — the lab gives it only where no task waits.
        if (a.view) {
          busy = true;
          try { await runView(a.view as ViewJob, a.package as { common: number; own: number } | undefined); } finally { busy = false; }
          continue;
        }
        if (a.package) await takePackage(a.package as { common: number; own: number });
      } catch (e) {
        const status = (e as { status?: number }).status;
        // (Only a refused machine token stops the agent — the machine is put out, or its token
        // replaced. A call refused with 401 after its session was renewed is the lab starting
        // again in the middle of the renewal: the next call asks for another session by itself.)
        if ((status === 401 && (e as { machine?: boolean }).machine === true) || (status === 403 && !registered)) {
          // (A fingerprint, not the token: enough to set this machine's beside the lab's.)
          const mark = createHash("sha256").update(o.token).digest("hex").slice(0, 12);
          if (status === 403) log((e as Error).message);
          else {
            log(`the lab refused this machine's token: it is not the one the lab holds for a machine.`);
            log(`  this machine's token: ${o.token.length} characters, fingerprint ${mark}`);
            log(`  on the lab's machine:  tr -d '\\n' < build/lab/agent-tokens/${o.name} | shasum -a 256 | cut -c1-12`);
            log(`  no such file there: node tools/lab/src/dash/agent-token.ts ${o.name}   (and copy the file here, as build/lab/agent-token)`);
            log(`  if the two differ, copy the file itself (scp), not its text: a character changed in the copy is enough.`);
          }
          stopped = true;
          break;
        }
        if (status === 401) log(`the lab refused a call after the session was renewed (it may be starting again): another is asked for at the next call`);
        if (status === 404 || status === 409) registered = false;   // the lab does not know this agent (any more)
        log(`${(e as Error).message}`);
        await sleep(5000);
        continue;
      }
      await sleep(o.pollMs ?? 3000);
    }
    // (The session is let go before starting again: the process that waits from here on holds
    // nothing of the agent's — no timers, no calls, no session.)
    if (again) { session = null; o.restart?.(); }
  })();

  return {
    idle: () => !busy,
    async stop() {
      stopped = true;
      const c = child;
      if (c?.pid) { try { process.kill(-c.pid, "SIGTERM"); } catch { /* gone */ } }
      if (workerPid) { try { process.kill(-workerPid, "SIGTERM"); } catch { /* gone */ } }
      await loop;
    },
  };
}

// ---- starting again after an update (#224) ----
// In src/restart.ts, shared with the lab's own server (src/dash/server.ts), which had the same
// trouble of old processes left behind before it took the same cure.
// (Imported and then exported: the entry below calls it, and a bare `export ... from` gives this
// file no name for it. With that, every agent started on that commit ended at its start with
// "selfRestart is not defined", which the tests' stand-in, importing it from here, never saw.)
import { selfRestart } from "../restart.ts";
export { selfRestart };

/** The checkout's new code run far enough to see it loads, before an agent starts again on it
 * (#224): as test/agent.ts's entry check does — the entry started against an address where no lab
 * is, with nothing fetched and nothing installed (LAB_FETCH_GAME=0, LAB_FETCH_SUBMODULES=0,
 * LAB_INSTALL_GNU_SED=0). A start that ends in an error of its own (ReferenceError, SyntaxError,
 * TypeError, a name not defined) is a refusal, with the error's first line; one that gets as far
 * as asking the lab loads. */
export function checkEntryStart(root: string, name: string): { ok: boolean; said: string } {
  const entry = path.join(root, "tools/lab/src/agent/main.ts");
  if (!fs.existsSync(entry)) return { ok: false, said: "the new checkout has no tools/lab/src/agent/main.ts" };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-entry-check-"));
  try {
    fs.writeFileSync(path.join(dir, "token"), "not-a-real-token\n");
    const r = spawnSync(process.execPath, [entry, "--server", "http://127.0.0.1:9", "--name", name.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 63) || "entry-check", "--token-file", path.join(dir, "token")],
      { encoding: "utf8", timeout: 8000, env: { ...childEnv(root), LAB_FETCH_GAME: "0", LAB_FETCH_SUBMODULES: "0", LAB_INSTALL_GNU_SED: "0" } });
    const said = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    const own = /ReferenceError|SyntaxError|TypeError|is not defined/;
    if (own.test(said)) {
      const line = said.split("\n").map((l) => l.trim()).find((l) => own.test(l)) ?? "the new entry ended in an error of its own";
      return { ok: false, said: line.slice(0, 300) };
    }
    return { ok: true, said: "" };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const argv = process.argv.slice(2), opt: Record<string, string> = {};
  for (let i = 0; i + 1 < argv.length; i += 2) opt[argv[i].replace(/^--/, "")] = argv[i + 1];
  const name0 = opt.name ?? os.hostname().split(".")[0];
  // This machine's token: the file copied here, or, for an agent on the lab's own machine beside
  // the lab, the file the lab made for its name.
  const tokenFile = opt["token-file"] ?? [path.join(REPO_ROOT, "build/lab/agent-tokens", name0), path.join(REPO_ROOT, "build/lab/agent-token")].find((f) => fs.existsSync(f)) ?? path.join(REPO_ROOT, "build/lab/agent-token");
  let token = process.env.LAB_AGENT_TOKEN ?? "";
  if (!token) { try { token = fs.readFileSync(tokenFile, "utf8").trim(); } catch { /* said below */ } }
  if (!opt.server || !/^https?:\/\/[^/]+/.test(opt.server) || !token) {
    console.error("node src/agent/main.ts --server http://<the lab>:4780 [--name <this machine's>] [--token-file <file>]");
    if (!token) console.error(`no token: this machine's, made on the lab's machine (node tools/lab/src/dash/agent-token.ts ${name0}) and copied to ${tokenFile} (or LAB_AGENT_TOKEN)`);
    process.exit(2);
  }
  const name = (opt.name ?? os.hostname().split(".")[0]).replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 63);
  const a = startAgent({ server: opt.server, name, token, restart: selfRestart(), fetchGame: process.env.LAB_FETCH_GAME !== "0" });
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => { void a.stop().then(() => process.exit(0)); });
}
