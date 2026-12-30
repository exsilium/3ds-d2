// A stand-in for scripts/work.sh whose round outlives its agent process (proposal 84): it writes
// two notes a few seconds apart and then its report, taking about nine seconds, so that a test can
// kill the agent process mid-round and start another to take the round up. It is spawned detached
// by the agent, so its parent's death does not end it; killed itself, it dies.
//   node test/fake-orphan-work.mjs <task-dir> <id> <branch> <base> <turns> <minutes>
import fs from "node:fs";
import path from "node:path";
const [dir, id, branch] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const began = Date.now();
console.log(`fake orphan worker: task ${id} on ${branch}`);
fs.appendFileSync(path.join(dir, "NOTES.md"), "note one: the round is running.\n\n");
await sleep(3000);
fs.appendFileSync(path.join(dir, "NOTES.md"), "note two: the agent process is gone, and this goes on.\n\n");
await sleep(6000);
fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify({ branch, commit: "e".repeat(40), commits: 1, pushed: true }));
fs.writeFileSync(path.join(dir, "worker.json"), JSON.stringify({ kind: "vibe", command: "vibe", version: "3.0.0-fake", started: began, ended: Date.now() }));
fs.mkdirSync(path.join(dir, "vibe"), { recursive: true });
fs.writeFileSync(path.join(dir, "vibe/export.json"), JSON.stringify({ usage: { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 100 }, steps: 2,
  started_at: new Date(began).toISOString(), ended_at: new Date().toISOString(), config: { active_model: "a-model" } }));
fs.writeFileSync(path.join(dir, "REPORT.md"), `Done on ${branch}.\n\n- the round outlived its agent process\n`);
