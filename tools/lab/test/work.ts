// work.sh's legs, run as the very lines work.sh runs: tools/lab/scripts/work-legs.sh is sourced
// by both, so that the script and this test cannot drift (#224, proposal 158). The round's tmux
// server carries what the lab's agent set for everything it starts (D2_IMAGE_TAG, D2_CCACHE_DIR)
// into the session, and the server and its socket are gone after, nothing else touched.
//   node test/work.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

let failed = 0, passed = 0;
function check(what: string, ok: boolean, got?: unknown): void {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${what}${got === undefined ? "" : `: got ${JSON.stringify(got)}`}`); }
}
function eq(what: string, got: unknown, want: unknown): void {
  check(`${what} is ${JSON.stringify(want)}`, JSON.stringify(got) === JSON.stringify(want), got);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const legs = path.resolve(here, "../scripts/work-legs.sh");
const workSh = fs.readFileSync(path.resolve(here, "../scripts/work.sh"), "utf8");
const legsSh = fs.readFileSync(legs, "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-work-"));

// A bash running a script of the test's, with the legs sourced and work.sh's own options set.
// TMUX and TMUX_PANE are taken out unless the test sets them: the machine running the test may
// itself be inside a tmux, and nothing of the test may reach that one. LAB_UNDER_WAITER likewise:
// the machine may be inside a lab round, and that marker (src/restart.ts) has no business in the
// sessions the test starts.
const cleanEnv = { ...process.env };
delete cleanEnv.TMUX;
delete cleanEnv.TMUX_PANE;
delete cleanEnv.LAB_UNDER_WAITER;
const runBash = (name: string, script: string, env: NodeJS.ProcessEnv = {}, ms = 60000) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, `set -uo pipefail\n. "${legs}"\n${script}`);
  return spawnSync("bash", [file], { env: { ...cleanEnv, ...env }, encoding: "utf8", timeout: ms });
};

// ---- the script and the test run the same lines ----
check("work.sh sources the function file beside it", /scripts\/work-legs\.sh/.test(workSh));
for (const fn of ["round_tmux_start", "round_tmux_wait", "round_tmux_end"]) {
  check(`work.sh calls ${fn} and the file defines it (the leg is not inlined again)`,
    new RegExp(`\\b${fn}\\b`).test(workSh) && new RegExp(`^${fn}\\(\\) \\{`, "m").test(legsSh));
}
check("work.sh defines no ltmux of its own", !/ltmux\(\) \{/.test(workSh));
// LAB_UNDER_WAITER marks a process as under a waiter (src/restart.ts); the coding agent is under
// none, and one that merely inherited it ends on an update expecting a waiter above that is not
// there — so work.sh takes it out before the coding agent is started, however that is started.
check("work.sh takes LAB_UNDER_WAITER out before the coding agent is started",
  /^unset LAB_UNDER_WAITER$/m.test(workSh) && workSh.indexOf("unset LAB_UNDER_WAITER") < workSh.indexOf("round_tmux_start \"$session\""));
// A branch cut from the base at the remote tracks the base by default, and a bare `git push` in
// the clone would send the task's commits to the base branch — so work.sh runs the leg that aims
// the branch at its own name (proposal 164), after the checkout, in the one place.
check("work.sh calls branch_tracks_itself and the file defines it (the leg is not inlined again)",
  /\bbranch_tracks_itself\b/.test(workSh) && /^branch_tracks_itself\(\) \{/m.test(legsSh));
check("work.sh sets no tracking of its own (the leg is the one place)",
  !/set-upstream-to|push\.default|pushRemote/.test(workSh));
{
  const call = workSh.indexOf('branch_tracks_itself "$clone" "$branch"');
  const cut = workSh.indexOf('checkout --quiet -b "$branch" "origin/$base"');
  check("work.sh runs the leg after the branch is checked out", call > 0 && cut > 0 && call > cut);
}

// ---- the round's tmux leg ----
const tmuxVersion = spawnSync("tmux", ["-V"], { encoding: "utf8" });
if (tmuxVersion.error || tmuxVersion.status !== 0) {
  console.log("no tmux on this machine: the tmux leg's checks are skipped");
} else {
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const sockDir = path.join(process.env.TMUX_TMPDIR ?? "/tmp", `tmux-${uid}`);
  const tag = `lab-test-work-${process.pid}`;
  const session = tag, canary = `${tag}-canary`;
  const sockPath = (name: string) => path.join(sockDir, name);
  const tmux = (args: string[]) => spawnSync("tmux", args, { env: cleanEnv, encoding: "utf8" });
  const noListener = (p: string) => new Promise<boolean>((resolve) => {
    const s = net.createConnection(p);
    s.on("connect", () => { s.destroy(); resolve(false); });
    s.on("error", () => resolve(true));
  });
  try {
    // A canary server on another socket of the test's own: what the leg must not touch.
    const canaryUp = tmux(["-L", canary, "new-session", "-d", "-s", "canary", "sleep 60"]);
    check("a canary server on a socket of the test's own starts", canaryUp.status === 0, canaryUp.stderr?.slice(0, 200));
    const canarySock = (tmux(["-L", canary, "display-message", "-p", "#{socket_path}"]).stdout ?? "").trim();

    // The leg, started from a process with the two variables set and TMUX naming the canary (as
    // a worker started from inside somebody's tmux would have it), running a command that writes
    // its environment.
    const outFile = path.join(tmp, "env.txt");
    fs.writeFileSync(path.join(tmp, "write-env.sh"), `#!/bin/bash\n{\n  echo "D2_IMAGE_TAG=$D2_IMAGE_TAG"\n  echo "D2_CCACHE_DIR=$D2_CCACHE_DIR"\n  echo "TMUX=$TMUX"\n} > "${outFile}"\n`);
    fs.chmodSync(path.join(tmp, "write-env.sh"), 0o755);
    const leg = runBash("leg.sh", `session="${session}"\nround_tmux_start "$session" "${path.join(tmp, "write-env.sh")}" || exit 4\nround_tmux_wait "$session"\n`,
      { TMUX: `${canarySock},1,0`, TMUX_PANE: "%99", D2_IMAGE_TAG: "test-tag-work", D2_CCACHE_DIR: "test-cache-work" });
    eq("the leg ends without error", leg.status, 0);
    const seen = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8") : "";
    check("D2_IMAGE_TAG set on the starting process is there inside the session", seen.includes("D2_IMAGE_TAG=test-tag-work"), seen);
    check("D2_CCACHE_DIR set on the starting process is there inside the session", seen.includes("D2_CCACHE_DIR=test-cache-work"), seen);
    const tmuxSeen = (seen.match(/^TMUX=(.*)$/m) ?? [])[1] ?? "";
    check("inside the session TMUX names the round's own socket, not the one the starting process was in",
      tmuxSeen.includes(`/${session},`) && !tmuxSeen.includes(canary), tmuxSeen);

    // The server and its socket are gone after, ended by that socket's name.
    const ps = (spawnSync("ps", ["axo", "command="], { encoding: "utf8" }).stdout ?? "").split("\n");
    check("no tmux process names the round's socket after the leg",
      !ps.some((l) => new RegExp(`tmux -L ${session}( |$)`).test(l)), ps.filter((l) => l.includes(session)).slice(0, 3));
    check("the round's socket file is gone after the leg", !fs.existsSync(sockPath(session)), sockPath(session));
    check("nothing answers on the round's socket after the leg", await noListener(sockPath(session)));
    check("the canary server on its own socket is untouched", tmux(["-L", canary, "has-session", "-t", "canary"]).status === 0);
  } finally {
    // Everything the test started is ended by its own socket's name, nothing else.
    tmux(["-L", session, "kill-server"]);
    tmux(["-L", canary, "kill-server"]);
    fs.rmSync(sockPath(session), { force: true });
    fs.rmSync(sockPath(canary), { force: true });
  }
}

