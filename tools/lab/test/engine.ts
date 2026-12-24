// The engine by itself, against a stand-in port: threads, delays on the game's clock, events, files.
//   node test/engine.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePort } from "../src/fakeport.ts";
import { Port } from "../src/port.ts";
import { Broker } from "../src/d2bs/broker.ts";

const here = path.dirname(new URL(import.meta.url).pathname);
const rw = fs.mkdtempSync(path.join(os.tmpdir(), "lab-engine-"));
const server = await fakePort(47991);
const port = await Port.connect("127.0.0.1", 47991);
const lines: string[] = [];
const lab = new Broker(port, { roots: [rw, path.join(here, "scripts")], d2bsDir: path.join(here, "../../../third_party/d2bs"), profile: "test", log: (l) => { lines.push(l); console.log(l); } });
await lab.init();
lab.start("main.dbj");
await lab.run();
port.close();
server.close();
fs.rmSync(rw, { recursive: true, force: true });
const want = ["main starts at 3601000, helper says 42", "second starts with 7", "main got tick 0", "second is threads\\second.js #2", "file: one|two|", "array is this world's: true true", "main ends at"];
const missing = want.filter((w) => !lines.some((l) => l.includes(w)));
console.log(missing.length ? `FAIL: missing ${JSON.stringify(missing)}` : "PASS");
process.exit(missing.length ? 1 : 0);
