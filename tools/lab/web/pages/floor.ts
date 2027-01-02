// The Floor page (#224): the whole lab at a glance, first in the menu — who is at what, what waits
// for a decision, today's work and what it cost, and a line of time for the last 24 hours, a row a
// machine, whose idle stretches are the point of it. It updates by itself: redrawn every ten
// seconds as the Agents page is, its clocks ticking every second as the Tasks page's are.
//
// The answer is /api/floor (src/dash/floor.ts), one call, from what the lab already keeps. The rows
// are made by the pure functions below, which test/dash.ts calls without a browser; this file's
// top level touches no DOM, so it can be imported there.
import { api, h, mss, when } from "../lib.ts";

// ---- the answer, as the server gives it (src/dash/floor.ts) ----------------------------------

export interface FloorSpan { from: number; to: number; kind: "task" | "tests" | "experiment"; ref: number }
export interface FloorMachine {
  name: string; online: boolean;
  /** The last update refused: the new checkout did not start, and the agent stays on its code. */
  could_not_update: string | null;
  worker: { kind: string | null; command: string | null; version: string | null } | null;
  /** The renderer its Azahar runs with, as its spec says it (software, opengl, vulkan); null: none said. */
  renderer: string | null;
  task: { id: number; title: string; issue: number | null; issue_url: string | null; status: string; started: number; minutes: number; round: number;
    last: { author: string; text: string; created: number } | null;
    /** The round's cost so far, as its folder says it; null: not known yet. */
    cost: { input: number; output: number } | null } | null;
  queued: { id: number; title: string }[];
  tests: { id: number; commit_asked: string; label: string; started: number | null; status: string } | null;
  tests_queued: number;
  experiment: { id: number; label: string; target: string } | null;
}
export interface FloorRun { kind: "experiment" | "tests"; id: number; target: string | null; label: string }
/** An open pull request, as the answer gives it: its checks' state as one phrase. */
export interface FloorPr { number: number; title: string; branch: string; url: string; checks: string }
export interface FloorAnswer {
  now: number; from: number;
  machines: FloorMachine[];
  host: { name: string; running: FloorRun[]; could_not_update: string | null;
    /** The lab's own last update: when, and to which commit; null: none is kept. */
    updated: { at: number; from: string; to: string; ok: boolean } | null };
  /** The repository's open pull requests and their checks' state; null: not known. */
  prs: FloorPr[] | null;
  /** An update asked to wait, holding now: since when, its limit in seconds, and what holds it. */
  update_waiting: { since: number; limit_s: number; held_by: string[] } | null;
  waits: { proposals: { id: number; title: string; status: string; about: string; author: string }[]; tasks: { id: number; title: string; status: string; agent: string }[] };
  today: { tasks: { id: number; title: string; agent: string; branch: string; status: string; created: number; started: number | null; ended: number;
    cost: { input: number; output: number } | null }[];
    by_machine: { agent: string; tasks: number; done: number; failed: number; seconds: number; input: number; output: number; costed: number }[] };
  timeline: { rows: { machine: string; local: boolean; spans: FloorSpan[] }[] };
}

// ---- the pure functions that make its rows ----------------------------------------------------

/** The first line of a note that has words in it (a thread's last message is shown by it). */
export function firstLine(text: string): string {
  return text.split("\n").map((l) => l.trim()).find((l) => l) ?? "";
}

/** A note shown short, as the Tasks page shows its cards' notes (first words, 150 characters). */
const short = (s: string, n = 150) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** How long ago, in the dashboard's words (the Agents page's ago). */
export function ago(t: number, now: number): string {
  const d = now - t;
  return d < 90 ? `${Math.max(0, d)} s ago` : d < 5400 ? `${Math.round(d / 60)} min ago` : d < 172800 ? `${Math.round(d / 3600)} h ago` : when(t);
}

/** The coding agent's name, by its kind (vibe, codex), as the Agents page words it. */
export function workerName(w: FloorMachine["worker"]): string {
  if (!w) return "";
  return w.kind === "codex" ? "OpenAI Codex" : w.kind === "vibe" || (w.kind == null && /vibe/i.test(w.command ?? "")) ? "Mistral Vibe" : w.command ?? "a coding agent";
}