// ---- the fetch's time limit ----
check("work.sh calls fetch_remote and the file defines it (the loop is not inlined again)",
  /\bfetch_remote\b/.test(workSh) && /^fetch_remote\(\) \{/m.test(legsSh));
check("work.sh keeps no fetch loop of its own", !/for try in 1 2 3/.test(workSh));
check("work.sh defines no run_limited of its own", !/run_limited\(\) \{/.test(workSh));
check("the fetch's limit defaults to a minute and a half", /\$\{2:-90\}/.test(legsSh));
check("work.sh gives the fetch no limit of its own, so the default applies", /fetch_remote "\$clone"/.test(workSh));

// run_limited by itself: the command's status passes through, and a hanging command is ended at
// the limit with nothing of it left running.
{
  const through = runBash("limited-through.sh", `run_limited 30 sh -c 'exit 3'\necho "code=$?"\n`);
  check("run_limited returns the command's own status", /code=3/.test(`${through.stdout ?? ""}${through.stderr ?? ""}`), `${through.stdout}${through.stderr}`.slice(0, 200));
  const t0 = Date.now();
  const hung = runBash("limited-hang.sh", `run_limited 2 sleep 31337\necho "code=$?"\n`, {}, 30000);
  const ms = Date.now() - t0;
  const said = `${hung.stdout ?? ""}${hung.stderr ?? ""}`;
  check("a hanging command is ended at the limit (143 here, 137 where TERM is ignored)",
    /code=1(37|43)/.test(said) && ms >= 1500 && ms < 15000, `${ms} ms: ${said.slice(0, 200)}`);
  const ps = (spawnSync("ps", ["axo", "command="], { encoding: "utf8" }).stdout ?? "").split("\n");
  check("nothing of the hanging command is left running", !ps.some((l) => l.includes("sleep 31337")), ps.filter((l) => l.includes("31337")).slice(0, 3));
}

// A stand-in for git that hangs on the first fetch: the try is ended at the limit, the next
// succeeds, and nothing of it is left running.
{
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin, { recursive: true });
  const countFile = path.join(tmp, "count"), pidsFile = path.join(tmp, "pids");
  const standIn = (hangs: boolean) => {
    fs.writeFileSync(path.join(bin, "git"), `#!/bin/bash\nn=0; [ -f "${countFile}" ] && n=$(cat "${countFile}")\nn=$((n + 1)); echo "$n" > "${countFile}"\necho $$ >> "${pidsFile}"\n${hangs ? `if [ "$n" = 1 ]; then\n  sleep 300 &\n  echo $! >> "${pidsFile}"\n  wait\n  echo survived > "${path.join(tmp, "survived")}"\n  exit 1\nfi\n` : ""}exit 0\n`);
    fs.chmodSync(path.join(bin, "git"), 0o755);
  };
  const env = { PATH: `${bin}:${cleanEnv.PATH}` };
  const clone = path.join(tmp, "clone");

  standIn(true);
  const t0 = Date.now();
  const hang = runBash("fetch-hang.sh", `fetch_remote "${clone}" 3\necho "fetch_remote exit=$?"\n`, env, 90000);
  const ms = Date.now() - t0;
  const said = `${hang.stdout ?? ""}${hang.stderr ?? ""}`;
  check("a hung fetch is ended at the limit and the next try succeeds", /fetch_remote exit=0/.test(said), said.slice(0, 300));
  eq("two tries were made, the hung one counting as a failed try", fs.readFileSync(countFile, "utf8").trim(), "2");
  check("the failed try is said", said.includes("the remote was not reached (try 1 of 3)"), said.slice(0, 300));
  check("the hung try ran to its limit and no further (3 s limit plus the 10 s between tries)", ms >= 11000 && ms < 60000, ms);
  check("the stand-in did not survive its limit", !fs.existsSync(path.join(tmp, "survived")));
  const pids = fs.existsSync(pidsFile) ? fs.readFileSync(pidsFile, "utf8").trim().split("\n").map(Number) : [];
  const alive = pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });
  eq("nothing of the hung try is left running", alive, []);
  const ps = (spawnSync("ps", ["axo", "command="], { encoding: "utf8" }).stdout ?? "").split("\n");
  check("no process still runs the stand-in", !ps.some((l) => l.includes(path.join(bin, "git"))), ps.filter((l) => l.includes(bin)).slice(0, 3));

  // A fetch that succeeds at once: the limit costs a healthy fetch nothing.
  standIn(false);
  fs.writeFileSync(countFile, "0");
  fs.rmSync(pidsFile, { force: true });
  const t1 = Date.now();
  const quick = runBash("fetch-quick.sh", `fetch_remote "${clone}" 3\necho "fetch_remote exit=$?"\n`, env, 60000);
  const quickMs = Date.now() - t1;
  const quickSaid = `${quick.stdout ?? ""}${quick.stderr ?? ""}`;
  check("a fetch that succeeds at once is not delayed by the limit", /fetch_remote exit=0/.test(quickSaid) && quickMs < 10000, `${quickMs} ms: ${quickSaid.slice(0, 200)}`);
  eq("one try was made", fs.readFileSync(countFile, "utf8").trim(), "1");
}

