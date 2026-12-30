// A stand-in for the lab's agent command line (src/agent/main.ts), for the test of what an
// update does to an agent's processes (#224): the same startAgent and the same selfRestart, with
// the machine described (so no bootstrap of its own), its root in a folder the test gives it,
// and its pull faked. Started as: node test/fake-agent.mjs --server <lab> --name <name>
// --token-file <file> --root <folder> [--work] [--work-cmd <file>]
// --work: it takes tasks (can.work), with --work-cmd the runner of a task's coding agent in place
// of scripts/work.sh. The check that the new checkout starts is faked ok: this stand-in's root has
// no entry of its own, and the process chain is what this test is about. A view of a proposal of
// the chief's, which the lab offers an idle agent with a coding agent by itself, is run by the fake
// view runner beside this file (--view-cmd names another): a stand-in never starts a real coding
// agent on the machine.
import fs from "node:fs";
import path from "node:path";
import { startAgent, selfRestart } from "../src/agent/main.ts";

const argv = process.argv.slice(2), opt = {};
for (let i = 0; i < argv.length; i++) {
  const k = argv[i].replace(/^--/, "");
  if (k === "work") { opt.work = "1"; continue; }   // (a flag, not a pair)
  opt[k] = argv[++i];
}
const token = fs.readFileSync(opt["token-file"], "utf8").trim();
const a = startAgent({
  server: opt.server, name: opt.name, token, root: opt.root,
  described: { spec: { host: opt.name, repo: { commit: "aaaaaaaaaaaa", branch: "development" } }, can: { work: !!opt.work, targets: [], why_not: {}, tests: false } },
  fetchSaves: false, fetchGame: false, pollMs: 150, startedOn: "aaaaaaaaaaaa",
  log: (l) => console.log(`[fake-agent] ${l}`),
  pull: () => ({ ok: true, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", said: "Fast-forward" }),
  checkStart: () => ({ ok: true, said: "" }),
  ...(opt["work-cmd"] ? { workCmd: opt["work-cmd"] } : {}),
  viewCmd: opt["view-cmd"] ?? path.resolve(import.meta.dirname, "fake-view.mjs"),
  restart: selfRestart(),
});
// As the command line's entry does: a signal stops the agent and ends the process with it.
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { void a.stop().then(() => process.exit(0)); });
