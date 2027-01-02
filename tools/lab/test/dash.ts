// The dashboard, end to end: a log parsed, ingested into a database of its own, and served; and
// experiments queued, run by a stand-in for the game's session (test/fake-session.mjs), ingested,
// with the pictures that run leaves served while it goes and after.
//   node test/dash.ts
// The real logs under build/ are used where they are there (they are not in the repository); a
// small log written here is used always, so the test says something on any machine.
import fs from "node:fs";
import os from "node:os";
import http from "node:http";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { stripTypeScriptTypes } from "node:module";
import { REPO_ROOT, SCHEMA_VERSION, getEvents, getSession, getWindows, openDb } from "../src/dash/db.ts";
import { ingestFile, ingestPath } from "../src/dash/ingest.ts";
import { parseLog, splitBuildId } from "../src/dash/parse.ts";
import { METRICS, PLAY_NOISE_PCT, judge, played, stats, summarize } from "../src/dash/metrics.ts";
import { startServer } from "../src/dash/server.ts";
import { roundUsage } from "../src/dash/work.ts";
import { recovery } from "../src/dash/recover.ts";
import { kindOf, runScript } from "../src/kinds.ts";

let failed = 0, passed = 0;
function check(what: string, ok: boolean, got?: unknown): void {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${what}${got === undefined ? "" : `: got ${JSON.stringify(got)}`}`); }
}
function eq(what: string, got: unknown, want: unknown): void {
  check(`${what} is ${JSON.stringify(want)}`, JSON.stringify(got) === JSON.stringify(want), got);
}

// ---- better and worse: a comparison's own rule, and a commit's run against the one before (#210) ----
{
  const frames = METRICS.find((m) => m.key === "frames")!;
  eq("under one in a hundred is the same figure", judge(frames, 200, 201).verdict, "same");
  eq("past it, more frames are better", judge(frames, 200, 210).verdict, "better");
  eq("a commit's run 8% under the one before: what two runs of one commit differ by", judge(frames, 226, 208, PLAY_NOISE_PCT).verdict, "same");
  eq("12% under: worse", judge(frames, 226, 199, PLAY_NOISE_PCT).verdict, "worse");
  eq("12% over: better", judge(frames, 200, 224, PLAY_NOISE_PCT).verdict, "better");
  check("the difference is given either way", Math.abs((judge(frames, 226, 208, PLAY_NOISE_PCT).pct ?? 0) + 7.96) < 0.01);
}

// ---- the lanes a followed commit is given, by what it changed (proposal 88): each row of the
// one table in src/lanes.ts, a mixed commit, and what cannot be said ----
{
  const { lanesForFiles, LANE_RULES, usualLanes } = await import("../src/lanes.ts");
  const usual = usualLanes();
  eq("the table's rows", LANE_RULES.length, 4);
  eq("a commit of the red build's files and its documents alone: patch-offsets, ctr-judge-test, the red lane and cia, with the why",
    lanesForFiles(["src/red/red_automap.cpp", "tools/redivivus/patches/001-x.patch", "docs/red-parity.md", "docs/redivivus.md"]),
    { lanes: ["patch-offsets", "ctr-judge-test", "cia", "red"], note: "patch-offsets, ctr-judge-test, red and cia: only the red build's files changed" });
  eq("a commit of the lab's own files and the documents alone: the paths check",
    lanesForFiles(["tools/lab/web/pages/agents.ts", "docs/bot-lab.md", "README.md", "LICENSE"]),
    { lanes: ["paths"], note: "paths only: the lab's own files or the documents changed; no build lane tests them, but a machine path must not be committed in one" });
  eq("a commit of the port's own files: the usual lanes", lanesForFiles(["src/game/d2_native.cpp", "src/runtime/x.cpp", "src/app/y.cpp", "src/plugy/z.cpp"]), { lanes: usual, note: null });
  eq("a commit of tests, scripts or a workflow: the usual lanes", lanesForFiles(["tests/x.ts", "scripts/docker.sh", ".github/workflows/ci.yml"]), { lanes: usual, note: null });
  eq("a mixed commit, the red build's files and the port's: everything", lanesForFiles(["src/red/x.cpp", "src/game/y.cpp"]), { lanes: usual, note: null });
  eq("files the table does not name: the usual lanes, as before", lanesForFiles(["Makefile", "third_party/kolbot"]), { lanes: usual, note: null });
  eq("what changed cannot be said: no choice (the usual lanes)", lanesForFiles(null), null);
  eq("no files changed: no choice", lanesForFiles([]), null);
}

// ---- the rule that chooses what becomes of a task whose machine started again in the middle of
// a round (task 85): every row of it by table, in the one function that chooses (src/dash/recover.ts) ----
{
  const sound = (over: Record<string, unknown> = {}) => ({
    worker: "gone", report: false, notes: false,
    clone: { scanned: true, branch: "task/x", detached: false, commit: "abcdef123456", statusOk: true, lockStale: false, lockHeld: false,
      fsckOk: true, fetched: true, remoteTip: "abcdef123456", behind: 0, unpushed: 0, dirty: 0, files: [], ...over },
  });
  const wanted = (over: Record<string, unknown> = {}) => ({ status: "working", branch: "task/x", base: "development", recoveries: 0, merged: false, ...over });
  const rows: [string, unknown, unknown, string, RegExp?][] = [
    ["a sound clone at exactly the remote tip, nothing uncommitted: continue, with nothing to keep", sound(), wanted(), "continue", /nothing in it that is not at the remote/],
    ["a sound clone ahead of its remote, with work not pushed: continue", sound({ unpushed: 2, dirty: 2, files: ["a.txt", "b.txt"] }), wanted(), "continue", /2 commits not pushed, 2 uncommitted changes/],
    ["a quiet task with a sound clone: continue (quiet is still wanted)", sound(), wanted({ status: "quiet" }), "continue"],
    ["an interrupted task with a sound clone and no recovery yet: continue", sound(), wanted({ status: "interrupted" }), "continue"],
    ["the clone behind its remote: start again", sound({ behind: 3, remoteTip: "ffffff000000" }), wanted(), "start-again", /3 commits behind its remote/],
    ["the clone on another branch: start again", sound({ branch: "task/other" }), wanted(), "start-again", /not the task's task\/x/],
    ["a detached head: start again", sound({ detached: true, branch: "" }), wanted(), "start-again", /detached/],
    ["no clone there: start again", { worker: "none", clone: null, report: false, notes: false }, wanted(), "start-again", /not there/],
    ["nothing left on the machine at all: start again", null, wanted(), "start-again", /not there/],
    ["git does not answer in the clone: start again", sound({ statusOk: false }), wanted(), "start-again", /git does not answer/],
    ["fsck does not pass: start again", sound({ fsckOk: false }), wanted(), "start-again", /fsck does not pass/],
    ["a live process holds the index lock: start again", sound({ lockHeld: true }), wanted(), "start-again", /holds its index lock/],
    ["a stale index lock, removed at the scan and said: still continue", sound({ lockStale: true }), wanted(), "continue"],
    ["an older agent's scan, saying nothing of soundness: waits — not judged, not guessed", sound({ scanned: false }), wanted(), "waits", /says nothing of the clone's soundness/],
    ["the remote not reached at the scan (behind not known), otherwise sound: continue, taken as it is", sound({ fetched: false, behind: null, remoteTip: null }), wanted(), "continue", /not reached at the scan/],
    ["the branch already merged into its base at the remote: let go", sound(), wanted({ merged: true }), "let-go", /already merged into development/],
    ["merged wins over the once-only limit: let go, not waits", sound(), wanted({ merged: true, recoveries: 1 }), "let-go"],
    ["cancelled at the lab while the machine was away: let go", sound(), wanted({ status: "cancelled" }), "let-go", /cancelled at the lab/],
    ["done at the lab while the machine was away: let go", sound(), wanted({ status: "done" }), "let-go", /done at the lab/],
    ["the lab's task deleted: let go", sound(), null, "let-go", /no such task/],
    ["the base branch moved on meanwhile changes nothing: the same outcome on another base", sound(), wanted({ base: "feature/moved-on" }), "continue"],
    ["merged is judged against the task's own base: let go, naming it", sound(), wanted({ base: "feature/moved-on", merged: true }), "let-go", /merged into feature\/moved-on/],
    ["recovered by itself once, no round ended since (the second interruption): waits for the chief", sound(), wanted({ recoveries: 1 }), "waits", /once already and no round has ended since/],
    ["a worker still alive: waits — the agent takes the round up itself, no recovery", { ...sound(), worker: "alive" }, wanted(), "waits", /still alive/],
    ["offered: no round was running, nothing done", sound(), wanted({ status: "offered" }), "leave"],
    ["waiting for a decision: nothing done", sound(), wanted({ status: "waiting" }), "leave"],
    ["failed: nothing done", sound(), wanted({ status: "failed" }), "leave"],
  ];
  for (const [what, scan, task, outcome, reason] of rows) {
    const got = recovery(scan as never, task as never);
    check(`the rule: ${what} — ${outcome}${reason ? ` (${reason})` : ""}`, got.outcome === outcome && (!reason || reason.test(got.reason)), got);
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-dash-"));
const dbFile = path.join(tmp, "lab.db");

// ---- a log written here: every kind of line the parser reads, and some it must pass over ----
const block = (t: number, frames: number, slow: number) => [
  `[rt] t=${t}s peeks=1 files=3 read=10KiB frames=${t * 25} heap=800/900KiB va=4000/5000KiB free=${20000 - t}KiB jit=0 host=9000KiB jitused=0KiB`,
  `[rt] a line of a kind nobody has written yet: 12 of 34`,
  `[rt] prof hitch: frames ${frames}, <=50ms ${frames - slow - 1}, <=100ms ${slow}, <=250ms 1, >250ms 0, longest 120 ms, sprites in 4 out 2, wait 10 ms, ready 20 ms, host 30 ms, heartbeat 5 ms, skipped 1, famine 0`,
  `[rt] screen: 50 Hz, refresh 50.01 Hz measured; frames on it for 1 refresh 2, 2 234, 3 10, 4+ 0; held back a refresh 13; ready in a refresh's last 2 ms 15 (held 13); drawn 247 frames in 19.81 ms each, 247 of them 800 wide`,
  `[rt] frame reads: 14 reads of 13 files, 332 KiB, waited 34 ms; tiles 3 (20 KiB, 33 ms)`,
  `[rt] sound loads: 9 for a play, median 519 ms, 9 in 10 within 918 ms, longest 918 ms, 7 over 250 ms, 1 over 1 s; 2 ahead of a play, median 163 ms, longest 163 ms; 0 waited for, 0 loading; 0 freed before they came in, 0 kept from it; the sounds held 5110 of 5120 KiB at most`,
  `[rt] sprite frames 44626/47552 KiB in 442 blocks, 1072 units asking 41101 KiB, blocks taken 458 given 16, over 256 KiB 12, to the pool 3`,
  `[rt] sprite cache 44851/44992 KiB, 1251 sprites, in 4, out 2, decoded 3 in 150 ms`,
  `[rt] system: free KiB app 428 sys 26296 base 11576 linear 6750 heap 3594, heap room 2524 low 2500, heap refused 0 (first 0 B), threads 10`,
  `[rt] floor queue: 70000 frames, 4294999 tiles queued (1579270 drawn by the worker, 2265 over another), 0 at once, 70000 flushes, 0 by another native (at once: 0 interpolated light, 0 light past the copy); waited for the worker 0.19 ms a frame; drawn again 0, differed 0`,
  `[rt] prof files: 363 reads (108 async), 346 hits, 163 fills, 0 direct, 363 seeks; disk 110 reads 2608 KiB in 696 ms; cache 3088 KiB; waited 1244 ms in 108 reads (frame thread 7 ms), stalled 0 ms; stdio 0 reads 0 ms`,
  `[rt] prof frame thread 1: run 9641 ready 239 host 61 sleep 0 critsec 3 event 53 fileio 2 multi 0 thread 0 other 0 ms`,
];
const made = [
  "3ds-d2: Diablo II on the 3DS",
  "session: start 1797000000 build 3fba7444c48b-aot495cd2 version 0.6.0-dev",
  "environment: console, Luma3DS 13.5.0",
  "heap 97280 KiB at 08000000, linear 61184 KiB, app memory 182272 KiB",
  "arena: ctr-game-n3, 64512 KiB at 08400000",
  "memory beyond the arena: 49152 KiB of linear memory (10982 KiB left)",
  "frame drawing: core 2",
  "[rt] cpu: CpuAot, a build with no Box86",
  "[rt] sprite cache: 38848 KiB, with 49088 KiB beyond the arena for its frames",
  "[rt] sound memory: 10240 KiB, with the sprites' frames beyond the arena",
  "[rt] native FloorIsoFlat at 004f69b0 (bound, the image unchanged)",
  ...block(10, 250, 3),
  "[rt] autoplay: ingame reached",
  "[lab] the run's first mark",
  ...block(20, 240, 5),
  "[rt] sprite cache limit 44992 KiB (pool free 14093 KiB, spare taken, working set 41101 KiB)",
  "home: seen +0 ms, panel +38, hook +39, render wait 0, storage 26, restore after 7.0 s, reopen 578 ms",
  ...block(40, 200, 9),
  "[rt] heap rescue: 512 KiB wanted; the cache let go of 12 of its 1200 sprites (3 used in the last second, 1 in use or refused)",
  "[rt] sprite frames: 131072 bytes to the pool system",
  "[rt] t=50s peeks=1 frames=1300 heap=800/900KiB va=4000/5000KiB free=19000KiB host=9000KiB",
  "[rt] game: fatal exit(-1), called from 004097be",
  "session: closed",
  "",
].join("\n");
const madeDir = path.join(tmp, "madeup");
fs.mkdirSync(madeDir);
const madeLog = path.join(madeDir, "game.log");
fs.writeFileSync(madeLog, made);
fs.writeFileSync(path.join(madeDir, "events.jsonl"),
  '{"t": 15000, "kind": "bot", "text": "town reached", "area": 1}\nnot json\n{"t": 31000, "kind": "kill", "text": "Fallen"}\n');

