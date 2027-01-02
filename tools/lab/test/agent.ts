// A lab and an agent together (#195): the agent registers with the lab's token, takes an experiment
// queued for it, runs it with the stand-in for the game's session (test/fake-session.mjs) in a
// folder of its own, and the lab has the run's files, its session and its character as if it had
// run it itself.
//   node test/agent.ts
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { startServer } from "../src/dash/server.ts";
import { mintToken } from "../src/dash/agents.ts";
import { openDb } from "../src/dash/db.ts";
import { checkEntryStart, ccacheDir, imageTag, startAgent } from "../src/agent/main.ts";
import { renderer } from "../src/agent/spec.ts";

// The test's agents are started with an environment of their own: nothing of LAB_* or D2_* is
// taken from outside. The machine running the test may itself be a lab round — its coding agent
// runs in a tmux server that took the lab's agent's whole environment (scripts/work-legs.sh) —
// and a variable such as LAB_UNDER_WAITER, which marks a process as a lab agent's working process
// under its waiter (src/restart.ts), leads one that merely inherited it: on an update it ends,
// expecting the waiter above to start the next in its place, and there is none. What the test
// means to set (D2_IMAGE_TAG, D2_CCACHE_DIR and LAB_UNDER_WAITER in the env probe below, the
// LAB_FETCH_* of the entry checks at the end) it sets itself.
for (const k of Object.keys(process.env)) if (/^(LAB_|D2_)/.test(k)) delete process.env[k];

let failed = 0, passed = 0;
function check(what: string, ok: boolean, got?: unknown): void {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${what}${got === undefined ? "" : `: got ${JSON.stringify(got)}`}`); }
}
function eq(what: string, got: unknown, want: unknown): void {
  check(`${what} is ${JSON.stringify(want)}`, JSON.stringify(got) === JSON.stringify(want), got);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-agent-"));
const labRoot = path.join(tmp, "lab"), farRoot = path.join(tmp, "far");
const fake = path.resolve(import.meta.dirname, "fake-session.mjs");
const machine = (host: string, ms: number) => ({ spec: { host, cpu: { model: `${host}'s`, cores: 4 }, memory_mb: 8192, bench: { single_ms: ms, work: "test" } }, can: { work: true, targets: ["lane", "azahar"], why_not: {}, tests: true } });

// (The branch the lab follows is where this says: nothing is asked of a remote here.)
let branchAt: string | null = null;
// (...and what differs between two of its commits: nothing is asked of git either. diffFrom says
// which commit a diff was asked from, so a test can see what a job was set against.)
let branchChanged: string[] | null = ["src/game/d2_native.cpp"];
let diffFrom: string | null = null;
// (The lab's first package, #224: a file of this test's, as a machine's own would be.)
const seedFile = path.join(tmp, "first-package.md");
fs.writeFileSync(seedFile, "# The package\n\nWork from the chief alone.\n");
// (The lab's own checkout, as the test says it is: its commit, what a pull of it gives, its server
// started again, and the check that the new code comes up on a spare port before it does.)
let labHead: string | null = null, labPulled = { ok: true, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", said: "Fast-forward" }, labRestarts = 0;
let labCheck = { ok: true, said: "" };
// (Whether a task's branch is already merged into its base at the remote, as the test says it is.)
let labMerged: ((branch: string, base: string) => boolean | null) | null = null;
const dash = await startServer({ port: 0, db: path.join(tmp, "lab.db"), root: labRoot, packageSeed: seedFile, head: () => labHead, pull: () => labPulled, restart: () => { labRestarts++; }, checkStart: async () => ({ ok: labCheck.ok, said: labCheck.said }), issue: (n: number) => (n === 224 ? { title: "The issue's title", url: "https://example.test/issues/224", text: "The whole of what is being built." } : null), merged: (b: string, base: string) => labMerged?.(b, base) ?? null, prs: () => null, sessionCmd: fake, packageCmd: path.resolve(import.meta.dirname, "fake-package.mjs"), localName: "labmac", localSpec: machine("labmac", 40),
  follow: { branch: "development", everyMs: 3600000, playSeconds: 30, log: () => {}, changed: async (from: string) => { diffFrom = from; return branchChanged; }, head: async () => { if (branchAt === "unreachable") throw new Error("ssh: connect to host: Operation timed out"); return branchAt; } } });
const base = `http://127.0.0.1:${dash.port}`;
const j = async (method: string, p: string, body?: unknown, token?: string) => {
  const r = await fetch(base + p, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, json };
};
async function until<T>(what: string, f: () => Promise<T | null | undefined | false>, ms = 20000): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) { check(`${what}, within ${ms} ms`, false); return null; }
    await sleep(60);
  }
}
const experiment = async (id: number) => (await j("GET", `/api/experiments/${id}?tail=5`)).json?.experiment;
const ended = (id: number, ms = 30000) => until(`experiment ${id} ends`, async () => { const e = await experiment(id); return e && !["queued", "running"].includes(e.status) ? e : null; }, ms);

