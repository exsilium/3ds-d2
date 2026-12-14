// The dashboard, end to end: a log parsed, ingested into a database of its own, and served.
//   node test/dash.ts
// The real logs under build/ are used where they are there (they are not in the repository); a
// small log written here is used always, so the test says something on any machine.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { stripTypeScriptTypes } from "node:module";
import { REPO_ROOT, SCHEMA_VERSION, getEvents, getSession, getWindows, openDb } from "../src/dash/db.ts";
import { ingestFile, ingestPath } from "../src/dash/ingest.ts";
import { parseLog, splitBuildId } from "../src/dash/parse.ts";
import { played, stats, summarize } from "../src/dash/metrics.ts";
import { startServer } from "../src/dash/server.ts";

let failed = 0, passed = 0;
function check(what: string, ok: boolean, got?: unknown): void {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${what}${got === undefined ? "" : `: got ${JSON.stringify(got)}`}`); }
}
function eq(what: string, got: unknown, want: unknown): void {
  check(`${what} is ${JSON.stringify(want)}`, JSON.stringify(got) === JSON.stringify(want), got);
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

// ---- the server ----
const dash = await startServer({ port: 0, db: dbFile });
const base = `http://127.0.0.1:${dash.port}`;
const get = async (p: string) => {
  const r = await fetch(base + p);
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* a page, not JSON */ }
  return { status: r.status, type: r.headers.get("content-type") ?? "", text, json };
};
const post = async (p: string, body: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as any };
};
try {
  const meta = await get("/api/meta");
  check("GET /api/meta", meta.status === 200 && meta.json.schema === SCHEMA_VERSION && meta.json.metrics.some((m: any) => m.key === "frames" && m.better === "higher"), meta.json);

  const list = await get("/api/sessions");
  const want = 1 + (long ? 1 : 0) + (emu ? 1 : 0);
  check("GET /api/sessions", list.status === 200 && list.json.length === want && list.json.every((s: any) => s.summary && Array.isArray(s.spark) && !("settings" in s)), list.json?.length);
  const madeId = list.json.find((s: any) => s.label === "made up").id;

  const one = await get(`/api/sessions/${madeId}`);
  check("GET /api/sessions/:id", one.status === 200 && one.json.windows.t.length === 5 && one.json.windows.frames[1] === 240 && one.json.events.length === 10 && one.json.session.settings["frame drawing"] === "core 2", one.json?.summary);
  check("a column the log never had is left out", !("level" in one.json.windows));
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
} catch (e) {
  failed++;
  console.log(`FAIL the server's checks threw: ${(e as Error).stack}`);
}
await dash.close();
fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${failed ? "FAILED" : "ok"}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
