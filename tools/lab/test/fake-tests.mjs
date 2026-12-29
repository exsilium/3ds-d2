// A stand-in for scripts/tests-at.sh in test/agent.ts: fake-tests.mjs <commit> <out-dir> <lane>...
// Each lane "runs" a moment and passes, but governor, which fails (unless the commit begins with "4"). A commit that begins with "dead" is not
// there (nothing runs); one that begins with "5100" has lanes that take a minute each (to cancel).
import fs from "node:fs";
import path from "node:path";
const [commit, out, ...lanes] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const say = (l) => fs.appendFileSync(path.join(out, "tests.txt"), l + "\n");
const note = (o) => fs.appendFileSync(path.join(out, "results.jsonl"), JSON.stringify(o) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (commit.startsWith("dead")) { say(`no commit ${commit} here or at origin`); process.exit(3); }
let failed = 0;
for (const lane of lanes) {
  note({ lane, state: "running", code: null, seconds: null, line: "" });
  fs.writeFileSync(path.join(out, `lane-${lane}.txt`), `the lane ${lane} of ${commit}\n`);
  await sleep(commit.startsWith("5100") ? 60000 : 250);
  const pass = lane !== "governor" || commit.startsWith("4");
  if (!pass) failed = 1;
  fs.appendFileSync(path.join(out, `lane-${lane}.txt`), `RESULT ${lane} ${pass ? "PASS" : "FAIL"}\n`);
  note({ lane, state: pass ? "pass" : "fail", code: pass ? 0 : 1, seconds: 1, line: `RESULT ${lane} ${pass ? "PASS" : "FAIL"}` });
  say(`lane ${lane}: ${pass ? "pass" : "fail"}`);
}
process.exit(failed);
