// The engine by itself, against a stand-in port: threads, delays on the game's clock, events, files,
// and how a run ends: a script that threw is a failure kept on the broker (run.ts exits nonzero on
// it, its last line saying which script and its first error line), a normal run and a run ended by
// its time limit end as before with no failure kept, a script stopped by another script
// (getScript(...).stop()) ends nonzero on its thread but was ended on purpose, so no failure is
// kept and the run ends zero, and one that throws before it is stopped is kept and named.
//   node test/engine.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePort } from "../src/fakeport.ts";
import { Port } from "../src/port.ts";
import { Broker } from "../src/d2bs/broker.ts";

const here = path.dirname(new URL(import.meta.url).pathname);
const scripts = path.join(here, "scripts");
const d2bsDir = path.join(here, "../../../third_party/d2bs");
// The test reads D2BS's headers where they stand (third_party/d2bs), which an ordinary clone
// leaves out (update = none in .gitmodules) and a task clone has only where a source gave them
// (work.sh's leg says so in one line and the round goes on). Where they are not here, say in
// one line what is missing where it is, and stop: every check below would drown in it.
const headersMissing = ["D2Structs.h", "D2Ptrs.h"].filter((f) => !fs.existsSync(path.join(d2bsDir, f)));
if (headersMissing.length) {
  console.log(`FAIL: third_party/d2bs is not checked out in this clone (${headersMissing.join(" and ")} not there): bring the submodule in at its pinned commit (git submodule update --init third_party/d2bs, or work.sh's leg where a source gives it)`);
  process.exit(1);
}

/** One run of the engine against a stand-in port of its own (47992 is kolbot-load.ts's): the broker, the log's lines, the scripts started, and every script the run started (a loaded second too; lab.scripts is emptied when the run ends). */
async function engine(at: number, files: string[], tick?: (now: number) => boolean) {
  const rw = fs.mkdtempSync(path.join(os.tmpdir(), "lab-engine-"));
  const server = await fakePort(at);
  const port = await Port.connect("127.0.0.1", at);
  const lines: string[] = [];
  const lab = new Broker(port, { roots: [rw, scripts], d2bsDir, profile: "test", log: (l) => { lines.push(l); console.log(l); }, tick });
  await lab.init();
  const all: ReturnType<Broker["start"]>[] = [];
  const start = lab.start.bind(lab);
  lab.start = (file: string, args?: unknown[]) => { const s = start(file, args); all.push(s); return s; };
  const started = files.map((f) => lab.start(f));
  await lab.run();
  port.close();
  server.close();
  fs.rmSync(rw, { recursive: true, force: true });
  return { lab, lines, started, all };
}

const bad: string[] = [];
let checked = 0;
const check = (ok: boolean, what: string) => { checked++; if (!ok) bad.push(what); };

// A normal run, as before: every script ends on its own, and no failure is kept.
{
  const { lab, lines } = await engine(47991, ["main.dbj"]);
  const want = ["main starts at 3601000, helper says 42", "second starts with 7", "main got tick 0", "second is threads\\second.js #2", "file: one|two|", "array is this world's: true true", "main ends at"];
  const missing = want.filter((w) => !lines.some((l) => l.includes(w)));
  check(!missing.length, `normal run: missing ${JSON.stringify(missing)}`);
  check(lab.failures.length === 0, `normal run: failures kept ${JSON.stringify(lab.failures)}`);
}

// A script that throws: the run ends nonzero, with the script's name and its first error line kept.
{
  const { lab } = await engine(47993, ["thrower.dbj"]);
  const f = lab.failures;
  check(f.length === 1 && f[0].file === "thrower.dbj" && f[0].code !== 0, `throwing run: failures kept ${JSON.stringify(f)}`);
  check(f.length === 1 && f[0].error === "Error: thrower fails on purpose", `throwing run: first error line ${JSON.stringify(f[0]?.error)}`);
}

// A run ended by its time limit, as before: the script still sleeping is ended on purpose (its
// thread terminated, a nonzero exit that is not kept as a failure).
{
  const { lab, started } = await engine(47994, ["sleeper.dbj"], (now) => now < 5000);
  await Promise.all(started.map((s) => s.gone));
  check(started.every((s) => s.exitCode === 1), `time-limited run: the sleeper's exit code ${JSON.stringify(started.map((s) => s.exitCode))}`);
  check(lab.failures.length === 0, `time-limited run: failures kept ${JSON.stringify(lab.failures)}`);
}

// A script stopped by another script: the main loads a second and stops it (getScript(...).stop()).
// The stopped thread ends nonzero (its worker is terminated), but it was ended on purpose: no
// failure is kept, and the run ends zero.
{
  const { lab, lines, all } = await engine(47995, ["stopper.dbj"]);
  const stopped = all.find((s) => s.file === "threads/stopped.js");
  await stopped?.gone;
  check(!!stopped && stopped.exitCode === 1, `stopped run: the second thread's exit code ${stopped ? stopped.exitCode : "not started"}`);
  check(lines.some((l) => l.includes("second before stop: running")), "stopped run: the second was not running before the stop");
  check(lines.some((l) => l.includes("second after stop: gone")), "stopped run: the second was still running after the stop");
  check(lab.failures.length === 0, `stopped run: failures kept ${JSON.stringify(lab.failures)}`);
}

// Its opposite, so the check above cannot pass by accident: the second throws before it is
// stopped. The run ends nonzero, the failure kept naming the second script and its first error line.
{
  const { lab, lines } = await engine(47996, ["stopthrow.dbj"]);
  const f = lab.failures;
  check(lines.some((l) => l.includes("second before stop: gone")), "throw-before-stop run: the second was still running when the main looked");
  check(f.length === 1 && f[0].file === "threads/early.js" && f[0].code !== 0, `throw-before-stop run: failures kept ${JSON.stringify(f)}`);
  check(f.length === 1 && f[0].error === "Error: early fails on purpose", `throw-before-stop run: first error line ${JSON.stringify(f[0]?.error)}`);
}

console.log(bad.length ? `FAIL: ${bad.join("; ")}` : `PASS: ${checked} checks`);
process.exit(bad.length ? 1 : 0);
