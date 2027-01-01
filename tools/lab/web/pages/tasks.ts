// The tasks (#224): work given to an agent on another machine. A task is a goal, its scope, what
// done means and a branch of its own, for one agent, whose coding agent works on it there and
// leaves a report or a question. Given, cancelled and offered again from the lab's own machine.
//
// The page: the tasks as cards, the ones that are worked on or wait for a decision first; one
// open, with its course, what is waited for, its thread as a conversation, and what its worker's
// session says as it goes. It is looked at again every few seconds and changed where it has
// changed: nothing that is being read or written is moved.
import { api, h, mss, when, taskWorkers } from "../lib.ts";
import type { Agent } from "../lib.ts";
import { md } from "../md.ts";
import { avatar, first, talk } from "../talk.ts";
import type { Message } from "../talk.ts";
import { messageActs } from "../acts.ts";

interface Task {
  id: number; created: number; title: string; goal: string; scope: string; done_when: string; branch: string; base: string;
  issue: number | null; issue_title: string | null; issue_url: string | null;
  agent: string; turns: number; status: string; round: number; session: string | null; started: number | null; ended: number | null;
  exit_status: number | null; error: string | null; thread: string; result: { branch?: string; commit?: string; pushed?: boolean; commits?: number } | null;
  messages: number; last: { author: string; text: string; created: number } | null;
  clone: { bytes: number; pushed: boolean } | null; drop_clone: number | null;
  clone_aside?: { bytes: number; pushed: boolean; name: string } | null;
  recovery?: { at: number; outcome: string; reason: string; by: string; scan: any } | null;
  minutes?: number;
  usage?: { round: number; input: number; cached: number; output: number; steps: number | null; wall_s: number; tools_s: number; model: string | null; kind?: string; worker?: string | null }[];
}
/** A count of tokens as it is read: 4.3M, 71k. */
const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
/** What a task's rounds cost its coding agent, together. */
function cost(t: Task): { input: number; cached: number; output: number; wall: number; tools: number; steps: number } | null {
  const u = t.usage ?? [];
  if (!u.length) return null;
  const sum = (f: (x: NonNullable<Task["usage"]>[number]) => number) => u.reduce((n, x) => n + f(x), 0);
  return { input: sum((x) => x.input), cached: sum((x) => x.cached), output: sum((x) => x.output), wall: sum((x) => x.wall_s), tools: sum((x) => x.tools_s), steps: sum((x) => x.steps ?? 0) };
}
const gb = (bytes: number) => (bytes >= 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(1)} GB` : `${Math.round(bytes / 2 ** 20)} MB`);
/** What a scan found at an agent's start, in a line (task 85): the worker, the clone and its soundness facts. */
function scanWords(s: any): string {
  if (!s) return "nothing was left on the machine";
  const parts = [s.worker === "gone" ? "its worker is gone" : s.worker === "alive" ? "its worker is alive" : "no worker was started"];
  const c = s.clone;
  if (c) {
    let line = `the clone on ${c.branch || "a branch not known"} at ${c.commit || "a commit not known"}`;
    if (c.unpushed) line += `, ${c.unpushed} commit${c.unpushed === 1 ? "" : "s"} not at the remote`;
    if (c.dirty) line += `, ${c.dirty} uncommitted change${c.dirty === 1 ? "" : "s"}${c.files?.length ? ` (${c.files.join(", ")})` : ""}`;
    parts.push(line);
    if (c.scanned) {
      const extra: string[] = [];
      if (c.detached) extra.push("HEAD detached");
      if (!c.statusOk) extra.push("git does not answer in it");
      if (c.lockStale) extra.push("a stale index lock was removed");
      if (c.lockHeld) extra.push("a live process holds its index lock");
      if (!c.fsckOk) extra.push("fsck does not pass");
      if (c.behind != null && c.behind > 0) extra.push(`${c.behind} commit${c.behind === 1 ? "" : "s"} behind its remote`);
      if (!c.fetched) extra.push("the remote was not reached at the scan");
      if (extra.length) parts.push(extra.join("; "));
    }
  } else parts.push("the clone is not there");
  if (s.report) parts.push("REPORT.md was written");
  if (s.notes) parts.push("NOTES.md was written");
  return parts.join("; ");
}
interface Detail { task: Task; issue_text: string | null; messages: Message[]; log: string[]; report: string | null; question: string | null }
interface Meta { control: boolean; own?: boolean }

const form = { agent: "", title: "", branch: "task/", base: "development", issue: "", turns: "60", minutes: "60", goal: "", scope: "", done_when: "", proposals: "" };
let formOpen = false;
/** The form for a new task, opened with some of it written (a proposal that was accepted). */
export function prefillTask(f: Partial<typeof form>): void { Object.assign(form, f); formOpen = true; }
let epic = 0;   // the issue whose tasks alone are shown (0: every task; -1: the ones with none)
let said = "";
const drafts = new Map<number, string>();
let logOpen: boolean | null = null;   // the session's log: open while it is worked on, unless said

const WORD: Record<string, string> = { offered: "offered", working: "working", quiet: "not heard from", interrupted: "interrupted", waiting: "waiting for a decision", done: "done", failed: "failed", cancelled: "cancelled" };
const ICON: Record<string, string> = { offered: "◌", working: "●", quiet: "…", interrupted: "!", waiting: "?", done: "✓", failed: "✕", cancelled: "–" };
const ORDER: Record<string, number> = { waiting: 0, interrupted: 0, working: 1, quiet: 1, offered: 2, failed: 3, done: 4, cancelled: 5 };
const nowS = () => Math.floor(Date.now() / 1000);
const live = (t: Task) => t.status === "working" || t.status === "quiet" || t.status === "offered";

function badge(t: Task): HTMLElement {
  return h("span", { class: `task-badge is-${t.status}`, title: t.error ?? "" }, h("i", null, ICON[t.status] ?? "·"), WORD[t.status] ?? t.status);
}
/** How long it has taken, counted on while it is worked on (the element is kept up by tick()). */
function clock(t: Task): HTMLElement {
  const el = h("span", { class: "task-clock" });
  // (Counted on while it is worked on or its agent is not heard from — the round may be going
  // on: an offered task is not, and shows no live clock — one resumed before a resume cleared
  // its last round's started still has it in the data, and must not count up from then as if it
  // were being worked on now.)
  const counting = (t.status === "working" || t.status === "quiet") && t.started != null;
  if (t.started != null && (counting || t.ended != null)) {
    el.dataset.from = String(t.started);
    if (t.ended != null) el.dataset.to = String(t.ended);
    el.textContent = mss((t.ended ?? nowS()) - t.started);
  } else el.textContent = "–";
  return el;
}
function tick(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>(".task-clock[data-from]:not([data-to])")) el.textContent = mss(nowS() - Number(el.dataset.from));
}
/** The issue a task is for: its number, its title where it is known, a link where there is one. */
function issueChip(t: Task, long = false): HTMLElement | null {
  if (!t.issue) return null;
  const words = long && t.issue_title ? `#${t.issue} ${t.issue_title}` : `#${t.issue}`;
  if (!t.issue_url) return h("span", { class: "chip issue", title: t.issue_title ?? "" }, words);
  const a = h("a", { class: "chip issue", href: t.issue_url, target: "_blank", rel: "noreferrer", title: t.issue_title ?? "" }, words);
  a.addEventListener("click", (e) => e.stopPropagation());
  return a;
}

