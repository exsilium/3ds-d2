// kolbot's own entry script loads in the lab's engine with every library it includes (against a
// stand-in port with no game: its main then waits for a game that does not come, and the run is
// cut after two seconds of the stand-in's clock).
//   node test/kolbot-load.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePort } from "../src/fakeport.ts";
import { Port } from "../src/port.ts";
import { Broker } from "../src/d2bs/broker.ts";

const here = path.dirname(new URL(import.meta.url).pathname);
const repo = path.resolve(here, "../../..");
const rw = fs.mkdtempSync(path.join(os.tmpdir(), "lab-kolbot-"));
const server = await fakePort(47992);
const port = await Port.connect("127.0.0.1", 47992);
const lines: string[] = [];
let first = 0;
const lab = new Broker(port, {
  roots: [rw, path.join(repo, "third_party/kolbot/d2bs/kolbot")], d2bsDir: path.join(repo, "third_party/d2bs"), profile: "test",
  log: (l) => { lines.push(l); console.log(l.replace(/ÿc./g, "").slice(0, 600)); },
  tick: (now) => { first ||= now; return now - first < 2000; },
});
await lab.init();
lab.start(process.argv[2] ?? "default.dbj");
await lab.run();
port.close();
server.close();
fs.rmSync(rw, { recursive: true, force: true });
const bad = lines.filter((l) => /ended on an error|not built yet|Error:/.test(l));
console.log(bad.length ? `FAIL: ${bad.length} lines of trouble` : "PASS");
process.exit(bad.length ? 1 : 0);
