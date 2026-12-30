// A stand-in for the lab's agent command line (src/agent/main.ts), for the test of what an
// update does to an agent's processes (#224): the same startAgent and the same selfRestart, with
// the machine described (so no bootstrap of its own), its root in a folder the test gives it,
// and its pull faked. Started as: node test/fake-agent.mjs --server <lab> --name <name>
// --token-file <file> --root <folder>
import fs from "node:fs";
import { startAgent, selfRestart } from "../src/agent/main.ts";

const argv = process.argv.slice(2), opt = {};
for (let i = 0; i + 1 < argv.length; i += 2) opt[argv[i].replace(/^--/, "")] = argv[i + 1];
const token = fs.readFileSync(opt["token-file"], "utf8").trim();
const a = startAgent({
  server: opt.server, name: opt.name, token, root: opt.root,
  described: { spec: { host: opt.name, repo: { commit: "aaaaaaaaaaaa", branch: "development" } }, can: { work: false, targets: [], why_not: {}, tests: false } },
  fetchSaves: false, fetchGame: false, pollMs: 150, startedOn: "aaaaaaaaaaaa",
  log: (l) => console.log(`[fake-agent] ${l}`),
  pull: () => ({ ok: true, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", said: "Fast-forward" }),
  restart: selfRestart(),
});
// As the command line's entry does: a signal stops the agent and ends the process with it.
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { void a.stop().then(() => process.exit(0)); });
