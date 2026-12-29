// The kinds of coding agent a machine works a task with (#224): Mistral Vibe ("vibe") and
// OpenAI Codex ("codex"). This module is the one place that knows a kind: how it is found and
// its version read, how it is started headless on a task (the run script it writes for
// scripts/work.sh), how its limits are kept, how a round's cost is read from what it leaves in
// the round's folder, and how it is stopped. scripts/work.sh asks it for its kind's parts
// (node tools/lab/src/kinds.ts …), src/agent/spec.ts reports the kind with the machine's spec,
// src/dash/work.ts reads a round's cost through it, and scripts/watch.mjs makes both kinds'
// streams readable.
//
// Codex's flags below were read from `codex --help` and `codex exec --help` of codex-cli
// 0.180.0 (npm @openai/codex@0.180.0) and from its documentation
// (https://developers.openai.com/codex/noninteractive), on 2026-12-29. Each was checked to
// parse and load up to the sign-in check; no real run was made (Codex needs an account, which
// this machine does not have). Where a flag is missing in that version it says so below.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type Kind = "vibe" | "codex";

/** The kind a command name belongs to, by its own name (a path's last part). None: not a known kind. */
export function kindOf(command: string): Kind | null {
  const base = command.replace(/\\/g, "/").split("/").pop() ?? "";
  return base === "vibe" ? "vibe" : base === "codex" ? "codex" : null;
}

/** Whether the command is on the machine's PATH (and a safe name to ask for). */
export function found(command: string): boolean {
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(command)) return false;
  try {
    execFileSync("sh", ["-c", `command -v ${command}`], { timeout: 4000, stdio: ["ignore", "pipe", "ignore"] });
    return true;
  } catch {
    return false;
  }
}

