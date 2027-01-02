// kolbot's own entry script loads in the lab's engine with every library it includes (against a
// stand-in port with no game: its main then waits for a game that does not come, and the run is
// cut after two seconds of the stand-in's clock). The script tree is what a real session's is:
// kolbot's setup files where its setup script puts them (src/run.ts's setup layer places them
// for a run; default.dbj's system includes ask for them — automule's config module among them —
// and no checkout has them), over kolbot itself, untouched.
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
// kolbot's +setup files, copied where setup.ps1 puts them (the mapping src/run.ts's setupLayer
// uses: automule goes to libs/systems/automule/config, config and starter to libs/, the rest of
// the code to libs/systems/<dir>; data and logs are not code).
const setup = fs.mkdtempSync(path.join(os.tmpdir(), "lab-kolbot-setup-"));
{
  const from = path.join(repo, "third_party/kolbot/+setup");
  const put = (src: string, dst: string) => {
    const s = path.join(from, src);
    if (!fs.existsSync(s)) return;
    fs.mkdirSync(path.dirname(path.join(setup, dst)), { recursive: true });
    fs.copyFileSync(s, path.join(setup, dst));
  };
  for (const dir of fs.readdirSync(from, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(from, dir.name))) {
      const src = `${dir.name}/${f}`;
      if (dir.name === "config" || dir.name === "starter") put(src, `libs/${dir.name}/${f}`);
      else if (dir.name === "automule") put(src, `libs/systems/automule/config/${f}`);
      else if (dir.name !== "data" && dir.name !== "logs") put(src, `libs/systems/${dir.name}/${f}`);
    }
  }
}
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
