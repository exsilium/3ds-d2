// A lab and an agent together (#195): the agent registers with the lab's token, takes an experiment
// queued for it, runs it with the stand-in for the game's session (test/fake-session.mjs) in a
// folder of its own, and the lab has the run's files, its session and its character as if it had
// run it itself.
//   node test/agent.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/dash/server.ts";
import { startAgent } from "../src/agent/main.ts";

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
const machine = (host: string, ms: number) => ({ spec: { host, cpu: { model: `${host}'s`, cores: 4 }, memory_mb: 8192, bench: { single_ms: ms, work: "test" } }, can: { targets: ["lane", "azahar"], why_not: {} } });

const dash = await startServer({ port: 0, db: path.join(tmp, "lab.db"), root: labRoot, sessionCmd: fake, localName: "labmac", localSpec: machine("labmac", 40) });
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
  const tokenFile = path.join(labRoot, "build/lab/agent-token");
  const token = fs.readFileSync(tokenFile, "utf8").trim();
  check("the lab made its token, for its owner alone", token.length >= 32 && (fs.statSync(tokenFile).mode & 0o077) === 0, fs.statSync(tokenFile).mode.toString(8));
  eq("an agent's call without the token", (await j("POST", "/api/agent/register", { name: "far", protocol: 1 })).status, 401);
  eq("and with another", (await j("POST", "/api/agent/register", { name: "far", protocol: 1 }, token.slice(0, -2) + "xx")).status, 401);
  eq("an agent of another time's protocol", (await j("POST", "/api/agent/register", { name: "far", protocol: 99 }, token)).status, 409);
  eq("an agent under the lab's own name", (await j("POST", "/api/agent/register", { name: "labmac", protocol: 1 }, token)).status, 409);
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

  agent = startAgent({ server: base, name: "far", token, root: farRoot, cmd: fake, packageCmd: path.resolve(import.meta.dirname, "fake-package.mjs"), described: machine("far", 90), fetchSaves: true, pollMs: 150, syncMs: 250, log: () => {} });
  await until("the agent registers", async () => ((await j("GET", "/api/agents")).json as any[]).some((a) => a.name === "far" && a.online && !a.local));
  eq("the agent has the save it lacked, whole", [fs.readFileSync(path.join(farRoot, "dist/save/StartHere/save/registry.txt"), "utf8"), fs.readFileSync(path.join(farRoot, "dist/save/StartHere/save/Diablo II/Save/Hero.d2s"), "utf8")], ["the lab's registry", "the lab's hero"]);
  eq("and the file the lab gives", fs.readFileSync(path.join(farRoot, "dist/dspfirm.cdc"), "utf8"), "the lab's firmware");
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
  eq("another agent's experiment is not this one's", (await fetch(`${base}/api/agent/other/jobs/${stay.json.id}/file?path=x&offset=0`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: "x" })).status, 404);
  await ended(stay.json.id);
} finally {
  if (agent) await agent.stop();
  await dash.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${failed ? "FAILED" : "ok"}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