export async function tasksPage(arg: string): Promise<HTMLElement> {
  const again = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const meta0 = await api<Meta>("/api/meta");
  const own = meta0.own ?? meta0.control;
  let tasks = await api<Task[]>("/api/tasks");
  const agents = await api<Agent[]>("/api/agents");
  const workers = taskWorkers(agents);
  const openId = /^\d+$/.test(arg) ? Number(arg) : 0;
  let open: Detail | null = null;
  if (openId) { try { open = await api<Detail>(`/api/tasks/${openId}?tail=400`); } catch { /* no such task: the cards alone */ } }
  const act = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { said = (e as Error).message; } again(); };

  // ---- the head: what there is, and a task given ----
  const count = (s: string) => tasks.filter((t) => t.status === s).length;
  const pills = h("div", { class: "task-pills" });
  const drawPills = () => pills.replaceChildren(...(["waiting", "interrupted", "working", "quiet", "offered", "done", "failed"] as const).filter((s) => count(s))
    .map((s) => h("span", { class: `task-badge is-${s}` }, h("i", null, ICON[s]), `${count(s)} ${s === "waiting" ? (count(s) === 1 ? "waits for a decision" : "wait for a decision") : WORD[s]}`)));
  drawPills();

  if (!workers.some((a) => a.name === form.agent)) form.agent = workers[0]?.name ?? "";
  const field = (key: keyof typeof form, attrs: Record<string, string>, area = false): HTMLElement => {
    const el = (area ? h("textarea", attrs) : h("input", { type: "text", ...attrs })) as HTMLInputElement | HTMLTextAreaElement;
    el.value = form[key];
    el.addEventListener("input", () => { form[key] = el.value; });
    return el;
  };
  const agentSel = h("select", null, workers.map((a) => h("option", { value: a.name }, a.online ? a.name : `${a.name} (not heard from)`))) as HTMLSelectElement;
  agentSel.value = form.agent;
  agentSel.addEventListener("change", () => { form.agent = agentSel.value; });
  const give = h("button", { type: "button", class: "primary", disabled: !own || !workers.length }, "Give the task");
  give.addEventListener("click", () => act(async () => {
    const made = await api<Task>("/api/tasks", { agent: form.agent, title: form.title, goal: form.goal, scope: form.scope, done_when: form.done_when, branch: form.branch, base: form.base, issue: form.issue || null, turns: form.turns || null, minutes: form.minutes || null, as: "owner", proposals: form.proposals.split(/[\s,#]+/).filter(Boolean).map(Number) });
    Object.assign(form, { title: "", branch: "task/", issue: "", goal: "", scope: "", done_when: "", proposals: "" });
    formOpen = false;
    location.hash = `#/tasks/${made.id}`;
  }));
  const others = agents.filter((a) => !a.local && !(a.can as { work?: boolean }).work);
  const why = !own ? "A task is given from the lab's own machine."
    : !workers.length ? "No machine of the lab's has a coding agent to work with. An agent says it has one once its checkout has tasks (pull, and start the agent again) and the coding agent is installed there." : "";
  const formCard = h("section", { class: "card pkg task-form" },
    h("header", null, h("h3", null, "A task for an agent on another machine"), h("span", { class: "spacer" }),
      h("button", { type: "button", class: "chip", onclick: () => { formOpen = false; again(); } }, "close")),
    h("div", { class: "form" },
      h("div", null, h("label", null, "Machine"), agentSel),
      h("div", { class: "wide" }, h("label", null, "Title"), field("title", { placeholder: "what it is, in a line", maxlength: "160" })),
      h("div", null, h("label", null, "Branch", h("small", null, " its own: feature/…, fix/…, docs/…, task/…")), field("branch", { class: "mono" })),
      h("div", null, h("label", null, "Cut from"), field("base", { class: "mono" })),
      h("div", null, h("label", null, "Issue", h("small", null, " its number")), field("issue", { inputmode: "numeric" })),
      h("div", null, h("label", null, "Turns", h("small", null, " the most it takes")), field("turns", { inputmode: "numeric" })),
      h("div", null, h("label", null, "Minutes", h("small", null, " the most a round takes; more for one that runs lanes")), field("minutes", { inputmode: "numeric" })),
      h("div", null, h("label", null, "Proposals", h("small", null, " it is given for, their numbers")), field("proposals", { inputmode: "numeric" })),
      h("div", { class: "full" }, h("label", null, "The goal"), field("goal", { rows: "5", placeholder: "what is to be done, and why" }, true)),
      h("div", { class: "full" }, h("label", null, "The scope", h("small", null, " what it may touch, what it may not")), field("scope", { rows: "2" }, true)),
      h("div", { class: "full" }, h("label", null, "Done when", h("small", null, " what can be checked")), field("done_when", { rows: "2" }, true)),
      h("div", { class: "full" }, give, " ", h("span", { class: "dim" }, why)),
      others.length ? h("div", { class: "full dim" }, others.map((a) => `${a.name}: ${(a.can.why_not as Record<string, string> | undefined)?.work ?? "its checkout is from before tasks"}`).join("; ")) : null));

  // ---- the tasks, as cards ----
  const cardsBox = h("div", { class: "task-cards" });
  const card = (t: Task): HTMLElement => h("div", { class: `task-card is-${t.status}${t.id === openId ? " on" : ""}`, role: "link", tabindex: "0",
    onclick: (e: Event) => { if (!(e.target as HTMLElement).closest("a")) location.hash = `#/tasks/${t.id}`; },
    onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter") location.hash = `#/tasks/${t.id}`; } },
    h("div", { class: "task-card-top" }, h("span", { class: "task-id" }, `#${t.id}`), badge(t), h("span", { class: "spacer" }), clock(t)),
    h("div", { class: "task-title" }, t.title),
    h("div", { class: "task-meta" }, h("span", { class: "mono" }, t.agent), h("span", { class: "mono dim" }, t.branch),
      t.round > 1 ? h("span", { class: "chip" }, `round ${t.round}`) : null, issueChip(t)),
    t.last ? h("div", { class: "task-last" }, avatar(t.last.author), h("span", null, first(t.last.text, 150))) : null,
    cost(t) ? h("div", { class: "task-came", title: "What its coding agent read and wrote, in tokens, and its own time apart from the time its commands ran" },
      `${tok(cost(t)!.input)} tokens in · ${tok(cost(t)!.output)} out · ${mss(Math.max(0, cost(t)!.wall - cost(t)!.tools))} thinking, ${mss(cost(t)!.tools)} in commands`) : null,
    t.result?.commit ? h("div", { class: "task-came" }, h("span", { class: "mono" }, t.result.commit.slice(0, 9)), ` · ${t.result.commits ?? "?"} commits · ${t.result.pushed ? "at the remote" : "not pushed"}`) : null);
  // The issues the tasks add to, each with how many: one chosen shows its tasks alone.
  const epics = h("div", { class: "board-tabs task-epics" });
  const drawCards = () => {
    const by = new Map<number, { n: number; title: string | null }>();
    for (const t of tasks) if (t.issue) by.set(t.issue, { n: (by.get(t.issue)?.n ?? 0) + 1, title: by.get(t.issue)?.title ?? t.issue_title });
    if (epic > 0 && !by.has(epic)) epic = 0;
    const loose = tasks.filter((t) => !t.issue).length;
    const pick = (n: number) => () => { epic = epic === n ? 0 : n; drawCards(); };
    epics.replaceChildren(...(by.size ? [h("small", { class: "dim" }, "Adds to"),
      ...[...by.entries()].sort((a, b) => b[1].n - a[1].n).map(([n, v]) => h("button", { type: "button", class: `chip issue${epic === n ? " on" : ""}`, onclick: pick(n) }, `#${n}${v.title ? ` ${v.title.length > 60 ? `${v.title.slice(0, 60)}…` : v.title}` : ""} · ${v.n}`)),
      loose ? h("button", { type: "button", class: `chip${epic === -1 ? " on" : ""}`, onclick: pick(-1) }, `no issue · ${loose}`) : null] : []).filter((x) => x != null));
    const sorted = [...tasks].filter((t) => !epic || (epic === -1 ? !t.issue : t.issue === epic)).sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || b.id - a.id);
    cardsBox.replaceChildren(...(sorted.length ? sorted.map(card) : [h("div", { class: "card empty" }, "No task yet.")]));
  };
  drawCards();

  // ---- one of them open ----
  let openCard: HTMLElement | null = null;
  // (The parts of it that change while it is looked at, each drawn again by itself.)
  const thread = talk(own ? messageActs(() => open?.task.issue ?? null) : undefined), threadBox = thread.el, headBox = h("div"), logBox = h("pre", { class: "term" }), waitBox = h("div");
  let shownStatus = "";
  const steps = (t: Task): HTMLElement => {
    const at = t.status === "offered" ? 0 : t.status === "working" || t.status === "quiet" ? 1 : t.status === "waiting" ? 2 : 3;
    const names = ["Given", "Worked on", t.status === "waiting" ? "A decision" : "Its answer", t.status === "failed" ? "Failed" : t.status === "cancelled" ? "Cancelled" : t.status === "interrupted" ? "Interrupted" : "Done"];
    return h("div", { class: `task-steps is-${t.status}` }, names.map((n, i) => h("div", { class: `step${i < at ? " past" : i === at ? " now" : ""}` }, h("i", null, i < at ? "✓" : String(i + 1)), h("span", null, n))));
  };
  function drawOpen(): void {
    if (!open) return;
    const t = open.task;
    if (t.status !== shownStatus) {
      shownStatus = t.status;
      const buttons: HTMLElement[] = [];
      if (own && ["offered", "working", "quiet", "interrupted", "waiting"].includes(t.status))
        buttons.push(h("button", { type: "button", onclick: () => { if (window.confirm(`Cancel task ${t.id}?`)) void act(() => api(`/api/tasks/${t.id}/cancel`, {})); } }, "Cancel"));
      if (own && t.status === "failed")
        buttons.push(h("button", { type: "button", class: "primary", onclick: () => void act(() => api(`/api/tasks/${t.id}/resume`, {})) }, "Offer it again"));
      // (An interrupted task: the recovery waits for a choice — continue, start again, let go —
      // overriding the rule, with what the scan found said below.)
      if (own && t.status === "interrupted") {
        const pick = (choice: string, label: string, primary = false) => h("button", { type: "button", class: primary ? "primary" : "", onclick: () => {
          if (choice === "let-go" && !window.confirm(`Let go of task ${t.id}? Nothing is started again.`)) return;
          void act(() => api(`/api/tasks/${t.id}/recover`, { choice, as: "owner" }));
        } }, label);
        buttons.push(pick("continue", "Continue in the same clone", true), pick("start-again", "Start again from the remote"), pick("let-go", "Let go"));
      }
      if (own && t.status === "done")
        buttons.push(h("button", { type: "button", title: "With a note on what was wrong or unverified, written below its thread", onclick: () => { waitBox.scrollIntoView({ block: "center" }); waitBox.querySelector("textarea")?.focus(); } }, "Send back"));
      const fact = (k: string, v: HTMLElement | string) => h("div", { class: "fact" }, h("small", null, k), h("div", null, v));
      const parts: (HTMLElement | null)[] = [
        h("div", { class: "task-hero" }, h("a", { class: "chip", href: "#/tasks" }, "← all tasks"), h("span", { class: "task-id" }, `#${t.id}`), h("h2", null, t.title), badge(t), h("span", { class: "spacer" }), buttons),
        steps(t),
        h("div", { class: "task-facts" },
          fact("Machine", h("span", { class: "mono" }, t.agent)), fact("Branch", h("span", { class: "mono" }, t.branch)), fact("Cut from", h("span", { class: "mono" }, t.base)),
          fact("Round", String(t.round || "–")), t.session ? fact("Session", h("span", { class: "mono" }, t.session)) : null, fact("Took", clock(t)), fact("Turns, at most", String(t.turns)), fact("Time, at most", `${t.minutes ?? 60} min a round`),
          t.result?.commit ? fact("Came back", h("span", null, h("span", { class: "mono" }, t.result.commit.slice(0, 12)), ` · ${t.result.commits ?? "?"} commits past ${t.base} · ${t.result.pushed ? "at the remote" : "not pushed"}`)) : null),
        t.error ? h("p", { class: t.status === "quiet" || t.status === "interrupted" ? "dim" : "error" }, t.error) : null,
        t.recovery ? h("div", { class: "task-wait" },
          h("h4", null, t.status === "interrupted" ? "The recovery waits for a choice" : "The last recovery"),
          h("p", { class: "dim" }, `${t.recovery.outcome} — ${t.recovery.reason} (${t.recovery.by === "lab" ? "the lab, by itself" : `the ${t.recovery.by}`})`),
          h("p", { class: "dim" }, `What the scan found: ${scanWords(t.recovery.scan)}`),
          t.status === "interrupted" ? h("p", { class: "dim" }, "Choose above: continue in the same clone, start again from the remote, or let go.") : null) : null,
        (() => {
          const c = cost(t);
          if (!c) return null;
          const fresh = Math.max(0, c.input - c.cached);
          // Which coding agent ran each round (vibe, codex), with its command and version where
          // the round's folder said them; a round from before kinds were known was Vibe's.
          const rounds = t.usage ?? [];
          const agents = rounds.map((x) => `${x.round}: ${x.worker ?? (x.kind === "codex" ? "codex" : "vibe")}`);
          return h("div", { class: "task-facts task-cost" },
            fact("Tokens read", h("span", null, tok(c.input), h("span", { class: "dim" }, ` · ${tok(fresh)} new, ${tok(c.cached)} read again from its cache`))),
            fact("Tokens written", tok(c.output)), fact("Steps", String(c.steps || "–")),
            fact("The agent's own time", h("span", null, mss(Math.max(0, c.wall - c.tools)), h("span", { class: "dim" }, ` of ${mss(c.wall)}`))),
            fact("Its commands' time", h("span", null, mss(c.tools), h("span", { class: "dim" }, " builds, tests, reads"))),
            fact("Coding agent, by round", agents.join(" · ")),
            rounds.length > 1 ? fact("By round", rounds.map((x) => `${x.round}${x.kind ? ` (${x.kind})` : ""}: ${tok(x.input)} in, ${tok(x.output)} out, ${mss(x.wall_s)}`).join(" · ")) : null);
        })(),
        t.status === "offered" ? h("p", { class: "dim" }, `Offered to ${t.agent}, which takes it when it has nothing before it: a machine does one thing at a time, experiments first, then a commit's test lanes, then tasks. `,
          h("a", { href: "#/agents" }, "What it is at now →")) : null,
        t.clone ? h("div", { class: "task-clone" }, h("span", null, "Its clone on ", h("span", { class: "mono" }, t.agent), `: ${gb(t.clone.bytes)}, `,
          t.clone.pushed ? "nothing in it that is not at the remote (nothing is lost with it)." : h("b", { class: "error" }, "it holds work that is nowhere else: commits not pushed, or changed files.")),
          t.drop_clone ? h("span", { class: "chip st-running" }, "to be removed at the agent's next call")
            : own && !["working", "offered", "quiet"].includes(t.status) ? h("button", { type: "button", class: "chip danger", onclick: () => {
              if (window.confirm(t.clone!.pushed ? `Remove task ${t.id}'s clone on ${t.agent}?` : `Remove task ${t.id}'s clone on ${t.agent}? It holds work that was NOT pushed: the commits and changes in it are lost for good.`)) void act(() => api(`/api/tasks/${t.id}/drop-clone`, {}));
            } }, "Drop the clone") : null) : null,
        t.clone_aside ? h("div", { class: "task-clone dim" }, `An earlier clone put aside on ${t.agent}: ${t.clone_aside.name} (${gb(t.clone_aside.bytes)}${t.clone_aside.pushed ? "" : ", work not pushed"}). Dropping the task's clone removes it too.`) : null,
        t.issue ? h("details", { class: "task-words task-issue" },
          h("summary", null, "Part of ", issueChip(t, true), h("span", { class: "dim" }, open.issue_text ? " · the issue is its guidance: the worker is given it with the task, as it read then" : " · its text was not to be had when the task was given: the worker has the number alone")),
          open.issue_text ? md(open.issue_text) : null) : null,
        h("details", { class: "task-words" }, h("summary", null, "What was asked: the goal, the scope, what done means"),
          h("h5", null, "The goal"), md(t.goal), t.scope ? [h("h5", null, "The scope"), md(t.scope)] : null, h("h5", null, "Done when"), md(t.done_when))];
      headBox.replaceChildren(...parts.filter((x) => x != null));
      // What is waited for, and the answer to it, where they are needed.
      const area = h("textarea", { rows: "4", placeholder: t.status === "waiting" ? "your decision, in the task's thread" : t.status === "done" ? "what was wrong or unverified: the note it is sent back with" : `to the task's thread, as the owner` }) as HTMLTextAreaElement;
      area.value = drafts.get(t.id) ?? "";
      area.addEventListener("input", () => drafts.set(t.id, area.value));
      const err = h("span", { class: "error" });
      const write = async (resume: boolean) => {
        try {
          if (area.value.trim()) await api("/api/board", { thread: t.thread, text: area.value });
          drafts.delete(t.id);
          if (resume) await api(`/api/tasks/${t.id}/resume`, {});
          again();
        } catch (e) { err.textContent = (e as Error).message; }
      };
      const writeBtn = h("button", { type: "button", onclick: () => void write(false) }, "Write it in the thread");
      // A done task sent back: the note goes in with the resume, which puts it in the thread.
      const sendBack = async () => {
        try {
          await api(`/api/tasks/${t.id}/resume`, { note: area.value, as: "owner" });
          drafts.delete(t.id);
          again();
        } catch (e) { err.textContent = (e as Error).message; }
      };
      if (!own) waitBox.replaceChildren(h("p", { class: "dim" }, "Read only here: a task is answered from the lab's own machine, or from a browser signed in as its owner: \"Sign in\", at the top."));
      else if (t.status === "waiting") waitBox.replaceChildren(h("div", { class: "task-wait" },
        h("h4", null, h("i", null, "?"), " It waits for a decision of yours"),
        h("p", { class: "dim" }, "Its question is the thread's last message. Your answer goes into the thread, and the task is offered again: its worker starts anew and reads the thread, the answer in it."),
        area, h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: () => void write(true) }, "Answer, and offer it again"), writeBtn, err)));
      else if (t.status === "done") waitBox.replaceChildren(h("div", { class: "task-wait" },
        h("h4", null, h("i", null, "✓"), " Done — sent back?"),
        h("p", { class: "dim" }, "Where the review found the work unverified or wrong, it is sent back with a note: offered again, a new round on the same branch and the same clone where the agent still holds it, the note in its thread for the worker to read."),
        area, h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: () => void sendBack() }, "Send it back"), writeBtn, err)));
      else waitBox.replaceChildren(h("div", { class: "task-reply" }, area, h("div", { class: "row" }, writeBtn, err)));
    }
    thread.show(open.messages);
    // (The session's words: the last of them kept in sight while they come, unless they were scrolled up in.)
    const atEnd = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 24;
    const text = open.log.join("\n");
    if (logBox.textContent !== text) { logBox.textContent = text; if (atEnd) logBox.scrollTop = logBox.scrollHeight; }
  }
  if (open) {
    const t = open.task;
    drawOpen();
    const logDetails = h("details", { class: "task-log" },
      h("summary", null, "What its worker's session says", t.status === "working" ? h("span", { class: "task-badge is-working" }, h("i", null, "●"), "live") : null,
        h("span", { class: "dim" }, t.status === "working" ? ` · watch it on ${t.agent}: tmux attach -r -t lab-task-${t.id}` : "")),
      logBox) as HTMLDetailsElement;
    logDetails.open = logOpen ?? t.status === "working";
    logDetails.addEventListener("toggle", () => { logOpen = logDetails.open; if (logDetails.open) logBox.scrollTop = logBox.scrollHeight; });
    openCard = h("section", { class: `card pkg task-open is-${t.status}` }, headBox, open.log.length || t.status === "working" ? logDetails : null,
      h("h4", { class: "talk-head" }, "Its thread"), threadBox, waitBox);
    setTimeout(() => { logBox.scrollTop = logBox.scrollHeight; }, 0);
  }

  const said_ = said;
  said = "";
  const root = h("div", { class: "tasks-page" },
    h("div", { class: "head" }, h("h1", null, "Tasks"), pills, h("span", { class: "spacer" }),
      formOpen ? null : h("button", { type: "button", class: "primary", disabled: !own, title: own ? "" : "A task is given from the lab's own machine", onclick: () => { formOpen = true; again(); } }, "+ A new task")),
    said_ ? h("div", { class: "card pkg note error" }, said_) : null,
    formOpen ? formCard : null,
    openCard,
    openCard ? h("h4", { class: "talk-head" }, "All tasks") : null,
    epics,
    cardsBox);

  // Looked at again while the page is shown: the clocks every second, the lab every three while
  // something is worked on or waited for (every ten otherwise). What has changed is drawn again
  // where it is; the page is not.
  let n = 0;
  const timer = setInterval(async () => {
    if (!document.body.contains(root)) { clearInterval(timer); return; }
    tick(root);
    n++;
    const busy = tasks.some(live) || (open != null && live(open.task));
    if (n % (busy ? 3 : 10)) return;
    try {
      const next = await api<Task[]>("/api/tasks");
      const changed = JSON.stringify(next.map((t) => [t.id, t.status, t.round, t.messages, t.result?.commit])) !== JSON.stringify(tasks.map((t) => [t.id, t.status, t.round, t.messages, t.result?.commit]));
      tasks = next;
      if (changed) { drawCards(); drawPills(); }
      if (open && (changed || live(open.task))) {
        open = await api<Detail>(`/api/tasks/${openId}?tail=400`);
        drawOpen();
      }
    } catch { /* the lab was not reached: the next look */ }
  }, 1000);
  return root;
}
