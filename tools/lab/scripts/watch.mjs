// What a coding agent's session says as it goes, made readable (#224): Mistral Vibe's streamed
// output (a line of JSON a message, --output streaming) on stdin, lines to read on stdout. For
// the tmux session a worker runs in, which the owner attaches to, and for the task's worker.log.
// A line that is not such JSON is passed as it is.
import readline from "node:readline";

const cut = (s, n) => (s.length > n ? `${s.slice(0, n)} …` : s);
const lines = (s, most) => { const l = String(s ?? "").replace(/\s+$/, "").split("\n"); return l.length > most ? [...l.slice(0, most), `… (${l.length - most} more lines)`] : l; };
const at = (ms) => new Date(ms ?? Date.now()).toTimeString().slice(0, 8);
const text = (c) => (Array.isArray(c) ? c.map((x) => (typeof x?.text === "string" ? x.text : "")).join("") : typeof c === "string" ? c : "");

for await (const line of readline.createInterface({ input: process.stdin })) {
  let m;
  try { m = JSON.parse(line); } catch { if (line.trim()) console.log(line); continue; }
  if (!m || typeof m !== "object") continue;
  if (m.type === "message" && m.role === "user") console.log(`\n[${at(m.createdAt)}] the task's prompt (${text(m.content).length} characters)`);
  else if (m.type === "reasoning") console.log(`[${at(m.createdAt)}] thinks: ${cut(String(m.text ?? "").replace(/\s+/g, " "), 400)}`);
  else if (m.type === "effect") {
    const d = m.detail?.display ?? {}, s = m.state ?? {};
    console.log(`[${at(m.createdAt)}] ${d.settledVerb ?? d.verb ?? m.title ?? "does"}: ${cut(String(d.settledMessage ?? d.message ?? d.summary ?? "").replace(/\n/g, " ⏎ "), 300)}${s.status && s.status !== "completed" ? ` (${s.status})` : ""}`);
    const out = s.outputText ?? s.output?.stdout ?? "";
    if (String(out).trim()) for (const l of lines(out, 12)) console.log(`    ${cut(l, 200)}`);
    if (String(s.output?.stderr ?? "").trim()) for (const l of lines(s.output.stderr, 6)) console.log(`    ! ${cut(l, 200)}`);
  } else if (m.type === "assistant" || (m.type === "message" && m.role === "assistant")) {
    const t = text(m.content) || String(m.text ?? "");
    if (t.trim()) console.log(`\n[${at(m.createdAt)}] says:\n${t.trim()}\n`);
  }
}
