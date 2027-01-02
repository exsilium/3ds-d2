// A stand-in for scripts/view.sh in test/agent.ts: fake-view.mjs <view-dir> <proposal> <turns> <minutes>
// It reads the asking (PROMPT.md) and leaves what a coding agent would: ANSWER.md (a few lines,
// its first word the stance — "against-me" or "unsure-me" in the asking changes it), and the
// round's cost as a Vibe-kind round leaves it (worker.json, vibe/export.json, stream.jsonl).
import fs from "node:fs";
import path from "node:path";
const [dir, id, turns, minutes] = process.argv.slice(2);
const prompt = fs.readFileSync(path.join(dir, "PROMPT.md"), "utf8");
const began = Date.now();
// What this worker sees of the variables the agent's own environment carries: the two it sets
// for everything it starts (proposals 149, 151), D2_IMAGE_TAG and D2_CCACHE_DIR, which must
// reach it, and the waiter's mark (proposal 163), LAB_UNDER_WAITER, which must not.
fs.writeFileSync(path.join(dir, "env.json"), JSON.stringify({ D2_IMAGE_TAG: process.env.D2_IMAGE_TAG ?? null, D2_CCACHE_DIR: process.env.D2_CCACHE_DIR ?? null, LAB_UNDER_WAITER: process.env.LAB_UNDER_WAITER ?? null }));
console.log(`fake view: proposal ${id}, ${turns} turns, ${minutes} minutes; the asking is ${prompt.length} characters`);
const stance = /against-me/.test(prompt) ? "against" : /unsure-me/.test(prompt) ? "unsure" : "for";
fs.writeFileSync(path.join(dir, "ANSWER.md"), `${stance}\n\nThe proposal is sound as far as it goes.\n\nI would change nothing but the wording.\n`);
fs.writeFileSync(path.join(dir, "worker.json"), JSON.stringify({ kind: "vibe", command: "vibe", version: "3.0.0-fake", started: began, ended: Date.now() }));
fs.mkdirSync(path.join(dir, "vibe"), { recursive: true });
fs.writeFileSync(path.join(dir, "vibe/export.json"), JSON.stringify({ usage: { input_tokens: 8000, cached_input_tokens: 6000, output_tokens: 900, total_tokens: 8900 }, steps: 2,
  started_at: new Date(began).toISOString(), ended_at: new Date().toISOString(), config: { active_model: "a-model" } }));
fs.writeFileSync(path.join(dir, "stream.jsonl"), `${JSON.stringify({ type: "effect", createdAt: began, updatedAt: began + 5000 })}\n`);