let agent: ReturnType<typeof startAgent> | null = null;
try {
  // ---- the token ----
  // A machine has a token of its own, made on the lab's machine; an agent shows it once for a
  // session, and its calls carry the session's (#224).
  const farMade = mintToken(labRoot, "far");
  const machineToken = farMade.token;
  check("a machine's token is made for its owner alone, in a file of its name", machineToken.length >= 32 && path.basename(farMade.file) === "far" && (fs.statSync(farMade.file).mode & 0o077) === 0, fs.statSync(farMade.file).mode.toString(8));
  const open = async (t: string) => j("POST", "/api/agent/session", undefined, t);
  const session = async (name: string) => (await open(mintToken(labRoot, name).token)).json.token as string;
  eq("no session without a machine's token, or with what is none", [(await j("POST", "/api/agent/session")).status, (await open(machineToken.slice(0, -2) + "xx")).status], [401, 401]);
  const s0 = await open(machineToken);
  check("a machine's token opens a session of that machine's, with a token of its own and an end", s0.status === 200 && s0.json.agent === "far" && /^s[0-9a-f]{8}$/.test(s0.json.session) && s0.json.token !== machineToken && s0.json.expires > Date.now() / 1000, s0.json);
  const token = s0.json.token as string;
  eq("an agent's call without a token", (await j("POST", "/api/agent/register", { name: "far", protocol: 1 })).status, 401);
  eq("and with what is no session's", (await j("POST", "/api/agent/register", { name: "far", protocol: 1 }, token.slice(0, -2) + "xx")).status, 401);
  eq("a machine's own token opens a session and does nothing else", [(await j("POST", "/api/agent/register", { name: "far", protocol: 1 }, machineToken)).status, (await j("GET", "/api/agent/saves", undefined, machineToken)).status], [401, 401]);
  eq("an agent of another time's protocol", (await j("POST", "/api/agent/register", { name: "far", protocol: 99 }, token)).status, 409);
  eq("a name that is not the token's own: the lab's machine's, or another's", [(await j("POST", "/api/agent/register", { name: "labmac", protocol: 1 }, token)).status, (await j("POST", "/api/agent/register", { name: "other", protocol: 1 }, token)).status, (await j("POST", "/api/agent/poll", { name: "other" }, token)).status, (await j("GET", "/api/agent/other/package", undefined, token)).status], [403, 403, 403, 403]);
  check("no token is made for the lab's own machine to be called with", (() => { mintToken(labRoot, "labmac"); return true; })() && (await open(fs.readFileSync(path.join(labRoot, "build/lab/agent-tokens/labmac"), "utf8").trim())).status === 401);
  fs.rmSync(path.join(labRoot, "build/lab/agent-tokens/labmac"));
  eq("an agent that asks before it registered", (await j("POST", "/api/agent/poll", { name: "far" }, token)).status, 404);

  // ---- the lab's own machine is an agent ----
  const first = (await j("GET", "/api/agents")).json;
  eq("the agents before any registered: the lab's own", first.map((a: any) => [a.name, a.local, a.online, a.spec.bench?.single_ms]), [["labmac", true, true, 40]]);
  eq("the page is told its name", (await j("GET", "/api/meta")).json.local_agent, "labmac");

  // ---- what is refused when an experiment is asked for ----
  const ask = (more: Record<string, unknown>) => j("POST", "/api/experiments", { profile: "hammerdin-baal", target: "lane", seconds: 30, runs: 1, ...more });
  eq("an experiment for a machine that never registered", (await ask({ agent: "nobody" })).status, 404);
  eq("a commit for the lab's own machine", (await ask({ commit: "0123abc" })).status, 400);
  eq("a commit that is no hash", (await ask({ agent: "labmac", commit: "main" })).status, 400);

  // ---- the save folders a session starts from are the lab's to give ----
  fs.mkdirSync(path.join(labRoot, "dist/save/StartHere/save/Diablo II/Save"), { recursive: true });
  fs.writeFileSync(path.join(labRoot, "dist/save/StartHere/save/registry.txt"), "the lab's registry");
  fs.writeFileSync(path.join(labRoot, "dist/save/StartHere/save/Diablo II/Save/Hero.d2s"), "the lab's hero");
  // (The game's own files, as a lab has them: a machine with none is given them, #224. One of them
  // came part of the way before, and one is longer than a read.)
  fs.mkdirSync(path.join(labRoot, "dist/game"), { recursive: true });
  const big = Buffer.alloc(300000, "the lab's data. ");
  fs.writeFileSync(path.join(labRoot, "dist/game/Game.exe"), "the lab's game");
  fs.writeFileSync(path.join(labRoot, "dist/game/d2data.mpq"), big);
  fs.writeFileSync(path.join(labRoot, "dist/game/d2exp.mpq"), "the lab's expansion");
  fs.writeFileSync(path.join(labRoot, "dist/game/.hidden"), "not the game's");
  fs.mkdirSync(path.join(farRoot, "dist/game"), { recursive: true });
  fs.writeFileSync(path.join(farRoot, "dist/game/d2data.mpq.part"), big.subarray(0, 100000));
  fs.writeFileSync(path.join(farRoot, "dist/game/d2exp.mpq.part"), "what is not the lab's");
  fs.mkdirSync(path.join(labRoot, "dist/save/NotASave"), { recursive: true });
  fs.mkdirSync(path.join(labRoot, "dist/save/KeptHere/save"), { recursive: true });
  fs.writeFileSync(path.join(labRoot, "dist/save/KeptHere/save/registry.txt"), "the lab's");
  fs.mkdirSync(path.join(farRoot, "dist/save/KeptHere/save"), { recursive: true });
  fs.writeFileSync(path.join(farRoot, "dist/save/KeptHere/save/registry.txt"), "the agent's own");
  eq("the lab's saves are not for one without the token", [(await j("GET", "/api/agent/saves")).status, (await j("GET", "/api/agent/saves/StartHere")).status], [401, 401]);
  fs.writeFileSync(path.join(labRoot, "dist/dspfirm.cdc"), "the lab's firmware");
  fs.writeFileSync(path.join(labRoot, "dist/secret.txt"), "not for giving");
  eq("the saves it has to give, and the files", (await j("GET", "/api/agent/saves", undefined, token)).json, { names: ["KeptHere", "StartHere"], files: ["dspfirm.cdc"] });
  eq("a file the lab gives, and nothing else of its dist", [(await j("GET", "/api/agent/given/dspfirm.cdc", undefined, token)).status, (await j("GET", "/api/agent/given/secret.txt", undefined, token)).status, (await j("GET", "/api/agent/given/dspfirm.cdc")).status], [200, 404, 401]);
  eq("a folder that is no save, and a name that is no folder's", [(await j("GET", "/api/agent/saves/NotASave", undefined, token)).status, (await j("GET", "/api/agent/saves/..%2Fgame", undefined, token)).status], [404, 404]);

  // (Its own update, #224: what its pull says is the test's to give, its starting again is counted,
  // and the check that the new checkout starts is faked ok — this root has no entry of its own;
  // the real check is tested below, with a checkout whose entry is broken on purpose.)
  let pulled = { ok: true, from: "", to: "", said: "" }, restarts = 0;
  let farCheck = { ok: true, said: "" };
  const startFar = () => startAgent({ server: base, name: "far", token: machineToken, root: farRoot, cmd: fake, packageCmd: path.resolve(import.meta.dirname, "fake-package.mjs"), testsCmd: path.resolve(import.meta.dirname, "fake-tests.mjs"), described: machine("far", 90), fetchSaves: true, pollMs: 150, syncMs: 250, log: () => {}, pull: () => pulled, checkStart: () => ({ ok: farCheck.ok, said: farCheck.said }), restart: () => { restarts++; }, workCmd: path.resolve(import.meta.dirname, "fake-work.mjs"), viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
  agent = startFar();
  await until("the agent registers", async () => ((await j("GET", "/api/agents")).json as any[]).some((a) => a.name === "far" && a.online && !a.local));
  eq("the agent has the save it lacked, whole", [fs.readFileSync(path.join(farRoot, "dist/save/StartHere/save/registry.txt"), "utf8"), fs.readFileSync(path.join(farRoot, "dist/save/StartHere/save/Diablo II/Save/Hero.d2s"), "utf8")], ["the lab's registry", "the lab's hero"]);
  eq("and the file the lab gives", fs.readFileSync(path.join(farRoot, "dist/dspfirm.cdc"), "utf8"), "the lab's firmware");
  // The game's files, to a machine that had none.
  eq("the agent has the game's files it lacked: one from its start, one gone on with, one begun again where what had come was not the lab's, and nothing else",
    [fs.readFileSync(path.join(farRoot, "dist/game/Game.exe"), "utf8"), fs.readFileSync(path.join(farRoot, "dist/game/d2data.mpq")).equals(big), fs.readFileSync(path.join(farRoot, "dist/game/d2exp.mpq"), "utf8"), fs.readdirSync(path.join(farRoot, "dist/game")).sort()],
    ["the lab's game", true, "the lab's expansion", ["Game.exe", "d2data.mpq", "d2exp.mpq"]]);
  {
    const list = await j("GET", "/api/agent/game", undefined, token);
    check("the lab says what they are: names, sizes and sums, the hidden one left out", list.status === 200 && list.json.files.map((f: any) => f.name).join() === "Game.exe,d2data.mpq,d2exp.mpq" && list.json.files[1].size === 300000 && /^[0-9a-f]{64}$/.test(list.json.files[1].sha256), list.json);
    const get = (name: string, t?: string, range?: string) => fetch(`${base}/api/agent/game/${name}`, { headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), ...(range ? { range } : {}) } });
    eq("they are for a session of a machine that has a token, and for no one else", [(await j("GET", "/api/agent/game")).status, (await get("Game.exe")).status, (await get("Game.exe", machineToken)).status, (await get("Game.exe", "s.none")).status], [401, 401, 401, 401]);
    const tail = await get("d2data.mpq", token, "bytes=299990-");
    eq("a file from a place on", [tail.status, tail.headers.get("content-range"), (await tail.text()).length], [206, "bytes 299990-299999/300000", 10]);
    eq("no file that is not the game's folder's own", [(await get(".hidden", token)).status, (await get(encodeURIComponent("../save/StartHere/save/registry.txt"), token)).status, (await get("nothing.mpq", token)).status, (await get("d2data.mpq", token, "bytes=300001-")).status], [400, 400, 404, 416]);
  }
  eq("and its own of the same name is left as it was", fs.readFileSync(path.join(farRoot, "dist/save/KeptHere/save/registry.txt"), "utf8"), "the agent's own");
  eq("a console for another machine", (await ask({ agent: "far", target: "console", host: "192.168.1.20" })).status, 400);

  // ---- a run on the agent ----
  // (Two runs, four seconds of the stand-in: time for its record and a picture to come while it goes.)
  const made = await ask({ agent: "far", runs: 2, label: "a far run" });
  eq("an experiment for the agent is taken", [made.status, made.json?.agent, made.json?.status], [200, "far", "queued"]);
  const id = made.json.id as number;
  const live = await until("the far run's record comes while it runs", async () => {
    const d = (await j("GET", `/api/experiments/${id}?tail=5`)).json;
    return d?.experiment?.status === "running" && d.record?.latest && d.shot ? d : null;
  });
  if (live) {
    eq("its machine, kept with it from the start", JSON.parse(live.experiment.agent_spec).bench.single_ms, 90);
    const pic = await fetch(base + live.shot.url);
    check("a picture of the far run is served while it runs", pic.status === 200 && (pic.headers.get("content-type") ?? "") === "image/png", pic.status);
    check("the agents say who runs it", ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "far")?.running === id);
  }
  const done = await ended(id);
  if (done) {
    eq("the far run ended", [done.status, done.error, done.exit_status], ["done", null, 0]);
    const dir = done.out_dir as string;
    check("its folder is the lab's own", dir.startsWith(path.join(labRoot, "build/lab/experiments")), dir);
    eq("the files the run left are all here", ["game.log", "lab.log", "events.jsonl", "session.json", "runner.log"].map((f) => fs.existsSync(path.join(dir, f))), [true, true, true, true, true]);
    const mine = fs.readdirSync(path.join(farRoot, "build/lab/agent/jobs")).map((d) => path.join(farRoot, "build/lab/agent/jobs", d))[0];
    eq("each as the agent has it", ["game.log", "lab.log", "events.jsonl"].map((f) => fs.readFileSync(path.join(dir, f)).equals(fs.readFileSync(path.join(mine, f)))), [true, true, true]);
    eq("its pictures too", fs.readdirSync(path.join(dir, "shots")).sort(), fs.readdirSync(path.join(mine, "shots")).sort());
    const s = (await j("GET", `/api/sessions/${done.session_id}`)).json?.session;
    eq("its session says where it was measured", s?.agent, "far");
    check("what it ran is said", typeof done.ran_dirty === "number" || done.ran_commit === null, [done.ran_commit, done.ran_dirty]);
  }

  // ---- the lab's own machine runs as before, named ----
  const near = await ask({ label: "a near run" });
  eq("an experiment with no machine named is the lab's own", [near.status, near.json?.agent], [200, "labmac"]);
  const nearDone = await ended(near.json.id);
  if (nearDone) {
    eq("the near run ended", [nearDone.status, JSON.parse(nearDone.agent_spec).bench.single_ms], ["done", 40]);
    if (done && nearDone.session_id !== done.session_id) {
      const c = (await j("GET", `/api/compare?ids=${nearDone.session_id},${done.session_id}`)).json;
      eq("two machines' sessions compared: said, and not judged", [c.machines, c.other_machine, c.metrics.every((m: any) => m.diff[1] == null || m.diff[1].verdict == null)], [["labmac", "far"], [false, true], true]);
    }
  }

  // ---- a character goes out with the run and comes back ----
  const chars = path.join(labRoot, "build/lab/chars");
  fs.mkdirSync(path.join(chars, "testpal/save/Diablo II/Save"), { recursive: true });
  fs.writeFileSync(path.join(chars, "testpal/save/Diablo II/Save/testpal.d2s"), "the lab's save");
  fs.writeFileSync(path.join(chars, "testpal/char.json"), JSON.stringify({ runs: 1 }));
  const out = await ask({ agent: "far", character: "testpal", runs: 2, label: "with a character" });
  eq("an experiment with a character for the agent", out.status, 200);
  const again = await ask({ character: "testpal" });
  check("the same character is not given out twice", again.status === 409 && /is out with experiment/.test(again.json?.error ?? ""), again.json);
  await until("the character is on the agent", async () => fs.existsSync(path.join(farRoot, "build/lab/chars/testpal/save/Diablo II/Save/testpal.d2s")));
  // (What the game would do to it there.)
  fs.writeFileSync(path.join(farRoot, "build/lab/chars/testpal/save/Diablo II/Save/testpal.d2s"), "the save after the far run");
  const back = await ended(out.json.id);
  if (back) {
    eq("the run with the character ended", back.status, "done");
    eq("the character is the lab's again, as the run left it", fs.readFileSync(path.join(chars, "testpal/save/Diablo II/Save/testpal.d2s"), "utf8"), "the save after the far run");
    eq("with its other files", fs.existsSync(path.join(chars, "testpal/char.json")), true);
    eq("and the one before is kept aside", fs.readdirSync(chars).filter((d) => /^testpal\.\d{8}T\d{6}Z$/.test(d)).length, 1);
    eq("it may go out again", (await ask({ character: "testpal", agent: "far" })).status, 200);
  }
  // (That last one runs now; it is let end before the next case.)
  await until("the agent is free", async () => { const l = (await j("GET", "/api/experiments")).json as any[]; return l.every((e) => !["queued", "running"].includes(e.status)); }, 30000);

  // ---- a profile made in the lab's page goes with the run ----
  const own = path.join(labRoot, "build/lab/profiles");
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, "mine-test.json"), JSON.stringify({ about: "made here", mode: "held", otherwise: "", class: "Paladin", own: true, config: { "Config.LifeChicken": 40, "Scripts.Baal": true }, append: ["never();"] }));
  fs.writeFileSync(path.join(own, "mine-bad.json"), JSON.stringify({ about: "written by hand", mode: "held", otherwise: "", class: "Paladin", own: true, config: { "Config.X; evil()": 1 } }));
  const mineRun = await ask({ agent: "far", profile: "mine-test", label: "a profile of the lab's own" });
  eq("an experiment with a profile made in the page, for the agent", mineRun.status, 200);
  const mineDone = await ended(mineRun.json.id);
  eq("it ran there", mineDone?.status, "done");
  const taken = JSON.parse(fs.readFileSync(path.join(farRoot, "build/lab/profiles/mine-test.json"), "utf8"));
  eq("the agent has the profile, its settings and nothing that is not one", [taken.class, taken.config, taken.append, taken.own], ["Paladin", { "Config.LifeChicken": 40, "Scripts.Baal": true }, undefined, true]);
  const badRun = await ask({ agent: "far", profile: "mine-bad", label: "a profile that is no profile" });
  const badDone = badRun.status === 200 ? await ended(badRun.json.id) : null;
  check("a profile whose setting is no name is refused where it would run", badRun.status !== 200 || (badDone?.status === "failed" && /not a setting's name/.test(badDone.error ?? "")), [badRun.status, badDone?.status, badDone?.error]);
  eq("and is not kept there", fs.existsSync(path.join(farRoot, "build/lab/profiles/mine-bad.json")), false);

  // ---- a named commit's package, built before a run in Azahar ----
  eq("a commit for the lane", (await ask({ agent: "far", commit: "abc1234" })).status, 400);
  eq("a commit and a package beside it", (await ask({ agent: "far", target: "azahar", commit: "abc1234", cia: "some.cia" })).status, 400);
  const atCommit = await ask({ agent: "far", target: "azahar", commit: "abc1234", label: "at a commit" });
  eq("a commit for a run in Azahar on the agent", [atCommit.status, atCommit.json?.commit_asked], [200, "abc1234"]);
  const atDone = await ended(atCommit.json.id);
  if (atDone) {
    eq("it ran, and says the commit it ran", [atDone.status, atDone.ran_commit, atDone.ran_dirty], ["done", "abc1234", 0]);
    eq("what the build said is with the run", fs.readFileSync(path.join(atDone.out_dir, "package.txt"), "utf8"), "fake-package: commit abc1234\n");
    check("the session was given the commit's package", /3ds-d2-aot-fake-abc1234\.cia/.test(fs.readFileSync(path.join(atDone.out_dir, "session.json"), "utf8") + fs.readFileSync(path.join(atDone.out_dir, "lab.log"), "utf8")), fs.readFileSync(path.join(atDone.out_dir, "session.json"), "utf8"));
  }
  const noBuild = await ask({ agent: "far", target: "azahar", commit: "bad0bad", label: "a commit that does not build" });
  const noDone = await ended(noBuild.json.id);
  check("a commit whose package is not built fails, with what the build said", noDone?.status === "failed" && /was not built/.test(noDone.error ?? "") && /the build failed/.test(fs.readFileSync(path.join(noDone.out_dir, "package.txt"), "utf8")), [noDone?.status, noDone?.error]);

  // ---- cancelled from the lab ----
  const long = await ask({ agent: "far", runs: 8, label: "to cancel" });
  await until("the long run is running", async () => (await experiment(long.json.id))?.status === "running");
  eq("cancel", (await j("POST", `/api/experiments/${long.json.id}/cancel`, {})).status, 200);
  await until("the agent stops its run", async () => agent!.idle(), 20000);
  eq("the cancelled run stays cancelled", (await experiment(long.json.id))?.status, "cancelled");

  // ---- a path outside the experiment's folder ----
  const stay = await ask({ agent: "far", runs: 3, label: "paths" });
  await until("it runs", async () => (await experiment(stay.json.id))?.status === "running");
  const put = async (rel: string) => (await fetch(`${base}/api/agent/far/jobs/${stay.json.id}/file?path=${encodeURIComponent(rel)}&offset=0`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: "x" })).status;
  eq("files outside the folder are refused", [await put("../outside.txt"), await put("/etc/x"), await put("a/../../b"), await put("shots/ok.txt")], [400, 400, 400, 200]);
  eq("another agent's experiment is not this one's", (await fetch(`${base}/api/agent/other/jobs/${stay.json.id}/file?path=x&offset=0`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: "x" })).status, 403);
  await ended(stay.json.id);

  // ---- the package an agent is given (#224) ----
  {
    const shown = async () => (await j("GET", "/api/package")).json as any;
    const s0 = await shown();
    eq("the lab's first package is the file its machine has", [s0.common?.version, s0.common?.text.startsWith("# The package"), s0.versions.length], [1, true, 1]);
    await until("an agent with no work asks for the package", async () => (await shown()).agents.find((a: any) => a.name === "far")?.current === true, 30000);
    const far0 = (await shown()).agents.find((a: any) => a.name === "far");
    check("the lab says which version it was given", far0?.given?.common === 1 && far0.given.own === 0, far0);
    const dir = path.join(farRoot, "build/lab/agent/package");
    eq("the agent keeps it on its machine, with the versions it is of", [fs.readFileSync(path.join(dir, "PACKAGE.md"), "utf8") === s0.common.text, JSON.parse(fs.readFileSync(path.join(dir, "versions.json"), "utf8"))], [true, { common: 1, own: 0 }]);
    eq("a package without the lab's token is not given", (await fetch(`${base}/api/agent/far/package`)).status, 401);
    eq("the same text is no new version", (await j("POST", "/api/package", { text: s0.common.text })).json.version, 1);
    eq("an empty common package", (await j("POST", "/api/package", { text: "  " })).status, 400);
    eq("a package for an agent that never registered", (await j("POST", "/api/package", { scope: "nobody", text: "x" })).status, 404);
    eq("a package that holds the lab's token", (await j("POST", "/api/package", { text: `the token is ${token}` })).status, 400);
    const v2 = await j("POST", "/api/package", { text: s0.common.text + "\nOne more rule.\n", note: "a rule added" });
    eq("a changed text is the next version, with its note", [v2.json.version, v2.json.note], [2, "a rule added"]);
    eq("an agent's own text beside it", (await j("POST", "/api/package", { scope: "far", text: "This machine has no emulator.\n" })).json.version, 1);
    check("until it asks again the lab says the agent has an earlier one", (await shown()).agents.find((a: any) => a.name === "far").current === false);
    await until("the agent takes the new versions the next time it has no work", async () => (await shown()).agents.find((a: any) => a.name === "far")?.current === true, 30000);
    const text = fs.readFileSync(path.join(dir, "PACKAGE.md"), "utf8");
    check("its one text is the common one and then its own, under the machine's name", text.includes("One more rule.") && text.includes("# For this machine (far)") && text.trimEnd().endsWith("This machine has no emulator."), text.slice(-200));
    eq("an earlier version can still be read", (await j("GET", "/api/package/common/1")).json.text, s0.common.text);
    eq("a version there is none of", (await j("GET", "/api/package/common/9")).status, 404);
    eq("its own emptied: it has none again", (await j("POST", "/api/package", { scope: "far", text: "" })).json.version, 2);
    await until("and the agent's own file goes", async () => !fs.existsSync(path.join(dir, "own.md")), 30000);
  }

  // ---- an agent asked to update itself (#224) ----
  {
    const far = async () => ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "far");
    eq("an update of a machine that never registered", (await j("POST", "/api/agents/nobody/update", {})).status, 404);
    eq("an update of the lab's own machine", (await j("POST", "/api/agents/labmac/update", {})).status, 409);
    pulled = { ok: false, from: "aaaaaaaaaaaa", to: "aaaaaaaaaaaa", said: "the checkout has changes that are not committed: nothing pulled" };
    check("asked: the lab says so until the agent has done it", typeof (await j("POST", "/api/agents/far/update", {})).json.asked === "number" && (await far()).update_asked != null);
    await until("the agent says what came of it", async () => (await far()).updated != null && (await far()).update_asked == null, 30000);
    eq("not pulled over changes: said, and the agent is not started again", [(await far()).updated.ok, (await far()).updated.restarts, restarts], [false, false, 0]);
    pulled = { ok: true, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", said: "Fast-forward" };
    await j("POST", "/api/agents/far/update", {});
    await until("pulled: the agent starts again", async () => restarts === 1, 30000);
    const u = (await far()).updated;
    eq("and the lab has from which commit to which", [u.ok, u.from, u.to, u.restarts], [true, "aaaaaaaaaaaa", "bbbbbbbbbbbb", true]);
    // (The agent the test started has stopped, as one that starts again does: the next one in its place.)
    await agent.stop();
    agent = startFar();
    await until("the one started again registers and asks for work", async () => (await far()).online === true && (await j("GET", "/api/package")).json.agents.find((a: any) => a.name === "far")?.current === true, 30000);
  }

  // ---- an update that would start the agent again on a checkout that does not start is refused (#224) ----
  // A checkout whose entry is broken on purpose: the agent pulls, and before starting again on the
  // new code it runs the new entry — which ends in an error of its own. It stays on the code it
  // has, says so to the lab, and the lab shows the machine as could not update, on its card and
  // on the Floor. One bad commit must not take the agents down.
  {
    const brokenRoot = path.join(tmp, "broken-checkout"), emptyRoot = path.join(tmp, "empty-checkout"), goodRoot = path.join(tmp, "good-checkout");
    fs.mkdirSync(path.join(brokenRoot, "tools/lab/src/agent"), { recursive: true });
    fs.writeFileSync(path.join(brokenRoot, "tools/lab/src/agent/main.ts"), "const broken = ;\n");   // (a syntax error, on purpose)
    fs.mkdirSync(emptyRoot, { recursive: true });
    fs.mkdirSync(path.join(goodRoot, "tools"), { recursive: true });
    fs.symlinkSync(path.resolve(import.meta.dirname, ".."), path.join(goodRoot, "tools", "lab"));   // (the real entry, whole)
    // (The check itself, asked directly.)
    const bad = checkEntryStart(brokenRoot, "stuck");
    check("a checkout whose entry is broken on purpose is refused, with the error's first line", !bad.ok && /SyntaxError/.test(bad.said), bad);
    const none = checkEntryStart(emptyRoot, "stuck");
    check("a checkout with no entry is refused", !none.ok && /no tools\/lab\/src\/agent\/main\.ts/.test(none.said), none);
    // (An agent on the broken checkout, asked to update: it pulls, refuses, and stays on its code.)
    const made = mintToken(labRoot, "stuck");
    let stuckRestarts = 0;
    const stuckLog: string[] = [];
    const stuck = startAgent({ server: base, name: "stuck", token: made.token, root: brokenRoot, described: machine("stuck", 90), fetchSaves: false, pollMs: 150, syncMs: 250, startedOn: "aaaaaaaaaaaa",
      log: (l) => stuckLog.push(l), pull: () => ({ ok: true, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", said: "Fast-forward" }), restart: () => { stuckRestarts++; }, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
    try {
      await until("the stuck agent registers", async () => ((await j("GET", "/api/agents")).json as any[]).some((a) => a.name === "stuck" && a.online));
      eq("asked to update", (await j("POST", "/api/agents/stuck/update", {})).status, 200);
      const u = await until("the agent says the new checkout did not start", async () => {
        const a = ((await j("GET", "/api/agents")).json as any[]).find((x) => x.name === "stuck");
        return a?.updated && !a.update_asked ? a.updated : null;
      }, 30000);
      check("the refusal is told to the lab, with the error's first line", !!u && u.ok === true && u.restarts === false && /SyntaxError/.test(u.refused ?? ""), u);
      eq("and the agent is not started again", stuckRestarts, 0);
      check("and it stays on the code it has, still asking for work", stuckLog.some((l) => /the new checkout does not start/.test(l)) && ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "stuck")?.online === true, stuckLog.slice(-4));
      const f = (await j("GET", "/api/floor")).json;
      eq("and the Floor shows the machine as could not update", !!f.machines.find((m: any) => m.name === "stuck")?.could_not_update?.includes("SyntaxError"), true);
      // (A checkout whose entry is whole: the real check passes, and the agent starts again.)
      const madeG = mintToken(labRoot, "goodone");
      let goodRestarts = 0;
      const good = startAgent({ server: base, name: "goodone", token: madeG.token, root: goodRoot, described: machine("goodone", 90), fetchSaves: false, pollMs: 150, syncMs: 250, startedOn: "aaaaaaaaaaaa",
        log: () => {}, pull: () => ({ ok: true, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", said: "Fast-forward" }), restart: () => { goodRestarts++; }, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
      try {
        await until("the good agent registers", async () => ((await j("GET", "/api/agents")).json as any[]).some((a) => a.name === "goodone" && a.online));
        await j("POST", "/api/agents/goodone/update", {});
        await until("the real check passes and the agent starts again", async () => (goodRestarts === 1 ? true : null), 40000);
        const ug = ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "goodone")?.updated;
        eq("and the lab is told it starts again", [ug?.ok, ug?.restarts, ug?.refused ?? null], [true, true, null]);
      } finally { await good.stop(); }
    } finally { await stuck.stop(); }
  }

  // ---- an agent that updates itself leaves no chain of old processes behind (#224) ----
  // A real agent process of the test's own (test/fake-agent.mjs: the same startAgent and the same
  // selfRestart as the command line's entry), told to update twice by the lab. Its processes are
  // counted by their command line, which is this test's own file: nothing else on the machine
  // matches it, and nothing else on the machine is ended.
  {
    const fakeAgent = path.resolve(import.meta.dirname, "fake-agent.mjs");
    const chainRoot = path.join(tmp, "chain");
    fs.mkdirSync(chainRoot, { recursive: true });
    const made = mintToken(labRoot, "chain");
    const procs = () => spawnSync("ps", ["axo", "pid=,ppid=,command="], { encoding: "utf8" }).stdout.split("\n")
      .filter((l) => l.includes(fakeAgent))
      .map((l) => { const f = l.trim().split(/\s+/); return { pid: Number(f[0]), ppid: Number(f[1]) }; });
    const chain = async () => ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "chain");
    let out = "";
    const top = spawn(process.execPath, [fakeAgent, "--server", base, "--name", "chain", "--token-file", made.file, "--root", chainRoot], { stdio: ["ignore", "pipe", "pipe"] });
    top.stdout.on("data", (d) => { out += d; });
    top.stderr.on("data", (d) => { out += d; });
    const waiter = top.pid;
    try {
      await until("the chain agent registers", async () => (await chain())?.online === true, 30000);
      eq("the chain agent does not update by itself during the test", (await j("POST", "/api/agents/chain/auto", { on: false })).status, 200);
      eq("one process before any update", procs().length, 1);
      const s0 = (await chain()).session;
      eq("the lab asks it to update", (await j("POST", "/api/agents/chain/update", {})).status, 200);
      const u1 = await until("the first update is done and a new process has registered", async () => {
        const c = await chain();
        return c?.updated && !c.update_asked && c.session !== s0 ? c.updated : null;
      }, 30000);
      check("the lab is told it starts again", u1?.ok === true && u1?.restarts === true, u1);
      const two1 = await until("two processes after one update: the waiter and the working one", async () => { const p = procs(); return p.length === 2 ? p : null; }, 30000);
      check("the process the test started is still there, as the waiter", !!two1?.some((p) => p.pid === waiter), two1);
      check("the working process runs under the waiter, not under another waiter", !!two1?.some((p) => p.pid !== waiter && p.ppid === waiter), two1);
      const working1 = two1?.find((p) => p.pid !== waiter)?.pid;
      const s1 = (await chain()).session;
      eq("the lab asks it to update again", (await j("POST", "/api/agents/chain/update", {})).status, 200);
      await until("the second update is done and a new process has registered", async () => {
        const c = await chain();
        return c?.updated && !c.update_asked && c.session !== s1 ? c.updated : null;
      }, 30000);
      const two2 = await until("still two processes after two updates", async () => { const p = procs(); return p.length === 2 ? p : null; }, 30000);
      eq("an agent told to update twice has the same number of processes as after one", two2?.length, two1?.length);
      check("the waiter is the same process, and the working one is a new one under it",
        !!two2?.some((p) => p.pid === waiter) && !!two2?.some((p) => p.pid !== waiter && p.pid !== working1 && p.ppid === waiter), two2);
      await until("the new processes' output comes through the waiter", async () => ((out.match(/registered with/g) ?? []).length >= 3 ? true : null), 10000);
    } finally {
      try { top.kill("SIGTERM"); } catch { /* gone */ }
      const gone = await until("the whole chain ends when the waiter is asked to stop", async () => (procs().length === 0 ? true : null), 15000);
      if (!gone) for (const p of procs()) { try { process.kill(p.pid, "SIGKILL"); } catch { /* gone */ } }
      eq("nothing of the chain is left running", procs().length, 0);
    }
  }

  // ---- the lab's own server, started again, leaves no chain of old processes behind (#224) ----
  // A real server process of the test's own (test/fake-server.mjs: the same startServer and the
  // same restartOnUpdate as the command line's entry), told to update twice through
  // POST /api/lab/update. Its processes are counted by their command line, which is this test's
  // own file: nothing else on the machine matches it, and nothing else on the machine is ended.
  {
    const fakeServer = path.resolve(import.meta.dirname, "fake-server.mjs");
    const serverRoot = path.join(tmp, "server-chain");
    fs.mkdirSync(serverRoot, { recursive: true });
    const procs = () => spawnSync("ps", ["axo", "pid=,ppid=,command="], { encoding: "utf8" }).stdout.split("\n")
      .filter((l) => l.includes(fakeServer))
      .map((l) => { const f = l.trim().split(/\s+/); return { pid: Number(f[0]), ppid: Number(f[1]) }; });
    let out = "";
    const top = spawn(process.execPath, [fakeServer, "--db", path.join(tmp, "server-chain.db"), "--root", serverRoot], { stdio: ["ignore", "pipe", "pipe"] });
    top.stdout.on("data", (d) => { out += d; });
    top.stderr.on("data", (d) => { out += d; });
    const waiter = top.pid;
    // Where the latest generation listens, from its own line (the port is the system's own, 0),
    // and how many generations have printed one.
    const portNow = () => { const m = [...out.matchAll(/fake-server: http:\/\/127\.0\.0\.1:(\d+)\//g)]; return m.length ? Number(m[m.length - 1][1]) : 0; };
    const generations = () => (out.match(/fake-server: http/g) ?? []).length;
    const meta = async () => { try { const r = await fetch(`http://127.0.0.1:${portNow()}/api/meta`); return r.ok ? await r.json() : null; } catch { return null; } };
    const update = async () => { try { const r = await fetch(`http://127.0.0.1:${portNow()}/api/lab/update`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); return await r.json(); } catch { return null; } };
    try {
      await until("the chain server answers", async () => ((await meta()) ? true : null), 30000);
      eq("one process before any update", procs().length, 1);
      const u1 = await update();
      check("the lab is told it starts again", u1?.restarts === true, u1);
      const two1 = await until("two processes after one update: the waiter and the working one", async () => { const p = procs(); return p.length === 2 ? p : null; }, 30000);
      check("the process the test started is still there, as the waiter", !!two1?.some((p) => p.pid === waiter), two1);
      check("the working process runs under the waiter, not under another waiter", !!two1?.some((p) => p.pid !== waiter && p.ppid === waiter), two1);
      const working1 = two1?.find((p) => p.pid !== waiter)?.pid;
      await until("the one started again answers", async () => (generations() >= 2 && (await meta()) ? true : null), 30000);
      const u2 = await update();
      check("the lab is told it starts again a second time", u2?.restarts === true, u2);
      const two2 = await until("still two processes after two updates", async () => { const p = procs(); return p.length === 2 && generations() >= 3 ? p : null; }, 30000);
      eq("a server told to update twice has the same number of processes as after one", two2?.length, two1?.length);
      check("the waiter is the same process, and the working one is a new one under it",
        !!two2?.some((p) => p.pid === waiter) && !!two2?.some((p) => p.pid !== waiter && p.pid !== working1 && p.ppid === waiter), two2);
    } finally {
      try { top.kill("SIGTERM"); } catch { /* gone */ }
      const gone = await until("the whole chain ends when the waiter is asked to stop", async () => (procs().length === 0 ? true : null), 15000);
      if (!gone) for (const p of procs()) { try { process.kill(p.pid, "SIGKILL"); } catch { /* gone */ } }
      eq("nothing of the server chain is left running", procs().length, 0);
    }
  }

  // ---- the message board and the tasks (#224) ----
  {
    const task = (more: Record<string, unknown> = {}) => j("POST", "/api/tasks", { agent: "far", title: "One thing", goal: "Do the one thing.", done_when: "It is done.", branch: "task/one-thing", ...more });
    const one = async (id: number) => (await j("GET", `/api/tasks/${id}`)).json;
    const ends = (id: number, ...states: string[]) => until(`task ${id} is ${states.join(" or ")}`, async () => { const t = (await one(id)).task; return states.includes(t.status) ? t : null; }, 40000);
    eq("a task for a machine that never registered", (await task({ agent: "nobody" })).status, 404);
    eq("a task for the lab's own machine", (await task({ agent: "labmac" })).status, 409);
    eq("a task with no goal", (await task({ goal: " " })).status, 400);
    eq("a task that does not say what done means", (await task({ done_when: undefined })).status, 400);
    eq("a task on development", (await task({ branch: "development" })).status, 400);
    eq("a task on a branch with a command in it", (await task({ branch: "task/x; rm -rf ." })).status, 400);
    eq("a task with more turns than a task has", (await task({ turns: 9999 })).status, 400);
    eq("a task that holds the lab's token", (await task({ goal: `use ${token}` })).status, 400);

    const t1 = await task({ issue: 224, scope: "Only the one file." });
    check("the issue it is for is kept with it as it read: its title and its address", t1.json.issue === 224 && t1.json.issue_title === "The issue's title" && t1.json.issue_url === "https://example.test/issues/224", t1.json);
    eq("a task is offered to its agent, with a thread of its own", [t1.status, t1.json.status === "offered" || t1.json.status === "working", t1.json.thread], [200, true, `task-${t1.json.id}`]);
    eq("one agent to a branch: a second task on it while the first is not over", (await task()).status, 409);
    const d1 = await ends(t1.json.id, "done", "failed");
    eq("the worker's report ends it, with the branch and its commit", [d1.status, d1.result?.branch, d1.result?.commit, d1.result?.pushed, d1.round], ["done", "task/one-thing", "c".repeat(40), true, 1]);
    const o1 = await one(t1.json.id);
    eq("its thread: the chief gives it, the agent takes it, the agent reports", o1.messages.map((m: any) => m.author), ["chief", "far", "far"]);
    check("the report is the thread's last message, and the worker was started with the package", o1.messages[2].text.includes("Done on task/one-thing") && o1.messages[2].text.includes("the package began: # The package") && o1.report?.includes("ran: nothing"), o1.messages[2]);
    check("and its text is read with the task", o1.issue_text === "The whole of what is being built." && (await one(t1.json.id)).task.issue_text === undefined);
    eq("a task's time limit: an hour unless said, said in minutes, and not outside what is allowed", [o1.task.minutes, (await task({ branch: "task/long", minutes: 240 })).json.minutes, (await task({ branch: "task/too-long", minutes: 6000 })).status], [60, 240, 400]);
    eq("what the round cost its coding agent is kept with the task: tokens, steps, its whole time and its commands', and the kind that ran it", o1.task.usage, [{ round: 1, input: 120000, cached: 100000, output: 3000, steps: 7, wall_s: 300, tools_s: 90, model: "a-model", kind: "vibe", worker: "vibe 3.0.0-fake" }]);
    check("a long report reaches the thread whole", o1.messages.at(-1).text.length > 30000 && o1.messages.at(-1).text.endsWith("The report's last line."), o1.messages.at(-1).text.length);
    check("what the worker said is kept", o1.log.some((l: string) => l.includes("fake worker: task") && l.includes("60 turns")), o1.log);

    // A worker that needs a decision: it asks and stops, the answer is given in the thread, and it goes on.
    const t2 = await task({ branch: "task/two-ways", goal: "ask which way, then do it." });
    const w2 = await ends(t2.json.id, "waiting", "done", "failed");
    eq("a question leaves the task waiting", w2.status, "waiting");
    check("and is in its thread", (await one(t2.json.id)).messages.at(-1).text.includes("Which of the two ways is wanted?"));
    eq("a task that waits is not offered again by itself", (await one(t2.json.id)).task.status, "waiting");
    eq("the owner answers in the thread", (await j("POST", "/api/board", { thread: `task-${t2.json.id}`, text: "take the second way" })).json.author, "owner");
    const r2 = await j("POST", `/api/tasks/${t2.json.id}/resume`, { turns: 77, note: "More turns, and mind the build's wait.", as: "chief" });
    eq("and the task is offered again, with the turns a resume names and its last round's started cleared", [r2.json.status, r2.json.turns, r2.json.started, r2.json.ended], ["offered", 77, null, null]);
    check("and a resume's note is in the task's thread, as the chief's", (await one(t2.json.id)).messages.some((m: { author: string; text: string }) => m.author === "chief" && m.text === "More turns, and mind the build's wait."));
    const d2 = await ends(t2.json.id, "done", "failed", "waiting");
    eq("the worker reads the answer and ends it, in its second round", [d2.status, d2.round], ["done", 2]);
    // A done task sent back (proposal 67): with a note, as a failed one is offered again — the same
    // branch, a new round, the note in its thread; without one, refused.
    eq("a done task is not sent back without a note", (await j("POST", `/api/tasks/${t2.json.id}/resume`, {})).status, 400);
    const rb = await j("POST", `/api/tasks/${t2.json.id}/resume`, { note: "The report says the lanes ran; none did. Run them before you report done.", as: "chief" });
    eq("sent back with a note: offered again on the same branch, its last round's started cleared", [rb.status, rb.json.status, rb.json.branch, rb.json.round, rb.json.started, rb.json.ended], [200, "offered", "task/two-ways", 2, null, null]);
    check("the note is in its thread, as the chief's", (await one(t2.json.id)).messages.some((m: { author: string; text: string }) => m.author === "chief" && m.text === "The report says the lanes ran; none did. Run them before you report done."));
    const d2b = await ends(t2.json.id, "done", "failed", "waiting");
    eq("the worker takes it back: a new round on the same branch", [d2b.status, d2b.round], ["done", 3]);
    eq("a resume with turns outside the limits", (await j("POST", `/api/tasks/${t2.json.id}/resume`, { turns: 9999 })).status, 400);

    // A worker that leaves nothing, and one that is cancelled.
    const t3 = await task({ branch: "task/silent", goal: "be silent" });
    eq("no report: failed, and said so", [(await ends(t3.json.id, "failed", "done")).status, /left no report/.test((await one(t3.json.id)).task.error)], ["failed", true]);
    const t4 = await task({ branch: "task/slow", goal: "be slow" });
    await until("the slow one is taken", async () => (await one(t4.json.id)).task.status === "working", 30000);
    eq("a task that is worked on, cancelled", (await j("POST", `/api/tasks/${t4.json.id}/cancel`, {})).json.task.status, "cancelled");
    await until("the agent stops its worker and is free again", async () => ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "far")?.online && agent.idle(), 40000);
    eq("and it stays cancelled", (await one(t4.json.id)).task.status, "cancelled");
    // (Proposal 70: a resume that is refused changes nothing — the minutes it names included.)
    eq("a resume of a cancelled task is refused and changes nothing", [(await j("POST", `/api/tasks/${t4.json.id}/resume`, { minutes: 120 })).status, (await one(t4.json.id)).task.minutes, (await one(t4.json.id)).task.status], [409, 60, "cancelled"]);

    // What a worker notes as it goes is in the thread before its report.
    const t5 = await task({ branch: "task/with-notes", goal: "take notes as you go." });
    await ends(t5.json.id, "done", "failed");
    eq("its notes, each a message of its own, between its taking the task and its report", (await one(t5.json.id)).messages.map((m: any) => m.text.split("\n")[0].slice(0, 34)),
      [`Task ${t5.json.id} for far, on task/with-notes`.slice(0, 34), "Taken.", "Read the task: one file to change.", "Changed it; about to run its lane.", "Done on task/with-notes."]);

    // A worker of the Codex kind (#224): the fake leaves a Codex round's folder (worker.json and
    // its JSON events, no Vibe export), and the lab reads its cost from them, with the kind kept.
    const t6 = await task({ branch: "task/codex-done", goal: "do the one thing with codex." });
    const d6 = await ends(t6.json.id, "done", "failed");
    eq("a Codex-kind round ends done", d6.status, "done");
    const o6 = await one(t6.json.id);
    const u6 = o6.task.usage?.[0];
    check("its cost is read from its JSON events: tokens, its steps, its kind and worker", !!u6 && u6.kind === "codex" && u6.worker === "codex 0.180.0-fake" && u6.input === 45000 && u6.cached === 40000 && u6.output === 1200 && u6.steps === 1 && u6.model === null && typeof u6.wall_s === "number" && u6.tools_s === 0, u6);
    check("the round's folder on the lab has worker.json and its events", fs.existsSync(path.join(labRoot, "build/lab/tasks", String(t6.json.id), "round-1/worker.json")) && fs.readFileSync(path.join(labRoot, "build/lab/tasks", String(t6.json.id), "round-1/stream.jsonl"), "utf8").includes('"turn.completed"') && !fs.existsSync(path.join(labRoot, "build/lab/tasks", String(t6.json.id), "round-1/vibe/export.json")));

    // A Codex-kind worker that asks for a decision, and one that is cancelled.
    const t7 = await task({ branch: "task/codex-ask", goal: "ask with codex which way, then do it." });
    const w7 = await ends(t7.json.id, "waiting", "done", "failed");
    eq("a Codex-kind question leaves the task waiting", w7.status, "waiting");
    check("and is in its thread", (await one(t7.json.id)).messages.at(-1).text.includes("Which of the two ways is wanted?"));
    eq("the owner answers in the thread", (await j("POST", "/api/board", { thread: `task-${t7.json.id}`, text: "take the second way" })).json.author, "owner");
    await j("POST", `/api/tasks/${t7.json.id}/resume`, {});
    const d7 = await ends(t7.json.id, "done", "failed", "waiting");
    eq("the Codex-kind worker reads the answer and ends it, in its second round", [d7.status, d7.round], ["done", 2]);
    const u7 = (await one(t7.json.id)).task.usage?.find((x: any) => x.round === 2);
    check("its second round's cost is read too, with the kind", !!u7 && u7.kind === "codex" && u7.input === 45000, u7);

    const t8 = await task({ branch: "task/codex-slow", goal: "be slow with codex" });
    await until("the slow Codex-kind one is taken", async () => (await one(t8.json.id)).task.status === "working", 30000);
    eq("a Codex-kind task that is worked on, cancelled", (await j("POST", `/api/tasks/${t8.json.id}/cancel`, {})).json.task.status, "cancelled");
    await until("the agent stops its worker and is free again", async () => ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "far")?.online && agent.idle(), 40000);
    eq("and it stays cancelled", (await one(t8.json.id)).task.status, "cancelled");

    // What a second worker's review of this found (task 2 of the lab's own), each as a case. A
    // machine of the test's own, "near", spoken for by hand: no agent runs for it.
    {
      const nearToken = await session("near");
      const as = (p: string, body?: unknown, method = "POST") => j(method, p, body, nearToken);
      await as("/api/agent/register", { name: "near", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } });
      const give = async (branch: string) => (await task({ agent: "near", branch })).json.id as number;
      const put = (id: number, name: string, text: string) => fetch(`${base}/api/agent/near/tasks/${id}/file?path=${name}&offset=0`, { method: "PUT", headers: { authorization: `Bearer ${nearToken}` }, body: text });
      // A poll with nothing running, between taking a task and starting on it, is not an agent that began again.
      const a = await give("task/near-a");
      eq("an agent that asks for work is given its task", (await as("/api/agent/poll", { name: "near" })).json.task?.id, a);
      await as("/api/agent/poll", { name: "near" });
      eq("a poll with nothing running leaves a task it has just taken as it was", (await one(a)).task.status, "working");
      await as("/api/agent/poll", { name: "near", began: true });
      eq("an agent that says it began again has lost it", [(await one(a)).task.status, (await one(a)).task.error], ["failed", "the agent began again without it"]);
      // The lab's token in what a worker leaves.
      const b = await give("task/near-b");
      await as("/api/agent/poll", { name: "near" });
      eq("a file that holds the lab's token is not kept", (await put(b, "notes.txt", `the token is ${token}`)).status, 400);
      const wrote = await as("/api/agent/near/board", { thread: `task-${b}`, text: "At it." });
      eq("a worker writes in its thread while it works", wrote.status, 200);
      // Each session is its own, and what it wrote says which.
      const nearAgain = (await open(fs.readFileSync(path.join(labRoot, "build/lab/agent-tokens/near"), "utf8").trim())).json;
      const wrote2 = await j("POST", "/api/agent/near/board", { thread: `task-${b}`, text: "At it still." }, nearAgain.token);
      check("a message says which of the agent's sessions wrote it, and the task which took it", /^s[0-9a-f]{8}$/.test(wrote.json.session) && wrote2.json.session === nearAgain.session && wrote2.json.session !== wrote.json.session && (await one(b)).task.session === wrote.json.session, [wrote.json.session, wrote2.json.session]);
      eq("the owner's and the chief's have none", (await one(b)).messages[0].session, null);
      eq("one machine's session does not speak for another: its thread, its files, its task's end", [(await j("POST", "/api/agent/near/board", { thread: `task-${b}`, text: "x" }, token)).status,
        (await fetch(`${base}/api/agent/near/tasks/${b}/file?path=x&offset=0`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: "x" })).status, (await j("POST", `/api/agent/near/tasks/${b}/done`, { code: 0 }, token)).status], [403, 403, 403]);
      eq("a session's token in a message, as a machine's, is never written", [(await j("POST", "/api/board", { text: nearAgain.token })).status, (await j("POST", "/api/board", { text: machineToken })).status], [400, 400]);
      // A cancel that crosses a report: cancelled it stays, and the report is kept.
      await put(b, "REPORT.md", "Done, as the cancel came.\n");
      await put(b, "result.json", JSON.stringify({ branch: "task/near-b", commit: "d".repeat(40), commits: 1, pushed: true }));
      await j("POST", `/api/tasks/${b}/cancel`, {});
      eq("its end after the cancel", (await as(`/api/agent/near/tasks/${b}/done`, { code: 0 })).json.status, "cancelled");
      const ob = await one(b);
      check("the report written by then is in the thread, and what came back is kept", ob.task.status === "cancelled" && ob.task.result?.commit === "d".repeat(40) && ob.messages.at(-1).text.includes("Done, as the cancel came."), ob.messages.at(-1));
      eq("and a worker writes no more in the thread of a task that is over", (await as("/api/agent/near/board", { thread: `task-${b}`, text: "Later." })).status, 409);
      // A round's files are kept when the task is offered again.
      const c = await give("task/near-c");
      await as("/api/agent/poll", { name: "near" });
      await put(c, "QUESTION.md", "Which way?\n");
      await as(`/api/agent/near/tasks/${c}/done`, { code: 0 });
      await j("POST", `/api/tasks/${c}/resume`, {});
      eq("offered again and taken, its second round", (await as("/api/agent/poll", { name: "near" })).json.task?.round, 2);
      check("the first round's files are still the lab's", fs.existsSync(path.join(labRoot, "build/lab/tasks", String(c), "round-1/QUESTION.md")) && fs.existsSync(path.join(labRoot, "build/lab/tasks", String(c), "round-2")));
      await j("POST", `/api/tasks/${c}/cancel`, {});
    }

    // A machine put out: its file removed, its sessions with it, at its next call.
    {
      const gone = mintToken(labRoot, "gone");
      const g = (await open(gone.token)).json.token as string;
      eq("a machine's session, while the lab holds its token", (await j("POST", "/api/agent/register", { name: "gone", protocol: 1, spec: {}, can: {} }, g)).status, 200);
      fs.rmSync(gone.file);
      eq("its file removed: its session is refused, and its token opens no other", [(await j("POST", "/api/agent/poll", { name: "gone" }, g)).status, (await open(gone.token)).status], [401, 401]);
      const twice = mintToken(labRoot, "gone");
      eq("a token made again for a name: the old one is out, the new one in, and a session the old one opened stays over", [(await open(gone.token)).status, (await open(twice.token)).status, (await j("POST", "/api/agent/poll", { name: "gone" }, g)).status], [401, 200, 401]);
      fs.rmSync(twice.file);
    }

    // A lab told not to give the game's files gives none.
    {
      const root = path.join(tmp, "nogive");
      fs.mkdirSync(path.join(root, "dist/game"), { recursive: true });
      fs.writeFileSync(path.join(root, "dist/game/Game.exe"), "this lab's game");
      const close = await startServer({ port: 0, db: path.join(tmp, "nogive.db"), root, packageSeed: "", giveGame: false });
      try {
        const at = `http://127.0.0.1:${close.port}`;
        const t = (await (await fetch(`${at}/api/agent/session`, { method: "POST", headers: { authorization: `Bearer ${mintToken(root, "x").token}` } })).json() as any).token as string;
        const ask = async (p: string) => (await fetch(at + p, { headers: { authorization: `Bearer ${t}` } })).status;
        eq("a lab started not to give the game's files: neither their list nor one of them", [await ask("/api/agent/game"), await ask("/api/agent/game/Game.exe"), await ask("/api/agent/saves")], [404, 404, 200]);
      } finally { await close.close(); }
    }

    // The same from the page: a token made and removed from the lab's own machine, known by its fingerprint.
    {
      const mk = await j("POST", "/api/agents/paged/token", {});
      const file = path.join(labRoot, mk.json.file ?? "x");
      check("a token made from the page: its file and its fingerprint, and never the token", mk.status === 200 && mk.json.file === "build/lab/agent-tokens/paged" && /^[0-9a-f]{12}$/.test(mk.json.fingerprint) && !JSON.stringify(mk.json).includes(fs.readFileSync(file, "utf8").trim()), mk.json);
      const listed = (await j("GET", "/api/agents/tokens")).json;
      check("the machines that have one are listed by fingerprint", listed.own === true && listed.tokens.some((t: any) => t.name === "paged" && t.fingerprint === mk.json.fingerprint) && listed.tokens.some((t: any) => t.name === "far" && t.sessions >= 1) && !JSON.stringify(listed).includes(machineToken), listed);
      eq("it opens a session", (await open(fs.readFileSync(file, "utf8").trim())).status, 200);
      eq("the lab's own machine is given none", (await j("POST", "/api/agents/labmac/token", {})).status, 409);
      eq("removed from the page: gone", [(await j("DELETE", "/api/agents/paged/token")).json.removed, fs.existsSync(file), ((await j("GET", "/api/agents/tokens")).json.tokens as any[]).some((t) => t.name === "paged")], [true, false, false]);
      check("an agent's session is said with it", ((await j("GET", "/api/agents")).json as any[]).some((a) => a.name === "far" && /^s[0-9a-f]{8}$/.test(a.session)));
    }

    // Proposals: an agent's, from its task; the chief's word, or the owner's.
    {
      const list = async () => (await j("GET", "/api/proposals")).json as any[];
      const fromFar = (await list()).filter((p) => p.author === "far");
      const lab = fromFar.find((p) => p.title === "A count of the lab's tests on its pages"), port = fromFar.find((p) => p.title === "A faster town walk");
      const from = lab ? (await one(lab.task)).task : null;
      check("what a worker proposed in its task is with the chief: for the lab or the port, from its task, for its task's issue, by its session", !!lab && !!port && lab.about === "lab" && port.about === "3ds-d2" && lab.status === "proposed" && from?.agent === "far" && lab.issue === from.issue && /^s[0-9a-f]{8}$/.test(lab.session) && !lab.text.includes("About:"), fromFar);
      eq("the same proposed again by a later round is not made twice", fromFar.filter((p) => p.title === lab.title).length, 1);
      const th = (await j("GET", `/api/board?thread=proposal-${lab.id}`)).json;
      check("it has a thread of its own, its words the first message, for its issue", th.messages.length === 1 && th.messages[0].author === "far" && th.messages[0].text.includes("A line would do.") && th.issue === from.issue && th.issue_fixed === true, th);
      const decide = (id: number, b: unknown) => j("POST", `/api/proposals/${id}/decide`, b);
      eq("the chief declines with a reason, and not without one", [(await decide(port.id, { decision: "decline", as: "chief" })).status, (await decide(port.id, { decision: "decline", as: "chief", reason: "Not measured: the walk's time is the game's own." })).json.status], [400, "declined"]);
      eq("what is decided is not decided again", (await decide(port.id, { decision: "accept" })).status, 409);
      const up = await decide(lab.id, { decision: "escalate", as: "chief", reason: "It changes what the pages show: yours." });
      eq("the chief passes one to the owner", [up.json.status, up.json.decided_by], ["escalated", "chief"]);
      eq("and does not take it back; the owner does not pass it on", [(await decide(lab.id, { decision: "accept", as: "chief" })).status, (await decide(lab.id, { decision: "escalate" })).status], [409, 400]);
      const yes = await decide(lab.id, { decision: "accept" });
      eq("the owner's word is the last", [yes.json.status, yes.json.decided_by, ((await j("GET", `/api/board?thread=proposal-${lab.id}`)).json.messages as any[]).map((m) => m.author)], ["accepted", "owner", ["far", "chief", "owner"]]);
      const mine = await j("POST", "/api/proposals", { about: "lab", title: "The lab pulls itself", text: "As its agents do.", issue: 224, as: "chief" });
      eq("the chief and the owner propose too, from the lab's own machine", [mine.status, mine.json.author, (await j("POST", "/api/proposals", { about: "garden", title: "x", text: "y" })).status, (await j("POST", "/api/proposals", { about: "lab", title: `the token ${token}`, text: "y" })).status], [200, "chief", 400, 400]);
      eq("a proposal of the chief's is with the owner from its making", mine.json.status, "escalated");
      const own = await decide(mine.json.id, { decision: "accept", as: "chief" });
      eq("the chief's decision on its own proposal is refused, and says why", [own.status, /own/.test(own.json?.error ?? "")], [409, true]);
      // The four cases of who decides what: the chief on the chief's own (refused, above), the
      // chief on the owner's (refused), the owner on the owner's own (allowed), the owner on the
      // chief's (allowed, below).
      const ours = await j("POST", "/api/proposals", { about: "lab", title: "The owner's own proposal", text: "Words of the owner's own." });
      eq("a proposal of the owner's is with the owner from its making", [ours.status, ours.json.author, ours.json.status], [200, "owner", "escalated"]);
      const chiefOnOurs = await decide(ours.json.id, { decision: "accept", as: "chief" });
      eq("the chief's decision on a proposal of the owner's is refused, and says why", [chiefOnOurs.status, /owner's/.test(chiefOnOurs.json?.error ?? "")], [409, true]);
      const ownerOnOurs = await decide(ours.json.id, { decision: "accept" });
      eq("the owner decides a proposal of their own", [ownerOnOurs.status, ownerOnOurs.json.status, ownerOnOurs.json.decided_by], [200, "accepted", "owner"]);
      eq("an agent proposes for itself alone, with its session's token", [(await j("POST", "/api/agent/far/proposals", { about: "lab", title: "One more", text: "Words." }, token)).json.author, (await j("POST", "/api/agent/near/proposals", { about: "lab", title: "As another", text: "Words." }, token)).status, (await fetch(`${base}/api/agent/far/proposals`, { method: "POST", body: "{}" })).status], ["far", 403, 401]);
      // What became of an accepted one: a task given for it, and built.
      const follow = (id: number, b: unknown) => j("POST", `/api/proposals/${id}/follow`, b);
      eq("an accepted proposal has nothing given for it yet", [yes.json.tasks, yes.json.built], [[], null]);
      const given = await task({ agent: "near", branch: "feature/from-a-proposal", proposals: [lab.id] });
      const after = (await list()).find((p) => p.id === lab.id);
      check("a task given for it is tied to it, and said in its thread", given.status === 200 && after.tasks.length === 1 && after.tasks[0].id === given.json.id && after.tasks[0].agent === "near" && ((await j("GET", `/api/board?thread=proposal-${lab.id}`)).json.messages as any[]).at(-1).text.includes(`Task ${given.json.id} is given for this`), after);
      eq("a task is not given for one that was declined, nor tied to a task that is not", [(await task({ agent: "near", branch: "feature/from-a-declined", proposals: [port.id] })).status, (await follow(lab.id, { task: 99999 })).status], [409, 404]);
      // (Proposal 89: the refusal is checked before anything is written — no row is left behind
      // for a later poll to take, as one was before.)
      eq("and the refused create leaves no task row behind", ((await j("GET", "/api/tasks")).json as any[]).filter((t) => t.branch === "feature/from-a-declined").length, 0);
      const built = await follow(lab.id, { built: true, note: "In commit abc1234.", as: "chief" });
      eq("said built, with a word on it", [built.json.built > 0, built.json.built_note, ((await j("GET", `/api/board?thread=proposal-${lab.id}`)).json.messages as any[]).at(-1).text], [true, "In commit abc1234.", "Built. In commit abc1234."]);
      await j("POST", `/api/tasks/${given.json.id}/cancel`, {});
      const marks = ((await j("GET", "/api/board")).json.threads as any[]).find((t) => t.thread === `proposal-${lab.id}`);
      eq("its thread on the board has its title and its state", [marks.title, marks.status], [lab.title, "accepted"]);
      eq("and a proposal for an issue has that issue as its thread's", ((await j("GET", "/api/board")).json.threads as any[]).find((t) => t.thread === `proposal-${mine.json.id}`).issue, 224);

      // The agents' word on a proposal of the chief's (#224): asked of an idle agent between its
      // tasks, never in place of one that waits; kept with the proposal, with the round's cost;
      // the owner decides, before all have answered where it likes.
      {
        const mineDone = await decide(mine.json.id, { decision: "accept" });
        eq("the owner decides a proposal of the chief's", [mineDone.status, mineDone.json.status, mineDone.json.decided_by], [200, "accepted", "owner"]);
        const p1 = await j("POST", "/api/proposals", { about: "lab", title: "The chief's own proposal", text: "Words of the chief's own.", as: "chief" });
        eq("a new proposal of the chief's is with the owner from its making", p1.json.status, "escalated");
        const id1 = p1.json.id as number;
        // A hand-driven machine of the test's own, "viewer": no agent loop runs for it.
        const vMade = mintToken(labRoot, "viewer");
        const vToken = (await open(vMade.token)).json.token as string;
        eq("viewer registers with a coding agent", (await j("POST", "/api/agent/register", { name: "viewer", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, vToken)).status, 200);
        const vPoll = (more: Record<string, unknown> = {}) => j("POST", "/api/agent/poll", { name: "viewer", ...more }, vToken);
        // A task waiting for viewer comes first: no view in its place.
        const vt = await task({ agent: "viewer", branch: "task/viewer-task", title: "Viewer task" });
        const withTask = await vPoll();
        eq("a view is not asked in place of a task that waits", [withTask.json.task?.id, withTask.json.view], [vt.json.id, null]);
        await j("POST", `/api/tasks/${vt.json.id}/cancel`, {});
        const idle = await vPoll();
        eq("a view is asked of an idle agent, with the small round's own limits", [idle.json.view?.proposal, idle.json.view?.turns, idle.json.view?.minutes], [id1, 15, 5]);
        // (The round, driven by hand: the answer and the round's cost, as the coding agent leaves them.)
        const put = (name: string, text: string) => fetch(`${base}/api/agent/viewer/views/${id1}/file?path=${encodeURIComponent(name)}&offset=0`, { method: "PUT", headers: { authorization: `Bearer ${vToken}` }, body: text });
        eq("the round's files go to the lab", (await put("ANSWER.md", "for\n\nSound as far as it goes.\n")).status, 200);
        await put("worker.json", JSON.stringify({ kind: "vibe", command: "vibe", version: "3.0.0-fake", started: Date.now() - 5000, ended: Date.now() }));
        await put("vibe/export.json", JSON.stringify({ usage: { input_tokens: 8000, cached_input_tokens: 6000, output_tokens: 900 }, steps: 2, started_at: new Date(Date.now() - 5000).toISOString(), ended_at: new Date().toISOString(), config: { active_model: "a-model" } }));
        await put("stream.jsonl", JSON.stringify({ type: "effect", createdAt: 1000, updatedAt: 6000 }) + "\n");
        eq("the answer ends the round", (await j("POST", `/api/agent/viewer/views/${id1}/done`, { code: 0 }, vToken)).json.status, "answered");
        // The looping agent (far) is asked too, between its work, and answers with the fake runner.
        const shown1 = await until("far gives its view on the chief's proposal", async () => {
          const p = (await list()).find((x) => x.id === id1);
          return p?.views.some((v: any) => v.agent === "far" && v.status === "answered") ? p : null;
        }, 30000);
        const views = shown1?.views ?? [];
        const far1 = views.find((v: any) => v.agent === "far"), viewer1 = views.find((v: any) => v.agent === "viewer");
        check("the views are kept with the proposal: the agent, its coding agent's kind and model, the stance, the answer and the round's cost",
          !!far1 && far1.stance === "for" && far1.kind === "vibe" && far1.model === "a-model" && far1.text.includes("sound as far as it goes") && far1.usage?.input === 8000 &&
          !!viewer1 && viewer1.stance === "for" && viewer1.kind === "vibe" && viewer1.model === "a-model" && viewer1.text.includes("Sound as far as it goes") && viewer1.usage?.input === 8000, views);
        eq("which agents have not answered yet: the hand-driven one that never polls, and the update-test agents that never answered", [...(shown1?.awaiting ?? [])].sort(), ["goodone", "near", "stuck"]);
        const events = (await j("GET", "/api/chief/wait?since=0&timeout=0")).json.events as any[];
        check("the chief is told when a view arrives", events.some((e) => e.kind === "proposal-view" && e.ref === `proposal-${id1}`), events.map((e) => e.kind));
        // The owner may decide before all have answered.
        const p2 = await j("POST", "/api/proposals", { about: "lab", title: "Another of the chief's", text: "More words.", as: "chief" });
        const id2 = p2.json.id as number;
        eq("a view is asked of the idle agent for the new proposal too", (await vPoll()).json.view?.proposal, id2);
        const yes2 = await decide(id2, { decision: "accept" });
        eq("the owner decides before all have answered", [yes2.status, yes2.json.status, yes2.json.decided_by], [200, "accepted", "owner"]);
        eq("a decided proposal is asked of no one else", (await vPoll()).json.view, null);
        eq("and a view round on it is told to stop", (await vPoll({ running_view: id2 })).json.cancel, true);
        // (The owner decides the first proposal too: no proposal of the chief's is left waiting for
        // the owner, which any later agent of the test — idle, with a coding agent — would be asked
        // for its view of between its pieces of work.)
        eq("the owner decides the first proposal too, and none of the chief's is left waiting", (await decide(id1, { decision: "accept" })).json.status, "accepted");
      }
    }

    // What the chief is told of, and its wait.
    {
      const wait = async (since: number, timeout = 0) => (await j("GET", `/api/chief/wait?since=${since}&timeout=${timeout}`)).json;
      const all = await wait(0);
      const kinds = (all.events as any[]).map((e) => e.kind);
      check("the chief is told of a task that ended, one that waits, a proposal of an agent's, and the owner's word: not of its own", kinds.includes("task-done") && kinds.includes("task-waiting") && kinds.includes("proposal") && kinds.includes("proposal-accepted") && kinds.includes("owner-wrote") && !(all.events as any[]).some((e) => e.text.startsWith("chief proposes")), kinds);
      const t0 = Date.now();
      const none = await wait(all.last, 2);
      check("nothing new: the wait holds for its time and says so", none.events.length === 0 && none.last === all.last && Date.now() - t0 >= 1500, [none, Date.now() - t0]);
      const held = wait(all.last, 20);
      setTimeout(() => void j("POST", "/api/board", { thread: "general", text: "A word for the chief." }), 400);
      const got = await held;
      check("something new ends the wait at once, with it", got.events.length === 1 && got.events[0].kind === "owner-wrote" && got.events[0].ref === "general" && got.last > all.last && Date.now() - t0 < 12000, got);
    }

    // Sessions are kept; an agent's switch for updating by itself.
    {
      const kept = (await j("GET", "/api/agents/sessions")).json.sessions as any[];
      const near = kept.filter((x) => x.agent === "near");
      check("an agent's sessions are kept: when each began, and the one before a new one ended", near.length === 2 && near[0].ended === null && near[1].ended != null && kept.some((x) => x.agent === "far" && x.opened > 0), near);
      eq("an agent updates by itself unless said; said from the lab's own machine", [((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "near").auto_update, (await j("POST", "/api/agents/near/auto", { on: false })).json.auto_update, ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "near").auto_update], [true, false, false]);
    }

    // An agent that is not at the lab's commit updates by itself: told once for each commit of the lab's.
    {
      const nearToken = (await j("POST", "/api/agent/session", undefined, fs.readFileSync(path.join(labRoot, "build/lab/agent-tokens/near"), "utf8").trim())).json.token as string;
      const reg = (commit: string) => j("POST", "/api/agent/register", { name: "near", protocol: 1, spec: { repo: { commit } }, can: { work: true, targets: [], why_not: {} } }, nearToken);
      const poll = async (more: Record<string, unknown> = {}) => (await j("POST", "/api/agent/poll", { name: "near", ...more }, nearToken)).json;
      await reg("bbbbbbbbbbbb");
      await j("POST", "/api/agents/near/auto", { on: true });
      eq("where the lab's commit cannot be said, no agent is told to update", (await poll()).update, undefined);
      labHead = "cccccccccccc";
      const first = await poll();
      eq("not at the lab's commit: told to update, by itself, and once", [first.update, first.auto, (await poll()).update], [true, "cccccccccccc", undefined]);
      labHead = "dddddddddddd";
      eq("the lab at another commit: told again", (await poll()).auto, "dddddddddddd");
      await reg("eeeeeeeeeeee");
      labHead = "eeeeeeeeeeee";
      eq("at the lab's commit: not told", (await poll()).update, undefined);
      labHead = "ffffffffffff";
      await j("POST", "/api/agents/near/auto", { on: false });
      eq("its switch off: not told, though it is not at the lab's commit", (await poll()).update, undefined);
      labHead = null;

      // The task clones it holds, and one dropped.
      const held = (await j("GET", "/api/tasks")).json.find((t: any) => t.agent === "near" && t.status === "cancelled").id as number;
      await poll({ clones: [{ task: held, bytes: 5 << 20, pushed: false }, { task: 99999, bytes: 1 << 20, pushed: true }] });
      const seen = ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === "near").clones;
      eq("an agent says the task clones it holds: how large, pushed or not", [seen.list.length, seen.list[0].bytes, seen.list[0].pushed, (await one(held)).task.clone], [2, 5 << 20, false, { bytes: 5 << 20, pushed: false }]);
      eq("a clone is dropped from the lab's own machine, and not one in use", [(await j("POST", `/api/tasks/${held}/drop-clone`, {})).status, (await j("POST", "/api/tasks/99999/drop-clone", {})).status], [200, 404]);
      eq("the agent is told which to remove, until it holds it no more", [(await poll()).drop, (await poll({ clones: [{ task: held, bytes: 1, pushed: false }] })).drop, (await poll({ clones: [] })).drop, (await one(held)).task.drop_clone, (await one(held)).task.clone], [[held], [held], [], null, null]);
    }

    // The lab's own checkout pulled, and its server started again.
    {
      const lab = (await j("GET", "/api/meta")).json.lab;
      eq("the lab says what it runs and whether it can start again", [lab.started_on, lab.stale, lab.can_restart], [null, false, true]);
      const u = await j("POST", "/api/lab/update", {});
      await new Promise((r) => setTimeout(r, 600));
      eq("pulled to another commit: it starts again", [u.json.ok, u.json.to, u.json.restarts, labRestarts], [true, "bbbbbbbbbbbb", true, 1]);
      labPulled = { ok: false, from: "bbbbbbbbbbbb", to: "bbbbbbbbbbbb", said: "fatal: Not possible to fast-forward" };
      const bad = await j("POST", "/api/lab/update", { restart: true });
      await new Promise((r) => setTimeout(r, 600));
      eq("a pull that failed: not started again, and it says why", [bad.json.restarts, labRestarts, (await j("GET", "/api/meta")).json.lab.updated.said], [false, 1, "fatal: Not possible to fast-forward"]);
      const asIs = await j("POST", "/api/lab/update", { pull: false, restart: true });
      await new Promise((r) => setTimeout(r, 600));
      eq("started again on the checkout as it is, with no pull", [asIs.json.restarts, labRestarts], [true, 2]);
    }

    // ---- the lab's new code is started on a spare port before the server starts again on it (#224) ----
    {
      labCheck = { ok: false, said: "SyntaxError: Unexpected token ';'" };
      const before = labRestarts;
      const u3 = await j("POST", "/api/lab/update", { pull: false, restart: true });
      eq("a new code that does not come up is refused", [u3.json.restarts, u3.json.refused, labRestarts], [false, "SyntaxError: Unexpected token ';'", before]);
      eq("and the lab says why", (await j("GET", "/api/meta")).json.lab.updated.refused, "SyntaxError: Unexpected token ';'");
      eq("and the Floor shows the host as could not update", (await j("GET", "/api/floor")).json.host.could_not_update, "SyntaxError: Unexpected token ';'");
      labCheck = { ok: true, said: "" };
    }

    // ---- an update that waits until nothing would be disturbed (#224) ----
    {
      // (Working tasks left over from the hand-driven sections above would hold a waiting update;
      // they are cancelled first, so what holds the waits below is only what is set up here.)
      for (const t of (await j("GET", "/api/tasks")).json as any[]) if (t.status === "working") await j("POST", `/api/tasks/${t.id}/cancel`, {});
      // (A machine spoken for by hand, with a task taken and not started.)
      const madeH = mintToken(labRoot, "hold");
      const tk = (await open(madeH.token)).json.token as string;
      await j("POST", "/api/agent/register", { name: "hold", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tk);
      const give = async (branch: string) => (await j("POST", "/api/tasks", { agent: "hold", title: "Held work", goal: "g", done_when: "d", branch })).json.id as number;
      const a = await give("task/held-a");
      await j("POST", "/api/agent/poll", { name: "hold" }, tk);   // (takes task a: working, its round folder empty)
      eq("a taken task whose round has not started", (await j("GET", `/api/tasks/${a}`)).json.task.status, "working");
      // (An upload in flight: worker.log coming in slowly, in chunks.)
      const slow = new ReadableStream({ async start(c) {
        for (const chunk of ["fake worker: task", " held\n", "more\n"]) { c.enqueue(chunk); await new Promise((r) => setTimeout(r, 900)); }
        c.close();
      } });
      const uploading = fetch(`${base}/api/agent/hold/tasks/${a}/file?path=worker.log&offset=0`,
        { method: "PUT", headers: { authorization: `Bearer ${tk}` }, body: slow, duplex: "half" } as RequestInit);
      await new Promise((r) => setTimeout(r, 400));   // (the upload is in flight now)
      const waiting = j("POST", "/api/lab/update", { pull: false, restart: true, wait: true, limit: 15 });
      await new Promise((r) => setTimeout(r, 800));
      const mid = (await j("GET", "/api/floor")).json;
      check("the Floor shows the update waiting, with what holds it", !!mid.update_waiting && mid.update_waiting.held_by.some((h: string) => /upload/.test(h)) && mid.update_waiting.held_by.some((h: string) => /between taking task/.test(h)), mid.update_waiting);
      eq("a second update while one waits is refused", (await j("POST", "/api/lab/update", { pull: false })).status, 409);
      const u = await waiting;
      await uploading;
      await new Promise((r) => setTimeout(r, 600));
      check("the update went ahead once nothing would be disturbed", u.json.at_limit === false && u.json.waited_s >= 1 && u.json.restarts === true, u.json);
      eq("and the lab started again", labRestarts, 3);
      // (At the limit it goes ahead and says what held it.)
      const b = await give("task/held-b");
      await j("POST", "/api/agent/poll", { name: "hold" }, tk);
      const t0 = Date.now();
      const u2 = await j("POST", "/api/lab/update", { pull: false, restart: true, wait: 2 });
      check("at the limit it goes ahead and says what held it", u2.json.at_limit === true && u2.json.held_by.some((h: string) => /between taking task/.test(h)) && Date.now() - t0 >= 1500, u2.json);
      eq("a limit outside the range", (await j("POST", "/api/lab/update", { wait: true, limit: 999 })).status, 400);
      // (Cleanup: the held tasks are cancelled.)
      await j("POST", `/api/tasks/${a}/cancel`, {});
      await j("POST", `/api/tasks/${b}/cancel`, {});
    }

    // A thread and the issue it adds to.
    {
      const mark = async (thread: string) => ((await j("GET", "/api/board")).json.threads as any[]).find((t) => t.thread === thread);
      const t1m = await mark(`task-${t1.json.id}`);
      eq("a task's thread adds to its task's issue, and is not tied to another here", [t1m.issue, t1m.issue_title, t1m.issue_fixed, (await j("POST", "/api/board/link", { thread: `task-${t1.json.id}`, issue: 5 })).status], [224, "The issue's title", true, 409]);
      await j("POST", "/api/board", { thread: "commit-abcdef1", text: "About this commit." });
      eq("a thread tied to nothing says so", [(await mark("commit-abcdef1")).issue, (await mark("commit-abcdef1")).issue_fixed], [null, false]);
      const tied = await j("POST", "/api/board/link", { thread: "commit-abcdef1", issue: "#224" });
      eq("tied to an issue, by its number: the issue's title and address with it", [tied.status, tied.json.issue, tied.json.issue_title, tied.json.issue_url], [200, 224, "The issue's title", "https://example.test/issues/224"]);
      eq("and read so, in the list and in the thread", [(await mark("commit-abcdef1")).issue, (await j("GET", "/api/board?thread=commit-abcdef1")).json.issue_title], [224, "The issue's title"]);
      eq("to another, one the lab cannot ask about: its number alone", [(await j("POST", "/api/board/link", { thread: "commit-abcdef1", issue: 7 })).json.issue, (await mark("commit-abcdef1")).issue_title], [7, null]);
      eq("untied", [(await j("POST", "/api/board/link", { thread: "commit-abcdef1", issue: null })).json.issue, (await mark("commit-abcdef1")).issue], [null, null]);
      eq("what is no issue's number, and what is no thread", [(await j("POST", "/api/board/link", { thread: "general", issue: "x" })).status, (await j("POST", "/api/board/link", { thread: "nothing", issue: 1 })).status], [400, 400]);
    }

    // The board beside the tasks.
    eq("a message to a thread that is none", (await j("POST", "/api/board", { thread: "../x", text: "hello" })).status, 400);
    eq("a message to a task there is none of", (await j("POST", "/api/board", { thread: "task-99999", text: "hello" })).status, 404);
    eq("a message that holds the lab's token", (await j("POST", "/api/board", { text: token })).status, 400);
    eq("the chief writes as the chief, to an issue's thread", (await j("POST", "/api/board", { thread: "issue-224", text: "The first task is done.", as: "chief" })).json.author, "chief");
    eq("an agent writes in no thread but a task of its own that it works on, and not without the lab's token", [(await j("POST", "/api/agent/far/board", { thread: `task-${t1.json.id}`, text: "A note." }, token)).status, (await j("POST", "/api/agent/far/board", { thread: "general", text: "x" }, token)).status, (await fetch(`${base}/api/agent/far/board`, { method: "POST", body: "{}" })).status], [409, 404, 401]);
    const threads = (await j("GET", "/api/board")).json.threads as any[];
    check("the threads, the one written in last first, a task's with its title", threads[0].thread === "issue-224" && threads[0].messages === 1 && threads.some((t) => t.thread === `task-${t1.json.id}` && t.title === "One thing"), threads.slice(0, 3));
    eq("a thread's messages in their order", (await j("GET", "/api/board?thread=issue-224")).json.messages.map((m: any) => [m.author, m.text]), [["chief", "The first task is done."]]);
    {
      const own = ((await j("GET", "/api/board")).json.threads as any[]).find((t) => t.thread === "issue-224");
      eq("an issue's thread is about that issue, its title asked for when it is begun", [own.issue, own.issue_title, own.issue_fixed, (await j("POST", "/api/board/link", { thread: "issue-224", issue: 5 })).status], [224, "The issue's title", true, 409]);
    }
  }

  // ---- a round outlives its agent's session ending mid-round (#224, proposal 82) ----
  // The lab started again while a round ran (its sessions are in memory alone, so every one of
  // them ends with it): the agent asks for another session by itself, the worker is not stopped,
  // and the notes written after and the report go out under the new session.
  {
    const root2 = path.join(tmp, "round-session"), far2 = path.join(tmp, "round-session-far");
    fs.mkdirSync(far2, { recursive: true });
    const db2 = path.join(tmp, "round-session.db");
    const opts2 = (port: number) => ({ port, db: db2, root: root2, packageSeed: seedFile, head: () => null, localName: "labmac", localSpec: machine("labmac", 40) });
    let d2 = await startServer(opts2(0));
    const port2 = d2.port, base2 = `http://127.0.0.1:${port2}`;
    // (The lab is down while it starts again: a call then fails, and the asking goes on.)
    const j2 = async (method: string, p: string, body?: unknown): Promise<{ status: number; json: any }> => {
      try {
        const r = await fetch(base2 + p, { method, headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
        const text = await r.text();
        let json: any = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        return { status: r.status, json };
      } catch { return { status: 0, json: null }; }
    };
    const made2 = mintToken(root2, "ender");
    const log2: string[] = [];
    let agent2: ReturnType<typeof startAgent> | null = null;
    try {
      agent2 = startAgent({ server: base2, name: "ender", token: made2.token, root: far2, described: machine("ender", 90), fetchSaves: false, pollMs: 150, syncMs: 250, startedOn: "aaaaaaaaaaaa", workCmd: path.resolve(import.meta.dirname, "fake-work.mjs"), viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs"), log: (l) => log2.push(l) });
      await until("the second agent registers", async () => (await j2("GET", "/api/agents")).json?.some((a: any) => a.name === "ender" && a.online));
      const t9 = await j2("POST", "/api/tasks", { agent: "ender", title: "A round through a session", goal: "take notes as you go, then wait for the lab to start again.", done_when: "It is done.", branch: "task/round-session" });
      const id9 = t9.json.id as number;
      const one9 = async () => (await j2("GET", `/api/tasks/${id9}`)).json;
      await until("the round is working", async () => (await one9())?.task?.status === "working");
      const took = (await one9()).task.session as string;   // the session that took the task
      // The lab starts again on the same port and database: every session ends with the old one.
      await d2.close();
      d2 = await startServer(opts2(port2));
      const renewed = await until("the agent asks for another session by itself", async () => {
        const s = (await j2("GET", "/api/agents")).json?.find((a: any) => a.name === "ender")?.session;
        return s && s !== took ? s : null;
      }, 20000) as string | null;
      check("the agent asks for another session by itself when the lab starts again mid-round", !!renewed && renewed !== took, log2);
      const ended9 = await until("the round ends", async () => {
        const x = (await one9())?.task;
        return x && ["done", "failed", "waiting", "cancelled"].includes(x.status) ? x : null;
      }, 40000);
      eq("the round outlives the session ending: done, in the same round, the worker never stopped", [ended9?.status, ended9?.round, log2.some((l) => l.includes("cancelled"))], ["done", 1, false]);
      const o9 = await one9();
      const said9 = (o9.messages as any[]).filter((m) => m.author === "ender");
      check("the notes written after and the report go out under the new session", said9.length >= 3 && said9[said9.length - 1].session === renewed && said9.some((m) => m.session === renewed && m.text.includes("Changed it")), said9.map((m) => [m.session, m.text.split("\n")[0].slice(0, 30)]));
      const db9 = openDb(db2);
      const kept9 = db9.prepare("SELECT id, ended FROM agent_sessions WHERE agent = 'ender' ORDER BY opened").all() as { id: string; ended: number | null }[];
      const task9 = db9.prepare("SELECT session FROM tasks WHERE id = ?").get(id9) as { session: string };
      db9.close();
      check("the session that took the task is kept, ended, and the task still says it took it", kept9.length === 2 && kept9[0].id === took && kept9[0].ended != null && kept9[1].id === renewed && kept9[1].ended === null && task9.session === took, [kept9, task9]);
    } finally {
      if (agent2) await agent2.stop();
      await d2.close();
    }
  }

  // ---- the lab not reached while a run goes on is said quietly (task 84, part 2) ----
  // The lab is down mid-round (closed, then started again on the same port and database, as the
  // session test above does): the agent keeps trying every syncMs as before, but writes the first
  // failure, then one line a minute (here a short minute, retryLogMs) with the count and how
  // long, and one line when the lab answers again with how long it was gone.
  {
    const root3 = path.join(tmp, "retry-root"), far3 = path.join(tmp, "retry-far");
    fs.mkdirSync(far3, { recursive: true });
    const db3 = path.join(tmp, "retry.db");
    const opts3 = (port: number) => ({ port, db: db3, root: root3, packageSeed: seedFile, head: () => null, localName: "labmac", localSpec: machine("labmac", 40) });
    let d3 = await startServer(opts3(0));
    const port3 = d3.port, base3 = `http://127.0.0.1:${port3}`;
    const j3 = async (method: string, p: string, body?: unknown) => {
      const r = await fetch(base3 + p, { method, headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
      const text = await r.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status, json };
    };
    const made3 = mintToken(root3, "retry");
    const log3: string[] = [];
    let agent3: ReturnType<typeof startAgent> | null = null;
    try {
      agent3 = startAgent({ server: base3, name: "retry", token: made3.token, root: far3, described: machine("retry", 90), fetchSaves: false, pollMs: 150, syncMs: 100, retryLogMs: 400,
        workCmd: path.resolve(import.meta.dirname, "fake-work.mjs"), viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs"), log: (l) => log3.push(l) });
      await until("the retry agent registers", async () => (await j3("GET", "/api/agents")).json?.some((a: any) => a.name === "retry" && a.online));
      const t10 = await j3("POST", "/api/tasks", { agent: "retry", title: "A round through a down lab", goal: "wait for the lab to come back, then do it.", done_when: "d", branch: "task/retry-round" });
      const id10 = t10.json.id as number;
      await until("the round is working", async () => (await j3("GET", `/api/tasks/${id10}`)).json?.task?.status === "working");
      // (The lab goes down while the round runs — the fake worker waits for the lab 6 s.)
      await d3.close();
      await new Promise((r) => setTimeout(r, 2500));
      d3 = await startServer(opts3(port3));
      const ended10 = await until("the round ends after the lab is back", async () => {
        const x = (await j3("GET", `/api/tasks/${id10}`)).json?.task;
        return x && ["done", "failed", "waiting", "cancelled"].includes(x.status) ? x : null;
      }, 40000);
      eq("the round outlives the lab being down: done", ended10?.status, "done");
      const first = log3.filter((l) => /the lab was not reached \(/.test(l) && /the run goes on/.test(l));
      const counted = log3.filter((l) => /the lab was not reached \d+ times in .+; the run goes on/.test(l));
      const back3 = log3.filter((l) => /the lab answers again after .+ \(\d+ failures?\)/.test(l));
      // (The close lets one in-flight call through, so the outage can flap into more than one
      // epoch: each is opened by one first-failure line and closed by one return line.)
      check("each outage is opened by one first-failure line and closed by one return line", first.length >= 1 && first.length === back3.length, [first, back3]);
      check("then one line a minute with the count and how long", counted.length >= 1 && counted.every((l) => /\d+ times in .+/.test(l)), counted);
      const failures = back3.reduce((n, l) => n + Number(/\((\d+) failures?\)/.exec(l)?.[1] ?? 0), 0);
      check("and not a line at every try: the failures outnumber the lines written", failures > first.length + counted.length + back3.length, [failures, first.length + counted.length + back3.length]);
    } finally {
      if (agent3) await agent3.stop();
      await d3.close();
    }
  }

  // ---- the renderer rule is the scripts' own, asked by the spec (#224, proposal 83) ----
  // spec.ts asks scripts/azahar-renderer.sh instead of re-implementing the rule, so the two
  // cannot drift: on faked hosts and with AZAHAR_RENDERER set, its answer is the helper's, and
  // a value the helper refuses is no answer.
  {
    const script = path.resolve(import.meta.dirname, "../../../scripts/azahar-renderer.sh");
    const helper = (): { name: string; api: number } | null => {
      try {
        const out = execFileSync("bash", ["-c", '. "$1" && n="$(azahar_renderer_name)" && printf "%s %s" "$n" "$(azahar_renderer_api "$n")"', "azahar-renderer", script], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }).trim();
        const [name, api] = out.split(" ");
        return { name, api: Number(api) };
      } catch { return null; }
    };
    const withEnv = (env: Record<string, string | undefined>, f: () => void): void => {
      const set = (k: string, v: string | undefined) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
      const kept = { r: process.env.AZAHAR_RENDERER, h: process.env.AZAHAR_RENDERER_HOST };
      set("AZAHAR_RENDERER", env.AZAHAR_RENDERER); set("AZAHAR_RENDERER_HOST", env.AZAHAR_RENDERER_HOST);
      try { f(); } finally { set("AZAHAR_RENDERER", kept.r); set("AZAHAR_RENDERER_HOST", kept.h); }
    };
    const cases: [Record<string, string | undefined>, { name: string; api: number } | null][] = [
      [{ AZAHAR_RENDERER_HOST: "Darwin:x86_64" }, { name: "software", api: 0 }],
      [{ AZAHAR_RENDERER_HOST: "Darwin:arm64" }, { name: "vulkan", api: 2 }],
      [{ AZAHAR_RENDERER_HOST: "Linux:x86_64" }, { name: "vulkan", api: 2 }],
      [{ AZAHAR_RENDERER: "opengl", AZAHAR_RENDERER_HOST: "Darwin:x86_64" }, { name: "opengl", api: 1 }],
      [{ AZAHAR_RENDERER: "software" }, { name: "software", api: 0 }],
      [{ AZAHAR_RENDERER: "vulkan" }, { name: "vulkan", api: 2 }],
      [{ AZAHAR_RENDERER: "bogus" }, null],
    ];
    for (const [env, want] of cases) withEnv(env, () => {
      eq(`the spec's renderer for ${JSON.stringify(env)} is the rule's`, renderer(), want);
      eq(`and the helper itself says the same for ${JSON.stringify(env)}`, helper(), want);
    });
  }

  // ---- the Docker containers a stopped run started are stopped with it (proposal 85) ----
  // A run's containers are the daemon's, not its process group's: cancelled from the lab, the run
  // is ended and the containers it started — found by snapshotting `docker ps` around it, by this
  // agent's own image tag — are stopped with it; one already running when the run began is not
  // its own and is left alone. The daemon here is the test's own, not the machine's. A container
  // whose `docker run` client was killed mid-start appears in docker ps only after the first
  // sweep, so a second sweep a few seconds later stops it (proposal 93): the test's daemon adds
  // one after the first sweep has run, and the second sweep takes it.
  {
    const dockFar = path.join(tmp, "docker-far");
    fs.mkdirSync(dockFar, { recursive: true });
    const made = mintToken(labRoot, "dockerly");
    const running = new Set<string>(["preexisting0000"]);
    const stoppedIds: string[][] = [];
    const docker = { running: () => new Set(running), stop: (ids: string[]) => { stoppedIds.push([...ids]); for (const id of ids) running.delete(id); } };
    const logD: string[] = [];
    let agentD: ReturnType<typeof startAgent> | null = null;
    try {
      agentD = startAgent({ server: base, name: "dockerly", token: made.token, root: dockFar, described: machine("dockerly", 90), fetchSaves: false, pollMs: 150, syncMs: 250, workCmd: path.resolve(import.meta.dirname, "fake-work.mjs"), viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs"), docker, log: (l) => logD.push(l) });
      await until("the docker agent registers", async () => ((await j("GET", "/api/agents")).json as any[]).some((a) => a.name === "dockerly" && a.online));
      const t = await j("POST", "/api/tasks", { agent: "dockerly", title: "A slow round with a container", goal: "be slow", done_when: "It is done.", branch: "task/docker-slow" });
      const id = t.json.id as number;
      const oneD = async () => (await j("GET", `/api/tasks/${id}`)).json;
      // (The worker's log says the worker is running: the run's snapshot of the containers was
      // taken before it started, so what the test adds now is the run's own.)
      const workerLog = await until("the round's worker is running", async () => {
        const dir = path.join(dockFar, "build/lab/agent/tasks");
        let names: string[] = [];
        try { names = fs.readdirSync(dir); } catch { return null; }
        const n = names.find((x) => x.startsWith(`${id}-`));
        if (!n) return null;
        try { return fs.readFileSync(path.join(dir, n, "worker.log"), "utf8").includes("fake worker") ? true : null; } catch { return null; }
      }, 30000);
      check("the round's worker log is there", !!workerLog);
      running.add("startedmidround0");
      eq("the task is cancelled while it works", (await j("POST", `/api/tasks/${id}/cancel`, {})).json.task.status, "cancelled");
      const saw = await until("the run's container is stopped with it", async () => (stoppedIds.length ? true : null), 30000);
      check("the container the run started is stopped, and the one already running is left alone", !!saw && stoppedIds.length === 1 && stoppedIds[0].join() === "startedmidround0" && running.has("preexisting0000"), [stoppedIds, [...running]]);
      check("it is said in the agent's log", logD.some((l) => l.includes("Docker container") && l.includes("stopped with it") && l.includes("startedmidro")), logD);
      // (The late container: added now, after the first sweep has run, as one whose client was
      // killed mid-start appears only after it. The second sweep, a few seconds later, stops it.)
      running.add("killedmidstart00");
      const saw2 = await until("the second sweep stops the container that appeared after the first", async () => (stoppedIds.length >= 2 ? true : null), 20000);
      check("the second sweep stops the late container, and the one already running is still left alone",
        !!saw2 && stoppedIds.length === 2 && stoppedIds[1].join() === "killedmidstart00" && running.has("preexisting0000"), [stoppedIds, [...running]]);
      check("the second sweep is said in the agent's log too", logD.filter((l) => l.includes("Docker container") && l.includes("stopped with it")).length === 2, logD);
      await until("the agent is free again", async () => (agentD!.idle() ? true : null), 40000);
    } finally {
      if (agentD) await agentD.stop();
    }
  }

  // ---- an orphaned round taken up (proposal 84) ----
  // The agent process is killed mid-round (SIGKILL: the worker survives, spawned detached). A new
  // agent process starts, finds the round's folder with its worker still alive (worker.pid), and
  // takes it up: the notes go on reaching the thread (once each), and the report and the round's
  // end are sent when the worker ends — the task is not lost to "began again" or to silence.
  {
    const orphRoot = path.join(tmp, "orphan-root");
    fs.mkdirSync(orphRoot, { recursive: true });
    const made = mintToken(labRoot, "orph");
    const fakeAgent = path.resolve(import.meta.dirname, "fake-agent.mjs");
    const orphanWork = path.resolve(import.meta.dirname, "fake-orphan-work.mjs");
    const lines = () => spawnSync("ps", ["axo", "command="], { encoding: "utf8" }).stdout.split("\n");
    const workers = () => lines().filter((l) => l.includes("fake-orphan-work.mjs") && !l.includes("fake-agent.mjs")).length;
    const orphAgents = () => lines().filter((l) => l.includes("fake-agent.mjs") && l.includes(orphRoot)).length;
    const startOrph = () => {
      const p = spawn(process.execPath, [fakeAgent, "--server", base, "--name", "orph", "--token-file", made.file, "--root", orphRoot, "--work", "--work-cmd", orphanWork], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      p.stdout.on("data", (d) => { out += d; });
      p.stderr.on("data", (d) => { out += d; });
      return { p, out: () => out };
    };
    const oneOrph = async (id: number) => (await j("GET", `/api/tasks/${id}`)).json;
    const a1 = startOrph();
    try {
      await until("the first orphan agent registers", async () => ((await j("GET", "/api/agents")).json as any[]).some((a) => a.name === "orph" && a.online), 30000);
      const t = await j("POST", "/api/tasks", { agent: "orph", title: "An orphaned round", goal: "take notes as you go.", done_when: "It is done.", branch: "task/orphaned" });
      const id = t.json.id as number;
      await until("the round is working", async () => (await oneOrph(id)).task.status === "working", 30000);
      const roundDir = await until("the round's folder has its worker pid", async () => {
        const dir = path.join(orphRoot, "build/lab/agent/tasks");
        let names: string[] = [];
        try { names = fs.readdirSync(dir); } catch { return null; }
        const n = names.find((x) => x.startsWith(`${id}-`));
        return n && fs.existsSync(path.join(dir, n, "worker.pid")) ? path.join(dir, n) : null;
      }, 30000) as string | null;
      check("the round's folder has worker.pid", !!roundDir, roundDir);
      await until("a note reaches the thread", async () => ((await oneOrph(id)).messages as any[]).some((m) => m.author === "orph" && /note one/.test(m.text)) ? true : null, 30000);
      // (The agent process is killed: the worker, detached, keeps working.)
      try { process.kill(a1.p.pid!, "SIGKILL"); } catch { /* gone */ }
      await until("the first agent process is gone", async () => (orphAgents() === 0 ? true : null), 10000);
      eq("the worker is still alive without its agent", workers() >= 1, true);
      // (The lab marked the task quiet while no agent was heard from — the machine slept, say.
      // Done by hand here, with the quiet_since the watch would keep, to keep the timing tight:
      // the agent that starts again takes the round up, and its call that says the task is still
      // running brings it back to working, with how long the agent was away said in the thread.)
      {
        const d = openDb(path.join(tmp, "lab.db"));
        const ago = Math.floor(Date.now() / 1000) - 300;
        d.prepare("UPDATE tasks SET status = 'quiet', quiet_since = ? WHERE id = ?").run(ago, id);
        d.prepare("UPDATE agents SET last_seen = ? WHERE name = 'orph'").run(ago);
        d.close();
      }
      // (A new agent process starts and takes the round up.)
      const a2 = startOrph();
      try {
        await until("the second agent takes the round up", async () => (a2.out().includes("taken up") ? true : null), 30000);
        await until("the quiet task is working again at the call that says so", async () => ((await oneOrph(id)).task.status === "working" ? true : null), 30000);
        eq("the task is working again, not lost to began again or to quiet", (await oneOrph(id)).task.status, "working");
        check("and the thread says how long the agent was away", ((await oneOrph(id)).messages as any[]).some((m) => m.author === "chief" && /was not heard from for 5 min/.test(m.text)), ((await oneOrph(id)).messages as any[]).map((m) => m.text.slice(0, 60)));
        const ended = await until("the round ends, sent by the agent that took it up", async () => {
          const x = (await oneOrph(id)).task;
          return ["done", "failed", "waiting", "cancelled"].includes(x.status) ? x : null;
        }, 60000);
        eq("the orphaned round ends done", ended?.status, "done");
        const msgs = ((await oneOrph(id)).messages as any[]).filter((m) => m.author === "orph");
        eq("each note reaches the thread once", [msgs.filter((m) => /note one/.test(m.text)).length, msgs.filter((m) => /note two/.test(m.text)).length], [1, 1]);
        check("and the report is the thread's last message", /Done on task\/orphaned/.test(msgs.at(-1).text), msgs.at(-1).text.slice(0, 80));
        check("the pid file is taken away once the round's end is at the lab", !fs.existsSync(path.join(roundDir!, "worker.pid")));
        await until("the worker has ended", async () => (workers() === 0 ? true : null), 15000);
      } finally {
        try { a2.p.kill("SIGTERM"); } catch { /* gone */ }
        await until("the second agent ends", async () => (orphAgents() === 0 ? true : null), 15000);
        for (const l of lines()) if (l.includes("fake-orphan-work.mjs") || (l.includes("fake-agent.mjs") && l.includes(orphRoot))) { try { process.kill(Number(l.trim().split(/\s+/)[0]), "SIGKILL"); } catch { /* gone */ } }
      }
      eq("nothing of the orphaned round is left running", [workers(), orphAgents()], [0, 0]);
    } finally {
      try { a1.p.kill("SIGKILL"); } catch { /* gone */ }
      for (const l of lines()) if (l.includes("fake-orphan-work.mjs") || (l.includes("fake-agent.mjs") && l.includes(orphRoot))) { try { process.kill(Number(l.trim().split(/\s+/)[0]), "SIGKILL"); } catch { /* gone */ } }
    }

    // (A machine that started again with the round's worker gone: the folder is made by hand —
    // its worker.pid holds a dead pid — and the starting agent says what it left. With no clone
    // there the rule chooses to start again from the remote: the task is offered again by itself,
    // and the worker goes on in round 2, in a new clone.)
    {
      const lateRoot = path.join(tmp, "late-root");
      const madeL = mintToken(labRoot, "late");
      const tk = (await open(madeL.token)).json.token as string;
      await j("POST", "/api/agent/register", { name: "late", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tk);
      const t = await j("POST", "/api/tasks", { agent: "late", title: "A round left in the middle", goal: "g", done_when: "d", branch: "task/late-round" });
      const id = t.json.id as number;
      await j("POST", "/api/agent/poll", { name: "late" }, tk);   // (takes the task, and the machine goes down before its worker ends)
      eq("the task is taken", (await j("GET", `/api/tasks/${id}`)).json.task.status, "working");
      const dir = path.join(lateRoot, "build/lab/agent/tasks", `${id}-hand`);
      fs.mkdirSync(dir, { recursive: true });
      const dead = spawn(process.execPath, ["-e", ""]);   // (a pid that is dead by now)
      await new Promise((r) => dead.on("exit", r));
      fs.writeFileSync(path.join(dir, "worker.pid"), `${dead.pid}\n`);
      fs.writeFileSync(path.join(dir, "NOTES.md"), "a note written before the end.\n\n");
      fs.writeFileSync(path.join(dir, "REPORT.md"), "Done on task/late-round, ended while no agent was alive.\n");
      const late = startAgent({ server: base, name: "late", token: madeL.token, root: lateRoot, described: machine("late", 90), fetchSaves: false, pollMs: 150, syncMs: 250, workCmd: path.resolve(import.meta.dirname, "fake-work.mjs"), log: () => {}, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
      try {
        // (The rule chooses start again — no clone there — and the same poll takes the offered
        // task: round 2 runs and ends.)
        const done2 = await until("the recovered round ends", async () => {
          const x = (await j("GET", `/api/tasks/${id}`)).json.task;
          return ["done", "failed", "waiting"].includes(x.status) ? x : null;
        }, 40000);
        eq("recovered by itself and ended done, in round 2", [done2?.status, done2?.round], ["done", 2]);
        const msgs = (await j("GET", `/api/tasks/${id}`)).json.messages as any[];
        check("the choice and its reason said in the thread", msgs.some((m) => m.author === "chief" && /The rule chooses to start again from the remote: the clone is not there/.test(m.text)), msgs.map((m) => m.text.slice(0, 60)));
        check("the chief told once, with the outcome", (await j("GET", "/api/chief/wait?since=0&timeout=0")).json.events.filter((e: any) => e.kind === "task-recovered" && e.ref === `task-${id}`).length === 1);
        check("the dead round's pid file is taken away", !fs.existsSync(path.join(dir, "worker.pid")));
        const round2 = fs.readdirSync(path.join(lateRoot, "build/lab/agent/tasks")).find((n) => n.startsWith(`${id}-`) && n !== `${id}-hand`);
        const words = round2 ? fs.readFileSync(path.join(lateRoot, "build/lab/agent/tasks", round2, "TASK.md"), "utf8") : "";
        check("and the round's TASK.md says what happened and where to begin", /What happened: this machine started again/.test(words) && /start again from the remote/.test(words) && /no earlier clone to put aside/.test(words), round2);
      } finally { await late.stop(); }
    }

    // (A round taken up after the silence failure writes on in its thread, as its end is taken.)
    {
      const madeS = mintToken(labRoot, "late2");
      const tk = (await open(madeS.token)).json.token as string;
      await j("POST", "/api/agent/register", { name: "late2", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tk);
      const t = await j("POST", "/api/tasks", { agent: "late2", title: "Taken up after the silence", goal: "g", done_when: "d", branch: "task/late-silent" });
      const id = t.json.id as number;
      await j("POST", "/api/agent/poll", { name: "late2" }, tk);
      // (The lab marked it failed for the agent's silence while its worker still ran.)
      const db = openDb(path.join(tmp, "lab.db"));
      db.prepare("UPDATE tasks SET status = 'failed', ended = ?, error = 'the agent went silent' WHERE id = ?").run(Math.floor(Date.now() / 1000), id);
      db.close();
      eq("a note after the silence failure is taken", (await j("POST", "/api/agent/late2/board", { thread: `task-${id}`, text: "the round goes on without its agent." }, tk)).status, 200);
      await fetch(`${base}/api/agent/late2/tasks/${id}/file?path=REPORT.md&offset=0`, { method: "PUT", headers: { authorization: `Bearer ${tk}` }, body: "Done, brought late.\n" });
      eq("and its end, brought late, is taken", (await j("POST", `/api/agent/late2/tasks/${id}/done`, { code: 0 }, tk)).json.status, "done");
    }
  }

  // ---- a machine that started again: the rule chooses, and the work goes on or is let go (task 85) ----
  {
    // (A hand-driven machine, "crashed": its task was taken, and the machine went down in the
    // middle — the round's folder holds a dead worker's pid and a note, and the clone holds work
    // that was never pushed. The clone is sound (git answers, fsck passes, HEAD on the task's
    // branch; no remote to reach, so it is taken as it is), and the rule chooses to continue in
    // the same clone: the task is offered again by itself and round 2 runs in that clone.)
    const crashRoot = path.join(tmp, "crash-root");
    fs.mkdirSync(crashRoot, { recursive: true });
    const madeC = mintToken(labRoot, "crashed");
    const tk = (await open(madeC.token)).json.token as string;
    await j("POST", "/api/agent/register", { name: "crashed", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tk);
    const t = await j("POST", "/api/tasks", { agent: "crashed", title: "A crashed round", goal: "g", done_when: "d", branch: "task/crashed-one" });
    const id = t.json.id as number;
    await j("POST", "/api/agent/poll", { name: "crashed" }, tk);   // (takes the task)
    // (The clone, as work.sh leaves it mid-round: two commits no remote has, and changes not committed.)
    const clone = path.join(crashRoot, "build/lab/agent/work", `task-${id}`);
    fs.mkdirSync(clone, { recursive: true });
    const git = (...a: string[]) => execFileSync("git", ["-C", clone, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    execFileSync("git", ["init", "-q", "-b", "task/crashed-one", clone], { stdio: ["ignore", "pipe", "pipe"] });
    git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "one");
    fs.writeFileSync(path.join(clone, "a.txt"), "one\n");
    git("add", "a.txt");
    git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "two");
    fs.writeFileSync(path.join(clone, "a.txt"), "one\ntwo\n");   // (not committed)
    fs.writeFileSync(path.join(clone, "b.txt"), "new\n");         // (not added)
    // (The round's folder, as the crash left it.)
    const dir = path.join(crashRoot, "build/lab/agent/tasks", `${id}-crash`);
    fs.mkdirSync(dir, { recursive: true });
    const dead = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => dead.on("exit", r));
    fs.writeFileSync(path.join(dir, "worker.pid"), `${dead.pid}\n`);
    fs.writeFileSync(path.join(dir, "NOTES.md"), "half-way note.\n\n");
    const crashed = startAgent({ server: base, name: "crashed", token: madeC.token, root: crashRoot, described: machine("crashed", 90), fetchSaves: false, pollMs: 150, syncMs: 250, workCmd: path.resolve(import.meta.dirname, "fake-work.mjs"), log: () => {}, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
    try {
      const done2 = await until("the recovered round ends", async () => {
        const x = (await j("GET", `/api/tasks/${id}`)).json.task;
        return ["done", "failed", "waiting"].includes(x.status) ? x : null;
      }, 40000);
      eq("recovered by itself — continue — and ended done, in round 2", [done2?.status, done2?.round], ["done", 2]);
      const msgs = (await j("GET", `/api/tasks/${id}`)).json.messages as any[];
      check("the choice and its reason said in the thread", msgs.some((m) => m.author === "chief" && /The rule chooses to continue in the same clone/.test(m.text) && /2 commits not at the remote, 2 uncommitted changes \(a\.txt, b\.txt\)/.test(m.text)), msgs.map((m) => m.text.slice(0, 80)));
      check("the chief told once, with the outcome", (await j("GET", "/api/chief/wait?since=0&timeout=0")).json.events.filter((e: any) => e.kind === "task-recovered" && e.ref === `task-${id}`).length === 1);
      check("the dead round's pid file is taken away", !fs.existsSync(path.join(dir, "worker.pid")));
      eq("and the round went on in the same clone", fs.readFileSync(path.join(clone, "a.txt"), "utf8"), "one\ntwo\n");
      const round2 = fs.readdirSync(path.join(crashRoot, "build/lab/agent/tasks")).find((n) => n.startsWith(`${id}-`) && n !== `${id}-crash`);
      const words = round2 ? fs.readFileSync(path.join(crashRoot, "build/lab/agent/tasks", round2, "TASK.md"), "utf8") : "";
      check("and its TASK.md says what happened and to commit what is worth keeping", /continue in the same clone/.test(words) && /commit what is worth keeping, push/.test(words), round2);
      // (A round ended: the once-only recovery budget starts again from here.)
      const dbB = openDb(path.join(tmp, "lab.db"));
      eq("and the budget is reset when the round ended", (dbB.prepare("SELECT recoveries FROM tasks WHERE id = ?").get(id) as { recoveries: number }).recoveries, 0);
      dbB.close();
    } finally {
      await crashed.stop();
    }

    // (Back with nothing: the task was taken, and the machine has no trace of it left. The rule
    // chooses start again — the clone is not there — and round 2 runs in a new clone.)
    const bareRoot = path.join(tmp, "bare-root");
    fs.mkdirSync(bareRoot, { recursive: true });
    const madeB = mintToken(labRoot, "bare");
    const tkB = (await open(madeB.token)).json.token as string;
    await j("POST", "/api/agent/register", { name: "bare", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tkB);
    const tB = await j("POST", "/api/tasks", { agent: "bare", title: "A round with nothing left", goal: "g", done_when: "d", branch: "task/bare-one" });
    const idB = tB.json.id as number;
    await j("POST", "/api/agent/poll", { name: "bare" }, tkB);
    const bare = startAgent({ server: base, name: "bare", token: madeB.token, root: bareRoot, described: machine("bare", 90), fetchSaves: false, pollMs: 150, syncMs: 250, workCmd: path.resolve(import.meta.dirname, "fake-work.mjs"), log: () => {}, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
    try {
      const doneB = await until("the recovered round ends", async () => {
        const y = (await j("GET", `/api/tasks/${idB}`)).json.task;
        return ["done", "failed", "waiting"].includes(y.status) ? y : null;
      }, 40000);
      eq("recovered by itself — start again — and ended done, in round 2", [doneB?.status, doneB?.round], ["done", 2]);
      const msgsB = (await j("GET", `/api/tasks/${idB}`)).json.messages as any[];
      check("the choice said in the thread, with nothing left", msgsB.some((m) => m.author === "chief" && /start again from the remote: the clone is not there/.test(m.text) && /nothing is left of it on the machine/.test(m.text)), msgsB.map((m) => m.text.slice(0, 60)));
    } finally {
      await bare.stop();
    }

    // (Let go: the task was cancelled at the lab while the machine was away. Nothing is started;
    // the clone is kept — it holds work that is nowhere else — said in the thread, the chief told
    // once, and not again when the machine starts again.)
    const letRoot = path.join(tmp, "let-root");
    fs.mkdirSync(letRoot, { recursive: true });
    const madeG = mintToken(labRoot, "letgo");
    const tkG = (await open(madeG.token)).json.token as string;
    await j("POST", "/api/agent/register", { name: "letgo", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tkG);
    const tG = await j("POST", "/api/tasks", { agent: "letgo", title: "Cancelled while away", goal: "g", done_when: "d", branch: "task/let-go-one" });
    const idG = tG.json.id as number;
    await j("POST", "/api/agent/poll", { name: "letgo" }, tkG);   // (takes the task)
    await j("POST", `/api/tasks/${idG}/cancel`, {});               // (cancelled while the machine was away)
    const cloneG = path.join(letRoot, "build/lab/agent/work", `task-${idG}`);
    fs.mkdirSync(cloneG, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "task/let-go-one", cloneG], { stdio: ["ignore", "pipe", "pipe"] });
    execFileSync("git", ["-C", cloneG, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "one"], { stdio: ["ignore", "pipe", "pipe"] });
    const dirG = path.join(letRoot, "build/lab/agent/tasks", `${idG}-crash`);
    fs.mkdirSync(dirG, { recursive: true });
    const deadG = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => deadG.on("exit", r));
    fs.writeFileSync(path.join(dirG, "worker.pid"), `${deadG.pid}\n`);
    const letgoOpts = { server: base, name: "letgo", token: madeG.token, root: letRoot, described: machine("letgo", 90), fetchSaves: false, pollMs: 150, syncMs: 250, log: () => {}, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") };
    const letgo = startAgent(letgoOpts);
    try {
      await until("the let-go is said", async () => {
        const x = (await j("GET", `/api/tasks/${idG}`)).json;
        return x.messages.some((m: any) => m.author === "chief" && /let go/.test(m.text)) ? x : null;
      }, 30000);
      const x = (await j("GET", `/api/tasks/${idG}`)).json;
      eq("the task stays cancelled, and nothing is started", [x.task.status, x.task.round], ["cancelled", 1]);
      check("the clone is kept, and said in the thread", x.messages.some((m: any) => /let go/.test(m.text) && /clone is kept on the machine: it holds work that is nowhere else/.test(m.text)), x.messages.map((m: any) => m.text.slice(0, 60)));
      eq("and the clone is still there", fs.existsSync(cloneG), true);
      eq("no new round folder", fs.readdirSync(path.join(letRoot, "build/lab/agent/tasks")), [`${idG}-crash`]);
      eq("the chief told once", (await j("GET", "/api/chief/wait?since=0&timeout=0")).json.events.filter((e: any) => e.kind === "task-let-go" && e.ref === `task-${idG}`).length, 1);
    } finally { await letgo.stop(); }
    // (The machine starts again: the let-go is not said a second time.)
    const letgo2 = startAgent(letgoOpts);
    try {
      await sleep(2000);
      eq("not said again at the next start", (await j("GET", "/api/chief/wait?since=0&timeout=0")).json.events.filter((e: any) => e.kind === "task-let-go" && e.ref === `task-${idG}`).length, 1);
      eq("and the thread has one let-go note", (await j("GET", `/api/tasks/${idG}`)).json.messages.filter((m: any) => /let go/.test(m.text)).length, 1);
    } finally { await letgo2.stop(); }

    // (Let go with nothing unique in the clone — no commit no remote has, no changed file: the
    // clone is let go of, asked to be removed at the agent's next call, the lab's existing way.)
    const dropRoot = path.join(tmp, "drop-root");
    fs.mkdirSync(dropRoot, { recursive: true });
    const madeD = mintToken(labRoot, "letdrop");
    const tkD = (await open(madeD.token)).json.token as string;
    await j("POST", "/api/agent/register", { name: "letdrop", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tkD);
    const tD = await j("POST", "/api/tasks", { agent: "letdrop", title: "Cancelled, nothing unique", goal: "g", done_when: "d", branch: "task/let-drop" });
    const idD = tD.json.id as number;
    await j("POST", "/api/agent/poll", { name: "letdrop" }, tkD);
    await j("POST", `/api/tasks/${idD}/cancel`, {});
    const cloneD = path.join(dropRoot, "build/lab/agent/work", `task-${idD}`);
    fs.mkdirSync(cloneD, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "task/let-drop", cloneD], { stdio: ["ignore", "pipe", "pipe"] });
    execFileSync("git", ["-C", cloneD, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "one"], { stdio: ["ignore", "pipe", "pipe"] });
    // (The remote has the commit: nothing in the clone is alone.)
    execFileSync("git", ["-C", cloneD, "update-ref", "refs/remotes/origin/task/let-drop", "HEAD"], { stdio: ["ignore", "pipe", "pipe"] });
    const letdrop = startAgent({ server: base, name: "letdrop", token: madeD.token, root: dropRoot, described: machine("letdrop", 90), fetchSaves: false, pollMs: 150, syncMs: 250, log: () => {}, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
    try {
      const gone = await until("the clone is removed at the agent's call", async () => (fs.existsSync(cloneD) ? null : true), 30000);
      check("the clone is let go of", !!gone);
      const x = (await j("GET", `/api/tasks/${idD}`)).json;
      eq("the task stays cancelled", x.task.status, "cancelled");
      check("and said in the thread", x.messages.some((m: any) => /let go/.test(m.text) && /clone is let go of/.test(m.text)), x.messages.map((m: any) => m.text.slice(0, 60)));
    } finally { await letdrop.stop(); }

    // (Let go because the branch is already merged into its base at the remote: the task is marked
    // done — its work is in the base — and the clone kept where it holds work nowhere else.)
    const mrgRoot = path.join(tmp, "mrg-root");
    fs.mkdirSync(mrgRoot, { recursive: true });
    const madeM = mintToken(labRoot, "mergedone");
    const tkM = (await open(madeM.token)).json.token as string;
    await j("POST", "/api/agent/register", { name: "mergedone", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tkM);
    const tM = await j("POST", "/api/tasks", { agent: "mergedone", title: "Already merged", goal: "g", done_when: "d", branch: "task/merged-one" });
    const idM = tM.json.id as number;
    await j("POST", "/api/agent/poll", { name: "mergedone" }, tkM);
    const cloneM = path.join(mrgRoot, "build/lab/agent/work", `task-${idM}`);
    fs.mkdirSync(cloneM, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "task/merged-one", cloneM], { stdio: ["ignore", "pipe", "pipe"] });
    execFileSync("git", ["-C", cloneM, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "one"], { stdio: ["ignore", "pipe", "pipe"] });
    const dirM = path.join(mrgRoot, "build/lab/agent/tasks", `${idM}-crash`);
    fs.mkdirSync(dirM, { recursive: true });
    const deadM = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => deadM.on("exit", r));
    fs.writeFileSync(path.join(dirM, "worker.pid"), `${deadM.pid}\n`);
    labMerged = () => true;
    const mergedone = startAgent({ server: base, name: "mergedone", token: madeM.token, root: mrgRoot, described: machine("mergedone", 90), fetchSaves: false, pollMs: 150, syncMs: 250, log: () => {}, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
    try {
      const doneM = await until("the task is marked done", async () => {
        const x = (await j("GET", `/api/tasks/${idM}`)).json.task;
        return x.status === "done" ? x : null;
      }, 30000);
      eq("marked done, in the round it was in", doneM?.round, 1);
      const x = (await j("GET", `/api/tasks/${idM}`)).json;
      check("said in the thread, with the reason", x.messages.some((m: any) => m.author === "chief" && /already merged into development at the remote: let go/.test(m.text) && /marked done/.test(m.text)), x.messages.map((m: any) => m.text.slice(0, 70)));
      eq("and the clone kept, holding work nowhere else", fs.existsSync(cloneM), true);
      eq("the chief told once", (await j("GET", "/api/chief/wait?since=0&timeout=0")).json.events.filter((e: any) => e.kind === "task-let-go" && e.ref === `task-${idM}`).length, 1);
    } finally { await mergedone.stop(); labMerged = null; }

    // (The once-only limit: a second interruption of the same task with no round ending in
    // between is not recovered by itself but waits for the chief or the owner, both interruptions
    // said. Driven with spawned agents, killed mid-round, so the crash is real.)
    {
      const twiceRoot = path.join(tmp, "twice-root");
      fs.mkdirSync(twiceRoot, { recursive: true });
      const madeT = mintToken(labRoot, "twice");
      const tkT = (await open(madeT.token)).json.token as string;
      await j("POST", "/api/agent/register", { name: "twice", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tkT);
      const tT = await j("POST", "/api/tasks", { agent: "twice", title: "Crash twice", goal: "g slow", done_when: "d", branch: "task/twice-one" });
      const idT = tT.json.id as number;
      await j("POST", "/api/agent/poll", { name: "twice" }, tkT);   // (takes the task, round 1)
      // (The clone, sound, and the round's folder as the first crash left it.)
      const cloneT = path.join(twiceRoot, "build/lab/agent/work", `task-${idT}`);
      fs.mkdirSync(cloneT, { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "task/twice-one", cloneT], { stdio: ["ignore", "pipe", "pipe"] });
      execFileSync("git", ["-C", cloneT, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "one"], { stdio: ["ignore", "pipe", "pipe"] });
      fs.writeFileSync(path.join(cloneT, "a.txt"), "half-way\n");
      const dirT = path.join(twiceRoot, "build/lab/agent/tasks", `${idT}-crash1`);
      fs.mkdirSync(dirT, { recursive: true });
      const deadT = spawn(process.execPath, ["-e", ""]);
      await new Promise((r) => deadT.on("exit", r));
      fs.writeFileSync(path.join(dirT, "worker.pid"), `${deadT.pid}\n`);
      fs.writeFileSync(path.join(dirT, "NOTES.md"), "first crash note.\n\n");
      const fakeAgent = path.resolve(import.meta.dirname, "fake-agent.mjs");
      const startT = () => {
        const p = spawn(process.execPath, [fakeAgent, "--server", base, "--name", "twice", "--token-file", madeT.file, "--root", twiceRoot, "--work", "--work-cmd", path.resolve(import.meta.dirname, "fake-work.mjs")], { stdio: ["ignore", "pipe", "pipe"] });
        p.stdout.on("data", () => {}); p.stderr.on("data", () => {});   // (drained)
        return p;
      };
      const a1 = startT();
      let a2: ReturnType<typeof startT> | null = null;
      try {
        // (The first crash is recovered by itself — continue — and round 2 starts, its worker slow.)
        const working2 = await until("round 2 is working", async () => {
          const x = (await j("GET", `/api/tasks/${idT}`)).json.task;
          return x.status === "working" && x.round === 2 ? x : null;
        }, 40000);
        check("the first interruption is recovered by itself", !!working2);
        const dbT = openDb(path.join(tmp, "lab.db"));
        eq("and the recovery is counted", (dbT.prepare("SELECT recoveries FROM tasks WHERE id = ?").get(idT) as { recoveries: number }).recoveries, 1);
        dbT.close();
        // (The machine goes down again mid-round: the agent and its worker are killed.)
        const round2Dir = await until("round 2's worker pid is written", async () => {
          const found = fs.readdirSync(path.join(twiceRoot, "build/lab/agent/tasks")).map((n) => path.join(twiceRoot, "build/lab/agent/tasks", n)).find((d) => d !== dirT && fs.existsSync(path.join(d, "worker.pid")));
          return found ?? null;
        }, 20000) as string | null;
        const workerPid = round2Dir ? Number(fs.readFileSync(path.join(round2Dir, "worker.pid"), "utf8").trim()) : 0;
        check("round 2's worker pid is known", workerPid > 0, round2Dir);
        try { process.kill(a1.pid!, "SIGKILL"); } catch { /* gone */ }
        if (workerPid) { try { process.kill(workerPid, "SIGKILL"); } catch { /* gone */ } }
        await until("the first agent is gone", async () => { try { process.kill(a1.pid!, 0); return null; } catch { return true; } }, 10000);
        // (The agent that starts again says what it left; the rule sees the recovery already spent
        // and no round ended since: the task waits for the chief or the owner.)
        a2 = startT();
        const waited = await until("the task waits for a person", async () => {
          const x = (await j("GET", `/api/tasks/${idT}`)).json.task;
          return x.status === "interrupted" ? x : null;
        }, 40000);
        check("interrupted again, waiting", !!waited && /recovered by itself once already and no round has ended since/.test(waited.error ?? ""), waited?.error);
        const msgsT = (await j("GET", `/api/tasks/${idT}`)).json.messages as any[];
        check("both interruptions said in the thread", msgsT.filter((m) => m.author === "chief" && /machine started again/.test(m.text)).length >= 2 && msgsT.some((m) => /Both interruptions are said here/.test(m.text)), msgsT.map((m) => m.text.slice(0, 50)));
        eq("and no round is started", (await j("GET", `/api/tasks/${idT}`)).json.task.round, 2);
        eq("the chief told of the wait once", (await j("GET", "/api/chief/wait?since=0&timeout=0")).json.events.filter((e: any) => e.kind === "task-interrupted" && e.ref === `task-${idT}`).length, 1);
      } finally {
        try { process.kill(a1.pid!, "SIGKILL"); } catch { /* gone */ }
        if (a2) { try { process.kill(a2.pid!, "SIGKILL"); } catch { /* gone */ } }
      }
      // (With no agent running: the chief can still offer the task again the old way, and cancel it.)
      eq("offered again by the chief, the old way", (await j("POST", `/api/tasks/${idT}/resume`, {})).json.status, "offered");
      eq("and cancelled", (await j("POST", `/api/tasks/${idT}/cancel`, {})).json.task.status, "cancelled");
    }

    // (The chief or the owner overrides the rule for an interrupted task, from the API: the three
    // choices, with what the scan found said beside them. Here the chief chooses continue, and the
    // running agent takes the offered task at its next call.)
    {
      const ovRoot = path.join(tmp, "ov-root");
      fs.mkdirSync(ovRoot, { recursive: true });
      const madeO = mintToken(labRoot, "override");
      const tkO = (await open(madeO.token)).json.token as string;
      await j("POST", "/api/agent/register", { name: "override", protocol: 1, spec: {}, can: { work: true, targets: [], why_not: {} } }, tkO);
      const tO = await j("POST", "/api/tasks", { agent: "override", title: "The chief chooses", goal: "g", done_when: "d", branch: "task/override-one" });
      const idO = tO.json.id as number;
      await j("POST", "/api/agent/poll", { name: "override" }, tkO);   // (takes the task, round 1)
      const cloneO = path.join(ovRoot, "build/lab/agent/work", `task-${idO}`);
      fs.mkdirSync(cloneO, { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "task/override-one", cloneO], { stdio: ["ignore", "pipe", "pipe"] });
      execFileSync("git", ["-C", cloneO, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "one"], { stdio: ["ignore", "pipe", "pipe"] });
      fs.writeFileSync(path.join(cloneO, "a.txt"), "half-way\n");
      const dirO = path.join(ovRoot, "build/lab/agent/tasks", `${idO}-crash`);
      fs.mkdirSync(dirO, { recursive: true });
      const deadO = spawn(process.execPath, ["-e", ""]);
      await new Promise((r) => deadO.on("exit", r));
      fs.writeFileSync(path.join(dirO, "worker.pid"), `${deadO.pid}\n`);
      // (The once-only budget already spent, so the rule waits for a person:)
      const dbO = openDb(path.join(tmp, "lab.db"));
      dbO.prepare("UPDATE tasks SET recoveries = 1 WHERE id = ?").run(idO);
      dbO.close();
      const ov = startAgent({ server: base, name: "override", token: madeO.token, root: ovRoot, described: machine("override", 90), fetchSaves: false, pollMs: 150, syncMs: 250, workCmd: path.resolve(import.meta.dirname, "fake-work.mjs"), log: () => {}, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
      try {
        const waited = await until("the rule waits", async () => {
          const x = (await j("GET", `/api/tasks/${idO}`)).json.task;
          return x.status === "interrupted" ? x : null;
        }, 30000);
        check("the rule waits with the budget spent", !!waited && /recovered by itself once already/.test(waited.error ?? ""), waited?.error);
        eq("a choice that is not one of the three is refused", (await j("POST", `/api/tasks/${idO}/recover`, { choice: "maybe" })).status, 400);
        eq("the chief chooses continue", (await j("POST", `/api/tasks/${idO}/recover`, { choice: "continue", as: "chief" })).json.status, "offered");
        const doneO = await until("the chosen recovery ends", async () => {
          const x = (await j("GET", `/api/tasks/${idO}`)).json.task;
          return ["done", "failed", "waiting"].includes(x.status) ? x : null;
        }, 40000);
        eq("the chosen recovery runs and ends done, in round 2", [doneO?.status, doneO?.round], ["done", 2]);
        const round2 = fs.readdirSync(path.join(ovRoot, "build/lab/agent/tasks")).find((n) => n.startsWith(`${idO}-`) && n !== `${idO}-crash`);
        const words = round2 ? fs.readFileSync(path.join(ovRoot, "build/lab/agent/tasks", round2, "TASK.md"), "utf8") : "";
        check("and its TASK.md says the chief chose", /The chief chose to \*\*continue in the same clone\*\*/.test(words), round2);
        const msgsO = (await j("GET", `/api/tasks/${idO}`)).json.messages as any[];
        check("the choice said in the thread, with what the scan found", msgsO.some((m) => m.author === "chief" && /Continue in the same clone, chosen over the rule/.test(m.text) && /What the last scan found/.test(m.text)), msgsO.map((m) => m.text.slice(0, 60)));
        eq("a recovery is not chosen for a task that is not interrupted", (await j("POST", `/api/tasks/${idO}/recover`, { choice: "continue" })).status, 409);
      } finally { await ov.stop(); }
    }

    // (A tests job and an experiment that were running when the machine started again: failed
    // with "its machine started again" — an unfinished run's result means nothing, and either
    // may be queued again by whoever asked for it.)
    const madeJ = mintToken(labRoot, "jobby");
    const tkJ = (await open(madeJ.token)).json.token as string;
    await j("POST", "/api/agent/register", { name: "jobby", protocol: 1, spec: {}, can: { work: true, tests: true, targets: ["lane"], why_not: {} } }, tkJ);
    const pollJ = (more: Record<string, unknown> = {}) => j("POST", "/api/agent/poll", { name: "jobby", ...more }, tkJ);
    const tj = await j("POST", "/api/tests", { agent: "jobby", commit: "0123abc", lanes: ["host"] });
    const jid = tj.json.id as number;
    await pollJ();   // (takes the job)
    eq("the job is running", (await j("GET", `/api/tests/${jid}`)).json.job.status, "running");
    await pollJ({ began: true });   // (the machine started again, without the job)
    const job = (await j("GET", `/api/tests/${jid}`)).json.job;
    eq("the job that was running is failed: its machine started again", [job.status, job.error], ["failed", "its machine started again"]);
    const ex = await j("POST", "/api/experiments", { agent: "jobby", profile: "hammerdin-baal", target: "lane", seconds: 30, runs: 1 });
    const eid = ex.json.id as number;
    await pollJ();   // (takes the experiment)
    eq("the experiment is running", (await j("GET", `/api/experiments/${eid}`)).json.experiment.status, "running");
    await pollJ({ began: true });
    const exp = (await j("GET", `/api/experiments/${eid}`)).json.experiment;
    eq("the experiment that was running is failed: its machine started again", [exp.status, exp.error], ["failed", "its machine started again"]);

    // (What a crash leaves running on the machine: the containers of the agent's own images, and
    // an emulator of the dead round's clone, are ended at the start and said. The daemon and the
    // emulator are the test's own; the emulator's command line names the dead round's clone, as
    // a real one would.)
    const leftRoot = path.join(tmp, "left-root");
    fs.mkdirSync(leftRoot, { recursive: true });
    const madeL2 = mintToken(labRoot, "leftco");
    const idL = 4242;   // (a task number no task has: the lab holds nothing of it)
    const dirL = path.join(leftRoot, "build/lab/agent/tasks", `${idL}-crash`);
    const cloneL = path.join(leftRoot, "build/lab/agent/work", `task-${idL}`);
    fs.mkdirSync(dirL, { recursive: true });
    fs.mkdirSync(cloneL, { recursive: true });
    const deadL = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => deadL.on("exit", r));
    fs.writeFileSync(path.join(dirL, "worker.pid"), `${deadL.pid}\n`);
    const emu = spawn("bash", ["-c", `exec -a "Azahar.AppImage --card ${cloneL}" sleep 60`], { stdio: "ignore" });
    const running = new Set<string>(["leftover0000"]);
    const stoppedIds: string[][] = [];
    const docker = { running: () => new Set(running), stop: (ids: string[]) => { stoppedIds.push([...ids]); for (const id of ids) running.delete(id); } };
    const logL2: string[] = [];
    const leftco = startAgent({ server: base, name: "leftco", token: madeL2.token, root: leftRoot, described: machine("leftco", 90), fetchSaves: false, pollMs: 150, syncMs: 250, docker, log: (l) => logL2.push(l), viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs") });
    try {
      await until("the leftover container is stopped at the start", async () => (stoppedIds.length ? true : null), 30000);
      eq("the containers of rounds no longer alive are stopped and said", [stoppedIds[0].join(), running.size, logL2.some((l) => /at its start: 1 Docker container of rounds that are no longer alive, stopped/.test(l))], ["leftover0000", 0, true]);
      const emuGone = await until("the emulator of the dead round is ended", async () => { try { process.kill(emu.pid!, 0); return null; } catch { return true; } }, 30000);
      check("and the emulator of the dead round's clone is ended and said", !!emuGone && logL2.some((l) => /an emulator the round left running was ended/.test(l)), logL2);
    } finally {
      await leftco.stop();
      try { process.kill(emu.pid!, "SIGKILL"); } catch { /* gone */ }
    }
  }

  // ---- an agent not heard from, and back (task 84, part 1) ----
  // A hand-driven machine, "quietly": its last_seen is put back by hand, as a machine that slept
  // or lost the network would leave it. The task is quiet — not failed — and says what is known;
  // the agent's next call that says the task is still running brings it back to working, with how
  // long it was away said in the thread, and the chief is told once each way, not at every poll.
  {
    const madeQ = mintToken(labRoot, "quietly");
    const tk = (await open(madeQ.token)).json.token as string;
    eq("quietly registers", (await j("POST", "/api/agent/register", { name: "quietly", protocol: 1, spec: {}, can: { work: true, tests: true, targets: [], why_not: {} } }, tk)).status, 200);
    const oneQ = async (id: number) => (await j("GET", `/api/tasks/${id}`)).json;
    const pollQ = (more: Record<string, unknown> = {}) => j("POST", "/api/agent/poll", { name: "quietly", ...more }, tk);
    const back = (seconds: number) => { const d = openDb(path.join(tmp, "lab.db")); d.prepare("UPDATE agents SET last_seen = ? WHERE name = 'quietly'").run(Math.floor(Date.now() / 1000) - seconds); d.close(); };
    const events = async () => (await j("GET", "/api/chief/wait?since=0&timeout=0")).json.events as any[];

    const t = await j("POST", "/api/tasks", { agent: "quietly", title: "A quiet task", goal: "g", done_when: "d", branch: "task/quiet-one" });
    const id = t.json.id as number;
    await pollQ();   // (takes the task)
    eq("the task is taken", (await oneQ(id)).task.status, "working");
    back(200);
    const quiet = await until("the task goes quiet", async () => { const x = (await oneQ(id)).task; return x.status === "quiet" ? x : null; }, 15000);
    check("quiet, not failed, and says what is known", !!quiet && /its agent has not been heard from for .+: the round may be going on/.test(quiet.error ?? ""), quiet?.error);
    check("the tasks list says it too", /the round may be going on/.test(((await j("GET", "/api/tasks")).json as any[]).find((x) => x.id === id)?.error ?? ""));
    check("the Floor shows the machine at the quiet task", ((await j("GET", "/api/floor")).json.machines as any[]).find((m) => m.name === "quietly")?.task?.status === "quiet");
    eq("the chief is told once when it goes quiet", (await events()).filter((e) => e.kind === "task-quiet" && e.ref === `task-${id}`).length, 1);
    eq("a note while quiet is taken (the round may be going on)", (await j("POST", "/api/agent/quietly/board", { thread: `task-${id}`, text: "the network dropped; still here." }, tk)).status, 200);
    eq("the call that says it is still running is not a cancel", (await pollQ({ running_task: id })).json.cancel, false);
    eq("back to working", (await oneQ(id)).task.status, "working");
    check("the thread says how long the agent was away", ((await oneQ(id)).messages as any[]).some((m) => m.author === "chief" && /was not heard from for 3 min \d+ s; its call says the round is still running/.test(m.text)), ((await oneQ(id)).messages as any[]).map((m) => m.text.slice(0, 70)));
    eq("the chief is told once when it returns", (await events()).filter((e) => e.kind === "task-back" && e.ref === `task-${id}`).length, 1);
    await pollQ({ running_task: id });
    eq("and not at every poll", (await events()).filter((e) => e.kind === "task-back" && e.ref === `task-${id}`).length, 1);

    // A tests job, the same: quiet with what is known, back to running at the call that says so.
    const tj = await j("POST", "/api/tests", { agent: "quietly", commit: "0123abc", lanes: ["host"] });
    const jid = tj.json.id as number;
    await pollQ();   // (takes the job)
    eq("the job is taken", (await j("GET", `/api/tests/${jid}`)).json.job.status, "running");
    back(200);
    const qj = await until("the job goes quiet", async () => { const x = (await j("GET", `/api/tests/${jid}`)).json.job; return x.status === "quiet" ? x : null; }, 15000);
    check("the job is quiet, not failed, and says what is known", !!qj && /its agent has not been heard from for .+: the run may be going on/.test(qj.error ?? ""), qj?.error);
    eq("the chief is told once when the job goes quiet", (await events()).filter((e) => e.kind === "tests-quiet" && e.ref === `tests-${jid}`).length, 1);
    eq("the call that says the job is still running is not a cancel", (await pollQ({ running_tests: jid })).json.cancel, false);
    eq("the job is running again", (await j("GET", `/api/tests/${jid}`)).json.job.status, "running");
    eq("the chief is told once when the job returns", (await events()).filter((e) => e.kind === "tests-back" && e.ref === `tests-${jid}`).length, 1);

    // (Cleanup: nothing of quietly's is left running.)
    await j("POST", `/api/tasks/${id}/cancel`, {});
    await j("POST", `/api/tests/${jid}/cancel`, {});
  }

  // ---- a commit's test lanes on the agent (#210) ----
  const tests = (more: Record<string, unknown>) => j("POST", "/api/tests", { agent: "far", commit: "0123abc", ...more });
  const tjob = async (id: number, q = "") => (await j("GET", `/api/tests/${id}${q}`)).json;
  const tended = (id: number) => until(`tests job ${id} ends`, async () => { const t = (await tjob(id))?.job; return t && !["queued", "running"].includes(t.status) ? t : null; }, 30000);
  const lanes = (await j("GET", "/api/lanes")).json as { name: string; usual: boolean }[];
  check("the lanes that can be asked for are listed", lanes.length >= 10 && lanes.some((l) => l.name === "aot") && lanes.some((l) => l.name === "tls" && !l.usual) && lanes.some((l) => l.name === "m3" && !l.usual) && lanes.some((l) => l.name === "cpu" && !l.usual), lanes.map((l) => l.name));
  // (What a name runs is the agent's script's to say: each name the lab knows is one the script knows.)
  const script = fs.readFileSync(path.resolve(import.meta.dirname, "../scripts/tests-at.sh"), "utf8");
  const known = /^KNOWN=" (.*) "$/m.exec(script)?.[1].split(" ");
  eq("the script's lanes are the list's, in its order", known, lanes.map((l) => l.name));
  eq("tests for a machine that never registered", (await tests({ agent: "nobody" })).status, 404);
  eq("tests for the lab's own machine", (await tests({ agent: "labmac" })).status, 409);
  eq("a commit that is no hash", (await tests({ commit: "development" })).status, 400);
  eq("a lane that is none", (await tests({ lanes: ["host", "rm -rf"] })).status, 400);
  eq("lanes that are no list", (await tests({ lanes: "host" })).status, 400);
  eq("no lanes", (await tests({ lanes: [] })).status, 400);
  eq("a command where a lane is", (await tests({ lanes: ["host; echo x"] })).status, 400);

  const t1 = await tests({ lanes: ["governor", "host", "host", "x86"], label: "three lanes" });
  eq("a tests job is taken", t1.status, 200);
  eq("its lanes once each, in the order they run", t1.json.lanes, ["host", "x86", "governor"]);
  eq("each waiting", t1.json.results.map((r: any) => r.state), ["waiting", "waiting", "waiting"]);
  const t1d = await tended(t1.json.id);
  eq("it is done: every lane was run", t1d?.status, "done");
  eq("each lane's result", t1d?.results.map((r: any) => [r.lane, r.state, r.code]), [["host", "pass", 0], ["x86", "pass", 0], ["governor", "fail", 1]]);
  eq("counted", [t1d?.passed, t1d?.failed, t1d?.all_passed], [2, 1, false]);
  eq("a lane's result line", t1d?.results[2].line, "RESULT governor FAIL");
  const laneLog = await tjob(t1.json.id, "?lane=governor&tail=5");
  check("a lane's own output is the lab's", laneLog.log.join("\n").includes("the lane governor of 0123abc") && laneLog.log.join("\n").includes("RESULT governor FAIL"), laneLog.log);
  check("and what the script said of the job", (await tjob(t1.json.id)).log.join("\n").includes("lane governor: fail"));
  eq("a lane the job has not", (await j("GET", `/api/tests/${t1.json.id}?lane=aot`)).status, 404);
  check("the job is listed", ((await j("GET", "/api/tests")).json as any[]).some((t) => t.id === t1.json.id && t.label === "three lanes"));

  const t2 = await tests({ lanes: ["host", "x86"] });
  const t2d = await tended(t2.json.id);
  eq("lanes that all pass", [t2d?.status, t2d?.all_passed], ["done", true]);

  const gone = await tests({ commit: "dead123", lanes: ["host"] });
  const goneD = await tended(gone.json.id);
  check("a commit that is not there fails, its lanes not run", goneD?.status === "failed" && /not all run/.test(goneD.error ?? "") && goneD.results[0].state === "not run", goneD);
  check("with what the script said", (await tjob(gone.json.id)).log.join("\n").includes("no commit dead123"));

  const slow = await tests({ commit: "5100abc", lanes: ["host", "x86"] });
  await until("the slow job runs its first lane", async () => (await tjob(slow.json.id))?.job.results[0].state === "running");
  eq("a second job waits while the agent is at one", (await tjob((await tests({ lanes: ["host"], label: "after" })).json.id))?.job.status, "queued");
  // (The agent is at the slow job, whose lanes take a minute each, so this one cannot be taken
  // before its cancelling: the check stood where the agent was idle, and guessed the outcome
  // from the job's status at its creation - a race that flaked once in five runs.)
  const usual = await tests({});
  eq("no lanes named: the usual ones", usual.json.lanes, lanes.filter((l) => l.usual).map((l) => l.name));
  eq("one that waits is removed by its cancelling", (await j("POST", `/api/tests/${usual.json.id}/cancel`, {})).json?.removed, true);
  eq("and it is gone", (await j("GET", `/api/tests/${usual.json.id}`)).status, 404);
  eq("an experiment's file route is not a tests job's", (await fetch(`${base}/api/agent/far/jobs/${slow.json.id}/file?path=x&offset=0`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: "x" })).status === 200, false);
  eq("a file outside the job's folder is refused", (await fetch(`${base}/api/agent/far/tests/${slow.json.id}/file?path=${encodeURIComponent("../x")}&offset=0`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: "x" })).status, 400);
  eq("the tests routes want the token", (await fetch(`${base}/api/agent/far/tests/${slow.json.id}/done`, { method: "POST", body: "{}" })).status, 401);
  eq("removing one that runs", (await j("DELETE", `/api/tests/${slow.json.id}`)).status, 409);
  eq("cancel", (await j("POST", `/api/tests/${slow.json.id}/cancel`, {})).status, 200);
  await until("the agent stops its lanes and takes the next job", async () => { const l = (await j("GET", "/api/tests")).json as any[]; return l.find((t) => t.label === "after")?.status === "done"; }, 30000);
  const slowD = (await tjob(slow.json.id)).job;
  eq("the cancelled job stays cancelled, its lane cut short", [slowD.status, slowD.results.map((r: any) => r.state)], ["cancelled", ["not run", "not run"]]);
  eq("removed", (await j("DELETE", `/api/tests/${slow.json.id}`)).json?.removed, true);
  check("with its folder", !fs.existsSync(path.join(labRoot, "build/lab/tests", String(slow.json.id))));

  // ---- a branch followed: each new commit's lanes queued by the lab itself (#210) ----
  const followed = async () => (await j("GET", "/api/follow")).json;
  const autos = async () => ((await j("GET", "/api/tests")).json as any[]).filter((t) => t.auto === "development").sort((a, b) => a.id - b.id);
  await dash.follow!.check();
  check("a branch the remote has not is said, and nothing queued", /no branch development/.test((await followed()).error ?? "") && (await autos()).length === 0, await followed());
  branchAt = "unreachable";
  await dash.follow!.check();
  check("a remote that is not reached is said", /was not reached: ssh: connect/.test((await followed()).error ?? ""), await followed());
  const c1 = "1".repeat(40), c2 = "2".repeat(40), c3 = "3".repeat(40);
  branchAt = c1;
  await dash.follow!.check();
  const a1 = (await autos())[0];
  check("the branch's commit gets its usual lanes on the agent that runs them", a1?.commit_asked === c1 && a1.agent === "far" && a1.lanes.includes("aot") && !a1.lanes.includes("tls") && (await followed()).head === c1 && (await followed()).error === null, a1);
  await dash.follow!.check();
  eq("asked again at the same commit: nothing more", (await autos()).length, 1);
  const a1d = await tended(a1.id);
  eq("its lanes run", [a1d?.status, a1d?.failed], ["done", 1]);
  eq("the first of a branch has nothing before it", a1d?.since, null);
  // (Two commits while the agent is at another job: the one overtaken while it waited is dropped.)
  const hold = await tests({ commit: "5100abc", lanes: ["host"], label: "holds the agent" });
  await until("the agent is at it", async () => (await tjob(hold.json.id))?.job.status === "running");
  branchAt = c2;
  await dash.follow!.check();
  branchAt = c3;
  await dash.follow!.check();
  eq("of two commits that came while the agent was busy, the newest waits", (await autos()).map((t) => [t.commit_asked, t.status]), [[c1, "done"], [c3, "queued"]]);
  eq("the newer commit's job is set against the last commit actually tested, not the overtaken one", diffFrom, c1);
  await j("POST", `/api/tests/${hold.json.id}/cancel`, {});
  const a3 = (await autos())[1];
  const a3d = await tended(a3.id);
  check("set against the commit before it on the same machine: no lane came out otherwise", a3d?.since?.id === a1.id && a3d.since.commit === c1 && a3d.since.changed.length === 0, a3d?.since);
  // (The lane that failed before passes now: the stand-in fails governor unless the commit begins with 4.)
  branchAt = "4".repeat(40);
  await dash.follow!.check();
  const a4d = await tended((await autos())[2].id);
  eq("a lane that came out otherwise is named", a4d?.since?.changed, [{ lane: "governor", was: "fail", now: "pass" }]);
  eq("a job asked for by hand is set against nothing", (await tjob(t1.json.id)).job.since, null);

  // ---- each commit of the branch is played in Azahar too, and set against the one before ----
  const plays = async () => ((await j("GET", "/api/experiments")).json as any[]).filter((e) => e.purpose === "commit:development").sort((a, b) => a.id - b.id);
  await until("the commits' runs in Azahar end", async () => (await plays()).every((e) => !["queued", "running"].includes(e.status)), 40000);
  const pl = await plays();
  eq("played: the first commit, and of the two that came while the agent was busy the newest, then the next", pl.map((e) => [e.commit_asked, e.target, e.seconds, e.agent, e.status]),
    [[c1, "azahar", 30, "far", "done"], [c3, "azahar", 30, "far", "done"], ["4".repeat(40), "azahar", 30, "far", "done"]]);
  eq("the first has nothing before it", pl[0].since, null);
  check("the next is set against it: the frames per 10 s of each, and which way", pl[1].since?.experiment === pl[0].id && pl[1].since.commit === c1 && typeof pl[1].since.now === "number" && pl[1].since.verdict.verdict === "same", pl[1].since);
  eq("the lab says what it plays", [(await followed()).play_s, (await followed()).played], [30, pl[2].id]);
  // A commit that changes only the lab or the documents is given the paths check alone; one that changes more is.
  {
    const c4 = "a".repeat(40), c5 = "b".repeat(40), n = (await autos()).length;
    branchChanged = ["tools/lab/web/pages/agents.ts", "docs/bot-lab.md", "README.md"];
    branchAt = c4;
    await dash.follow!.check();
    const docOnly = (await autos()).find((t) => t.commit_asked === c4);
    eq("a commit of the lab's and the documents' alone: the paths lane, and the page is told",
      [docOnly ? docOnly.lanes : null, (await followed()).skipped, (await followed()).head],
      [["paths"], null, c4]);
    await dash.follow!.check();
    eq("asked again at it: still one job", (await autos()).length, n + 1);
    branchChanged = ["tools/lab/web/pages/agents.ts", "scripts/docker.sh"];
    branchAt = c5;
    await dash.follow!.check();
    eq("a commit that changes more than that has its lanes (the doc-only commit's paths job is overtaken by it)", [(await autos()).some((t) => t.commit_asked === c5), (await autos()).some((t) => t.commit_asked === c4), (await followed()).skipped], [true, false, null]);
    branchChanged = null;
    branchAt = "c".repeat(40);
    await dash.follow!.check();
    eq("where what changed cannot be said, the lanes are run", (await autos()).some((t) => t.commit_asked === "c".repeat(40)), true);
    branchChanged = ["src/game/d2_native.cpp"];
  }

  // ---- the lanes follow what changed (proposal 88): the red build's files alone, and a mixed commit ----
  // (The agent is held at a slow job while the commits come, so the jobs wait and can be read.)
  {
    const hold2 = await tests({ commit: "5100abc", lanes: ["host"], label: "holds the agent for the lane rules" });
    await until("the agent is at the holding job", async () => (await tjob(hold2.json.id))?.job.status === "running", 60000);
    branchChanged = ["src/red/red_automap.cpp", "tools/redivivus/patches/001-x.patch", "docs/red-parity.md"];
    branchAt = "d".repeat(40);
    await dash.follow!.check();
    const red = (await autos()).find((t) => t.commit_asked === "d".repeat(40));
    eq("a commit of the red build's files alone is given patch-offsets, ctr-judge-test, the red lane and cia, with the why kept beside it",
      red ? [red.lanes, red.lane_note, red.status] : null, [["patch-offsets", "ctr-judge-test", "cia", "red"], "patch-offsets, ctr-judge-test, red and cia: only the red build's files changed", "queued"]);
    branchChanged = ["src/red/x.cpp", "src/game/y.cpp"];
    branchAt = "e".repeat(40);
    await dash.follow!.check();
    const now = await autos();
    const mixed = now.find((t) => t.commit_asked === "e".repeat(40));
    check("a mixed commit is given the usual lanes, with no why beside it",
      !!mixed && mixed.lanes.includes("aot") && mixed.lanes.includes("host") && mixed.lane_note === null, mixed);
    eq("the overtaken commit's queued job is replaced by the newer one", now.some((t) => t.commit_asked === "d".repeat(40)), false);
    eq("and the newer one's lanes are set against the last commit actually tested, not the overtaken one", diffFrom === "d".repeat(40), false);
    await j("POST", `/api/tests/${mixed!.id}/cancel`, {});
    await j("POST", `/api/tests/${hold2.json.id}/cancel`, {});
    branchChanged = ["src/game/d2_native.cpp"];
  }

  // ---- a machine's baseline: the same few minutes on each, its figures kept with the machine ----
  const base1 = (name: string, more: Record<string, unknown> = {}) => j("POST", `/api/agents/${name}/baseline`, { commit: "abc1234", ...more });
  eq("a baseline with no commit", (await j("POST", "/api/agents/far/baseline", {})).status, 400);
  eq("a baseline of a machine that never registered", (await base1("nobody")).status, 404);
  const b1 = await base1("far");
  check("a baseline is an experiment of a fixed kind", b1.status === 200 && b1.json.purpose === "baseline" && b1.json.target === "azahar" && b1.json.mode === "free" && b1.json.seconds === 300 && b1.json.commit_asked === "abc1234", b1.json);
  eq("asked again while it waits or runs", (await base1("far")).status, 409);
  await ended(b1.json.id);
  const farNow = async (n = "far") => ((await j("GET", "/api/agents")).json as any[]).find((a) => a.name === n);
  const fb = (await farNow()).baseline;
  check("its figures are kept with the machine", fb?.experiment === b1.json.id && fb.commit === "abc1234" && typeof fb.frames_median === "number" && fb.frames_p10 <= fb.frames_median && fb.frames_median <= fb.frames_p90 && fb.windows > 0, fb);
  eq("measured on the machine as it is", (await farNow()).baseline_stale, false);
  const b2 = await base1("labmac");
  const b2d = await ended(b2.json.id);
  check("the lab's own machine builds the commit's package for its own, and has a baseline too", b2d?.status === "done" && b2d.ran_commit === "abc1234" && (await farNow("labmac")).baseline?.experiment === b2.json.id, [b2d?.status, b2d?.error]);
  const noPkg = await ended((await base1("labmac", { commit: "bad0bad" })).json.id);
  check("a commit whose package does not build here: failed, the baseline as it was", noPkg?.status === "failed" && /was not built/.test(noPkg.error ?? "") && (await farNow("labmac")).baseline?.experiment === b2.json.id, noPkg?.error);
  // (The machine is another now: a new emulator. Its baseline is of what it was.)
  await j("POST", "/api/agent/register", { name: "far", protocol: 1, spec: { ...machine("far", 90).spec, azahar: { version: "9999.1" } }, can: machine("far", 90).can }, token);
  eq("a baseline of what the machine no longer is, is said to be", (await farNow()).baseline_stale, true);

  // (An agent of a checkout from before tests jobs never said it runs them.)
  await j("POST", "/api/agent/register", { name: "old", protocol: 1, spec: {}, can: { targets: ["lane"], why_not: {} } }, await session("old"));
  const old = await tests({ agent: "old" });
  check("an agent that does not run tests jobs is not given one", old.status === 409 && /from before them/.test(old.json?.error ?? ""), old.json);

  // ---- an agent renamed, its history with it (#224) ----
  {
    const dbFile = path.join(tmp, "lab.db");
    const rename = (from: string, to: unknown) => j("POST", `/api/agents/${from}/rename`, { to });
    const reg = async (name: string) => {
      const made = mintToken(labRoot, name);
      const s = (await open(made.token)).json;
      const r = await j("POST", "/api/agent/register", { name, protocol: 1, spec: {}, can: { work: true, targets: ["lane", "azahar"], why_not: {}, tests: true } }, s.token);
      return { made, session: s, status: r.status };
    };
    // What the lab keeps under a name, counted in its tables.
    const counts = (name: string) => {
      const db = openDb(dbFile);
      const c = (table: string, column: string) => (db.prepare(`SELECT count(*) AS c FROM ${table} WHERE ${column} = ?`).get(name) as { c: number }).c;
      const out = {
        agents: c("agents", "name"), experiments: c("experiments", "agent"), sessions: c("sessions", "agent"),
        test_jobs: c("test_jobs", "agent"), tasks: c("tasks", "agent"), messages: c("messages", "author"),
        proposals: c("proposals", "author"), packages: c("packages", "scope"), agent_sessions: c("agent_sessions", "agent"),
      };
      db.close();
      return out;
    };
    const none = { agents: 0, experiments: 0, sessions: 0, test_jobs: 0, tasks: 0, messages: 0, proposals: 0, packages: 0, agent_sessions: 0 };
    const tokensDir = path.join(labRoot, "build/lab/agent-tokens");

    // A plain rename: the new name is nobody's.
    {
      const A = await reg("renold");
      eq("an agent registered for the rename", A.status, 200);
      // Its history: two experiments (one a baseline, its label made from the name), a tests job, a
      // task, a proposal and the message of it, a session measured on it, its own package.
      await j("POST", "/api/experiments", { agent: "renold", profile: "hammerdin-baal", target: "lane", seconds: 30, runs: 1 });
      const bl = await j("POST", "/api/agents/renold/baseline", { commit: "abc1234" });
      eq("the baseline's label is made from the name", bl.json?.label, "baseline of renold at abc1234");
      await j("POST", "/api/tests", { agent: "renold", commit: "0123abc" });
      await j("POST", "/api/tasks", { agent: "renold", title: "Renamed task", goal: "g", done_when: "d", branch: "task/renamed" });
      await j("POST", "/api/agent/renold/proposals", { about: "lab", title: "A proposal of renold's", text: "free text that mentions renold" }, A.session.token);
      await j("POST", "/api/package", { scope: "renold", text: "renold's own package" });
      const db = openDb(dbFile);
      const sid = (db.prepare("SELECT min(id) AS id FROM sessions").get() as { id: number }).id;
      db.prepare("UPDATE sessions SET agent = 'renold' WHERE id = ?").run(sid);   // (measured on it, set by hand: no run is made here)
      db.close();
      const before = counts("renold");
      eq("the history is under the old name before", before, { agents: 1, experiments: 2, sessions: 1, test_jobs: 1, tasks: 1, messages: 1, proposals: 1, packages: 1, agent_sessions: 1 });

      const r = await rename("renold", "rennew");
      eq("a plain rename is done, its token's file renamed", [r.status, r.json?.merged, r.json?.token], [200, false, "renamed"]);
      eq("nothing is left under the old name", counts("renold"), none);
      eq("all of it is under the new name", counts("rennew"), before);
      const labels = ((await j("GET", "/api/experiments")).json as any[]).filter((e) => e.agent === "rennew").map((e) => e.label);
      check("the label made from the name says the new name", labels.includes("baseline of rennew at abc1234") && !labels.some((l: string) => l.includes("renold")), labels);
      const db2 = openDb(dbFile);
      check("free text that mentions the old name is left as it is", (db2.prepare("SELECT text FROM messages WHERE author = 'rennew'").get() as { text: string }).text.includes("renold"));
      check("the kept session says it ended", (db2.prepare("SELECT ended FROM agent_sessions WHERE agent = 'rennew' AND id = ?").get(A.session.session) as { ended: number | null }).ended != null);
      db2.close();
      check("the token's file is renamed, its text unchanged", !fs.existsSync(path.join(tokensDir, "renold")) && fs.readFileSync(path.join(tokensDir, "rennew"), "utf8").trim() === A.made.token);
      eq("its live session ended", (await j("POST", "/api/agent/poll", { name: "renold" }, A.session.token)).status, 401);
      const reopened = await open(A.made.token);
      eq("the agent started again with the new --name is let in", [reopened.status, reopened.json?.agent], [200, "rennew"]);
      eq("and registers under the new name", (await j("POST", "/api/agent/register", { name: "rennew", protocol: 1, spec: {}, can: {} }, reopened.json.token)).status, 200);
      const listed = ((await j("GET", "/api/agents")).json as any[]).map((a) => a.name);
      check("the page lists the new name and not the old", listed.includes("rennew") && !listed.includes("renold"), listed);
    }

    // A merge: the new name is an agent that has already registered. The two are one machine.
    {
      const A = await reg("merga"), B = await reg("mergeb");
      await j("POST", "/api/experiments", { agent: "merga", profile: "hammerdin-baal", target: "lane", seconds: 30, runs: 1 });
      await j("POST", "/api/tests", { agent: "merga", commit: "0123abc" });
      await j("POST", "/api/tasks", { agent: "merga", title: "Merged task", goal: "g", done_when: "d", branch: "task/merged" });
      await j("POST", "/api/agent/merga/proposals", { about: "lab", title: "A proposal of merga's", text: "free text that mentions merga" }, A.session.token);
      await j("POST", "/api/package", { scope: "merga", text: "merga's own package" });
      const db = openDb(dbFile);
      // Both have a baseline and their own first-seen and last-heard dates, set by hand.
      db.prepare("UPDATE agents SET baseline = '{\"experiment\": 11}', registered = 1000, last_seen = 5000 WHERE name = 'merga'").run();
      db.prepare("UPDATE agents SET baseline = '{\"experiment\": 22}', registered = 2000, last_seen = 3000 WHERE name = 'mergeb'").run();
      db.close();
      const r = await rename("merga", "mergeb");
      eq("a merge is done, the old token's file removed (the new name has one)", [r.status, r.json?.merged, r.json?.token], [200, true, "removed"]);
      eq("the old record and its name are gone", counts("merga"), none);
      const moved = counts("mergeb");
      check("the old one's history is under the new name", moved.experiments === 1 && moved.test_jobs === 1 && moved.tasks === 1 && moved.messages === 1 && moved.proposals === 1 && moved.packages === 1 && moved.agent_sessions === 2, moved);
      const db2 = openDb(dbFile);
      const row = db2.prepare("SELECT baseline, registered, last_seen FROM agents WHERE name = 'mergeb'").get() as { baseline: string; registered: number; last_seen: number };
      eq("the new name keeps its own baseline", row.baseline, '{"experiment": 22}');
      eq("and the earlier of the two first-seen dates", row.registered, 1000);
      eq("and the later last heard from", row.last_seen, 5000);
      check("free text that mentions the old name is left as it is", (db2.prepare("SELECT text FROM messages WHERE author = 'mergeb'").get() as { text: string }).text.includes("merga"));
      db2.close();
      check("the old token's file is removed, the new name's unchanged", !fs.existsSync(path.join(tokensDir, "merga")) && fs.readFileSync(path.join(tokensDir, "mergeb"), "utf8").trim() === B.made.token);
      eq("the old name's live session ended", (await j("POST", "/api/agent/poll", { name: "merga" }, A.session.token)).status, 401);
      eq("the new name's own live session still works", (await j("POST", "/api/agent/poll", { name: "mergeb" }, B.session.token)).status, 200);
    }

    // A merge into a name with no baseline and no token file: the old one's baseline goes to it,
    // and its token's file is renamed so the agent started with the new --name is let in.
    {
      const A = await reg("mergec"), B = await reg("merged");
      const db = openDb(dbFile);
      db.prepare("UPDATE agents SET baseline = '{\"experiment\": 33}' WHERE name = 'mergec'").run();
      db.close();
      eq("put out from the page: its file removed, its sessions with it", (await j("DELETE", "/api/agents/merged/token")).json?.removed, true);
      const r = await rename("mergec", "merged");
      eq("the merge is done, the token's file renamed", [r.status, r.json?.merged, r.json?.token], [200, true, "renamed"]);
      const db2 = openDb(dbFile);
      eq("the new name had no baseline: the old one's is its", (db2.prepare("SELECT baseline FROM agents WHERE name = 'merged'").get() as { baseline: string }).baseline, '{"experiment": 33}');
      db2.close();
      check("the token's file is under the new name", fs.readFileSync(path.join(tokensDir, "merged"), "utf8").trim() === A.made.token && !fs.existsSync(path.join(tokensDir, "mergec")));
      eq("the agent started again with the new --name is let in", (await open(A.made.token)).json?.agent, "merged");
      eq("the put-out name's old session is dead", (await j("POST", "/api/agent/poll", { name: "merged" }, B.session.token)).status, 401);
    }

    // A merge where both names have their own package: a version the new name has is its text.
    {
      await reg("colla"); await reg("collb");
      await j("POST", "/api/package", { scope: "colla", text: "colla's own package" });
      await j("POST", "/api/package", { scope: "collb", text: "collb's own package" });
      eq("the merge is done", (await rename("colla", "collb")).status, 200);
      const db = openDb(dbFile);
      const rows = db.prepare("SELECT version, text FROM packages WHERE scope = 'collb' ORDER BY version").all() as { version: number; text: string }[];
      eq("the new name's own text stands, the old one's colliding version is dropped", rows, [{ version: 1, text: "collb's own package" }]);
      eq("no package is left under the old name", (db.prepare("SELECT count(*) AS c FROM packages WHERE scope = 'colla'").get() as { c: number }).c, 0);
      db.close();
    }

    // Refusals.
    eq("the lab's own machine is not renamed", (await rename("labmac", "someone")).status, 409);
    eq("a name no agent has", (await rename("nobody", "someone")).status, 404);
    eq("a name that is no name at all", (await rename("no such name", "someone")).status, 400);
    eq("a new name that is no name", (await rename("rennew", "bad name")).status, 400);
    eq("a new name that is the old one", (await rename("rennew", "rennew")).status, 400);
    eq("the lab's own machine as the new name", (await rename("rennew", "labmac")).status, 409);
    {
      mintToken(labRoot, "taken");
      eq("a new name that a token speaks for, with no agent under it", (await rename("rennew", "taken")).status, 409);
      fs.rmSync(path.join(tokensDir, "taken"), { force: true });
      eq("and nothing was changed by the refusals", counts("rennew").agents, 1);
    }

    // Work running refuses it: an experiment running, a tests job running, a task being worked on.
    // (Queued and offered work is not running: it goes with the name.)
    {
      await reg("busy");
      const db = openDb(dbFile);
      const ex = await j("POST", "/api/experiments", { agent: "busy", profile: "hammerdin-baal", target: "lane", seconds: 30, runs: 1 });
      db.prepare("UPDATE experiments SET status = 'running' WHERE id = ?").run(ex.json.id);
      const r1 = await rename("busy", "busier");
      eq("while an experiment runs", [r1.status, /work running/.test(r1.json?.error ?? "")], [409, true]);
      db.prepare("UPDATE experiments SET status = 'done' WHERE id = ?").run(ex.json.id);
      const tj = await j("POST", "/api/tests", { agent: "busy", commit: "0123abc" });
      db.prepare("UPDATE test_jobs SET status = 'running' WHERE id = ?").run(tj.json.id);
      eq("while a tests job runs", (await rename("busy", "busier")).status, 409);
      db.prepare("UPDATE test_jobs SET status = 'done' WHERE id = ?").run(tj.json.id);
      const tk = await j("POST", "/api/tasks", { agent: "busy", title: "Busy task", goal: "g", done_when: "d", branch: "task/busy" });
      db.prepare("UPDATE tasks SET status = 'working' WHERE id = ?").run(tk.json.id);
      eq("while a task is worked on", (await rename("busy", "busier")).status, 409);
      db.prepare("UPDATE tasks SET status = 'offered' WHERE id = ?").run(tk.json.id);
      db.close();
      eq("the refusals changed nothing", counts("busy").agents, 1);
      eq("queued and offered work does not refuse it", (await rename("busy", "busier")).status, 200);
      eq("and it all went with the name", [counts("busy").experiments, counts("busier").experiments, counts("busier").test_jobs, counts("busier").tasks], [0, 1, 1, 1]);
    }
  }

  // ---- what the agent's own environment carries reaches what it starts, and the waiter's mark does not ----
  // (Proposals 149, 151, 163.) An agent that is not described sets D2_IMAGE_TAG and D2_CCACHE_DIR on
  // its own process.env at its start, and everything it starts inherits them through childEnv(). The
  // fake worker writes what it sees to env.json in the round's folder; the test reads it back from
  // the lab's copy. LAB_UNDER_WAITER marks a process as under a waiter (src/restart.ts): the env
  // agent below is started while this process's env carries the mark, as a lab agent's own
  // environment does under its waiter, and childEnv() takes it out of what the worker is started
  // with — one that merely inherited it ends on an update expecting a waiter above that is not there.
  {
    const savedTag = process.env.D2_IMAGE_TAG, savedCcache = process.env.D2_CCACHE_DIR, savedMark = process.env.LAB_UNDER_WAITER;
    delete process.env.D2_IMAGE_TAG; delete process.env.D2_CCACHE_DIR;
    try {
      // (The probe points at a dead server: the two are set synchronously at its start, before any
      // call; its failed register is caught by its own loop and said to its own log.)
      const probeRoot = path.join(tmp, "envprobe");
      fs.mkdirSync(probeRoot, { recursive: true });
      const probe = startAgent({ server: "http://127.0.0.1:9", name: "EnvProbe", token: "not-a-real-token", root: probeRoot,
        fetchSubmodules: false, installGnuSed: false, fetchSaves: false, fetchGame: false, docker: null, log: () => {}, pollMs: 100 });
      eq("an agent not described sets D2_IMAGE_TAG on its own process", process.env.D2_IMAGE_TAG, imageTag("EnvProbe"));
      eq("and D2_CCACHE_DIR under its own checkout's build", process.env.D2_CCACHE_DIR, ccacheDir(probeRoot));
      await probe.stop();
      // (The two are still on this process's env; a described agent leaves them as they are, and
      // its worker inherits them through childEnv() as a real agent's would. The mark is put on
      // this process's env too, so the agent's own environment carries it — and childEnv() must
      // take it out of what the worker is started with.)
      process.env.LAB_UNDER_WAITER = "1";
      const envRoot = path.join(tmp, "envworker");
      fs.mkdirSync(envRoot, { recursive: true });
      const madeEnv = mintToken(labRoot, "envworker");
      const envAgent = startAgent({ server: base, name: "envworker", token: madeEnv.token, root: envRoot,
        described: machine("envworker", 90), fetchSaves: false, pollMs: 150, syncMs: 250,
        workCmd: path.resolve(import.meta.dirname, "fake-work.mjs"), viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs"),
        log: () => {} });
      try {
        await until("the env agent registers", async () => ((await j("GET", "/api/agents")).json as any[]).some((a) => a.name === "envworker" && a.online), 30000);
        const t = await j("POST", "/api/tasks", { agent: "envworker", title: "Env check", goal: "Do the one thing.", done_when: "It is done.", branch: "task/env-check" });
        eq("a task for the env agent is taken", t.status, 200);
        const done = await until(`task ${t.json.id} is done`, async () => {
          const task = (await j("GET", `/api/tasks/${t.json.id}`)).json?.task;
          return task && ["done", "failed"].includes(task.status) ? task : null;
        }, 40000);
        check("the env task ends done", !!done && done.status === "done", done?.status);
        const envFile = path.join(labRoot, "build/lab/tasks", String(t.json.id), "round-1/env.json");
        check("the worker's env.json reached the lab", fs.existsSync(envFile), envFile);
        if (fs.existsSync(envFile)) {
          const seen = JSON.parse(fs.readFileSync(envFile, "utf8"));
          eq("the worker saw D2_IMAGE_TAG in its environment", seen.D2_IMAGE_TAG, imageTag("EnvProbe"));
          eq("the worker saw D2_CCACHE_DIR in its environment", seen.D2_CCACHE_DIR, ccacheDir(probeRoot));
          eq("the worker did not see the waiter's mark in its environment", seen.LAB_UNDER_WAITER, null);
        }
      } finally { await envAgent.stop(); }
    } finally {
      if (savedTag === undefined) delete process.env.D2_IMAGE_TAG; else process.env.D2_IMAGE_TAG = savedTag;
      if (savedCcache === undefined) delete process.env.D2_CCACHE_DIR; else process.env.D2_CCACHE_DIR = savedCcache;
      if (savedMark === undefined) delete process.env.LAB_UNDER_WAITER; else process.env.LAB_UNDER_WAITER = savedMark;
    }
  }
} finally {
  if (agent) await agent.stop();
  await dash.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
// The agent's own command line, as a machine starts it (not the tests' stand-in): with a token and
// a lab that is not there it must get as far as asking the lab, and not end on an error of its own.
// (LAB_FETCH_GAME=0, LAB_FETCH_SUBMODULES=0 and LAB_INSTALL_GNU_SED=0: it fetches nothing into this
// clone and installs nothing on this machine — a worker clone's submodules are left out on purpose,
// a fetch the check's timeout kills mid-way leaves them half-initialized (proposal 69), and a test
// must not install a package either (proposal 76).)
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-entry-"));
  fs.writeFileSync(path.join(dir, "token"), "not-a-real-token\n");
  const entry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/agent/main.ts");
  const r = spawnSync(process.execPath, [entry, "--server", "http://127.0.0.1:9", "--name", "Entry-Check", "--token-file", path.join(dir, "token")],
    { encoding: "utf8", timeout: 8000, env: { ...process.env, LAB_FETCH_GAME: "0", LAB_FETCH_SUBMODULES: "0", LAB_INSTALL_GNU_SED: "0" } });
  const said = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  check("the agent's command line starts without an error of its own", !/ReferenceError|SyntaxError|TypeError|is not defined/.test(said), said.slice(0, 400));
  check("and it fetches no submodules into the clone", !/submodules are not checked out|kolbot-SoloPlay is not checked out/.test(said), said.slice(0, 400));
  fs.rmSync(dir, { recursive: true, force: true });
}
// The same entry on a Mac with no GNU sed (proposal 76): a PATH of its own, holding sh and git
// (which the entry asks for at its start) and a brew that only marks itself called — so the entry
// sees no gsed, would ask Homebrew for it, and nothing real is installed either way.
if (process.platform === "darwin") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-entry-nosed-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const where = (cmd: string) => execFileSync("sh", ["-c", `command -v ${cmd}`], { encoding: "utf8" }).trim();
  for (const cmd of ["sh", "git"]) fs.symlinkSync(where(cmd), path.join(bin, cmd));
  const marker = path.join(dir, "brew-called");
  fs.writeFileSync(path.join(bin, "brew"), `#!/bin/sh\n: > "${marker}"\n`);
  fs.chmodSync(path.join(bin, "brew"), 0o755);
  fs.writeFileSync(path.join(dir, "token"), "not-a-real-token\n");
  const entry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/agent/main.ts");
  const run = (skip: boolean) => spawnSync(process.execPath, [entry, "--server", "http://127.0.0.1:9", "--name", "Entry-Check-NoSed", "--token-file", path.join(dir, "token")],
    { encoding: "utf8", timeout: 8000, env: { ...process.env, PATH: bin, LAB_FETCH_GAME: "0", LAB_FETCH_SUBMODULES: "0", LAB_INSTALL_GNU_SED: skip ? "0" : "1" } });
  // (First without the skip: the stub is called, so the doctored PATH really reaches the install
  // and the checks below cannot pass just because the entry never got there.)
  const free = run(false);
  const freeSaid = `${free.stdout ?? ""}${free.stderr ?? ""}`;
  check("on a Mac without GNU sed the entry would ask Homebrew for it", fs.existsSync(marker) && /asking Homebrew for it/.test(freeSaid), freeSaid.slice(0, 400));
  fs.rmSync(marker, { force: true });
  const kept = run(true);
  const said = `${kept.stdout ?? ""}${kept.stderr ?? ""}`;
  check("and with LAB_INSTALL_GNU_SED=0 it says the sed is left uninstalled", /GNU sed is not installed: left uninstalled \(LAB_INSTALL_GNU_SED=0\)/.test(said), said.slice(0, 400));
  check("and it asks Homebrew for nothing", !fs.existsSync(marker) && !/asking Homebrew/.test(said), said.slice(0, 400));
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- the entry check's spawned process sees neither the lab's token nor the waiter's mark ----
// (Proposal 167.) With LAB_AGENT_TOKEN and LAB_UNDER_WAITER set on this process's own environment,
// as a lab agent's does under its waiter, checkEntryStart() must not pass either on to the entry
// it spawns: childEnv() takes them out, and the LAB_FETCH_* the check sets go on top. A stand-in
// entry writes what it sees to a file under the root it was given (LAB_ROOT, which childEnv sets),
// as the fake workers write env.json.
{
  const envRoot = path.join(tmp, "entry-env-root");
  fs.mkdirSync(path.join(envRoot, "tools/lab/src/agent"), { recursive: true });
  fs.writeFileSync(path.join(envRoot, "tools/lab/src/agent/main.ts"), `import fs from "node:fs";
import path from "node:path";
fs.writeFileSync(path.join(process.env.LAB_ROOT ?? ".", "env-seen.json"), JSON.stringify({
  LAB_AGENT_TOKEN: process.env.LAB_AGENT_TOKEN ?? null,
  LAB_UNDER_WAITER: process.env.LAB_UNDER_WAITER ?? null,
  LAB_ROOT: process.env.LAB_ROOT ?? null,
  LAB_FETCH_GAME: process.env.LAB_FETCH_GAME ?? null,
  LAB_FETCH_SUBMODULES: process.env.LAB_FETCH_SUBMODULES ?? null,
  LAB_INSTALL_GNU_SED: process.env.LAB_INSTALL_GNU_SED ?? null,
}));
`);
  const savedToken = process.env.LAB_AGENT_TOKEN, savedMark = process.env.LAB_UNDER_WAITER;
  process.env.LAB_AGENT_TOKEN = "the-lab's-token";
  process.env.LAB_UNDER_WAITER = "1";
  try {
    const r = checkEntryStart(envRoot, "entry-env");
    check("the entry check passes on a stand-in that starts cleanly", r.ok, r);
    const seen = JSON.parse(fs.readFileSync(path.join(envRoot, "env-seen.json"), "utf8"));
    eq("the entry check's spawned process did not see the lab's token", seen.LAB_AGENT_TOKEN, null);
    eq("and did not see the waiter's mark", seen.LAB_UNDER_WAITER, null);
    eq("and saw LAB_ROOT set to the root it was given", seen.LAB_ROOT, envRoot);
    eq("and saw the LAB_FETCH_* the check puts on top", [seen.LAB_FETCH_GAME, seen.LAB_FETCH_SUBMODULES, seen.LAB_INSTALL_GNU_SED], ["0", "0", "0"]);
  } finally {
    if (savedToken === undefined) delete process.env.LAB_AGENT_TOKEN; else process.env.LAB_AGENT_TOKEN = savedToken;
    if (savedMark === undefined) delete process.env.LAB_UNDER_WAITER; else process.env.LAB_UNDER_WAITER = savedMark;
  }
}

// ---- no ...process.env is spread into a spawn's env anywhere in src/agent but in childEnv ----
// (Proposal 167.) The one place a child's environment is made is childEnv(); a spread of
// ...process.env into a spawn's env anywhere else would let the lab's token or the waiter's mark
// through, so the sources are read and any such spread outside the helper is a failure.
{
  const agentSrc = path.resolve(import.meta.dirname, "../src/agent");
  const bad: string[] = [];
  for (const f of fs.readdirSync(agentSrc).filter((f) => f.endsWith(".ts"))) {
    const lines = fs.readFileSync(path.join(agentSrc, f), "utf8").split("\n");
    let inHelper = false;
    for (let i = 0; i < lines.length; i++) {
      if (/export function childEnv\(/.test(lines[i])) inHelper = true;
      else if (inHelper && /^\}/.test(lines[i])) inHelper = false;
      if (/\.\.\.process\.env/.test(lines[i]) && !inHelper) bad.push(`${f}:${i + 1}`);
    }
  }
  eq("no ...process.env is spread into a spawn's env outside childEnv in src/agent", bad, []);
}

// ---- the sound firmware reaches everything the agent starts (proposal 165) ----
// The agent sets DSPFIRM to its own checkout's dist/dspfirm.cdc where that file is there, so a
// worker in a task clone (which has no dist of its own) finds the firmware; where the file is
// not, nothing is set and a run says "no firmware file" as before. A started worker sees it
// where the file exists in the agent's root, and does not where it does not; a value set by
// whoever started the agent is left as it is. The lab here is the section's own, so nothing of
// it touches the test above.
{
  const firmTmp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-dspfirm-"));
  const firmLab = path.join(firmTmp, "lab");
  fs.mkdirSync(firmLab, { recursive: true });
  const seed = path.join(firmTmp, "package.md");
  fs.writeFileSync(seed, "# The package\n\nWork from the chief alone.\n");
  const firmDash = await startServer({ port: 0, db: path.join(firmTmp, "lab.db"), root: firmLab, packageSeed: seed });
  const firmBase = `http://127.0.0.1:${firmDash.port}`;
  const fj = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(firmBase + p, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, json };
  };
  const envWork = path.resolve(import.meta.dirname, "fake-env-work.mjs");
  // One case: an agent on a root takes a task, and what its worker wrote of DSPFIRM is read back.
  const caseRun = async (name: string, root: string, branch: string): Promise<string | null> => {
    const made = mintToken(firmLab, name);
    const a = startAgent({ server: firmBase, name, token: made.token, root, described: machine(name, 90), fetchSaves: false, pollMs: 150, syncMs: 250, startedOn: "aaaaaaaaaaaa",
      workCmd: envWork, viewCmd: path.resolve(import.meta.dirname, "fake-view.mjs"), pull: () => ({ ok: false, from: "aaaaaaaaaaaa", to: "aaaaaaaaaaaa", said: "not pulled" }), log: () => {} });
    try {
      await until(`${name} registers`, async () => ((await fj("GET", "/api/agents")).json as any[]).some((x) => x.name === name && x.online));
      const t = await fj("POST", "/api/tasks", { agent: name, title: "A round to see the firmware", goal: "See DSPFIRM.", done_when: "It is seen.", branch });
      if (t.status !== 200) { check(`${name}: the task is taken`, false, [t.status, t.json]); return null; }
      const id = t.json.id as number;
      return await until(`${name}'s worker wrote env.txt`, async () => {
        const dir = path.join(root, "build/lab/agent/tasks");
        let names: string[] = [];
        try { names = fs.readdirSync(dir); } catch { return null; }
        const n = names.find((x) => x.startsWith(`${id}-`));
        if (!n) return null;
        try { return fs.readFileSync(path.join(dir, n, "env.txt"), "utf8").trim() || null; } catch { return null; }
      }, 30000);
    } finally { await a.stop(); }
  };
  const keptFirm = process.env.DSPFIRM;
  delete process.env.DSPFIRM;
  try {
    const withRoot = path.join(firmTmp, "with-firmware"), withoutRoot = path.join(firmTmp, "without-firmware");
    fs.mkdirSync(path.join(withRoot, "dist"), { recursive: true });
    fs.writeFileSync(path.join(withRoot, "dist", "dspfirm.cdc"), "the machine's firmware");
    fs.mkdirSync(withoutRoot, { recursive: true });
    eq("a started worker sees DSPFIRM where the file exists in the agent's root", await caseRun("firmware-here", withRoot, "task/dspfirm-here"), `DSPFIRM=${path.join(withRoot, "dist", "dspfirm.cdc")}`);
    delete process.env.DSPFIRM;   // (what the agent above set on this process: the next case starts clean)
    eq("and does not where it does not", await caseRun("firmware-not-here", withoutRoot, "task/dspfirm-not-here"), "DSPFIRM=<unset>");
    process.env.DSPFIRM = "/kept/by/whatever-started-the-agent";
    eq("and a value set by whoever started the agent is left as it is", await caseRun("firmware-kept", withRoot, "task/dspfirm-kept"), "DSPFIRM=/kept/by/whatever-started-the-agent");
  } finally {
    if (keptFirm === undefined) delete process.env.DSPFIRM; else process.env.DSPFIRM = keptFirm;
    await firmDash.close();
    fs.rmSync(firmTmp, { recursive: true, force: true });
  }
}

// An agent's Docker tag is its own name's, so that two agents on a machine do not share images.
check("an agent's image tag is its name in lower case", imageTag("Derelict-Reactor") === "derelict-reactor", imageTag("Derelict-Reactor"));
check("two units of a machine have tags of their own", imageTag("Derelict-Reactor-Unit-2") !== imageTag("Derelict-Reactor"));
check("what a tag cannot hold becomes a dash", imageTag("A b/C") === "a-b-c", imageTag("A b/C"));
check("a name with nothing a tag can hold gives the plain tag", imageTag("//") === "local", imageTag("//"));
// The red build's object cache is a folder under the agent's own checkout's build/, so every task
// clone it starts shares one cache and two agents on a machine each have their own.
check("an agent's cache is under its own checkout's build", ccacheDir("/x/agent") === "/x/agent/build/ccache", ccacheDir("/x/agent"));
check("two agents' caches are apart", ccacheDir("/x/agent-a") !== ccacheDir("/x/agent-b"));
console.log(`${failed ? "FAILED" : "ok"}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