{
  const p = parseLog(made);
  eq("made log: build", p.build_id, "3fba7444c48b-aot495cd2");
  eq("made log: source", p.source, "console");
  eq("made log: ids", [p.source_id, p.aot_id, p.version, p.cpu], ["3fba7444c48b", "495cd2", "0.6.0-dev", "CpuAot"]);
  eq("x86 build id", splitBuildId("3fba7444c48b"), { source_id: "3fba7444c48b", aot_id: null });
  eq("made log: memory", [p.heap_kib, p.linear_kib, p.app_memory_kib, p.beyond_arena_kib, p.sprite_cache_kib, p.sound_memory_kib], [97280, 61184, 182272, 49152, 38848, 10240]);
  eq("made log: the arena's address", p.arena_address, "08400000");
  eq("made log: blocks", p.windows.length, 4);
  eq("made log: windows with frames", played(p.windows).length, 3);
  const w = p.windows[1];
  eq("made log: a window", [w.t, w.frames, w.f100, w.longest_ms, w.hitch_in, w.sprites_in, w.decode_ms, w.snd_over250, w.snd_held_kib, w.sys_linear, w.heap_room, w.frames_to_pool, w.file_wait_ft_ms, w.frame_read_wait_ms, w.floor_wait_ms, w.drawn_ms, w.pool_free, w.ft_fileio],
    [20, 240, 5, 120, 4, 4, 150, 7, 5110, 6750, 2524, 3, 7, 34, 0.19, 19.81, 19980, 2]);
  eq("made log: rescue in its window", p.windows[2].rescue_kib, 12);
  eq("made log: event kinds", p.events.map((e) => `${e.t} ${e.kind}`),
    ["10 autoplay", "10 lab", "20 cache-limit", "20 home", "40 heap-rescue", "40 pool-return", "50 fatal", "50 session"]);
  eq("made log: home's data", p.events[3].data, { away_s: 7, reopen_ms: 578 });
  eq("made log: outcome", p.outcome, "fatal exit");
  eq("made log: a setting", p.settings["frame drawing"], "core 2");
  check("made log: the natives are no setting", !Object.keys(p.settings).some((k) => k.startsWith("native")));
  eq("median of an even count", stats([1, 2, 3, 10]).median, 2.5);
  eq("a lane's err.txt", parseLog("[rt] cpu: CpuAot, x\n[rt] t=10s frames=1 free=5KiB\n", "err.txt").source, "lane");
}

