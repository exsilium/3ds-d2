// What a coding agent's session says as it goes, made readable (#224): Mistral Vibe's streamed
// output (a line of JSON a message, --output streaming) and OpenAI Codex's JSON events
// (codex exec --json: thread.started, item.started/item.completed, turn.completed, error) on
// stdin, lines to read on stdout. For the tmux session a worker runs in, which the owner
// attaches to, and for the task's worker.log. A line that is not such JSON is passed as it is.
// Each line is read by its own shape, so one script serves both kinds.
import readline from "node:readline";

const cut = (s, n) => (s.length > n ? `${s.slice(0, n)} …` : s);
const lines = (s, most) => { const l = String(s ?? "").replace(/\s+$/, "").split("\n"); return l.length > most ? [...l.slice(0, most), `… (${l.length - most} more lines)`] : l; };
const at = (ms) => new Date(ms ?? Date.now()).toTimeString().slice(0, 8);
const text = (c) => (Array.isArray(c) ? c.map((x) => (typeof x?.text === "string" ? x.text : "")).join("") : typeof c === "string" ? c : "");
// Codex's event types (codex-cli 0.180.0, --json): anything else is read as Vibe's stream.
const CODEX = /^(thread\.started|turn\.(started|completed|failed)|item\.(started|updated|completed)|error)$/;

for await (const line of readline.createInterface({ input: process.stdin })) {
  let m;
  try { m = JSON.parse(line); } catch { if (line.trim()) console.log(line); continue; }
  if (!m || typeof m !== "object") continue;
  if (CODEX.test(String(m.type ?? ""))) {
    // Codex's events carry no timestamps: the time shown is when the line came.
    if (m.type === "thread.started") console.log(`\n[${at()}] session ${m.thread_id ?? ""}`);
    else if (m.type === "item.started" && m.item?.type === "command_execution") console.log(`[${at()}] runs: ${cut(String(m.item.command ?? ""), 300)}`);
    else if (m.type === "item.completed") {
      const it = m.item ?? {};
      if (it.type === "agent_message") { const t = String(it.text ?? "").trim(); if (t) console.log(`\n[${at()}] says:\n${t}\n`); }
      else if (it.type === "reasoning") console.log(`[${at()}] thinks: ${cut(String(it.text ?? "").replace(/\s+/g, " "), 400)}`);
      else if (it.type === "command_execution") {
        console.log(`[${at()}] ran: ${cut(String(it.command ?? ""), 300)}${it.exit_code != null ? ` (exit ${it.exit_code})` : it.status ? ` (${it.status})` : ""}`);
        const out = it.aggregated_output ?? it.output ?? "";
        if (String(out).trim()) for (const l of lines(out, 12)) console.log(`    ${cut(l, 200)}`);
      } else console.log(`[${at()}] ${it.type ?? "item"}${it.status && it.status !== "completed" ? ` (${it.status})` : ""}`);
    } else if (m.type === "turn.completed") {
      const u = m.usage ?? {};
      console.log(`[${at()}] turn done: ${u.input_tokens ?? "?"} tokens in, ${u.output_tokens ?? "?"} out`);
    } else if (m.type === "turn.failed") console.log(`[${at()}] ! turn failed: ${cut(String(m.error?.message ?? JSON.stringify(m.error ?? "")), 300)}`);
    else if (m.type === "error") console.log(`[${at()}] ! error: ${cut(String(m.message ?? ""), 300)}`);
    continue;
  }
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