// A stand-in for git that always fails at once: three failed tries take the two waits between
// them (10 s and 20 s), not a third wait after the last — there is no next try to back off for.
{
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin, { recursive: true });
  const countFile = path.join(tmp, "count");
  fs.writeFileSync(countFile, "0");
  fs.writeFileSync(path.join(bin, "git"), `#!/bin/bash\nn=0; [ -f "${countFile}" ] && n=$(cat "${countFile}")\nn=$((n + 1)); echo "$n" > "${countFile}"\nexit 1\n`);
  fs.chmodSync(path.join(bin, "git"), 0o755);
  const env = { PATH: `${bin}:${cleanEnv.PATH}` };
  const clone = path.join(tmp, "clone");

  const t0 = Date.now();
  const all = runBash("fetch-all-fail.sh", `fetch_remote "${clone}" 3\necho "fetch_remote exit=$?"\n`, env, 120000);
  const ms = Date.now() - t0;
  const said = `${all.stdout ?? ""}${all.stderr ?? ""}`;
  check("three failed tries end with status 3", /fetch_remote exit=3/.test(said), said.slice(0, 300));
  eq("three tries were made", fs.readFileSync(countFile, "utf8").trim(), "3");
  check("each failed try is said", [1, 2, 3].every((n) => said.includes(`the remote was not reached (try ${n} of 3)`)), said.slice(0, 300));
  check("three failed tries take the two waits (10 s and 20 s), not a third after the last",
    ms >= 28000 && ms < 45000, ms);
}