// ---- the database ----
const db = openDb(dbFile);
eq("schema version", (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, SCHEMA_VERSION);

const first = ingestFile(db, madeLog, { label: "made up" });
eq("made log ingested", [first.status, first.summary?.windows, first.summary?.frames_median, first.events], ["new", 3, 240, 10]);
eq("the arena's address in the session row", getSession(db, first.id!)?.arena_address, "08400000");
eq("the same file again", ingestFile(db, madeLog).status, "same");
eq("a bot's events beside the log", getEvents(db, first.id!).filter((e) => e.kind === "bot" || e.kind === "kill").map((e) => [e.t, e.text, e.data]),
  [[15, "town reached", { area: 1 }], [31, "Fallen", null]]);
// The log grows: the same path is the same session, and what a person wrote on it stays.
db.prepare("UPDATE sessions SET notes = 'kept' WHERE id = ?").run(first.id);
fs.appendFileSync(madeLog, block(60, 230, 2).join("\n") + "\n");
const grown = ingestFile(db, madeLog);
eq("the grown log replaces its session", [grown.status, grown.id, grown.summary?.windows, getSession(db, grown.id!)?.notes, getSession(db, grown.id!)?.label], ["again", first.id, 4, "kept", "made up"]);
eq("one session, not two", (db.prepare("SELECT count(*) AS n FROM sessions").get() as { n: number }).n, 1);

// ---- the real logs ----
const sample = (rel: string) => {
  const f = path.join(REPO_ROOT, rel);
  if (fs.existsSync(f)) return f;
  console.log(`skip: ${rel} is not here (the samples are not in the repository)`);
  return null;
};
const long = sample("build/sentry/5d202e8b/game.log");
const emu = sample("build/smooth/siege-on/game.log");
let longId = 0, emuId = 0;
if (long) {
  const r = ingestPath(db, path.dirname(long))[0];
  longId = r.id!;
  const s = getSession(db, longId)!;
  const w = getWindows(db, longId);
  eq("5d202e8b: label from its folder", s.label, "5d202e8b");
  eq("5d202e8b: source", s.source, "console");
  eq("5d202e8b: build", [s.build_id, s.source_id, s.aot_id, s.version], ["91e18394337d-aot495cd2", "91e18394337d", "495cd2", "0.6.0-dev"]);
  eq("5d202e8b: windows with a prof hitch line", played(w).length, 673);
  eq("5d202e8b: the same count in SQL", (db.prepare("SELECT count(*) AS n FROM windows WHERE session_id = ? AND frames IS NOT NULL").get(longId) as { n: number }).n, 673);
  eq("5d202e8b: median frames per window", summarize(w).frames_median, 249);
  eq("5d202e8b: memory", [s.heap_kib, s.linear_kib, s.app_memory_kib, s.beyond_arena_kib, s.sprite_cache_kib], [97280, 61184, 182272, 49152, 40960]);
  eq("5d202e8b: HOME suspends", getEvents(db, longId).filter((e) => e.kind === "home").length, 5);
  // (The last block is the one cut short by the game's end: it has no files' line.)
  check("5d202e8b: every whole window has the cache's, the system's and the files' lines", played(w).slice(0, -1).every((x) => x.cache_cap != null && x.sys_linear != null && x.file_wait_ft_ms != null));
  eq("5d202e8b: file facts", [s.file_size, s.file_hash.length], [fs.statSync(long).size, 64]);
}
if (emu) {
  emuId = ingestFile(db, emu).id!;
  const s = getSession(db, emuId)!;
  eq("siege-on: source", s.source, "azahar");
  eq("siege-on: windows", played(getWindows(db, emuId)).length, 24);
  check("siege-on: autoplay's steps are events", getEvents(db, emuId).some((e) => e.kind === "autoplay"));
}
const builds = db.prepare("SELECT build_id, sessions FROM builds ORDER BY build_id").all() as { build_id: string; sessions: number }[];
check("builds view has the made log's build", builds.some((b) => b.build_id === "3fba7444c48b-aot495cd2" && b.sessions === 1), builds);
db.close();

// ---- the browser's files: each must lose its types cleanly and be JavaScript after ----
const web = path.join(REPO_ROOT, "tools/lab/web");
const webFiles = (fs.readdirSync(web, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));
check("web/ has TypeScript", webFiles.length >= 5, webFiles);
check("web/pages/experiments.ts is among them", webFiles.some((f) => f.replace(/\\/g, "/") === "pages/experiments.ts"), webFiles);
check("web/shots.ts (the pictures' part) is among them", webFiles.includes("shots.ts"), webFiles);
for (const f of webFiles) {
  try {
    const js = path.join(tmp, f.replace(/[\\/]/g, "_").replace(/\.ts$/, ".mjs"));
    fs.writeFileSync(js, stripTypeScriptTypes(fs.readFileSync(path.join(web, f), "utf8"), { mode: "strip" }));
    const r = spawnSync(process.execPath, ["--check", js], { encoding: "utf8" });
    check(`web/${f} is JavaScript once stripped`, r.status === 0, r.stderr.slice(0, 400));
  } catch (e) {
    check(`web/${f} strips`, false, (e as Error).message);
  }
}

// The Agents page's word for an agent with nothing running (#224), and the host's block: the
// lab's own machine is not listed among the agents — it is the host, in a block of its own.
{
  const { idleWord, hostLines } = await import("../web/pages/agents.ts");
  eq("an agent beside the lab, idle and online, asks for work", idleWord({ online: true }), "idle: asks for work");
  eq("a machine not heard from says nothing of the kind", idleWord({ online: false }), "–");
  const lines = hostLines({ root: "/lab/checkout", branch: "development", head: "abcdef123456", started_on: "abcdef123456", stale: false, address: "127.0.0.1", port: 4780 });
  const text = lines.map(([k, v]) => `${k}: ${v}`).join("\n");
  check("the host's block says it is the host and takes no tasks", /the lab's host/.test(text) && /takes no tasks/.test(text), text);
  eq("the host's block gives the folder the lab runs from", lines[1], ["The folder the lab runs from", "/lab/checkout"]);
  check("the host's block gives its checkout's branch and commit", text.includes("development @ abcdef123456"), text);
  check("the host's block gives the address and port it serves", text.includes("127.0.0.1:4780"), text);
  check("the host's block says what it does for the lab: lanes (tests), Azahar runs and experiments, a console",
    /lanes \(tests\)/.test(text) && /Azahar runs and experiments/.test(text) && /console/.test(text), text);
  check("the host's block names no coding agent and no asking for work", !/coding agent|Vibe|Codex|asks for work/i.test(text), text);
  const nolab = hostLines({ root: "/lab/checkout", branch: null, head: null, started_on: null, stale: false, address: "0.0.0.0", port: 4780 });
  check("a host whose folder is no git checkout says so", nolab[2][1].includes("not known"), nolab[2]);
}

// The Tasks page's form offers the agents with a coding agent, and not the lab's host (#224).
{
  const { taskWorkers } = await import("../web/lib.ts");
  const list: any[] = [
    { name: "labmac", local: true, can: { work: true, targets: ["lane", "azahar", "console"] } },
    { name: "far", local: false, can: { work: true } },
    { name: "lanes-only", local: false, can: { work: false, targets: ["lane"] } },
  ];
  eq("the form's machines: the agents with a coding agent, and not the host", taskWorkers(list).map((a) => a.name), ["far"]);
}

// The Floor page's pure functions (#224): the rows made of /api/floor's answer, tested without a
// browser, as the Agents page's words are.
{
  const { firstLine, ago, workerName, machineRow, machineRows, waitRows, hostRows, todayRows, timelineRows, updateWaitingWord, prsRows } = await import("../web/pages/floor.ts");
  const { checksWord } = await import("../src/dash/floor.ts");
  const now = 1_000_000;
  eq("the first line of a note", firstLine("\n  Taken.\nand more"), "Taken.");
  eq("how long ago, in words", [ago(now - 60, now), ago(now - 300, now), ago(now - 7200, now)], ["60 s ago", "5 min ago", "2 h ago"]);
  eq("the coding agent's name by its kind",
    [workerName({ kind: "vibe", command: "vibe", version: "1" }), workerName({ kind: "codex", command: "codex", version: "1" }), workerName({ kind: null, command: "/usr/local/bin/vibe", version: null }), workerName(null)],
    ["Mistral Vibe", "OpenAI Codex", "Mistral Vibe", ""]);

  const base = { online: true, worker: null, renderer: null, task: null, queued: [], tests: null, tests_queued: 0, experiment: null };
  const working = { ...base, name: "far", worker: { kind: "vibe", command: "vibe", version: "1.2.3" }, renderer: "software",
    task: { id: 7, title: "A working task", issue: 224, issue_url: "https://example.invalid/224", started: now - 600, minutes: 60, round: 2, last: { author: "far", text: "Took the task.\nsecond line", created: now - 300 },
      cost: { input: 12000, output: 3000 } },
    queued: [{ id: 8, title: "Queued one" }, { id: 9, title: "Queued two" }] };
  const r = machineRow(working as any, now);
  eq("a working machine's row: what it is at, its progress of the time given, the round's cost so far, its last note, its queue, its renderer",
    [r.state, r.idle, r.at, r.href, r.progress, r.cost, r.lastNote, r.queued.map((q: any) => q.id), r.worker, r.renderer],
    ["working", false, "task #7: A working task", "#/tasks/7", "10:00 of 60 min", "12k in · 3k out", "far: Took the task. · 5 min ago", [8, 9], "Mistral Vibe", "software"]);
  eq("a working machine whose round's folder says no cost yet shows none", machineRow({ ...working, task: { ...working.task, cost: null } } as any, now).cost, null);
  const longNote = machineRow({ ...working, task: { ...working.task, last: { author: "far", text: `${"x".repeat(200)}\nsecond line`, created: now - 300 } } } as any, now);
  eq("a long first line of a note is shown short", [longNote.lastNote!.includes("…"), longNote.lastNote!.length < 200], [true, true]);
  const idle = machineRow({ ...base, name: "idle-one" } as any, now);
  eq("a machine connected with nothing to do and nothing queued is marked plainly", [idle.state, idle.idle, idle.at], ["idle", true, ""]);
  eq("a machine not heard from is offline", machineRow({ ...base, name: "off-one", online: false } as any, now).state, "offline");
  eq("a machine with only work queued behind it waits", machineRow({ ...base, name: "wait-one", queued: [{ id: 3, title: "t" }] } as any, now).state, "waiting");
  const tr = machineRow({ ...base, name: "t-one", tests: { id: 5, commit_asked: "abcdef123456", label: "", started: now - 60 } } as any, now);
  eq("a machine running a tests job instead", [tr.state, tr.at, tr.href], ["tests", "tests job #5: abcdef123456", "#/tests/5"]);
  const er = machineRow({ ...base, name: "e-one", experiment: { id: 6, label: "run", target: "azahar" } } as any, now);
  eq("a machine running an experiment", [er.state, er.at, er.href], ["experiment", "experiment #6: run", "#/experiments/6"]);
  eq("a machine whose last update was refused shows it", machineRow({ ...base, name: "stuck-one", could_not_update: "SyntaxError: Unexpected token ';'" } as any, now).couldNotUpdate, "SyntaxError: Unexpected token ';'");
  eq("a machine with no refusal shows none", idle.couldNotUpdate, null);
  eq("an update waiting, in words", updateWaitingWord({ since: now - 30, limit_s: 120, held_by: ["1 upload in flight"] }, now),
    "an update waits: 1 upload in flight — it goes ahead when nothing would be disturbed, or in at most 120 s (asked 30 s ago)");
  eq("no update waiting gives no words", updateWaitingWord(null, now), null);

  eq("a pull request's checks as a phrase: failing where any failed, pending where any is to run, passing where all that ran succeeded",
    [checksWord([]), checksWord([{ conclusion: "SUCCESS", status: "COMPLETED" }, { conclusion: "SKIPPED" }]),
      checksWord([{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }]), checksWord([{ conclusion: "SUCCESS" }, { conclusion: null, status: "IN_PROGRESS" }]),
      checksWord([{ state: "PENDING" }]), checksWord([{ state: "ERROR" }]), checksWord(null)],
    ["no checks", "checks passing", "checks failing", "checks pending", "checks pending", "checks failing", "no checks"]);
  eq("the open pull requests as a line of words with a link each",
    prsRows([{ number: 239, title: "A pull request", branch: "task/x", url: "https://example.test/239", checks: "checks passing" }])?.map((p) => [p.word, p.href]),
    [["#239 A pull request — checks passing", "https://example.test/239"]]);
  eq("the pull requests not known give no rows, and none open give none", [prsRows(null), prsRows([])], [null, []]);

  const answer = { now, from: now - 86400, machines: [working, { ...base, name: "off-one", online: false }, { ...base, name: "idle-one" }, { ...base, name: "wait-one", queued: [{ id: 3, title: "t" }] }] } as any;
  eq("the idle machines come first, then the ones at work, those with work queued, those not heard from",
    machineRows(answer).map((x: any) => x.name), ["idle-one", "far", "wait-one", "off-one"]);

  eq("what waits: passed to the owner first, then with the chief, then tasks waiting and failed",
    waitRows({ proposals: [{ id: 1, title: "P one", status: "proposed", about: "lab", author: "far" }, { id: 2, title: "P two", status: "escalated", about: "3ds-d2", author: "far" }, { id: 3, title: "P three", status: "escalated", about: "lab", author: "chief" }, { id: 6, title: "P six", status: "escalated", about: "lab", author: "owner" }],
      tasks: [{ id: 4, title: "T failed", status: "failed", agent: "far" }, { id: 5, title: "T waiting", status: "waiting", agent: "idle-one" }] })
      .map((x: any) => [x.kind, x.id, x.word, x.who, x.href]),
    [["proposal", 2, "passed to the owner", "3ds-d2", "#/board/proposal-2"], ["proposal", 3, "the chief's own", "the lab", "#/board/proposal-3"], ["proposal", 6, "the owner's own", "the lab", "#/board/proposal-6"], ["proposal", 1, "with the chief", "the lab", "#/board/proposal-1"],
     ["task", 5, "waits for an answer", "idle-one", "#/tasks/5"], ["task", 4, "failed", "far", "#/tasks/4"]]);
  eq("nothing waits gives no rows", waitRows({ proposals: [], tasks: [] }), []);

  eq("the host's running work in words",
    hostRows({ name: "host", running: [{ kind: "experiment", id: 3, target: "lane", label: "lane run" }, { kind: "tests", id: 4, target: null, label: "abc123" }] }).map((x: any) => [x.word, x.href]),
    [["a lane — experiment #3: lane run", "#/experiments/3"], ["tests job #4: abc123", "#/tests/4"]]);
  eq("a host running nothing gives no rows", hostRows({ name: "host", running: [] }), []);

  const today = todayRows({ tasks: [
      { id: 7, title: "Done one", agent: "far", branch: "task/x", status: "done", created: now - 9000, started: now - 7200, ended: now - 3600, cost: { input: 1_500_000, output: 42_000 } },
      { id: 8, title: "Failed one", agent: "far", branch: "task/y", status: "failed", created: now - 5000, started: null, ended: now - 4000, cost: null }],
    by_machine: [{ agent: "far", tasks: 2, done: 1, failed: 1, seconds: 4600, input: 1_500_000, output: 42_000, costed: 1 }] });
  eq("today's rows: result, branch, how long each took, the cost where it is known",
    today.rows.map((x: any) => [x.id, x.result, x.branch, x.took, x.cost]),
    [[7, "done", "task/x", "60:00", "1.5M in · 42k out"], [8, "failed", "task/y", "16:40", null]]);
  eq("the day's sum by machine", today.sums.map((x: any) => [x.agent, x.word]),
    [["far", "2 tasks · 1 done, 1 failed · 76:40 · 1.5M in, 42k out (cost known for 1 of 2)"]]);

  const tl = timelineRows({ rows: [
      { machine: "far", local: false, spans: [{ from: now - 7200, to: now - 3600, kind: "task", ref: 7 }, { from: now - 600, to: now, kind: "task", ref: 9 }] },
      { machine: "host", local: true, spans: [] }] }, now - 86400, now);
  const farRow = tl[0];
  check("the timeline's spans as shares of the window",
    Math.abs(farRow.spans[0].left - 79200 / 86400) < 1e-9 && Math.abs(farRow.spans[0].width - 3600 / 86400) < 1e-9 && farRow.spans[1].kind === "task", farRow.spans);
  eq("the idle stretches are what no span covers", farRow.idle.length, 2);
  check("the idle stretches' shares",
    Math.abs(farRow.idle[0].left) < 1e-9 && Math.abs(farRow.idle[0].width - 79200 / 86400) < 1e-9 &&
    Math.abs(farRow.idle[1].left - 82800 / 86400) < 1e-9 && Math.abs(farRow.idle[1].width - 3000 / 86400) < 1e-9, farRow.idle);
  eq("a machine with no spans is idle all along", [tl[1].spans.length, tl[1].idle.length, tl[1].idle[0].left, tl[1].idle[0].width, tl[1].local], [0, 1, 0, 1, true]);
}

// ---- the server ----
// (The experiments' runner is the stand-in, and their folders are under the test's own: nothing
// here starts the game or writes under build/.)
const fake = path.join(REPO_ROOT, "tools/lab/test/fake-session.mjs");
let dash = await startServer({ port: 0, db: dbFile, sessionCmd: fake, root: tmp });
let base = `http://127.0.0.1:${dash.port}`;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Asks again until `f` gives something, for `ms` at most. */
async function until<T>(what: string, f: () => Promise<T | null | undefined | false>, ms = 10000): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) { check(`${what}, within ${ms} ms`, false); return null; }
    await sleep(50);
  }
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const get = async (p: string) => {
  const r = await fetch(base + p);
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* a page, not JSON */ }
  return { status: r.status, type: r.headers.get("content-type") ?? "", text, json };
};
/** A picture asked for: its status, its headers, and whether what came is a PNG. */
const picture = async (p: string) => {
  const r = await fetch(base + p);
  const bytes = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get("content-type") ?? "", keep: r.headers.get("cache-control") ?? "", size: bytes.length, png: bytes.subarray(0, 8).toString("latin1") === "\x89PNG\r\n\x1a\n", animated: bytes.includes("acTL") };
};
/** The status of a path sent as it is written: fetch would work the `..` out of it before sending. */
const raw = (p: string) => new Promise<number>((done) => {
  http.get({ host: "127.0.0.1", port: dash.port, path: p }, (r) => { r.resume(); done(r.statusCode ?? 0); }).on("error", () => done(0));
});
const post = async (p: string, body: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as any };
};
try {
  const meta = await get("/api/meta");
  check("GET /api/meta", meta.status === 200 && meta.json.schema === SCHEMA_VERSION && meta.json.metrics.some((m: any) => m.key === "frames" && m.better === "higher"), meta.json);
  // The lab's host, for the Agents page's block (#224): the folder the lab runs from and what it serves.
  eq("meta: the host's folder, address and port", [meta.json.lab?.root, meta.json.lab?.address, meta.json.lab?.port], [tmp, "127.0.0.1", dash.port]);

  const list = await get("/api/sessions");
  const want = 1 + (long ? 1 : 0) + (emu ? 1 : 0);
  check("GET /api/sessions", list.status === 200 && list.json.length === want && list.json.every((s: any) => s.summary && Array.isArray(s.spark) && !("settings" in s)), list.json?.length);
  const madeId = list.json.find((s: any) => s.label === "made up").id;

  const one = await get(`/api/sessions/${madeId}`);
  check("GET /api/sessions/:id", one.status === 200 && one.json.windows.t.length === 5 && one.json.windows.frames[1] === 240 && one.json.events.length === 10 && one.json.session.settings["frame drawing"] === "core 2", one.json?.summary);
  check("a column the log never had is left out", !("level" in one.json.windows));
  eq("a session without pictures: none listed, none counted", [one.json.shots, list.json.find((s: any) => s.id === madeId).shots, list.json.find((s: any) => s.id === madeId).clips], [[], 0, 0]);
  eq("GET a picture of a session that has none", (await picture(`/api/sessions/${madeId}/media/nothing.png`)).status, 404);
  eq("GET a picture of a session that is not there", (await picture("/api/sessions/99999/media/0000150-area-109.png")).status, 404);
  eq("GET a session that is not there", (await get("/api/sessions/99999")).status, 404);

  if (longId) {
    const big = await get(`/api/sessions/${longId}`);
    check("GET the long session", big.status === 200 && big.json.summary.windows === 673 && big.json.summary.frames_median === 249, big.json?.summary);
    const row = list.json.find((s: any) => s.id === longId);
    check("its summary in the list", row.summary.frames_median === 249 && row.spark.length === 80 && row.summary.share50 > 90, row.summary);
  }

  const ids = [madeId, longId, emuId].filter(Boolean);
  if (ids.length >= 2) {
    const c = await get(`/api/compare?ids=${ids.join(",")}`);
    const frames = c.json.metrics?.find((m: any) => m.key === "frames");
    check("GET /api/compare", c.status === 200 && c.json.sessions.length === ids.length && frames.per.length === ids.length && frames.diff[0] === null &&
      ["better", "worse", "same"].includes(frames.diff[1].verdict) && frames.hist.counts.length === ids.length, frames);
    if (longId) check("compare: the long session's median", frames.per[ids.indexOf(longId)].median === 249, frames.per);
  } else console.log("skip: a comparison wants a second session, and the samples are not here");
  eq("a comparison of one", (await get(`/api/compare?ids=${madeId}`)).status, 400);

  const b = await get("/api/builds");
  check("GET /api/builds", b.status === 200 && b.json.length === builds.length && b.json.every((x: any) => x.sessions.length > 0 && x.summary), b.json?.length);

  const edit = await post(`/api/sessions/${madeId}`, { label: "made up, renamed", notes: "a note", tags: ["a", "b", "a", " "] });
  eq("POST a session's label, notes and tags", [edit.status, edit.json.session?.label, edit.json.session?.notes, edit.json.session?.tags], [200, "made up, renamed", "a note", ["a", "b"]]);
  eq("and they are there after", (await get(`/api/sessions/${madeId}`)).json.session.tags, ["a", "b"]);
  eq("POST from another site's page is refused", (await post(`/api/sessions/${madeId}`, { label: "x" }, { origin: "http://example.invalid" })).status, 403);

  const again = await post("/api/ingest", { path: madeDir });
  eq("POST /api/ingest, a directory", [again.status, again.json.ingested?.length, again.json.ingested?.[0]?.status], [200, 1, "same"]);
  eq("POST /api/ingest, no such path", (await post("/api/ingest", { path: path.join(tmp, "nothing") })).status, 404);

  const index = await get("/");
  check("GET / is the page", index.status === 200 && index.type.startsWith("text/html") && index.text.includes("app.ts") && index.text.includes("Experiments"), index.type);
  const ts = await get("/lib.ts");
  check("GET /lib.ts is JavaScript, its types gone", ts.status === 200 && ts.type.startsWith("text/javascript") && ts.text.includes("export function mss(") && !/\binterface Summary\b/.test(ts.text) && !ts.text.includes("): string {"), ts.type);
  check("GET /pages/session.ts", (await get("/pages/session.ts")).status === 200);
  check("GET /style.css", (await get("/style.css")).type.startsWith("text/css"));
  eq("GET a file that is not there", (await get("/nothing.js")).status, 404);
  const out = (await get("/..%2f..%2fpackage.json")).status;
  check("GET outside web/ is refused", out === 403 || out === 404, out);
  check("GET /pages/experiments.ts", (await get("/pages/experiments.ts")).text.includes("export async function experimentsPage("));
  check("the page's nav has Experiments as a link", index.text.includes('href="#/experiments"') && !index.text.includes('class="soon"'));

  // ---- experiments: queued, run by the stand-in, ingested ----
  {
    eq("meta: experiments may be started from this machine", meta.json.control, true);
    const profs = await get("/api/profiles");
    const prof = profs.json?.find((x: any) => x.name === "hammerdin-baal");
    check("GET /api/profiles", profs.status === 200 && !!prof && prof.about.includes("Baal") && prof.class === "Paladin" && prof.config["Scripts.Baal"] === true && Array.isArray(prof.append), profs.json?.map((x: any) => x.name));
    eq("no experiments yet", (await get("/api/experiments")).json, []);

    const ok = { profile: "hammerdin-baal", target: "lane" };
    const refusals: [string, Record<string, unknown>][] = [
      ["no target", { profile: "hammerdin-baal" }], ["a target that is none", { ...ok, target: "moon" }],
      ["no profile", { target: "lane" }], ["a profile that is not there", { ...ok, profile: "nobody" }], ["a profile that is a path", { ...ok, profile: "../profiles/hammerdin-baal" }],
      ["a mode that is none", { ...ok, mode: "wild" }], ["too few seconds", { ...ok, seconds: 29 }], ["too many seconds", { ...ok, seconds: 14401 }],
      ["seconds as text", { ...ok, seconds: "600" }], ["half a second", { ...ok, seconds: 60.5 }], ["no runs", { ...ok, runs: 0 }], ["too many runs", { ...ok, runs: 51 }],
      ["an entry with a folder", { ...ok, entry: "../default.dbj" }], ["an entry that is an option", { ...ok, entry: "--out" }],
      ["a CIA for the lane", { ...ok, cia: madeLog }], ["a CIA that is not there", { ...ok, target: "azahar", cia: path.join(tmp, "no.cia") }],
      ["a CIA that is not one", { ...ok, target: "azahar", cia: madeLog }], ["a label that is no text", { ...ok, label: 5 }], ["a label too long", { ...ok, label: "x".repeat(201) }],
      ["a console with no address", { ...ok, target: "console" }], ["a console's address that is an option", { ...ok, target: "console", host: "--out" }],
      ["a console's address with a space", { ...ok, target: "console", host: "10.0.0.5 ; id" }], ["a console's port that is none", { ...ok, target: "console", host: "10.0.0.5", port: 70000 }],
      ["an address for the lane", { ...ok, host: "10.0.0.5" }],
    ];
    for (const [what, b] of refusals) {
      const r = await post("/api/experiments", b);
      check(`POST /api/experiments refuses ${what}`, r.status === 400 && typeof r.json.error === "string", [r.status, r.json]);
    }
    {
      const { checkAsked, listProfiles } = await import("../src/dash/experiments.ts");
      const con = checkAsked({ profile: "hammerdin-baal-free", target: "console", host: " 192.168.1.20 " }, listProfiles());
      eq("a console: free unless said, the bot port's own number, its address in the label", [con.mode, con.host, con.port, con.label], ["free", "192.168.1.20", 4777, "hammerdin-baal-free · console 192.168.1.20 free · 10 min"]);
      eq("a console by name, its port given", (({ host, port }) => [host, port])(checkAsked({ ...ok, target: "console", host: "n3ds.lan", port: 5000 }, listProfiles())), ["n3ds.lan", 5000]);
    }
    {
      // kolbot-SoloPlay's builds, the lab's characters, and profiles made in the page.
      const { soloInfo, saveProfile, removeProfile, listCharacters, ownProfilesDir } = await import("../src/dash/solo.ts");
      const { checkAsked, listProfiles } = await import("../src/dash/experiments.ts");
      const info = soloInfo();
      if (info.available) {
        const pal = info.classes.find((c) => c.name === "Paladin");
        check("SoloPlay's classes and builds are read from its files", info.classes.length === 7 && !!pal?.builds.some((b) => b.name === "Hammerdin") && !pal.builds.some((b) => b.name === "Leveling"), info.classes.map((c) => `${c.name} ${c.builds.length}`));
        eq("a build that needs the expansion is marked", pal?.builds.find((b) => b.name === "Torchadin")?.expansionOnly, true);
      }
      const root = path.join(tmp, "own");
      const refuse = (what: string, body: Record<string, unknown>) => {
        let status = 0;
        try { saveProfile(body, ["hammerdin-baal"], root); } catch (e) { status = (e as { status?: number }).status ?? -1; }
        check(`a profile made in the page is refused: ${what}`, status === 400 || status === 409, status);
      };
      const k = { kind: "kolbot", name: "my-baal", class: "Paladin" };
      refuse("a name that is a path", { ...k, name: "../x" });
      refuse("the name of one of the repository's", { ...k, name: "hammerdin-baal" });
      refuse("a class that is none", { ...k, class: "Wizard" });
      refuse("a setting that is script", { ...k, config: { "Config.TownHP; quit()": 1 } });
      refuse("a setting's name with brackets", { ...k, config: { "Config.AttackSkill[0]": 1 } });
      refuse("a value that is an object", { ...k, config: { "Config.TownHP": { a: 1 } } });
      refuse("no kind", { name: "x1", class: "Paladin" });
      if (info.available) {
        refuse("a build of another class", { kind: "solo", name: "s1", class: "Paladin", build: "Blizzballer", charName: "Abc" });
        refuse("a character's name with a digit", { kind: "solo", name: "s1", class: "Paladin", build: "Hammerdin", charName: "Abc1" });
        refuse("a classic druid", { kind: "solo", name: "s1", class: "Druid", build: "Wind", charName: "Abc", classic: true });
        saveProfile({ kind: "solo", name: "solo-sorc", class: "Sorceress", build: "Blizzballer", charName: "Frostine", hardcore: true, about: "x" }, [], root);
      }
      saveProfile({ ...k, config: { "Config.TownHP": 55, "Scripts.Baal": true, "Config.AttackSkill": [-1, 112] }, mode: "free" }, ["hammerdin-baal"], root);
      const own = listProfiles(path.join(tmp, "none"), ownProfilesDir(root));
      const mine = own.find((p) => p.name === "my-baal");
      eq("a profile made in the page is listed, marked as made here, its settings kept", [mine?.own, mine?.mode, mine?.config["Config.TownHP"], mine?.append.length], [true, "free", 55, 0]);
      if (info.available) eq("a SoloPlay profile made in the page", own.find((p) => p.name === "solo-sorc")?.solo, { build: "Blizzballer", prefix: "HCNL", name: "Frostine" });
      eq("it is removed", [removeProfile("my-baal", root).removed, fs.existsSync(path.join(ownProfilesDir(root), "my-baal.json"))], [true, false]);
      // a character of the lab's own
      fs.mkdirSync(path.join(root, "build/lab/chars/labpal/save/Diablo II/Save"), { recursive: true });
      fs.writeFileSync(path.join(root, "build/lab/chars/labpal/save/Diablo II/Save/Labpal.d2s"), "x");
      fs.writeFileSync(path.join(root, "build/lab/chars/labpal/char.json"), JSON.stringify({ class: "paladin", name: "Labpal", build: "Hammerdin", runs: 3, level: 4, gameSeconds: 900 }));
      fs.mkdirSync(path.join(root, "build/lab/chars/labpal.20261220T080000Z"), { recursive: true });
      eq("the lab's characters (one put aside is not listed)", listCharacters(root).map((c) => [c.id, c.level, c.runs, c.hasSave]), [["labpal", 4, 3, true]]);
      {
        const { characterDetail, characterMedia } = await import("../src/dash/solo.ts");
        const cdir = path.join(root, "build/lab/chars/labpal");
        fs.writeFileSync(path.join(cdir, "sheet.json"), JSON.stringify({ name: "Labpal", level: 4, items: [{ name: "Short Sword", mode: 1, body: 4 }], quests: [0, 1] }));
        fs.writeFileSync(path.join(cdir, "history.jsonl"), '{"when":"2026-12-20T08:00:00Z","level":2}\n{"when":"2026-12-20T09:00:00Z","level":4}\nhalf a li');
        fs.mkdirSync(path.join(cdir, "maps"), { recursive: true });
        fs.writeFileSync(path.join(cdir, "maps/3.png"), "png");
        fs.writeFileSync(path.join(cdir, "portrait.png"), "png");
        const cd = characterDetail("labpal", root);
        eq("a character's sheet, its runs and its pictures", [(cd.sheet as { level: number }).level, cd.history.length, cd.maps.map((m) => m.area), !!cd.portrait, cd.last], [4, 2, [3], true, null]);
        eq("a character's picture by its name, and nothing else of the folder", [!!characterMedia("labpal", "maps/3.png", root), !!characterMedia("labpal", "portrait.png", root), characterMedia("labpal", "sheet.json", root), characterMedia("labpal", "../labpal/portrait.png", root), characterMedia("labpal", "save/Diablo II/Save/Labpal.d2s", root)], [true, true, null, null, null]);
        let st = 0;
        try { characterDetail("nobody", root); } catch (e) { st = (e as { status?: number }).status ?? -1; }
        eq("a character that is not there", st, 404);
      }
      const withChar = checkAsked({ ...ok, character: "labpal", fresh: true }, listProfiles());
      eq("an experiment with a character, begun anew", [withChar.character, withChar.fresh], ["labpal", true]);
      for (const [what, b2] of [["a character's name that is an option", { ...ok, character: "--out" }], ["a character outside the lane", { ...ok, target: "azahar", character: "labpal" }], ["anew, of nobody", { ...ok, fresh: true }]] as [string, Record<string, unknown>][]) {
        let st = 0;
        try { checkAsked(b2, listProfiles()); } catch (e) { st = (e as { status?: number }).status ?? -1; }
        eq(`an experiment is refused: ${what}`, st, 400);
      }
    }
    {
      // Every file of the page parses: one that does not takes the whole page with it (it stays at "Loading...").
      const { stripTypeScriptTypes } = await import("node:module");
      const web = path.join(REPO_ROOT, "tools/lab/web");
      const files = [...fs.readdirSync(web), ...fs.readdirSync(path.join(web, "pages")).map((f) => `pages/${f}`)].filter((f) => f.endsWith(".ts"));
      const bad: string[] = [];
      for (const f of files) {
        try { stripTypeScriptTypes(fs.readFileSync(path.join(web, f), "utf8")); } catch (e) { bad.push(`${f}: ${(e as Error).message}`); }
      }
      eq(`the page's ${files.length} files parse`, bad, []);
    }
    eq("POST /api/experiments from another site's page", (await post("/api/experiments", ok, { origin: "http://example.invalid" })).status, 403);
    eq("nothing was queued by any of them", (await get("/api/experiments")).json.length, 0);

    // A runs for two seconds; B (ten runs: twenty seconds) waits behind it, and C behind B.
    const a = await post("/api/experiments", { profile: "hammerdin-baal", target: "azahar", seconds: 60, label: "fake one" });
    check("POST /api/experiments", a.status === 200 && a.json.id > 0 && a.json.label === "fake one" && a.json.mode === "free" && a.json.seconds === 60 && a.json.runs === 1 && ["queued", "running"].includes(a.json.status), a.json);
    const b = await post("/api/experiments", { ...ok, runs: 10 });
    eq("a second one waits, its mode and label made for it", [b.status, b.json.status, b.json.mode, b.json.seconds, b.json.label], [200, "queued", "held", 600, "hammerdin-baal · lane held · 10 min · 10 runs"]);
    const c = await post("/api/experiments", { ...ok, mode: "free", entry: "default.dbj" });
    eq("a third, its mode asked for", [c.json.status, c.json.mode, c.json.entry], ["queued", "free", "default.dbj"]);
    eq("GET /api/experiments, the newest first", (await get("/api/experiments")).json.map((e: any) => e.id), [c.json.id, b.json.id, a.json.id]);

    const live = await until("A runs and the bot's record is read as it grows", async () => {
      const d = (await get(`/api/experiments/${a.json.id}`)).json;
      return d.experiment.status === "running" && d.record.latest && d.log.length > 1 && d.shot ? d : null;
    });
    if (live) {
      // (The stand-in's first picture is taken before the bot's first line; its second is a clip.)
      check("the running one: the last picture that is no clip, with its address", live.shot.clip === false && live.shot.why.length > 0 && live.shot.width === 64 && live.shot.height === 48 &&
        live.shot.url === `/api/experiments/${a.json.id}/media/${live.shot.file}` && live.shots.some((x: any) => x.url === live.shot.url) && live.shots.length <= 8, [live.shot, live.shots]);
      const now = await picture(live.shot.url);
      check("the running one: that picture is served from the controller's folder, and not to be kept", now.status === 200 && now.type === "image/png" && now.png && now.keep === "no-store" &&
        fs.existsSync(path.join(tmp, "build/lab/run", `session-${a.json.id}`, "shots", live.shot.file)), now);
      eq("the running one: a name that is none of its pictures", [(await picture(`/api/experiments/${a.json.id}/media/nothing.png`)).status, (await picture(`/api/experiments/${a.json.id}/media/..%2Fevents.jsonl`)).status], [404, 404]);
      check("the running one: its row", live.experiment.started > 0 && live.experiment.out_dir === path.join(tmp, "build/lab/experiments", String(a.json.id)) && live.experiment.progress.elapsed_s >= 0, live.experiment);
      check("the running one: lab.log's last lines", live.log[0].startsWith("[lab] hammerdin-baal") && /step \d+ of 10/.test(live.log[live.log.length - 1]), live.log);
      check("the running one: the bot's latest line and the record so far", live.record.latest.area === 109 && live.record.latest.hpmax === 457 && live.record.run === 1 &&
        live.record.series.t.length === live.record.lines && live.record.series.hp[0] === 100 && live.record.areas[0].area === 109, live.record);
      const row = (await get("/api/experiments")).json.find((e: any) => e.id === a.json.id);
      check("the list has the running one's progress, and one runs at a time", row.progress?.latest?.area === 109 && row.progress.run === 1 &&
        (await get("/api/experiments")).json.filter((e: any) => e.status === "running").length === 1, row);
      eq("DELETE of one that runs is refused", (await fetch(`${base}/api/experiments/${a.json.id}`, { method: "DELETE" })).status, 409);
    }
    const gone = await post(`/api/experiments/${c.json.id}/cancel`, {});
    eq("cancelling one that waits takes it out of the queue", [gone.status, gone.json.removed, (await get(`/api/experiments/${c.json.id}`)).status], [200, true, 404]);

    const done = await until("A is done", async () => {
      const d = (await get(`/api/experiments/${a.json.id}?tail=2`)).json;
      return d.experiment.status !== "running" && d.experiment.status !== "queued" ? d : null;
    });
    if (done) {
      const e = done.experiment;
      check("A: done and ingested", e.status === "done" && e.exit_status === 0 && e.session_id > 0 && e.session_there === true && e.ended >= e.started && e.error === null, e);
      eq("A: the log's tail, as long as asked", done.log, ["[default.dbj] step 10 of 10", "[lab] the fake session is over"]);
      eq("A: the whole record: its areas, its run", [done.record.lines, done.record.areas.map((x: any) => x.area), done.record.run, done.record.deaths, done.record.latest.kills], [5, [109, 129, 130], 1, 0, 6]);
      for (const f of ["game.log", "lab.log", "events.jsonl", "session.json", "runner.log"]) check(`A: ${f} is in its folder`, fs.existsSync(path.join(e.out_dir, f)));
      const s = (await get(`/api/sessions/${e.session_id}`)).json;
      check("A: its session", s.session.label === "fake one" && s.session.source === "azahar" && ["bot", "hammerdin-baal", "free"].every((t) => s.session.tags.includes(t)) &&
        s.session.file_path === path.join(e.out_dir, "game.log"), s.session);
      check("A: the bot's record is among its session's events", s.events.filter((x: any) => x.kind === "bot" && x.data?.hpmax === 457).length === 5 && s.events.filter((x: any) => x.kind === "run").length === 2,
        s.events.filter((x: any) => x.kind === "bot" || x.kind === "run").length);
      eq("GET /api/experiments/:id, a tail that is none", (await get(`/api/experiments/${e.id}?tail=many`)).status, 400);

      // ---- the run's pictures: listed by the session, served from shots/ beside its log ----
      eq("A: its pictures, in time's order, a clip among them", s.shots.map((x: any) => [x.t, x.why, x.clip, x.frames, x.width, x.height]),
        [[15, "area 109", false, null, 64, 48], [25, "boss", true, 3, 64, 48], [35, "boss killed", false, null, 64, 48], [45, "every 30 s", false, null, 64, 48]]);
      check("A: each has its name and its address", s.shots.every((x: any) => /^[0-9]{7}-[a-z0-9-]+\.png$/.test(x.file) && x.url.startsWith(`/api/sessions/${e.session_id}/media/${x.file}?v=`)), s.shots.map((x: any) => x.url));
      check("A: the pictures are not among the events the page is given", !s.events.some((x: any) => x.kind === "shot"));
      const row = (await get("/api/sessions")).json.find((x: any) => x.id === e.session_id);
      eq("A: its pictures and its clips counted in the list", [row.shots, row.clips], [4, 1]);
      for (const x of s.shots) {
        const got = await picture(x.url);
        check(`A: ${x.file} is served, a PNG to be kept`, got.status === 200 && got.type === "image/png" && got.png && got.animated === x.clip && /immutable/.test(got.keep) &&
          got.size === fs.statSync(path.join(e.out_dir, "shots", x.file)).size, got);
      }
      const media = `/api/sessions/${e.session_id}/media`, still = s.shots[0].file;
      eq("A: a picture without the hash in its address is kept for less", (await picture(`${media}/${still}`)).keep, "private, max-age=3600");
      // (Files that are there, to be sure it is the name that is refused and not the file that is missing.)
      fs.writeFileSync(path.join(e.out_dir, "beside.png"), "not a picture of the run's");
      fs.mkdirSync(path.join(e.out_dir, "shots", "deeper"));
      fs.copyFileSync(path.join(e.out_dir, "shots", still), path.join(e.out_dir, "shots", "deeper", "in.png"));
      fs.writeFileSync(path.join(e.out_dir, "shots", "words.txt"), "no picture");
      fs.symlinkSync(path.join(e.out_dir, "game.log"), path.join(e.out_dir, "shots", "link.png"));
      const refused = ["nothing.png", "words.txt", "..%2Fbeside.png", "%2E%2E%2Fbeside.png", "..%2Fgame.log", "deeper%2Fin.png", "deeper/in.png", "..%5Cbeside.png", "%00.png", ".", "", still.replace(/\.png$/, ""), `${still}%00`, "link.png", "%zz.png"];
      for (const name of refused) eq(`A: the name ${JSON.stringify(name)} is no picture`, (await picture(`${media}/${name}`)).status, 404);
      eq("A: a path that climbs out of shots/, sent as written", [await raw(`${media}/../beside.png`), await raw(`${media}/../shots/../beside.png`), await raw(`${media}/..%2f..%2fgame.log`), await raw(`${media}/${still}`)], [404, 404, 404, 200]);
      eq("A: a picture is read, not written", (await fetch(`${base}${media}/${still}`, { method: "POST" })).status, 405);
      const after = await picture(`/api/experiments/${e.id}/media/${still}`);
      check("A: over, its pictures come from its own folder too", after.status === 200 && after.png && after.keep !== "no-store", after);
      const over = (await get(`/api/experiments/${e.id}`)).json;
      check("A: over, its last picture and its last few", over.shot?.why === "every 30 s" && over.shots.length === 4 && over.shots[1].clip === true && over.shots[1].frames === 3 && over.shots[1].width === 64, [over.shot, over.shots]);
      eq("a picture of an experiment that is not there", (await picture(`/api/experiments/99999/media/${still}`)).status, 404);
    }

    // B started when A ended; cancelled, its process is gone.
    const second = await until("B runs once A is over", async () => {
      const d = (await get(`/api/experiments/${b.json.id}`)).json;
      return d.experiment.status === "running" && fs.existsSync(path.join(d.experiment.out_dir, "pid")) ? d.experiment : null;
    });
    if (second) {
      const pid = Number(fs.readFileSync(path.join(second.out_dir, "pid"), "utf8"));
      check("B: its runner is a process", alive(pid), pid);
      eq("cancelling from another site's page", (await post(`/api/experiments/${b.json.id}/cancel`, {}, { origin: "http://example.invalid" })).status, 403);
      const x = await post(`/api/experiments/${b.json.id}/cancel`, {});
      eq("POST /api/experiments/:id/cancel", [x.status, x.json.removed, x.json.experiment?.status], [200, false, "cancelled"]);
      await until("B: its runner is gone", async () => !alive(pid), 4000);
      const after = (await get(`/api/experiments/${b.json.id}`)).json.experiment;
      eq("B: cancelled, and no session made of it", [after.status, after.session_id, fs.existsSync(path.join(after.out_dir, "session.json"))], ["cancelled", null, false]);
      eq("cancelling it again", (await post(`/api/experiments/${b.json.id}/cancel`, {})).status, 409);
    }
    eq("cancelling one that is not there", (await post("/api/experiments/99999/cancel", {})).status, 404);

    // A runner that ends badly and leaves no log.
    const d = await post("/api/experiments", { ...ok, entry: "fail.dbj" });
    const bad = await until("the failing one has ended", async () => {
      const e = (await get(`/api/experiments/${d.json.id}`)).json.experiment;
      return e.status !== "running" && e.status !== "queued" ? e : null;
    });
    if (bad) check("a runner's bad end is said", bad.status === "failed" && bad.exit_status === 3 && /status 3: fake-session: asked to fail; no game\.log/.test(bad.error) && bad.session_id === null, bad);
    eq("DELETE /api/experiments/:id", [(await fetch(`${base}/api/experiments/${d.json.id}`, { method: "DELETE" })).status, (await get(`/api/experiments/${d.json.id}`)).status], [200, 404]);
    eq("DELETE from another site's page", (await fetch(`${base}/api/experiments/${a.json.id}`, { method: "DELETE", headers: { origin: "http://example.invalid" } })).status, 403);
    if (done) {
      eq("a done one's row is removed", (await fetch(`${base}/api/experiments/${a.json.id}`, { method: "DELETE" })).status, 200);
      eq("and its session stays", (await get(`/api/sessions/${done.experiment.session_id}`)).status, 200);
      const kept = (await get(`/api/sessions/${done.experiment.session_id}`)).json.shots;
      check("and its pictures stay, on the disk and served", kept.length === 4 && kept.every((x: any) => fs.existsSync(path.join(done.experiment.out_dir, "shots", x.file))) && (await picture(kept[0].url)).status === 200, kept);
    }

    // ---- the server's end and its next start ----
    const f = await post("/api/experiments", { ...ok, runs: 10, label: "left running" });
    const g = await post("/api/experiments", { ...ok, runs: 10, label: "left waiting" });
    const left = await until("another runs", async () => {
      const e = (await get(`/api/experiments/${f.json.id}`)).json.experiment;
      return e.status === "running" && fs.existsSync(path.join(e.out_dir, "pid")) ? e : null;
    });
    await dash.close();
    if (left) check("the server's end ends its runner", !alive(Number(fs.readFileSync(path.join(left.out_dir, "pid"), "utf8"))));
    {
      const db2 = openDb(dbFile);
      const rows = db2.prepare("SELECT id, status, error FROM experiments ORDER BY id").all() as { id: number; status: string; error: string | null }[];
      eq("the one running at the server's end is said to have failed; the one waiting waits", rows.map((r) => [r.status, r.error]), [["cancelled", null], ["failed", "the server stopped"], ["queued", null]]);
      // (As a server that was killed leaves it: still "running", nobody waiting for it.)
      db2.prepare("UPDATE experiments SET status = 'running', error = NULL, ended = NULL WHERE id = ?").run(f.json.id);
      db2.close();
    }
    dash = await startServer({ port: 0, db: dbFile, sessionCmd: fake, root: tmp });
    base = `http://127.0.0.1:${dash.port}`;
    const back = (await get("/api/experiments")).json;
    eq("the next server: the one left running has failed, the queue goes on", back.map((e: any) => [e.id, e.status, e.error]),
      [[g.json.id, "running", null], [f.json.id, "failed", "the server stopped"], [b.json.id, "cancelled", null]]);
    eq("and it is cancelled", (await post(`/api/experiments/${g.json.id}/cancel`, {})).json.experiment?.status, "cancelled");

    // ---- a server that listens beyond this machine ----
    // (Told so by its host; the address is still this machine's own, so the test opens nothing.)
    for (const allow of [false, true]) {
      const far = await startServer({ port: 0, db: path.join(tmp, `far-${allow}.db`), host: "::ffff:127.0.0.1", allowRemoteControl: allow, localControl: false, sessionCmd: fake, root: path.join(tmp, `far-${allow}`) });
      const there = `http://127.0.0.1:${far.port}`;
      const send = async (p: string, body: unknown) => {
        const r = await fetch(there + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: r.status, json: (await r.json()) as any };
      };
      try {
        const m = await (await fetch(`${there}/api/meta`)).json() as any;
        eq(`beyond this machine${allow ? ", control allowed" : ""}: meta says so`, m.control, allow);
        // What gives work to a coding agent is the lab's own machine's alone, the experiments opened or not (#224).
        eq(`beyond this machine${allow ? ", control allowed" : ""}: no task, no message, no package, no update from elsewhere`,
          [m.own, (await send("/api/tasks", { agent: "x", title: "t", goal: "g", done_when: "d", branch: "task/x" })).status, (await send("/api/board", { text: "hello" })).status,
            (await send("/api/package", { text: "a package" })).status, (await send("/api/agents/x/update", {})).status, (await send("/api/tasks/1/cancel", {})).status,
            (await send("/api/agents/x/token", {})).status, (await fetch(`${there}/api/agents/x/token`, { method: "DELETE" })).status, (await send("/api/board/link", { thread: "general", issue: 1 })).status, (await send("/api/proposals", { about: "lab", title: "t", text: "x" })).status, (await send("/api/proposals/1/decide", { decision: "accept" })).status, (await send("/api/proposals/1/follow", { built: true })).status,
            (await send("/api/lab/update", {})).status, (await send("/api/agents/x/auto", { on: true })).status, (await send("/api/tasks/1/drop-clone", {})).status, (await send("/api/agents/x/rename", { to: "y" })).status],
          [false, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403]);
        if (!allow) {
          // The owner from another machine: a browser signed in with the lab's owner key writes as the lab's own machine does.
          const key = fs.readFileSync(path.join(tmp, "far-false", "build/lab/owner-key"), "utf8").trim();
          const sign = (k: string) => fetch(`${there}/api/owner/signin`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: k }) });
          eq("the lab made its owner key, for its owner alone", [key.length >= 32, fs.statSync(path.join(tmp, "far-false", "build/lab/owner-key")).mode & 0o077], [true, 0]);
          eq("a wrong key signs no one in", (await sign("not the key")).status, 401);
          const ok = await sign(key);
          const cookie = (ok.headers.get("set-cookie") ?? "").split(";")[0];
          check("the key signs a browser in: a cookie of its own, not the key, kept from scripts and other sites", ok.status === 200 && /^lab_owner=[A-Za-z0-9_-]{40,}$/.test(cookie) && !cookie.includes(key) && /HttpOnly/.test(ok.headers.get("set-cookie")!) && /SameSite=Strict/.test(ok.headers.get("set-cookie")!), ok.headers.get("set-cookie"));
          const as = (p: string, body?: unknown) => fetch(there + p, { method: body === undefined ? "GET" : "POST", headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
          const meta = await (await as("/api/meta")).json() as any;
          eq("signed in, it is the owner's: it writes on the board, and says so", [meta.own, meta.signed_in, (await as("/api/board", { text: "From my other machine." })).status, (await send("/api/board", { text: "From nobody." })).status], [true, true, 200, 403]);
          eq("the owner's key is never written in a thread", (await as("/api/board", { text: `the key is ${key}` })).status, 400);
          eq("signed out, it is nobody's again", [(await as("/api/owner/signout", {})).status, (await as("/api/board", { text: "After." })).status], [200, 403]);
          for (let i = 0; i < 5; i++) await sign("wrong");
          eq("wrong keys over and over are stopped for a while, the right one with them", (await sign(key)).status, 429);
        }
        eq(`beyond this machine${allow ? ", control allowed" : ""}: they can be read`, [(await fetch(`${there}/api/tasks`)).status, (await fetch(`${there}/api/board`)).status, (await fetch(`${there}/api/package`)).status], [200, 200, 200]);
        const q = await send("/api/experiments", { ...ok, runs: 10 });
        if (!allow) {
          check("beyond this machine: starting one is refused, and why", q.status === 403 && q.json.error.includes("--allow-remote-control"), q);
          eq("beyond this machine: cancelling is refused", (await send("/api/experiments/1/cancel", {})).status, 403);
          eq("beyond this machine: the queue can be read", [(await fetch(`${there}/api/experiments`)).status, (await fetch(`${there}/api/profiles`)).status], [200, 200]);
        } else {
          eq("with --allow-remote-control: one is started", [q.status, q.json.label], [200, "hammerdin-baal · lane held · 10 min · 10 runs"]);
          eq("with --allow-remote-control: and cancelled or taken out", (await send(`/api/experiments/${q.json.id}/cancel`, {})).status, 200);
        }
      } finally {
        await far.close();
      }
    }
  }

  // ---- the kinds of coding agent (#224): a round's cost read from what each kind leaves ----
  {
    // A Codex round's folder: worker.json (the kind, the command and its version, the run's start
    // and end) and its JSON events. The tokens are summed over its turns; its steps are the items
    // it completed but its messages and reasoning; its whole time is worker.json's start to end.
    const cdir = path.join(tmp, "round-codex");
    fs.mkdirSync(cdir, { recursive: true });
    fs.writeFileSync(path.join(cdir, "worker.json"), JSON.stringify({ kind: "codex", command: "codex", version: "codex-cli 0.180.0", started: 1000000, ended: 1000000 + 305000 }));
    fs.writeFileSync(path.join(cdir, "stream.jsonl"), [
      '{"type":"thread.started","thread_id":"t1"}',
      '{"type":"turn.started"}',
      '{"type":"item.started","item":{"id":"i0","type":"command_execution","command":"bash -lc ls","status":"in_progress"}}',
      '{"type":"item.completed","item":{"id":"i0","type":"command_execution","command":"bash -lc ls","aggregated_output":"x","exit_code":0,"status":"completed"}}',
      '{"type":"item.completed","item":{"id":"i1","type":"reasoning","text":"hmm"}}',
      '{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"done"}}',
      '{"type":"item.completed","item":{"id":"i3","type":"file_change","status":"completed"}}',
      '{"type":"turn.completed","usage":{"input_tokens":1000,"cached_input_tokens":900,"output_tokens":50}}',
      '{"type":"turn.completed","usage":{"input_tokens":2000,"cached_input_tokens":1800,"output_tokens":70}}',
      "a line that is not JSON",
      "",
    ].join("\n"));
    eq("a Codex round's cost: tokens over its turns, steps its actions, its kind and worker, its whole time",
      roundUsage(cdir, 3), { round: 3, input: 3000, cached: 2700, output: 120, steps: 2, wall_s: 305, tools_s: 0, model: null, kind: "codex", worker: "codex codex-cli 0.180.0" });

    // A Vibe round's folder as it was before kinds: no worker.json, its export and its stream.
    const vdir = path.join(tmp, "round-vibe");
    fs.mkdirSync(path.join(vdir, "vibe"), { recursive: true });
    fs.writeFileSync(path.join(vdir, "vibe/export.json"), JSON.stringify({ usage: { input_tokens: 10, cached_input_tokens: 5, output_tokens: 2 }, steps: 3,
      started_at: "2026-12-27T10:00:00.000Z", ended_at: "2026-12-27T10:01:40.000Z", config: { active_model: "m" } }));
    fs.writeFileSync(path.join(vdir, "stream.jsonl"), '{"type":"effect","createdAt":1000,"updatedAt":61000}\n');
    eq("a Vibe round from before kinds is read as it was, and says vibe",
      roundUsage(vdir, 1), { round: 1, input: 10, cached: 5, output: 2, steps: 3, wall_s: 100, tools_s: 60, model: "m", kind: "vibe", worker: null });
    eq("a folder with nothing of a coding agent's has no cost", roundUsage(path.join(tmp, "round-none"), 1), null);
    eq("the kind of a command is known by its name", [kindOf("vibe"), kindOf("/usr/local/bin/codex"), kindOf("other")], ["vibe", "codex", null]);

    // The run script each kind is started with (tools/lab/src/kinds.ts writes it for work.sh).
    const vsh = runScript({ kind: "vibe", dir: "/d", clone: "/c", prompt: "/p", turns: 60, seconds: 3600, root: "/r", worker: "vibe" });
    check("Vibe's run script is its headless mode with the task's turns and time limit",
      vsh.includes("--prompt-file '/p'") && vsh.includes("--workdir '/c'") && vsh.includes("--max-turns 60") && vsh.includes("--time-limit 3600") && vsh.includes("--output streaming"), vsh);
    const csh = runScript({ kind: "codex", dir: "/d", clone: "/c", prompt: "/p", turns: 60, seconds: 3600, root: "/r", worker: "codex" });
    check("Codex's run script is codex exec: the prompt on stdin, the clone as its root, JSON events, full access, approvals never asked",
      csh.includes("exec --json") && csh.includes("-C '/c'") && csh.includes("-s danger-full-access") && csh.includes("approval_policy=never") && csh.includes("< '/p'"), csh);
    check("Codex's run script keeps the time limit itself (it has no flag) and ends the whole group with the session",
      csh.includes("sleep 3600") && csh.includes("kill -TERM") && csh.includes("trap '"), csh);

    // The Codex run script, run for real against a fake codex on the PATH: the watchdog ends a
    // run at its seconds, a cancel (TERM to the script) ends it, a clean run leaves its status,
    // and nothing of it is left running in any case.
    {
      const mech = path.join(tmp, "mech");
      fs.mkdirSync(path.join(mech, "bin"), { recursive: true });
      fs.mkdirSync(path.join(mech, "clone"), { recursive: true });
      fs.writeFileSync(path.join(mech, "PROMPT.md"), "words\n");
      const fakeCodex = (body: string) => { fs.writeFileSync(path.join(mech, "bin/codex"), `#!/bin/bash\n${body}\n`); fs.chmodSync(path.join(mech, "bin/codex"), 0o755); };
      const env = { ...process.env, PATH: `${path.join(mech, "bin")}:${process.env.PATH ?? ""}` };
      const gen = (seconds: number) => spawnSync(process.execPath, [path.join(REPO_ROOT, "tools/lab/src/kinds.ts"), "run-sh", "codex", mech, path.join(mech, "clone"), path.join(mech, "PROMPT.md"), "60", String(seconds), REPO_ROOT, "codex"], { env, encoding: "utf8" });
      const leftovers = () => spawnSync("ps", ["axo", "pid=,command="], { encoding: "utf8" }).stdout.split("\n").filter((l) => l.includes(mech) && !l.includes("ps axo"));
      const clean = () => { for (const f of ["status", "status.codex", "stream.jsonl", "session.log", "run.sh"]) fs.rmSync(path.join(mech, f), { force: true }); };

      // The time limit: a fake codex that sleeps a minute is ended at two seconds.
      fakeCodex('echo \'{"type":"turn.started"}\'\nsleep 60 &\nwait $!');
      clean();
      eq("the run script is written", gen(2).status, 0);
      const t0 = Date.now();
      const limited = spawnSync("bash", [path.join(mech, "run.sh")], { env, encoding: "utf8", timeout: 40000 });
      const took = (Date.now() - t0) / 1000;
      check("the watchdog ends the run at its seconds, not the fake's minute", took < 30 && fs.readFileSync(path.join(mech, "status"), "utf8").trim() === "143", [took, limited.status, limited.stderr?.slice(0, 200)]);
      check("its events are kept, and the log says the limit was reached", fs.readFileSync(path.join(mech, "stream.jsonl"), "utf8").includes('"turn.started"') && fs.readFileSync(path.join(mech, "session.log"), "utf8").includes("the time limit"), fs.readFileSync(path.join(mech, "session.log"), "utf8").slice(0, 200));
      await new Promise((r) => setTimeout(r, 500));
      eq("and nothing of it is left running", leftovers(), []);

      // A cancel: TERM to the run script ends the run and its watchdog with it.
      clean();
      eq("the run script is written again", gen(120).status, 0);
      const child = spawn("bash", [path.join(mech, "run.sh")], { env, stdio: "ignore" });
      await new Promise((r) => setTimeout(r, 1500));
      child.kill("SIGTERM");
      await new Promise<void>((r) => child.on("exit", () => r()));
      await new Promise((r) => setTimeout(r, 500));
      eq("a cancel leaves nothing of it running either", leftovers(), []);

      // A clean run: the fake exits 0 at once, and the status says so.
      fakeCodex('echo \'{"type":"turn.completed","usage":{"input_tokens":5,"cached_input_tokens":4,"output_tokens":2}}\'\nexit 0');
      clean();
      eq("the run script is written a third time", gen(120).status, 0);
      const done = spawnSync("bash", [path.join(mech, "run.sh")], { env, encoding: "utf8", timeout: 40000 });
      eq("a clean run leaves its own status", [done.status, fs.readFileSync(path.join(mech, "status"), "utf8").trim()], [0, "0"]);
      await new Promise((r) => setTimeout(r, 500));
      eq("and nothing is left running", leftovers(), []);
    }
  }
} catch (e) {
  failed++;
  console.log(`FAIL the server's checks threw: ${(e as Error).stack}`);
}
await dash.close();