export type FloorState = "working" | "tests" | "experiment" | "waiting" | "idle" | "offline";
export interface MachineRow {
  name: string; worker: string; renderer: string | null; online: boolean; state: FloorState;
  /** Plainly marked: connected, with nothing to do and nothing queued — the chief's first look. */
  idle: boolean;
  at: string;              // what it is at now, in words ("": idle or offline)
  href: string | null;     // where what it is at is looked at
  progress: string | null; // a working task: how long it has run of the time it was given
  clockFrom: number | null; // (the progress counted on by the page's tick)
  minutes: number | null;
  cost: string | null;      // the running round's cost so far, where its folder says it
  lastNote: string | null; // the task's last thread message: who, its first line, how long ago
  queued: { id: number; title: string }[];   // the tasks queued behind it, in order
  couldNotUpdate: string | null;             // the last update refused: it stays on its code
}

/** A machine's row: what it is at now, and plainly idle where it is connected with nothing to do
 * and nothing queued. A machine at something shows that whatever its connection. */
export function machineRow(m: FloorMachine, now: number): MachineRow {
  const state: FloorState = m.task ? "working" : m.tests ? "tests" : m.experiment ? "experiment"
    : !m.online ? "offline" : m.queued.length || m.tests_queued ? "waiting" : "idle";
  const queuedWord = [m.queued.length ? `${m.queued.length} ${m.queued.length === 1 ? "task" : "tasks"} queued` : "",
    m.tests_queued ? `${m.tests_queued} tests ${m.tests_queued === 1 ? "job" : "jobs"} queued` : ""].filter(Boolean).join(" · ");
  return {
    name: m.name, worker: workerName(m.worker), renderer: m.renderer ?? null, online: m.online, state, idle: state === "idle",
    couldNotUpdate: m.could_not_update ?? null,
    at: m.task ? `task #${m.task.id}: ${m.task.title}${m.task.status === "quiet" ? " — its agent not heard from; the round may be going on" : ""}`
      : m.tests ? `tests job #${m.tests.id}: ${m.tests.label || m.tests.commit_asked.slice(0, 12)}${m.tests.status === "quiet" ? " — its agent not heard from; the run may be going on" : ""}`
      : m.experiment ? `experiment #${m.experiment.id}: ${m.experiment.label}`
      : state === "waiting" ? queuedWord : "",
    href: m.task ? `#/tasks/${m.task.id}` : m.tests ? `#/tests/${m.tests.id}` : m.experiment ? `#/experiments/${m.experiment.id}` : null,
    progress: m.task ? `${mss(now - m.task.started)} of ${m.task.minutes} min` : null,
    clockFrom: m.task ? m.task.started : null,
    minutes: m.task ? m.task.minutes : null,
    cost: m.task?.cost ? `${tok(m.task.cost.input)} in · ${tok(m.task.cost.output)} out` : null,
    lastNote: m.task?.last ? `${m.task.last.author}: ${short(firstLine(m.task.last.text))} · ${ago(m.task.last.created, now)}` : null,
    queued: m.queued,
  };
}

/** The machines' rows, the idle ones first — that is what the chief must see first — then the
 * ones at work, those with work queued, and those not heard from; by name within a state. */
export function machineRows(a: FloorAnswer): MachineRow[] {
  const ORDER: Record<FloorState, number> = { idle: 0, working: 1, tests: 1, experiment: 1, waiting: 2, offline: 3 };
  return a.machines.map((m) => machineRow(m, a.now)).sort((x, y) => ORDER[x.state] - ORDER[y.state] || x.name.localeCompare(y.name));
}

export interface WaitRow { kind: "proposal" | "task"; id: number; title: string; word: string; who: string | null; href: string }

/** What waits for a decision, as rows: proposals not decided (passed to the owner first), then
 * tasks that wait for an answer or failed. Empty: nothing waits. */