// ---- the clone's branch tracks its own name at origin (proposal 164) ----
// A branch cut with `git checkout -b <branch> origin/<base>` tracks the base by default, and a
// bare `git push` in the clone would send the task's commits to the base branch. The leg work.sh
// runs after the checkout — branch_tracks_itself, in work-legs.sh, run here as the very lines —
// aims the branch at its own name instead. A bare repository stands for the remote.
{
  const git = (args: string[], cwd: string) => spawnSync("git", args, { cwd, encoding: "utf8" });
  const out = (r: { stdout: string | null; stderr: string | null }) => `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const remote = path.join(tmp, "remote.git"), seed = path.join(tmp, "seed");
  const baseName = "development", branch = "task/164-check";
  const atRemote = (name: string) => (git(["-C", remote, "rev-parse", "--short=12", `refs/heads/${name}`], tmp).stdout ?? "").trim();
  // The remote: a bare repository with the base branch at a commit of its own.
  git(["init", "--bare", "-q", remote], tmp);
  git(["-C", remote, "symbolic-ref", "HEAD", `refs/heads/${baseName}`], tmp);
  git(["init", "-q", seed], tmp);
  git(["checkout", "-q", "-b", baseName], seed);
  git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base"], seed);
  git(["remote", "add", "origin", remote], seed);
  git(["push", "-q", "origin", baseName], seed);
  const baseAt = atRemote(baseName);
  check("the bare remote has the base branch", /^[0-9a-f]{12}$/.test(baseAt), baseAt);

  // Before the first push: the clone's branch is cut from the base at the remote, as work.sh cuts
  // a fresh task's branch — which leaves it tracking the base (the canary: the danger is really
  // there) — and the leg then aims it at its own name.
  const clone1 = path.join(tmp, "clone1");
  git(["clone", "-q", remote, clone1], tmp);
  git(["checkout", "-q", "-b", branch, `origin/${baseName}`], clone1);
  eq("a branch cut from the base tracks the base (what the leg takes out)",
    (git(["rev-parse", "--abbrev-ref", `${branch}@{upstream}`], clone1).stdout ?? "").trim(), `origin/${baseName}`);
  const leg1 = runBash("track-1.sh", `branch_tracks_itself "${clone1}" "${branch}"\necho "leg exit=$?"\n`);
  check("the leg runs clean where the remote has no branch of that name yet", /leg exit=0/.test(out(leg1)), out(leg1).slice(0, 300));
  check("the branch tracks nothing before the first push",
    git(["rev-parse", "--abbrev-ref", `${branch}@{upstream}`], clone1).status !== 0);
  eq("a bare push is aimed at the branch's own name (push.default)", (git(["config", "push.default"], clone1).stdout ?? "").trim(), "current");
  eq("and at origin (the branch's own config)", (git(["config", `branch.${branch}.pushRemote`], clone1).stdout ?? "").trim(), "origin");
  // A commit of the task's, and a bare `git push` — no refspec, as a worker might run.
  git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "task work"], clone1);
  const taskAt = (git(["rev-parse", "--short=12", "HEAD"], clone1).stdout ?? "").trim();
  const push1 = git(["push"], clone1);
  check("a bare git push goes through", push1.status === 0, out(push1).slice(0, 300));
  eq("and lands on the task's branch at the remote", atRemote(branch), taskAt);
  eq("and the base branch at the remote is where it was", atRemote(baseName), baseAt);

  // A round after the first: the remote has the branch now, and the clone's branch still tracks
  // the base — cut from it, as a clone made before the leg existed would be. The leg re-aims the
  // upstream at the branch's own name.
  const clone2 = path.join(tmp, "clone2");
  git(["clone", "-q", remote, clone2], tmp);
  git(["checkout", "-q", "-b", branch, `origin/${baseName}`], clone2);
  git(["merge", "-q", "--ff-only", `origin/${branch}`], clone2);   // as work.sh does in a round after the first
  eq("the clone's branch still tracks the base before the leg",
    (git(["rev-parse", "--abbrev-ref", `${branch}@{upstream}`], clone2).stdout ?? "").trim(), `origin/${baseName}`);
  const leg2 = runBash("track-2.sh", `branch_tracks_itself "${clone2}" "${branch}"\necho "leg exit=$?"\n`);
  check("the leg runs clean where the remote has the branch", /leg exit=0/.test(out(leg2)), out(leg2).slice(0, 300));
  eq("the branch now tracks its own name at origin",
    (git(["rev-parse", "--abbrev-ref", `${branch}@{upstream}`], clone2).stdout ?? "").trim(), `origin/${branch}`);
  git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "more task work"], clone2);
  const taskAt2 = (git(["rev-parse", "--short=12", "HEAD"], clone2).stdout ?? "").trim();
  const push2 = git(["push"], clone2);
  check("a bare git push goes through again", push2.status === 0, out(push2).slice(0, 300));
  eq("and lands on the task's branch at the remote", atRemote(branch), taskAt2);
  eq("and the base branch at the remote is still where it was", atRemote(baseName), baseAt);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${failed ? "FAILED" : "ok"}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
