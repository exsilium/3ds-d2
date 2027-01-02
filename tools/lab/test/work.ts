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
// itself be inside a tmux, and nothing of the test may reach that one.
const cleanEnv = { ...process.env };
delete cleanEnv.TMUX;
delete cleanEnv.TMUX_PANE;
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

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${failed ? "FAILED" : "ok"}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