export function waitRows(w: FloorAnswer["waits"]): WaitRow[] {
  const proposals = [...w.proposals].sort((a, b) => (a.status === "escalated" ? 0 : 1) - (b.status === "escalated" ? 0 : 1) || a.id - b.id);
  const tasks = [...w.tasks].sort((a, b) => (a.status === "waiting" ? 0 : 1) - (b.status === "waiting" ? 0 : 1) || b.id - a.id);
  return [
    ...proposals.map((p) => ({ kind: "proposal" as const, id: p.id, title: p.title,
      word: p.author === "chief" ? "the chief's own" : p.author === "owner" ? "the owner's own" : p.status === "escalated" ? "passed to the owner" : "with the chief",
      who: p.about === "lab" ? "the lab" : "3ds-d2", href: `#/board/proposal-${p.id}` })),
    ...tasks.map((t) => ({ kind: "task" as const, id: t.id, title: t.title,
      word: t.status === "waiting" ? "waits for an answer" : t.status === "interrupted" ? "interrupted: its machine started again" : "failed", who: t.agent, href: `#/tasks/${t.id}` })),
  ];
}

/** The host's running work, as words with a link each. */
export function hostRows(host: FloorAnswer["host"]): { word: string; href: string }[] {
  return host.running.map((r) => ({
    word: r.kind === "tests" ? `tests job #${r.id}: ${r.label}`
      : r.target === "lane" ? `a lane — experiment #${r.id}: ${r.label}`
      : r.target === "azahar" ? `an Azahar run — experiment #${r.id}: ${r.label}`
      : `a console run — experiment #${r.id}: ${r.label}`,
    href: r.kind === "tests" ? `#/tests/${r.id}` : `#/experiments/${r.id}`,
  }));
}

/** An update asked to wait, holding now, as a line of words; null: none is waiting. */
export function updateWaitingWord(w: FloorAnswer["update_waiting"], now: number): string | null {
  if (!w) return null;
  const held = w.held_by.length ? w.held_by.join(", ") : "nothing";
  return `an update waits: ${held} — it goes ahead when nothing would be disturbed, or in at most ${w.limit_s} s (asked ${ago(w.since, now)})`;
}

/** The open pull requests as a line of words with a link each, for the top of the page; null:
 * not known (the ask failed), and an empty list: none are open. */
export function prsRows(prs: FloorAnswer["prs"]): { word: string; href: string }[] | null {
  if (prs === null) return null;
  return prs.map((p) => ({ word: `#${p.number} ${p.title} — ${p.checks}`, href: p.url }));
}

/** A count of tokens as it is read: 4.3M, 71k (as the Tasks page reads them). */
const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

export interface DoneRow { id: number; title: string; agent: string; branch: string; result: string; took: string; cost: string | null; href: string }

/** Today's work, as rows: each task ended in the last 24 hours with its result, its branch, how
 * long it took (ended minus started, minus created where it never started) and what it cost where
 * the rounds' cost is known; and the day's sum by machine. */
export function todayRows(t: FloorAnswer["today"]): { rows: DoneRow[]; sums: { agent: string; word: string }[] } {
  return {
    rows: t.tasks.map((x) => ({
      id: x.id, title: x.title, agent: x.agent, branch: x.branch, result: x.status,
      took: mss(x.ended - (x.started ?? x.created)),
      cost: x.cost ? `${tok(x.cost.input)} in · ${tok(x.cost.output)} out` : null,
      href: `#/tasks/${x.id}`,
    })),
    sums: t.by_machine.map((s) => ({
      agent: s.agent,
      word: `${s.tasks} ${s.tasks === 1 ? "task" : "tasks"} · ${s.done} done, ${s.failed} failed · ${mss(s.seconds)}` +
        (s.costed ? ` · ${tok(s.input)} in, ${tok(s.output)} out${s.costed < s.tasks ? ` (cost known for ${s.costed} of ${s.tasks})` : ""}` : " · no cost kept"),
    })),
  };
}

