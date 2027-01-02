// A stand-in for scripts/work.sh in test/agent.ts, for the check that the lab's agent sets
// DSPFIRM for everything it starts (proposal 165): fake-env-work.mjs <task-dir> <id> <branch>
// <base> <turns> [minutes]. It writes what the worker's own surroundings say of DSPFIRM into
// env.txt in the task's folder, and leaves what a worker leaves so the round ends done
// (result.json, REPORT.md).
import fs from "node:fs";
import path from "node:path";
const [dir, , branch] = process.argv.slice(2);
fs.writeFileSync(path.join(dir, "env.txt"), `DSPFIRM=${process.env.DSPFIRM ?? "<unset>"}\n`);
fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify({ branch, commit: "c".repeat(40), commits: 1, pushed: true }));
fs.writeFileSync(path.join(dir, "REPORT.md"), `Done on ${branch}.\n`);
