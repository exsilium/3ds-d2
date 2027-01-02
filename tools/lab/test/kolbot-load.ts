// kolbot's own entry script loads in the lab's engine with every library it includes (against a
// stand-in port with no game: its main then waits for a game that does not come, and the run is
// cut after two seconds of the stand-in's clock). The script tree is what a real session's is:
// kolbot's setup files where its setup script puts them (src/kolbot-setup.ts places them, as
// src/run.ts's setup layer does for a run; default.dbj's system includes ask for them —
// automule's config module among them — and no checkout has them), over kolbot itself, untouched.
//   node test/kolbot-load.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePort } from "../src/fakeport.ts";
import { Port } from "../src/port.ts";
import { Broker } from "../src/d2bs/broker.ts";
import { copySetup } from "../src/kolbot-setup.ts";

const here = path.dirname(new URL(import.meta.url).pathname);
const repo = path.resolve(here, "../../..");
// The mapping of kolbot's +setup files to their places is one module's (src/kolbot-setup.ts):
// neither this file nor src/run.ts carries a copy of it. The words looked for are joined from
// parts here, so that this check does not find them in its own file; a copy back in either file
// fails the lane.
{
  const self = path.basename(new URL(import.meta.url).pathname);
  const words = ["libs/" + "systems/", 'dir.name === ' + '"config"'];
  const carried: string[] = [];
  for (const f of ["../src/run.ts", self]) {
    const text = fs.readFileSync(path.join(here, f), "utf8");
    for (const w of words) if (text.includes(w)) carried.push(`${f} (${w})`);
  }
  if (carried.length) {
    console.log(`FAIL: a copy of the +setup mapping is still in ${carried.join(", ")}: it is src/kolbot-setup.ts's alone`);
    process.exit(1);
  }
}
const rw = fs.mkdtempSync(path.join(os.tmpdir(), "lab-kolbot-"));
// kolbot's +setup files, copied where setup.ps1 puts them (kolbot-setup.ts's mapping, the same
// one src/run.ts's setup layer uses for a run).
const setup = fs.mkdtempSync(path.join(os.tmpdir(), "lab-kolbot-setup-"));
copySetup(path.join(repo, "third_party/kolbot/+setup"), setup);
const server = await fakePort(47992);
const port = await Port.connect("127.0.0.1", 47992);
const lines: string[] = [];
let first = 0;
const lab = new Broker(port, {
  roots: [rw, setup, path.join(repo, "third_party/kolbot/d2bs/kolbot")], d2bsDir: path.join(repo, "third_party/d2bs"), profile: "test",
  log: (l) => { lines.push(l); console.log(l.replace(/ÿc./g, "").slice(0, 600)); },
  tick: (now) => { first ||= now; return now - first < 2000; },
});
await lab.init();
lab.start(process.argv[2] ?? "default.dbj");
await lab.run();
port.close();
server.close();
fs.rmSync(rw, { recursive: true, force: true });
fs.rmSync(setup, { recursive: true, force: true });
const bad = lines.filter((l) => /ended on an error|not built yet|Error:/.test(l));
console.log(bad.length ? `FAIL: ${bad.length} lines of trouble` : "PASS");
process.exit(bad.length ? 1 : 0);