/** What the command says its version is: the first line of `<command> --version`. */
export function versionOf(command: string): string | null {
  try {
    const out = execFileSync(command, ["--version"], { timeout: 4000, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim();
    return (out.split("\n")[0] ?? "").slice(0, 80) || null;
  } catch {
    return null;
  }
}

// ---- the run script a kind is started with ----
// scripts/work.sh writes the task's folder and clone, then asks for the run script here. The
// script streams what the coding agent says into the folder (stream.jsonl, kept whole, and
// session.log, made readable by watch.mjs) and leaves its exit status in status. Both kinds run
// in the tmux session work.sh makes (lab-task-<n>), so a cancel ends the session and the script
// must end the coding agent with it, with nothing of it left running.

const q = (s: string) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export interface RunSh {
  kind: Kind;
  dir: string;      // the task's round folder
  clone: string;    // the task's clone, the coding agent's working folder
  prompt: string;   // the prompt file (PACKAGE.md's and TASK.md's words)
  turns: number;    // the most turns the task gives
  seconds: number;  // the most seconds the round takes
  root: string;     // this checkout, where tools/lab/scripts/watch.mjs is
  worker: string;   // the command (LAB_WORKER)
}

/** The run script for a kind, as scripts/work.sh had it written before kinds were known. */
export function runScript(o: RunSh): string {
  const watch = q(path.join(o.root, "tools/lab/scripts/watch.mjs"));
  if (o.kind === "vibe") {
    // Vibe's headless mode: the prompt from its file, in the clone, with the task's turns and
    // the time limit as flags (--max-turns, --time-limit), its tool calls approved as
    // LAB_WORKER_APPROVAL says (auto-approve: nobody is there to ask), its stream kept in
    // stream.jsonl and its export in vibe/export.json for the round's cost.
    return `#!/bin/bash
${q(o.worker)} --prompt-file ${q(o.prompt)} --workdir ${q(o.clone)} --max-turns ${o.turns} --time-limit ${o.seconds} \\
  --approval-policy "\${LAB_WORKER_APPROVAL:-auto-approve}" --output streaming --output-dir ${q(path.join(o.dir, "vibe"))} \${LAB_WORKER_ARGS:-} 2>&1 \\
  | tee ${q(path.join(o.dir, "stream.jsonl"))} | node ${watch} 2>&1 | tee -a ${q(path.join(o.dir, "session.log"))}
echo "\${PIPESTATUS[0]}" > ${q(path.join(o.dir, "status"))}
`;
  }
  // Codex's non-interactive mode, `codex exec` (codex-cli 0.180.0; src/kinds.ts's header says
  // where each flag was read from). The prompt comes on stdin (exec takes no prompt file), its
  // working root is the clone (-C), and its events come as JSON lines (--json): thread.started,
  // item.started/item.completed (a command, a message, a reasoning), turn.completed with the
  // turn's usage tokens. Nobody is there to approve, so commands run with full access
  // (-s danger-full-access: scripts/docker.sh needs Docker and the network) and approvals are
  // never asked (-c approval_policy=never; exec has no dedicated approval flag in 0.180.0 —
  // -a/--ask-for-approval is refused by it). LAB_WORKER_ARGS adds to its arguments (--model …);
  // the model is otherwise the machine's own configuration's.
  //
  // Codex has no time-limit flag and no turn limit: the watchdog below ends the run when its
  // seconds are gone (the task's minutes), and the round's steps are counted from its events
  // when its cost is read. The traps end the whole process group with the session (a cancel,
  // the time limit), so nothing of it is left running.
  return `#!/bin/bash
# The Codex kind (#224), written by tools/lab/src/kinds.ts; flags as codex-cli 0.180.0 has them.
set -m
( ${q(o.worker)} exec --json -C ${q(o.clone)} -s danger-full-access -c approval_policy=never \${LAB_WORKER_ARGS:-} < ${q(o.prompt)} 2>&1
  echo "$?" > ${q(path.join(o.dir, "status.codex"))} ) \\
  | tee ${q(path.join(o.dir, "stream.jsonl"))} | node ${watch} 2>&1 | tee -a ${q(path.join(o.dir, "session.log"))} &
job=$!
pgid="$(ps -o pgid= -p "$job" | tr -d ' ')"
( sleep ${o.seconds}
  echo "kinds: the time limit (${o.seconds} s) is reached: the run is ended" >> ${q(path.join(o.dir, "session.log"))}
  kill -TERM -- -"$pgid" 2>/dev/null
  sleep 10
  kill -KILL -- -"$pgid" 2>/dev/null ) &
watchdog=$!
trap 'kill -TERM -- -"$pgid" 2>/dev/null; kill -TERM -- -"$watchdog" 2>/dev/null; exit 143' TERM INT HUP
wait "$job"
code=$?
kill -TERM -- -"$watchdog" 2>/dev/null
wait "$watchdog" 2>/dev/null
trap - TERM INT HUP
[ -f ${q(path.join(o.dir, "status.codex"))} ] && code="$(cat ${q(path.join(o.dir, "status.codex"))})"
echo "$code" > ${q(path.join(o.dir, "status"))}
`;
}

// ---- what a round left, and what it cost ----
// work.sh marks the round's folder with worker.json before the run (begin) and stamps its end
// (end): the kind, the command and its version, and the run's start and end in ms. A round
// whose folder has no worker.json is Vibe's (every round before kinds were known was), read as
// it always was: vibe/export.json and its stream.

export interface RoundMark {
  kind?: unknown; command?: unknown; version?: unknown; started?: unknown; ended?: unknown;
}

export interface RoundCost {
  kind: Kind;
  /** The command and its version, as the round's folder says ("codex codex-cli 0.180.0"). */
  worker: string | null;
  input: number; cached: number; output: number;
  /** Actions the agent completed (Vibe: its export's steps; Codex: its completed items but messages and reasoning). */
  steps: number | null;
  wall_s: number; tools_s: number;
  model: string | null;
}

export function readMark(dir: string): RoundMark | null {
  try { return JSON.parse(fs.readFileSync(path.join(dir, "worker.json"), "utf8")) as RoundMark; } catch { return null; }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);

/** What a round cost its coding agent, read from what it left in its folder; none where it left none. */
export function readCost(dir: string): RoundCost | null {
  const mark = readMark(dir);
  const kind: Kind = mark?.kind === "codex" ? "codex" : "vibe";
  const worker = typeof mark?.command === "string" && mark.command
    ? `${mark.command}${typeof mark.version === "string" && mark.version ? ` ${mark.version}` : ""}`.slice(0, 120)
    : null;
  return kind === "codex" ? codexCost(dir, mark, worker) : vibeCost(dir, worker);
}

// Vibe's cost, as it has always been read: its export (tokens, steps, its start and end, its
// model) and its stream (the time its commands took, each effect's start to end).
function vibeCost(dir: string, worker: string | null): RoundCost | null {
  let e: Record<string, unknown>;
  try { e = JSON.parse(fs.readFileSync(path.join(dir, "vibe/export.json"), "utf8")); } catch { return null; }
  const u = (e.usage ?? {}) as Record<string, unknown>;
  const at = (v: unknown) => (typeof v === "string" ? Date.parse(v) : NaN);
  const wall = at(e.ended_at) - at(e.started_at);
  let tools = 0;
  try {
    for (const line of fs.readFileSync(path.join(dir, "stream.jsonl"), "utf8").split("\n")) {
      if (!line.includes('"type":"effect"')) continue;
      try { const m = JSON.parse(line) as { createdAt?: number; updatedAt?: number }; if (m.createdAt && m.updatedAt && m.updatedAt > m.createdAt) tools += m.updatedAt - m.createdAt; } catch { /* a line cut short */ }
    }
  } catch { /* no stream kept */ }
  const model = ((e.config ?? {}) as Record<string, unknown>).active_model;
  const w = Number.isFinite(wall) && wall > 0 ? Math.round(wall / 1000) : 0;
  return { kind: "vibe", worker, input: num(u.input_tokens), cached: num(u.cached_input_tokens), output: num(u.output_tokens),
    steps: typeof e.steps === "number" ? e.steps : null, wall_s: w, tools_s: Math.min(w || Infinity, Math.round(tools / 1000)),
    model: typeof model === "string" && model ? model.slice(0, 60) : null };
}

// Codex's cost, read from its JSON events (--json, kept in stream.jsonl): the tokens of each
// turn.completed's usage, and its steps as the items it completed (a command, a file change, a
// tool call — not its messages or reasoning). Its events carry no timestamps, so the round's
// whole time is worker.json's start to end, and its commands' time is summed only where an
// event reports a duration (duration_ms); otherwise it is 0 and the whole time shows as the
// agent's own.
function codexCost(dir: string, mark: RoundMark | null, worker: string | null): RoundCost | null {
  let input = 0, cached = 0, output = 0, steps = 0, tools = 0, seen = false;
  try {
    for (const line of fs.readFileSync(path.join(dir, "stream.jsonl"), "utf8").split("\n")) {
      const t = line.trim();
      if (!t.startsWith("{")) continue;
      let m: Record<string, unknown>;
      try { m = JSON.parse(t) as Record<string, unknown>; } catch { continue; }
      const type = m.type;
      if (type === "turn.completed" && m.usage && typeof m.usage === "object") {
        seen = true;
        const u = m.usage as Record<string, unknown>;
        input += num(u.input_tokens); cached += num(u.cached_input_tokens); output += num(u.output_tokens);
      } else if (type === "item.completed" && m.item && typeof m.item === "object") {
        seen = true;
        const item = m.item as Record<string, unknown>;
        if (item.type !== "agent_message" && item.type !== "reasoning") steps++;
        if (item.type === "command_execution") tools += num(item.duration_ms);
      } else if (type === "thread.started" || type === "turn.started" || type === "turn.failed" || type === "error" || type === "item.started") {
        seen = true;
      }
    }
  } catch { return null; }
  if (!seen) return null;
  const at = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
  const wall = at(mark?.ended) - at(mark?.started);
  const w = Number.isFinite(wall) && wall > 0 ? Math.round(wall / 1000) : 0;
  return { kind: "codex", worker, input, cached, output, steps, wall_s: w,
    tools_s: Math.min(w || Infinity, Math.round(tools / 1000)), model: null };
}

// ---- the parts scripts/work.sh asks for ----
//   node tools/lab/src/kinds.ts kind <command>                 the command's kind (none: exit 1)
//   node tools/lab/src/kinds.ts version <command>             its version's first line (none: exit 1)
//   node tools/lab/src/kinds.ts run-sh <kind> <dir> <clone> <prompt> <turns> <seconds> <root> <worker>
//                                                                write <dir>/run.sh for the kind
//   node tools/lab/src/kinds.ts begin <dir> <kind> <command>   mark the round's folder (worker.json)
//   node tools/lab/src/kinds.ts end <dir>                      stamp the round's end
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [cmd, ...rest] = process.argv.slice(2);
  const fail = (why: string): never => { console.error(`kinds.ts: ${why}`); process.exit(2); };
  if (cmd === "kind") {
    const k = kindOf(rest[0] ?? "");
    if (!k) process.exit(1);
    console.log(k);
  } else if (cmd === "version") {
    const v = versionOf(rest[0] ?? "");
    if (!v) process.exit(1);
    console.log(v);
  } else if (cmd === "run-sh") {
    const [kind, dir, clone, prompt, turns, seconds, root, worker] = rest;
    if (kind !== "vibe" && kind !== "codex") fail("run-sh: kind vibe or codex");
    if (!dir || !clone || !prompt || !root || !worker) fail("run-sh: <kind> <dir> <clone> <prompt> <turns> <seconds> <root> <worker>");
    const t = Number(turns), s = Number(seconds);
    if (!Number.isInteger(t) || t < 1 || t > 300) fail("run-sh: turns 1 to 300");
    if (!Number.isInteger(s) || s < 1) fail("run-sh: seconds, a whole number");
    fs.writeFileSync(path.join(dir, "run.sh"), runScript({ kind, dir, clone, prompt, turns: t, seconds: s, root, worker }), { mode: 0o755 });
  } else if (cmd === "begin") {
    const [dir, kind, worker] = rest;
    if (!dir || (kind !== "vibe" && kind !== "codex") || !worker) fail("begin: <dir> <kind> <command>");
    const mark = { kind, command: worker, version: versionOf(worker), started: Date.now() };
    fs.writeFileSync(path.join(dir, "worker.json"), JSON.stringify(mark) + "\n");
  } else if (cmd === "end") {
    const dir = rest[0];
    if (!dir) fail("end: <dir>");
    const mark = readMark(dir);
    if (mark) fs.writeFileSync(path.join(dir, "worker.json"), JSON.stringify({ ...mark, ended: Date.now() }) + "\n");
  } else {
    fail("kind <command> | version <command> | run-sh <kind> <dir> <clone> <prompt> <turns> <seconds> <root> <worker> | begin <dir> <kind> <command> | end <dir>");
  }
}