export interface TimeSpan { kind: string; ref: number; left: number; width: number; title: string }
export interface TimeRow { machine: string; local: boolean; spans: TimeSpan[]; idle: { left: number; width: number }[] }

/** The timeline's rows as shares of the window (0 to 1) to draw with plain HTML and CSS: each
 * span, and each idle stretch — the window minus the spans, which is the point of the drawing. */
export function timelineRows(tl: FloorAnswer["timeline"], from: number, to: number): TimeRow[] {
  const span = Math.max(1, to - from);
  const pct = (t: number) => Math.max(0, Math.min(1, (t - from) / span));
  return tl.rows.map((r) => {
    const spans: TimeSpan[] = r.spans.map((s) => ({
      kind: s.kind, ref: s.ref, left: pct(s.from), width: Math.max(0, pct(s.to) - pct(s.from)),
      title: `${s.kind} #${s.ref} · ${when(s.from)} – ${when(s.to)}`,
    }));
    const idle: { left: number; width: number }[] = [];
    let at = from;
    for (const s of [...r.spans].sort((a, b) => a.from - b.from)) {
      if (s.from > at) idle.push({ left: pct(at), width: pct(s.from) - pct(at) });
      at = Math.max(at, s.to);
    }
    if (at < to) idle.push({ left: pct(at), width: pct(to) - pct(at) });
    return { machine: r.machine, local: r.local, spans, idle };
  });
}

// ---- the page ---------------------------------------------------------------------------------

const KIND_WORD: Record<string, string> = { task: "at a task", tests: "at a tests job", experiment: "at an experiment" };

/** The progress clock of a working task, counted on by tick() while the page is shown. */
function clockEl(r: MachineRow): HTMLElement {
  const el = h("span", { class: "task-clock floor-clock" });
  if (r.clockFrom != null) el.dataset.from = String(r.clockFrom);
  if (r.minutes != null) el.dataset.minutes = String(r.minutes);
  el.textContent = r.progress ?? "";
  return el;
}
function tick(root: HTMLElement): void {
  const now = Math.floor(Date.now() / 1000);
  for (const el of root.querySelectorAll<HTMLElement>(".floor-clock[data-from]"))
    el.textContent = `${mss(now - Number(el.dataset.from))} of ${el.dataset.minutes} min`;
}

