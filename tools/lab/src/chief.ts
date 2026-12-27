// The chief's wait (#224): what the lab has to tell its chief (a task that ended or waits for a
// decision, a proposal, the owner's word in a thread), printed a line each, after the last it
// was told. For the session of the agent on the lab's own machine, which gives the work out:
//   node src/chief.ts wait [--timeout 1800] [--server http://127.0.0.1:4780]
// It ends as soon as there is something, saying it, or when the time is up, saying nothing.
// Where it has got to is kept in build/lab/chief-cursor, so that nothing is told twice.
//   node src/chief.ts seen      (what there is now is taken as told: the next wait is for what comes)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (name: string, d: string) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const server = opt("server", "http://127.0.0.1:4780").replace(/\/+$/, "");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const cursorFile = path.join(root, "build/lab/chief-cursor");
let since = 0;
try { since = Number(fs.readFileSync(cursorFile, "utf8").trim()) || 0; } catch { /* from the start */ }
const keep = (n: number) => { fs.mkdirSync(path.dirname(cursorFile), { recursive: true }); fs.writeFileSync(cursorFile, `${n}\n`); };
interface Told { events: { id: number; at: number; kind: string; ref: string; text: string }[]; last: number }
const ask = async (timeout: number): Promise<Told> => {
  const r = await fetch(`${server}/api/chief/wait?since=${since}&timeout=${timeout}`, { signal: AbortSignal.timeout((timeout + 30) * 1000) });
  if (!r.ok) throw new Error(`the lab: ${r.status}`);
  return (await r.json()) as Told;
};

if (args[0] === "seen") {
  for (;;) { const t = await ask(0); if (!t.events.length) break; since = t.last; }
  keep(since);
  console.log(`told up to ${since}`);
} else if (args[0] === "wait") {
  const until = Date.now() + Math.max(1, Number(opt("timeout", "1800"))) * 1000;
  for (;;) {
    const left = Math.ceil((until - Date.now()) / 1000);
    if (left <= 0) { console.log("nothing new"); break; }
    let t: Told;
    try { t = await ask(Math.min(240, left)); } catch (e) { console.log(`the lab was not reached (${(e as Error).message}): again in 10 s`); await new Promise((r) => setTimeout(r, 10000)); continue; }
    if (!t.events.length) continue;
    for (const e of t.events) console.log(`[${new Date(e.at * 1000).toTimeString().slice(0, 5)}] ${e.kind} ${e.ref}: ${e.text}`);
    keep(t.last);
    break;
  }
} else {
  console.error("node src/chief.ts wait [--timeout <seconds>] [--server <the lab>] | seen");
  process.exit(2);
}