// ---- the Floor page's answer (#224): /api/floor for a fixture with a working task, a queued
// one, an idle machine, an undecided proposal and a task ended with a cost ----
{
  const fdb = path.join(tmp, "floor.db");
  const t0 = Math.floor(Date.now() / 1000);
  const fx = openDb(fdb);
  const agent = (name: string, can: string, spec: string, lastSeen: number) =>
    fx.prepare("INSERT INTO agents (name, local, protocol, spec, can, registered, last_seen) VALUES (?, 0, 1, ?, ?, ?, ?)").run(name, spec, can, t0 - 90000, lastSeen);
  agent("far", JSON.stringify({ work: true, tests: true, targets: ["lane"] }), JSON.stringify({ worker: { kind: "vibe", command: "vibe", version: "1.2.3" }, azahar: { version: "2127.1.1", renderer: { name: "software", api: 0 } } }), t0);
  agent("codex-one", JSON.stringify({ work: true }), JSON.stringify({ worker: { kind: "codex", command: "codex", version: "0.1.0" } }), t0);
  agent("idle-one", JSON.stringify({ work: true }), JSON.stringify({ worker: { kind: "codex", command: "codex", version: "0.1.0" } }), t0);
  agent("off-one", JSON.stringify({ work: true }), "{}", t0 - 3600);
  agent("lanes-only", JSON.stringify({ tests: true, targets: ["lane"] }), "{}", t0);   // no coding agent: takes no tasks
  const task = (id: number, who: string, status: string, f: { created: number; started?: number | null; ended?: number | null; round?: number; minutes?: number; issue?: number | null; branch?: string; usage?: string | null; title?: string; out_dir?: string | null }) =>
    fx.prepare(`INSERT INTO tasks (id, created, title, goal, done_when, branch, agent, turns, status, round, started, ended, issue, issue_url, minutes, usage, out_dir)
      VALUES (?, ?, ?, 'g', 'd', ?, ?, 60, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, f.created, f.title ?? `Task ${id}`, f.branch ?? `task/t${id}`, who, status, f.round ?? 0, f.started ?? null, f.ended ?? null,
      f.issue ?? null, f.issue ? `https://example.invalid/${f.issue}` : null, f.minutes ?? 60, f.usage ?? null, f.out_dir ?? null);
  // (The working tasks' round folders, as their kinds leave them while the rounds run: a Codex
  // round's worker.json and its events, each turn.completed carrying its tokens; a Vibe round's,
  // whose export.json is written only when the round ends, so its cost is not known yet.)
  const codexRound = path.join(tmp, "floor-round-codex");
  fs.mkdirSync(codexRound, { recursive: true });
  fs.writeFileSync(path.join(codexRound, "worker.json"), JSON.stringify({ kind: "codex", command: "codex", version: "0.1.0", started: (t0 - 600) * 1000 }));
  fs.writeFileSync(path.join(codexRound, "stream.jsonl"), [
    JSON.stringify({ type: "thread.started" }),
    JSON.stringify({ type: "turn.completed", usage: { input_tokens: 12000, cached_input_tokens: 2000, output_tokens: 3000 } }),
    JSON.stringify({ type: "turn.completed", usage: { input_tokens: 8000, cached_input_tokens: 0, output_tokens: 1000 } }),
  ].join("\n") + "\n");
  const vibeRound = path.join(tmp, "floor-round-vibe");
  fs.mkdirSync(vibeRound, { recursive: true });
  fs.writeFileSync(path.join(vibeRound, "worker.json"), JSON.stringify({ kind: "vibe", command: "vibe", version: "3.2.9", started: (t0 - 600) * 1000 }));
  fs.writeFileSync(path.join(vibeRound, "stream.jsonl"), JSON.stringify({ type: "message", role: "assistant" }) + "\n");
  task(1, "far", "working", { created: t0 - 7200, started: t0 - 600, round: 2, minutes: 60, issue: 224, title: "Working task", out_dir: vibeRound });
  task(6, "codex-one", "working", { created: t0 - 1200, started: t0 - 600, round: 1, title: "Codex task", out_dir: codexRound });
  task(2, "far", "offered", { created: t0 - 3600, title: "Queued task" });
  task(3, "far", "done", { created: t0 - 10000, started: t0 - 9000, ended: t0 - 3600, round: 1, title: "Done task",
    usage: JSON.stringify([{ round: 1, input: 1500000, cached: 0, output: 42000, steps: 10, wall_s: 5400, tools_s: 600, model: null, kind: "vibe", worker: null }]) });
  task(4, "off-one", "failed", { created: t0 - 20000, started: t0 - 19000, ended: t0 - 7200, title: "Failed task" });
  // (A task offered again as a resume before it cleared the last round's started left it — rows
  // in the lab's own data still are — no span of it in the timeline: a machine is not at a task
  // that waits for it.)
  task(5, "far", "offered", { created: t0 - 30000, started: t0 - 25000, round: 1, title: "Queued again" });
  fx.prepare("INSERT INTO messages (thread, author, text, created) VALUES ('task-1', 'far', ?, ?)").run("Took the task again (round 2).\nWorking on it.", t0 - 300);
  fx.prepare("INSERT INTO proposals (id, created, author, about, title, text, status) VALUES (1, ?, 'far', 'lab', 'A proposal waiting', 'words', 'proposed')").run(t0 - 5000);
  fx.prepare("INSERT INTO proposals (id, created, author, about, title, text, status, decided_by, decided) VALUES (2, ?, 'chief', '3ds-d2', 'Passed to the owner', 'words', 'escalated', 'chief', ?)").run(t0 - 6000, t0 - 4000);
  fx.prepare("INSERT INTO test_jobs (id, created, label, agent, commit_asked, lanes, status, started) VALUES (1, ?, '', 'lanes-only', 'abcdef1234567890', ?, 'running', ?)").run(t0 - 2000, JSON.stringify(["aot"]), t0 - 1200);
  // (A machine whose last update was refused, and the lab's own last update refused: both shown.)
  fx.prepare("UPDATE agents SET updated = ? WHERE name = 'far'").run(JSON.stringify({ at: t0 - 100, ok: true, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", said: "Fast-forward", restarts: false, refused: "SyntaxError: Unexpected token ';'" }));
  fx.close();
  fs.mkdirSync(path.join(tmp, "floor-root/build/lab"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "floor-root/build/lab/lab-update.json"), JSON.stringify({ at: t0 - 50, ok: true, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", said: "Fast-forward", restarts: false, refused: "the new code did not come up on a spare port" }));

  let prsAsked = 0;
  const floorDash = await startServer({ port: 0, db: fdb, root: path.join(tmp, "floor-root"), sessionCmd: fake, localName: "host-one", localSpec: { spec: {}, can: { targets: ["lane"] } },
    prs: () => { prsAsked++; return [{ number: 239, title: "A pull request", branch: "task/x", url: "https://example.test/239", checks: "checks passing" }]; } });
  base = `http://127.0.0.1:${floorDash.port}`;
  try {
    // (A running experiment of the host's own is inserted after the start: begin() fails the ones
    // a server before it left running, as it should.)
    const fx2 = openDb(fdb);
    fx2.prepare("INSERT INTO experiments (id, created, label, target, profile, mode, seconds, runs, status, started, agent) VALUES (9, ?, 'host lane run', 'lane', 'hammerdin-baal', 'held', 600, 1, 'running', ?, NULL)").run(t0 - 5000, t0 - 4000);
    fx2.close();

    const f = await get("/api/floor");
    check("GET /api/floor answers, with its 24-hour window", f.status === 200 && f.json.now >= t0 && f.json.from === f.json.now - 86400, f.json);
    const machines = f.json.machines as any[];
    eq("the machines that take tasks: not the host, not one without a coding agent", machines.map((m) => m.name).sort(), ["codex-one", "far", "idle-one", "off-one"]);
    const far = machines.find((m) => m.name === "far");
    eq("the working task: title, issue, time given, round, started; the machine online, its coding agent, its renderer",
      [far.task.id, far.task.title, far.task.issue, far.task.minutes, far.task.round, far.task.started, far.online, far.worker.kind, far.renderer],
      [1, "Working task", 224, 60, 2, t0 - 600, true, "vibe", "software"]);
    eq("the last note in its thread", [far.task.last.author, far.task.last.text, far.task.last.created], ["far", "Took the task again (round 2).\nWorking on it.", t0 - 300]);
    eq("a Vibe round's cost is not known yet (its export is written when the round ends)", far.task.cost, null);
    const codexOne = machines.find((m) => m.name === "codex-one");
    eq("a Codex round's cost so far, read from its events", [codexOne.task.id, codexOne.task.cost], [6, { input: 20000, output: 4000 }]);
    eq("the tasks queued behind it, in order", far.queued.map((q: any) => [q.id, q.title]), [[2, "Queued task"], [5, "Queued again"]]);
    const idleOne = machines.find((m) => m.name === "idle-one");
    eq("an idle machine: connected, nothing at, nothing queued, no renderer said", [idleOne.online, idleOne.task, idleOne.queued.length, idleOne.tests, idleOne.tests_queued, idleOne.experiment, idleOne.renderer], [true, null, 0, null, 0, null, null]);
    eq("a machine not heard from is not online", machines.find((m) => m.name === "off-one").online, false);
    eq("a machine whose last update was refused is shown as could not update", machines.find((m) => m.name === "far").could_not_update, "SyntaxError: Unexpected token ';'");
    eq("a machine with no refusal shows none", machines.find((m) => m.name === "idle-one").could_not_update, null);
    eq("no update is waiting", f.json.update_waiting, null);
    eq("the host's own last update refused is shown", f.json.host.could_not_update, "the new code did not come up on a spare port");
    eq("the host's last update: when, and to which commit", f.json.host.updated, { at: t0 - 50, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", ok: true });
    eq("the open pull requests, with their checks' state", f.json.prs,
      [{ number: 239, title: "A pull request", branch: "task/x", url: "https://example.test/239", checks: "checks passing" }]);
    // (The page redraws every ten seconds; the ask goes out at most once in five minutes.)
    await get("/api/floor");
    eq("the pull requests are asked at most once in five minutes", prsAsked, 1);
    eq("the host, and what it runs now", [f.json.host.name, f.json.host.running.map((r: any) => [r.kind, r.id, r.target, r.label])],
      ["host-one", [["experiment", 9, "lane", "host lane run"]]]);
    eq("what waits: the undecided proposals, and the failed task",
      [f.json.waits.proposals.map((p: any) => [p.id, p.status, p.title, p.author]), f.json.waits.tasks.map((t: any) => [t.id, t.status, t.agent])],
      [[[1, "proposed", "A proposal waiting", "far"], [2, "escalated", "Passed to the owner", "chief"]], [[4, "failed", "off-one"]]]);
    eq("today: the tasks ended in the last 24 hours, with the cost where it is known",
      f.json.today.tasks.map((t: any) => [t.id, t.status, t.branch, t.cost]),
      [[3, "done", "task/t3", { input: 1500000, output: 42000 }], [4, "failed", "task/t4", null]]);
    eq("the day's sum by machine",
      f.json.today.by_machine.map((s: any) => [s.agent, s.tasks, s.done, s.failed, s.seconds, s.input, s.output, s.costed]),
      [["far", 1, 1, 0, 5400, 1500000, 42000, 1], ["off-one", 1, 0, 1, 11800, 0, 0, 0]]);
    const rows = f.json.timeline.rows as any[];
    eq("a timeline row a registered machine, the host marked local", rows.map((r) => [r.machine, r.local]),
      [["host-one", true], ["codex-one", false], ["far", false], ["idle-one", false], ["lanes-only", false], ["off-one", false]]);
    eq("far's spans: the ended task's and the running one's, in time's order, clipped to the window",
      rows.find((r) => r.machine === "far").spans.map((s: any) => [s.kind, s.ref, s.from, s.to]),
      [["task", 3, t0 - 9000, t0 - 3600], ["task", 1, t0 - 600, f.json.now]]);
    eq("a resumed task, offered again, gives no span", rows.find((r) => r.machine === "far").spans.some((s: any) => s.ref === 5), false);
    eq("a tests job's span on the machine that runs it", rows.find((r) => r.machine === "lanes-only").spans.map((s: any) => [s.kind, s.ref]), [["tests", 1]]);
    eq("the host's experiment span", rows.find((r) => r.machine === "host-one").spans.map((s: any) => [s.kind, s.ref]), [["experiment", 9]]);
    eq("an idle machine has no spans", rows.find((r) => r.machine === "idle-one").spans, []);
  } finally {
    await floorDash.close();
  }
}

// ---- the Floor's open pull requests where the ask fails: not known, and not asked again ----
{
  let asked = 0;
  const d = await startServer({ port: 0, db: path.join(tmp, "floor.db"), root: path.join(tmp, "floor-root"), sessionCmd: fake, localName: "host-one",
    prs: () => { asked++; throw new Error("gh is not here"); } });
  base = `http://127.0.0.1:${d.port}`;
  try {
    const f = await get("/api/floor");
    await get("/api/floor");
    eq("the pull requests are not known where the ask fails, and the failure is kept for the five minutes", [f.json.prs, asked], [null, 1]);
  } finally {
    await d.close();
  }
}

fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${failed ? "FAILED" : "ok"}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