export async function floorPage(): Promise<HTMLElement> {
  const again = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const a = await api<FloorAnswer>("/api/floor");
  const rows = machineRows(a);
  const waits = waitRows(a.waits);
  const today = todayRows(a.today);
  const time = timelineRows(a.timeline, a.from, a.now);
  const host = hostRows(a.host);
  const prs = prsRows(a.prs);
  const idle = rows.filter((r) => r.idle).length;
  const atWork = rows.filter((r) => r.state === "working" || r.state === "tests" || r.state === "experiment").length;
  const couldNot = rows.filter((r) => r.couldNotUpdate).length;
  const waitingWord = updateWaitingWord(a.update_waiting, a.now);

  // ---- the machines ----
  const machineTable = h("table", { class: "floor-machines" },
    h("thead", null, h("tr", null, ["Machine", "Renderer", "Coding agent", "Connected", "At now", "Queued behind", "Last note in its task's thread"].map((x) => h("th", null, x)))),
    h("tbody", null, rows.map((r) => h("tr", { class: `floor-machine is-${r.state}` },
      h("td", null, h("span", { class: "mono" }, r.name)),
      h("td", null, r.renderer ? h("span", { title: "The renderer its Azahar runs with, as its spec says it: a result from software rendering is not one from the machine's graphics" }, r.renderer) : h("span", { class: "dim" }, "–")),
      h("td", null, r.worker || h("span", { class: "dim" }, "–")),
      h("td", null, h("span", { class: `dot ${r.online ? "is-online" : "is-out"}` }), r.online ? "connected" : h("span", { class: "dim" }, "not heard from")),
      h("td", null, r.idle
        ? h("span", { class: "task-badge floor-idle-badge", title: "Connected, with nothing to do and nothing queued: work can be given to it" }, "idle: nothing to do, nothing queued")
        : r.href ? h("a", { href: r.href }, r.at) : r.at || h("span", { class: "dim" }, "–"),
        r.progress ? [" ", clockEl(r)] : null,
        r.cost ? [" · ", h("span", { title: "What this round has cost its coding agent so far, in tokens read and written, as the round's folder says it" }, r.cost)] : null,
        r.couldNotUpdate ? h("div", null, h("span", { class: "task-badge is-failed", title: "The last update was refused: the new checkout did not start, and the agent stays on the code it has" }, `could not update: ${r.couldNotUpdate}`)) : null),
      h("td", null, r.queued.length
        ? r.queued.map((q) => h("div", null, h("a", { href: `#/tasks/${q.id}` }, `#${q.id} ${q.title}`)))
        : h("span", { class: "dim" }, "–")),
      h("td", { class: "floor-note" }, r.lastNote ?? h("span", { class: "dim" }, "–"))))));

  // ---- the host, as its own line ----
  const hostLine = h("div", { class: "floor-host" },
    h("span", { class: "dot is-own" }), h("span", { class: "mono" }, a.host.name),
    h("span", { class: "dim" }, "the lab's host — takes no tasks; runs now:"),
    host.length ? host.map((r) => h("a", { class: "chip", href: r.href }, r.word)) : h("span", { class: "dim" }, "nothing"),
    a.host.updated ? h("span", { class: "dim" }, a.host.updated.ok
      ? `· last updated ${ago(a.host.updated.at, a.now)}, to ${a.host.updated.to}`
      : `· last update failed ${ago(a.host.updated.at, a.now)}; still at ${a.host.updated.to}`) : null,
    a.host.could_not_update ? h("span", { class: "task-badge is-failed", title: "The lab's own last update was refused: the new code did not come up on a spare port, and the server stays on the code it has" }, `could not update: ${a.host.could_not_update}`) : null);

  // ---- the repository's open pull requests, as a line at the top: what waits for the owner to
  // merge is part of what waits. Asked of gh at most once in five minutes (the server's cache);
  // where the ask fails, not known. ----
  const prsLine = h("div", { class: "floor-host floor-prs" },
    h("span", { class: "dim" }, "Open pull requests:"),
    prs === null ? h("span", { class: "dim" }, "not known (the gh command could not be asked)")
      : prs.length ? prs.map((p) => h("a", { class: "chip", href: p.href }, p.word))
      : h("span", { class: "dim" }, "none"));

  // ---- what waits for a decision ----
  const waitsCard = h("section", { class: "card pkg floor-waits" },
    h("header", null, h("h3", null, "Waits for a decision"),
      waits.length ? h("span", { class: "task-badge is-waiting" }, h("i", null, "?"), `${waits.length} ${waits.length === 1 ? "waits" : "wait"}`) : null),
    waits.length
      ? h("ul", { class: "floor-wait-list" }, waits.map((w) => h("li", null,
        h("a", { href: w.href }, `${w.kind === "proposal" ? "proposal" : "task"} #${w.id}`), ` ${w.title} `,
        h("span", { class: "dim" }, `— ${w.word}${w.who ? ` · ${w.who}` : ""}`))))
      : h("p", { class: "dim" }, "Nothing waits."));

  // ---- today ----
  const todayCard = h("section", { class: "card pkg floor-today" },
    h("header", null, h("h3", null, "Today: tasks ended in the last 24 hours")),
    today.rows.length
      ? h("table", { class: "floor-today-table" },
        h("thead", null, h("tr", null, ["Task", "Machine", "Branch", "Result", "Took", "Cost in tokens"].map((x) => h("th", null, x)))),
        h("tbody", null, today.rows.map((r) => h("tr", null,
          h("td", null, h("a", { href: r.href }, `#${r.id} ${r.title}`)),
          h("td", null, h("span", { class: "mono" }, r.agent)),
          h("td", null, h("span", { class: "mono dim" }, r.branch)),
          h("td", null, h("span", { class: `task-badge is-${r.result === "done" ? "done" : "failed"}` }, h("i", null, r.result === "done" ? "✓" : "✕"), r.result)),
          h("td", { class: "n" }, r.took),
          h("td", null, r.cost ?? h("span", { class: "dim" }, "not kept"))))))
      : h("p", { class: "dim" }, "No task has ended in the last 24 hours."),
    today.sums.length ? h("div", { class: "floor-sums" }, h("b", null, "The day by machine:"),
      today.sums.map((s) => h("div", null, h("span", { class: "mono" }, s.agent), " ", h("span", { class: "dim" }, s.word)))) : null);

  // ---- the last 24 hours ----
  const bar = (r: TimeRow): HTMLElement => {
    const el = h("div", { class: "floor-time-bar" });
    for (const g of r.idle) {
      const d = h("div", { class: "floor-idle", title: "idle" });
      d.style.left = `${g.left * 100}%`; d.style.width = `${g.width * 100}%`;
      el.append(d);
    }
    for (const s of r.spans) {
      const d = h("div", { class: `floor-span is-${s.kind}`, title: s.title });
      d.style.left = `${s.left * 100}%`; d.style.width = `${s.width * 100}%`;
      el.append(d);
    }
    return el;
  };
  const marks = [0, 0.25, 0.5, 0.75, 1].map((f) => when(Math.round(a.from + (a.now - a.from) * f)));
  const timeCard = h("section", { class: "card pkg floor-time" },
    h("header", null, h("h3", null, "The last 24 hours"),
      h("span", { class: "floor-legend" }, Object.entries(KIND_WORD).map(([k, w]) => h("span", { class: `floor-legend-item is-${k}` }, h("i", null), w)),
        h("span", { class: "floor-legend-item is-idle" }, h("i", null), "idle"))),
    h("div", { class: "floor-time-scale" }, h("span", { class: "floor-time-name" }), h("div", { class: "floor-time-marks" }, marks.map((m) => h("span", null, m)))),
    time.map((r) => h("div", { class: "floor-time-row" },
      h("span", { class: "floor-time-name mono", title: r.local ? "the lab's host" : "" }, r.machine, r.local ? h("span", { class: "dim" }, " (host)") : null),
      bar(r))));

  const root = h("div", { class: "floor-page" },
    h("div", { class: "head" }, h("h1", null, "Floor"),
      h("div", { class: "task-pills" },
        h("span", { class: "task-badge" }, `${rows.length} ${rows.length === 1 ? "machine" : "machines"} taking tasks`),
        idle ? h("span", { class: "task-badge floor-idle-badge" }, `${idle} idle: nothing to do, nothing queued`) : null,
        atWork ? h("span", { class: "task-badge is-working" }, h("i", null, "●"), `${atWork} at work`) : null,
        waits.length ? h("span", { class: "task-badge is-waiting" }, h("i", null, "?"), `${waits.length} waiting for a decision`) : null,
        couldNot ? h("span", { class: "task-badge is-failed", title: "Machines whose last update was refused: the new checkout did not start, and they stay on the code they have" }, `${couldNot} could not update`) : null,
        waitingWord ? h("span", { class: "task-badge is-waiting", title: waitingWord }, "an update waits") : null),
      h("span", { class: "spacer" }),
      h("span", { class: "dim" }, "updates by itself")),
    waitingWord ? h("div", { class: "card pkg note" }, waitingWord) : null,
    prsLine,
    rows.length ? machineTable : h("div", { class: "card empty" }, "No machine takes tasks yet."),
    hostLine,
    waitsCard,
    todayCard,
    timeCard);

  // Looked at again every ten seconds while the page is shown (the Agents page's way), the clocks
  // ticking every second (the Tasks page's way); both stop when the page is gone.
  const timer = setInterval(() => {
    if (!document.body.contains(root)) { clearInterval(timer); return; }
    again();
  }, 10000);
  const ticker = setInterval(() => {
    if (!document.body.contains(root)) { clearInterval(ticker); return; }
    tick(root);
  }, 1000);
  return root;
}
