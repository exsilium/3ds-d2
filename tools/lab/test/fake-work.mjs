// A stand-in for scripts/work.sh in test/agent.ts: fake-work.mjs <task-dir> <id> <branch> <base> <turns>
// It reads the task as the coding agent would and leaves what one would leave: a report, or a
// question where the task's goal says "ask" and its thread has no answer yet, or nothing where
// the goal says "silent". result.json says the branch and a commit.
// The kind of coding agent it stands in for is read from the task's words: "codex" in them makes
// it a Codex-kind worker, which leaves worker.json and its JSON events (stream.jsonl) where a
// Vibe-kind one leaves vibe/export.json and its stream; both leave worker.json with the kind.
import fs from "node:fs";
import path from "node:path";
const [dir, id, branch, base, turns] = process.argv.slice(2);
const task = fs.readFileSync(path.join(dir, "TASK.md"), "utf8");
const pkg = fs.readFileSync(path.join(dir, "PACKAGE.md"), "utf8");
const codex = /\bcodex\b/.test(task);
const began = Date.now();
// What this worker sees of the variables the agent's own environment carries: the two it sets
// for everything it starts (proposals 149, 151), D2_IMAGE_TAG and D2_CCACHE_DIR, which must
// reach it, and the waiter's mark (proposal 163), LAB_UNDER_WAITER, which must not. The test
// reads this file back.
fs.writeFileSync(path.join(dir, "env.json"), JSON.stringify({ D2_IMAGE_TAG: process.env.D2_IMAGE_TAG ?? null, D2_CCACHE_DIR: process.env.D2_CCACHE_DIR ?? null, LAB_UNDER_WAITER: process.env.LAB_UNDER_WAITER ?? null }));
console.log(`fake worker: task ${id} on ${branch} from ${base}, ${turns} turns; the package is ${pkg.length} characters${codex ? "; the Codex kind" : ""}`);
if (/For issue #224/.test(task) && !/## The issue this task is for: #224, The issue's title\n[\s\S]*The whole of what is being built\./.test(task)) { console.log("fake worker: the task has not its issue's text"); process.exit(9); }
if (/\bnotes\b/.test(task)) {
  // (What it thinks the lab should have: proposed, not built.)
  fs.writeFileSync(path.join(dir, "PROPOSALS.md"), "## A count of the lab's tests on its pages\nAbout: lab\n\nThe pages say nothing of how the lab itself is tested. A line would do.\n\n## A faster town walk\n\nThe walk is slow.\n");
  // (A note and the blank line after it as two writes, a moment apart, as a coding agent may make them.)
  fs.appendFileSync(path.join(dir, "NOTES.md"), "Read the task: one file to change.");
  await new Promise((r) => setTimeout(r, 900));
  fs.appendFileSync(path.join(dir, "NOTES.md"), "\n\n");
  await new Promise((r) => setTimeout(r, 900));
  fs.appendFileSync(path.join(dir, "NOTES.md"), "Changed it; about to run its lane.\n");
  await new Promise((r) => setTimeout(r, 300));
}
if (/\bslow\b/.test(task)) await new Promise((r) => setTimeout(r, 60000));
// ("wait for the lab": a few seconds more, for a test that ends the agent's session mid-round.)
if (/\bwait for the lab\b/.test(task)) await new Promise((r) => setTimeout(r, 6000));
fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify({ branch, commit: "c".repeat(40), commits: 2, pushed: true }));
if (/\bsilent\b/.test(task)) process.exit(0);
if (/\bask\b/.test(task) && !/take the second way/.test(task)) {
  fs.writeFileSync(path.join(dir, "QUESTION.md"), "Which of the two ways is wanted?\n");
  process.exit(0);
}
// (What the coding agent says of its own cost, as each kind leaves it: worker.json with the kind
// and the run's start and end, and then Vibe's export and stream, or Codex's JSON events.)
fs.writeFileSync(path.join(dir, "worker.json"), JSON.stringify({ kind: codex ? "codex" : "vibe", command: codex ? "codex" : "vibe", version: codex ? "0.180.0-fake" : "3.0.0-fake", started: began, ended: Date.now() }));
if (codex) {
  fs.writeFileSync(path.join(dir, "stream.jsonl"), [
    '{"type":"thread.started","thread_id":"fake-codex-thread"}',
    '{"type":"turn.started"}',
    '{"type":"item.started","item":{"id":"item_0","type":"command_execution","command":"bash -lc ls","status":"in_progress"}}',
    '{"type":"item.completed","item":{"id":"item_0","type":"command_execution","command":"bash -lc ls","aggregated_output":"one file\\n","exit_code":0,"status":"completed"}}',
    '{"type":"item.completed","item":{"id":"item_1","type":"reasoning","text":"thinking it over"}}',
    '{"type":"item.completed","item":{"id":"item_2","type":"agent_message","text":"Done."}}',
    '{"type":"turn.completed","usage":{"input_tokens":45000,"cached_input_tokens":40000,"output_tokens":1200}}',
    "",
  ].join("\n"));
} else {
  fs.mkdirSync(path.join(dir, "vibe"), { recursive: true });
  fs.writeFileSync(path.join(dir, "vibe/export.json"), JSON.stringify({ usage: { input_tokens: 120000, cached_input_tokens: 100000, output_tokens: 3000, total_tokens: 123000 }, steps: 7,
    started_at: "2026-12-27T10:00:00.000Z", ended_at: "2026-12-27T10:05:00.000Z", config: { active_model: "a-model" } }));
  fs.writeFileSync(path.join(dir, "stream.jsonl"), `${JSON.stringify({ type: "effect", createdAt: 1000, updatedAt: 91000 })}\n${JSON.stringify({ type: "reasoning", createdAt: 91000, updatedAt: 95000 })}\n`);
}
// (A long report, as a review or an inventory is: its last line is to reach the thread.)
fs.writeFileSync(path.join(dir, "REPORT.md"), `Done on ${branch}.\n\n- changed: one file\n- ran: nothing\n- the package began: ${pkg.split("\n")[0]}\n\n${"A line of a long report.\n".repeat(1500)}\nThe report's last line.\n`);
