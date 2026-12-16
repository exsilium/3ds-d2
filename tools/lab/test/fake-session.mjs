#!/usr/bin/env node
// A stand-in for tools/lab/scripts/session.sh, for the dashboard's test and for working on the
// Experiments page without the game: the same arguments, the same files in --out, in two seconds.
//   LAB_SESSION_CMD=test/fake-session.mjs node src/dash/server.ts --db /tmp/lab-try.db
// While it runs: a line of lab.log every 200 ms, and the bot's record where the controller keeps
// it (build/lab/run/session-<out's name>/events.jsonl under LAB_ROOT, the repository if not set).
// At the end: game.log (a real sample if one is at hand, else a small one written here),
// events.jsonl, session.json, exit 0.
//
// For the test's other cases: each run asked for (--runs) is two seconds more, so a long one is
// there to cancel; `--entry fail.dbj` ends at once with status 3 and no game.log.
import fs from "node:fs";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "../../..");
const argv = process.argv.slice(2);
const a = {};
for (let i = 0; i + 1 < argv.length; i += 2) a[argv[i].replace(/^--/, "")] = argv[i + 1];
if (!a.target || !a.out) {
  console.error("fake-session --target lane|azahar --out <dir> [...]");
  process.exit(2);
}
const out = path.resolve(a.out);
const runs = Number(a.runs ?? 1), seconds = Number(a.seconds ?? 600);
const mode = a.mode ?? (a.target === "azahar" ? "free" : "held");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "pid"), String(process.pid));
if (a.entry === "fail.dbj") {
  console.error("fake-session: asked to fail");
  process.exit(3);
}

const runDir = path.join(process.env.LAB_ROOT || repo, "build/lab/run", `session-${path.basename(out)}`);
fs.mkdirSync(runDir, { recursive: true });
const live = path.join(runDir, "events.jsonl");
fs.writeFileSync(live, "");
const lab = path.join(out, "lab.log");
fs.writeFileSync(lab, `[lab] ${a.experiment ?? "no profile"}: a fake session for ${path.basename(out)}, ${a.target} ${mode}, ${seconds} s, ${runs} run${runs === 1 ? "" : "s"}\n`);

const started = new Date();
// The record's lines as LabTelemetry.js writes them: a walk from Harrogath into the Worldstone
// Keep and the Throne, life going down and up, kills counted.
const AREAS = [109, 129, 130, 131];
let step = 0, kills = 0;
const record = (t) => {
  const area = AREAS[Math.min(AREAS.length - 1, step >> 1)];
  const before = step ? AREAS[Math.min(AREAS.length - 1, (step - 1) >> 1)] : 0;
  const near = area === 109 ? 0 : 3 + (step % 4);
  kills += area === 109 ? 0 : 2;
  const line = { t, kind: "bot", area, x: 5098 + step, y: 5023, hp: 457 - 40 * (step % 5), hpmax: 457, mp: 125 - 10 * (step % 3), mpmax: 125, near, champions: 0, kills, dead: false };
  if (area !== before) line.entered = area;
  step++;
  return JSON.stringify(line) + "\n";
};

let tick = 0;
const ticks = 10 * runs;   // 200 ms each
fs.appendFileSync(live, JSON.stringify({ t: 1000, kind: "run", text: `run 1 of ${runs} begins (${path.basename(out)})`, run: 1 }) + "\n");
const timer = setInterval(() => {
  tick++;
  fs.appendFileSync(lab, `[default.dbj] step ${tick} of ${ticks}\n`);
  // (A second of the game's clock for each line: the game's own log below runs for minutes.)
  if (tick % 2 === 0) fs.appendFileSync(live, record(10000 + tick * 5000));
  if (tick < ticks) return;
  clearInterval(timer);

  const sample = ["build/smooth/bot-az15/game.log", "build/sentry/13b55f5f/game.log"].map((f) => path.join(repo, f)).find((f) => fs.existsSync(f));
  if (sample) fs.copyFileSync(sample, path.join(out, "game.log"));
  else {
    // The least src/dash/parse.ts makes a session of: a start, and blocks of statistics.
    const lines = ["session: start 1797000000 build fake00000000-aotfa4e00 version 0.0.0-fake", `environment: ${a.target === "azahar" ? "azahar, a fake one" : "console, a fake one"}`, "[rt] cpu: CpuAot, a fake"];
    for (let t = 10; t <= 120; t += 10)
      lines.push(`[rt] t=${t}s peeks=1 frames=${t * 25} heap=800/900KiB va=4000/5000KiB free=${20000 - t}KiB host=9000KiB`,
        `[rt] prof hitch: frames ${240 + (t % 20)}, <=50ms ${236 + (t % 20)}, <=100ms 3, <=250ms 1, >250ms 0, longest 120 ms, sprites in 4 out 2`);
    lines.push("session: closed", "");
    fs.writeFileSync(path.join(out, "game.log"), lines.join("\n"));
  }
  fs.appendFileSync(live, JSON.stringify({ t: 10000 + (ticks + 1) * 5000, kind: "run", text: `run ${runs} ended`, run: runs }) + "\n");
  fs.copyFileSync(live, path.join(out, "events.jsonl"));
  fs.appendFileSync(lab, "[lab] the fake session is over\n");
  fs.writeFileSync(path.join(out, "session.json"), JSON.stringify({
    target: a.target, experiment: a.experiment ?? "", mode, seconds, runs,
    started: started.toISOString(), ended: new Date().toISOString(), status: 0, cia: path.basename(a.cia ?? ""),
  }) + "\n");
  console.log(`fake-session: ${out} (controller's exit 0)`);
  process.exit(0);
}, 200);
