// The engine by itself, against a stand-in port: threads, delays on the game's clock, events, files,
// and how a run ends: a script that threw is a failure kept on the broker (run.ts exits nonzero on
// it, its last line saying which script and its first error line), and a normal run and a run ended
// by its time limit end as before, with no failure kept.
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

/** One run of the engine against a stand-in port of its own (47992 is kolbot-load.ts's): the broker, the log's lines, the scripts started. */
async function engine(at: number, files: string[], tick?: (now: number) => boolean) {
  const rw = fs.mkdtempSync(path.join(os.tmpdir(), "lab-engine-"));
  const server = await fakePort(at);
  const port = await Port.connect("127.0.0.1", at);
  const lines: string[] = [];
  const lab = new Broker(port, { roots: [rw, scripts], d2bsDir, profile: "test", log: (l) => { lines.push(l); console.log(l); }, tick });
  await lab.init();
  const started = files.map((f) => lab.start(f));
  await lab.run();
  port.close();
  server.close();
  fs.rmSync(rw, { recursive: true, force: true });
  return { lab, lines, started };
}

const bad: string[] = [];
const check = (ok: boolean, what: string) => { if (!ok) bad.push(what); };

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

console.log(bad.length ? `FAIL: ${bad.join("; ")}` : "PASS");
process.exit(bad.length ? 1 : 0);
