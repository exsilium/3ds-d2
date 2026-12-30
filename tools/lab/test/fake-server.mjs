// A stand-in for the lab's server command line (src/dash/server.ts), for the test of what an
// update does to the lab's own processes (#224): the same startServer and the same restartOnUpdate
// (src/restart.ts's selfRestart) as the command line's entry, its root in a folder the test gives
// it, and its checkout's commit, pull and start check faked. Started as:
//   node test/fake-server.mjs --db <file> --root <folder>
// The port is the system's own (0), and each line "fake-server: http://127.0.0.1:<port>/" says
// where the process that printed it listens.
import path from "node:path";
import { startServer, restartOnUpdate } from "../src/dash/server.ts";

const argv = process.argv.slice(2), opt = {};
for (let i = 0; i + 1 < argv.length; i += 2) opt[argv[i].replace(/^--/, "")] = argv[i + 1];
let self = null;
const restart = restartOnUpdate(() => self);
startServer({
  port: 0, db: opt.db, root: opt.root,
  sessionCmd: path.resolve(import.meta.dirname, "fake-session.mjs"),
  head: () => "aaaaaaaaaaaa",
  pull: () => ({ ok: true, from: "aaaaaaaaaaaa", to: "bbbbbbbbbbbb", said: "Fast-forward" }),
  // (The start check faked, as the commit and the pull are: the root the test gives is no checkout
  // of the lab's, so the real spare-port check would refuse it every time.)
  checkStart: async () => ({ ok: true, said: "" }),
  restart,
}).then((d) => {
  self = d;
  console.log(`fake-server: http://127.0.0.1:${d.port}/`);
  // As the command line's entry does: a signal stops the server and ends the process with it.
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { if (self) d.close().then(() => process.exit(0)); });
}, (e) => { console.error(`fake-server: ${e.message}`); process.exit(1); });
