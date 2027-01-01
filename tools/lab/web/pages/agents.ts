// The lab's agents (#224): the machines that take its work. Each as a card: whether it is heard
// from, its session, its checkout, what it can run (lanes, the emulator, the tests, tasks) and
// the coding agent it has for tasks, its machine, and its token (by fingerprint). Under them, how
// a new one is brought in, with its token made here: from the lab's own machine alone.
//
// The lab's own machine is not among them (#224): it is the lab's host and is shown as that, in a
// block of its own apart from the agents' list (hostLines below) — the folder the lab runs from,
// its checkout's branch and commit, the address and port it serves, and what it does for the lab.
// It takes no tasks, no coding agent is named for it, and it has no "asks for work" or task
// status. Where a lane or an experiment is given to a machine (the Experiments page's form) the
// host still is; where a task is (the Tasks page's form, taskWorkers in lib.ts) it is not.
import { api, h, mss, when, taskWorkers } from "../lib.ts";
import type { Agent } from "../lib.ts";

interface TokenMark { name: string; fingerprint: string; made: number; sessions: number }
interface Tokens { tokens: TokenMark[]; dir: string; host: string; own: boolean }
interface TaskMark { id: number; title: string; agent: string; status: string }
interface Made { name: string; file: string; fingerprint: string }
interface TestsMark { id: number; agent: string | null; status: string; commit_asked?: string | null }
interface SessionKept { id: string; agent: string; opened: number; last: number; ended: number | null; commit_at: string | null }
interface Lab { started_on: string | null; head: string | null; stale: boolean; can_restart: boolean; root?: string; branch?: string | null; address?: string; port?: number;
  updated: { at: number; ok: boolean; from: string; to: string; said: string; restarts: boolean; refused?: string; waited_s?: number; at_limit?: boolean; held_by?: string[] } | null;
  update_waiting?: { since: number; limit_s: number; held_by: string[] } | null }
const gb = (bytes: number) => (bytes >= 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(1)} GB` : `${Math.round(bytes / 2 ** 20)} MB`);

/** The word for an agent with nothing running, in its card's status line (#224): an agent beside
 * the lab asks for work. The lab's own machine has no card — it is the host, in a block of its
 * own (hostLines below) — so it has no word here. */
export function idleWord(a: { online: boolean }): string {
  return a.online ? "idle: asks for work" : "–";
}

/** The lab's host as /api/meta gives it (#224): the lab's own machine, which is not an agent. */
export interface LabHost {
  root: string; branch: string | null; head: string | null; started_on: string | null;
  stale: boolean; address: string; port: number;
}
/** The lines of the host's block on the Agents page (#224): that it is the host and not an agent
 * and takes no tasks, the folder the lab runs from, its checkout's branch and commit, the address
 * and port it serves, and what it does for the lab. Plain words, so the block is tested without a
 * browser. */
export function hostLines(host: LabHost): [string, string][] {
  return [
    ["What it is", "the lab's host: the machine the lab runs on. It is not an agent and takes no tasks — a task is for an agent on another machine."],
    ["The folder the lab runs from", host.root],
    ["Its checkout", host.branch || host.head ? `${host.branch ?? "?"} @ ${host.head ?? "?"}` : "not known (the folder is not a git checkout)"],
    ["It serves", `${host.address}:${host.port}`],
    ["What it does for the lab", "runs the lanes (tests), Azahar runs and experiments, and sends to a console"],
  ];
}

let newName = "";
let made: Made | null = null;
let said = "";
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
const nowS = () => Math.floor(Date.now() / 1000);

/** A line to run, with a button that copies it. */
function command(text: string): HTMLElement {
  const btn = h("button", { type: "button", class: "chip" }, "copy");
  btn.addEventListener("click", async () => { try { await navigator.clipboard.writeText(text); btn.textContent = "copied"; setTimeout(() => { btn.textContent = "copy"; }, 1500); } catch { btn.textContent = "select it"; } });
  return h("div", { class: "cmd" }, h("code", null, text), btn);
}
const ago = (t: number) => { const d = nowS() - t; return d < 90 ? `${Math.max(0, d)} s ago` : d < 5400 ? `${Math.round(d / 60)} min ago` : d < 172800 ? `${Math.round(d / 3600)} h ago` : when(t); };

export async function agentsPage(): Promise<HTMLElement> {
  const again = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const [agents, tk, tasks, testJobs, kept, meta] = await Promise.all([
    api<Agent[]>("/api/agents"), api<Tokens>("/api/agents/tokens"),
    api<TaskMark[]>("/api/tasks").catch(() => [] as TaskMark[]),
    api<TestsMark[]>("/api/tests").catch(() => [] as TestsMark[]),
    api<{ sessions: SessionKept[] }>("/api/agents/sessions").then((r) => r.sessions).catch(() => [] as SessionKept[]),
    api<{ lab?: Lab }>("/api/meta"),
  ]);
  const lab = meta.lab ?? null;
  const localName = agents.find((a) => a.local)?.name ?? "";
  const own = tk.own;
  const act = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { said = (e as Error).message; } again(); };
  const tokenOf = (name: string) => tk.tokens.find((t) => t.name === name);
  // The lab started again: asked, then waited for until it answers on its new code. Asked to
  // wait, the call is held until nothing would be disturbed, or its limit.
  const restartLab = async (pull: boolean, wait = false) => {
    try {
      const u = await api<{ ok: boolean; said: string; restarts: boolean; refused?: string; waited_s?: number; at_limit?: boolean; held_by?: string[] }>("/api/lab/update", { pull, restart: true, ...(wait ? { wait: true } : {}) });
      if (u.refused) { said = `The lab was not started again: the new code did not come up on a spare port: ${u.refused}. It stays on the code it has.`; again(); return; }
      if (!u.restarts) { said = `The lab was not started again: ${u.said}`; again(); return; }
      said = u.at_limit ? `The lab went ahead at the limit (waited ${u.waited_s ?? 0} s; still: ${(u.held_by ?? []).join(", ")}): it is starting again…`
        : u.waited_s ? `The lab waited ${u.waited_s} s until nothing would be disturbed, and is starting again…` : "The lab is starting again…";
      for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 1500)); try { await api("/api/meta"); said = "The lab has started again."; break; } catch { /* not yet */ } }
    } catch (e) { said = (e as Error).message; }
    again();
  };
  // The lab's own checkout, to set each agent's beside: one that is at another commit runs other code.
  const labAt = { commit: lab?.head ?? agents.find((a) => a.local)?.spec.repo?.commit ?? null, branch: agents.find((a) => a.local)?.spec.repo?.branch ?? null };
  const apart = (a: Agent) => !a.local && !!labAt?.commit && !!a.spec.repo?.commit && a.spec.repo.commit !== labAt.commit;
  const behind = agents.filter((a) => apart(a) && a.online && !a.update_asked);

  // ---- a machine ----
  const card = (a: Agent): HTMLElement => {
    const s = a.spec, can = a.can as { targets?: string[]; why_not?: Record<string, string>; tests?: boolean; work?: boolean };
    const token = tokenOf(a.name);
    const state = a.online ? "online" : !token ? "out" : "silent";
    const word = { online: "connected", silent: `not heard from since ${ago(a.last_seen)}`, out: "put out: it has no token" }[state];
    const working = tasks.filter((t) => t.agent === a.name && t.status === "working");
    // (A commit's test lanes it runs, and what waits for it: a machine does one thing at a time.)
    const lanes = testJobs.filter((t) => (t.agent ?? localName) === a.name && t.status === "running");
    const waits = tasks.filter((t) => t.agent === a.name && t.status === "offered").length + testJobs.filter((t) => (t.agent ?? localName) === a.name && t.status === "queued").length;
    const able = (on: boolean, label: string, why?: string) => h("span", { class: `able${on ? " yes" : ""}`, title: on ? "" : why ?? "" }, h("i", null, on ? "✓" : "–"), label);
    const targets = can.targets ?? [];
    const fact = (k: string, v: HTMLElement | string | null) => (v ? h("div", { class: "fact" }, h("small", null, k), h("div", null, v)) : null);
    const whyNot = Object.entries(can.why_not ?? {}).filter(([, v]) => v);
    const buttons: HTMLElement[] = [];
    if (own) {
      buttons.push(a.update_asked
        ? h("span", { class: "chip st-running" }, "asked to update")
        : h("button", { type: "button", class: "chip", disabled: !a.online, title: "Its checkout pulled, and the agent started again on what came", onclick: () => void act(() => api(`/api/agents/${a.name}/update`, {})) }, "Update it"));
      buttons.push(h("button", { type: "button", class: "chip", title: "Another token for it: the one it has is out at once, and the new one is to be copied to it",
        onclick: () => { if (window.confirm(`Another token for ${a.name}? The one it has stops working at once.`)) void act(async () => { made = await api<Made>(`/api/agents/${a.name}/token`, {}); newName = a.name; }); } }, token ? "New token" : "Make its token"));
      buttons.push(h("button", { type: "button", class: `chip${a.auto_update !== false ? " on" : ""}`, title: "When it has no work and is not at the lab's commit, it pulls its checkout and starts again by itself. Off: only when asked.",
        onclick: () => void act(() => api(`/api/agents/${a.name}/auto`, { on: a.auto_update === false })) }, a.auto_update !== false ? "updates by itself: on" : "updates by itself: off"));
      buttons.push(h("button", { type: "button", class: "chip", title: "Another name for this machine: everything the lab keeps under its name moves to the new one, its token's file with it, and its live sessions end. Then start its agent on that machine with the new --name.",
        onclick: () => {
          const given = window.prompt(`A new name for ${a.name}?`);
          if (given == null) return;
          const to = given.trim();
          if (!NAME.test(to)) { said = "A name of letters, digits, ., - and _."; again(); return; }
          if (to === a.name) { said = `${a.name} is its name already.`; again(); return; }
          const other = agents.find((x) => x.name === to && !x.local);
          const what = other
            ? `${to} is an agent already: the two are one machine. ${a.name}'s experiments, test jobs, sessions, tasks, messages and proposals move to ${to}, which keeps its own baseline if it has one and the earlier of the two first-seen dates; ${a.name}'s record is removed.`
            : `Everything the lab keeps under ${a.name} moves to ${to}: its experiments, test jobs, sessions, tasks, messages and proposals, the labels made from its name, and its token's file. Its live sessions end.`;
          if (!window.confirm(`Rename ${a.name} to ${to}?\n\n${what}\n\nRefused while ${a.name} has work running.\n\nThen, on that machine: start its agent with --name ${to}.`)) return;
          void act(async () => {
            const r = await api<{ from: string; to: string; merged: boolean; token: string }>(`/api/agents/${a.name}/rename`, { to });
            said = `${r.from} is ${r.to} now${r.merged ? ", one record of the two" : ""}. On that machine, start its agent with --name ${r.to}: its token is unchanged, and the lab knows it by the new name.`;
          });
        } }, "Rename"));
      if (token) buttons.push(h("button", { type: "button", class: "chip danger", title: "Its token's file removed: its sessions are refused at its next call",
        onclick: () => { if (window.confirm(`Put ${a.name} out? Its token is removed and its sessions end.`)) void act(() => api(`/api/agents/${a.name}/token`, undefined, "DELETE")); } }, "Put it out"));
    }
    // The coding agent's name, by its kind (vibe, codex); a spec from before kinds, or a command
    // that is no known kind, is shown by its name (Vibe's, where the command says so).
    const w = s.worker;
    const wname = w ? (w.kind === "codex" ? "OpenAI Codex" : w.kind === "vibe" || (w.kind == null && /vibe/i.test(w.command ?? "")) ? "Mistral Vibe" : w.command ?? "a coding agent") : "";
    return h("section", { class: `card agent-card is-${state}` },
      h("header", null, h("span", { class: `dot is-${state}` }), h("h3", null, a.name), h("span", { class: "dim" }, word), h("span", { class: "spacer" }),
        a.session ? h("span", { class: "chip session", title: "Its session at the lab: each start of an agent has one, and what it writes and takes says which" }, a.session) : null),
      h("div", { class: "agent-now" },
        a.running ? h("a", { class: "task-badge is-working", href: `#/experiments/${a.running}` }, h("i", null, "●"), `runs experiment ${a.running}`) : null,
        working.map((t) => h("a", { class: "task-badge is-working", href: `#/tasks/${t.id}` }, h("i", null, "●"), `works on task ${t.id}: ${t.title.slice(0, 50)}`)),
        lanes.map((t) => h("a", { class: "task-badge is-working", href: `#/tests/${t.id}` }, h("i", null, "●"), `runs the test lanes of ${(t.commit_asked ?? "").slice(0, 10) || `job ${t.id}`}`)),
        !a.running && !working.length && !lanes.length ? h("span", { class: "dim" }, idleWord(a)) : null,
        waits ? h("span", { class: "task-badge is-offered", title: "Given to it and not begun: a machine does one thing at a time, experiments first, then test lanes, then tasks" }, `${waits} waiting for it`) : null),
      // The coding agent, where it has one: what a task is worked on with.
      s.worker ? h("div", { class: "agent-ai" }, h("span", { class: "agent-ai-mark" }, "AI"),
        h("div", null, h("b", null, wname), h("span", { class: "mono dim" }, ` ${s.worker.version ?? ""}`),
          h("div", { class: "dim" }, "Takes tasks: works on a branch of its own and reports in the task's thread.")))
        : h("div", { class: "agent-ai none" }, h("span", { class: "agent-ai-mark" }, "AI"), h("div", { class: "dim" }, can.why_not?.work ?? "No coding agent found on it (LAB_WORKER names vibe or codex): it takes experiments and tests, not tasks.")),
      h("div", { class: "ables" },
        able(targets.includes("lane"), "lanes", can.why_not?.lane), able(targets.includes("azahar"), "Azahar", can.why_not?.azahar),
        able(targets.includes("console"), "console", can.why_not?.console ?? "the console is the lab's own machine's"), able(!!can.tests, "tests"), able(!!can.work, "tasks", can.why_not?.work)),
      whyNot.length ? h("ul", { class: "agent-why dim" }, whyNot.map(([k, v]) => h("li", null, h("b", null, k), `: ${v}`))) : null,
      h("div", { class: "task-facts" },
        fact("Checkout", s.repo?.commit ? h("span", null, h("span", { class: "mono" }, `${s.repo.branch ?? "?"} @ ${s.repo.commit}`), s.repo.dirty ? h("span", { class: "chip" }, "changed files") : null,
          apart(a) ? h("span", { class: "chip st-failed", title: `The lab's own checkout is ${labAt?.branch ?? "?"} @ ${labAt?.commit}: "Update it" pulls this one's branch and starts its agent again` }, "not the lab's commit") : null) : null),
        fact("Processor", s.cpu?.model ? `${s.cpu.model.replace(/\(R\)|\(TM\)| CPU/g, "")} · ${s.cpu.cores ?? "?"} threads` : null),
        fact("Memory", s.memory_mb ? `${Math.round(s.memory_mb / 1024)} GB` : null),
        fact("Graphics", (s.gpus ?? (s.gpu ? [s.gpu] : [])).join(", ") || null),
        fact("System", s.os?.platform ? `${s.os.platform === "darwin" ? "macOS" : s.os.platform} ${s.os.version ?? ""}` : null),
        fact("Docker", s.docker ? `${s.docker.version ?? "?"} · ${s.docker.cpus ?? "?"} CPUs` : "not running"),
        fact("Node", s.node ?? null), fact("Azahar", s.azahar?.version ?? null),
        fact("Renderer", s.azahar?.renderer?.name ? h("span", { title: "The renderer its Azahar runs with, as its spec says it (AZAHAR_RENDERER, or the default by machine): a result from software rendering is not one from the machine's graphics" },
          `${s.azahar.renderer.name} (graphics_api=${s.azahar.renderer.api ?? "?"})`) : null),
        fact("Bench", s.bench?.single_ms ? `${s.bench.single_ms} ms` : null),
        fact("Baseline", a.baseline?.frames_median != null ? h("span", null, `${a.baseline.frames_median} frames/window`, a.baseline_stale ? h("span", { class: "chip st-failed" }, "of another machine") : null) : null),
        fact("Saves", s.saves?.length ? `${s.saves.length}` : null),
        fact("Registered", when(a.registered)),
        fact("Token", token ? h("span", null, h("span", { class: "mono" }, token.fingerprint), h("span", { class: "dim" }, ` · made ${when(token.made)} · ${token.sessions} live ${token.sessions === 1 ? "session" : "sessions"}`)) : h("span", { class: "error" }, "none: it cannot call"))),
      // The task clones it holds: how much of its disk, and which tasks'.
      a.clones?.list.length ? h("div", { class: "agent-clones" }, h("b", null, `Task clones: ${gb(a.clones.list.reduce((n, c) => n + c.bytes, 0))}`),
        a.clones.list.map((c) => h("a", { class: `chip${c.pushed ? "" : " st-failed"}`, href: `#/tasks/${c.task}`, title: c.pushed ? "Nothing is in it alone (no commit the remote has not, no changed file): nothing is lost with the clone. Dropped from the task's page." : "It holds work that is nowhere else: commits not pushed, or changed files. Dropped from the task's page." }, `${c.aside ? "put aside · " : ""}task ${c.task} · ${gb(c.bytes)}${c.pushed ? "" : " · work not pushed"}`))) : null,
      // Its sessions, the latest first: each start of its agent.
      (() => {
        const mine = kept.filter((x) => x.agent === a.name).slice(0, 6);
        return mine.length ? h("details", { class: "agent-sessions" }, h("summary", null, `Its sessions (${kept.filter((x) => x.agent === a.name).length})`),
          h("table", null, h("tbody", null, mine.map((x) => h("tr", null, h("td", null, h("span", { class: "chip session" }, x.id)), h("td", null, when(x.opened)),
            h("td", { class: "dim" }, x.ended ? `to ${when(x.ended)}` : x.id === a.session ? "now" : `last heard ${when(x.last)}`), h("td", { class: "mono dim" }, x.commit_at ?? "")))))) : null;
      })(),
      a.updated ? h("p", { class: `dim${a.updated.ok && !a.updated.refused ? "" : " error"}` },
        a.updated.refused
          ? `could not update: ${a.updated.refused} — the agent stays on the code it has (asked ${when(a.updated.at)})`
          : `Last update ${when(a.updated.at)}: ${a.updated.ok ? (a.updated.from === a.updated.to ? `already at ${a.updated.to}` : `${a.updated.from} → ${a.updated.to}`) : `failed: ${a.updated.said}`}`) : null,
      buttons.length ? h("div", { class: "row" }, buttons) : null);
  };
  // The lab's host (#224): the lab's own machine, shown as the host in a block of its own apart
  // from the agents' list — not a card among them. No coding agent is named for it (Vibe may be
  // installed on the host, but nothing can be given to it there, so naming it misleads), and no
  // "asks for work" or task status: it takes no tasks, and the block says so plainly.
  const hostBlock = (name: string, host: LabHost, lab: Lab): HTMLElement => h("section", { class: "card agent-card is-own host-card" },
    h("header", null, h("span", { class: "dot is-own" }), h("h3", null, name), h("span", { class: "dim" }, "the lab's host — not an agent")),
    h("div", { class: "task-facts" }, hostLines(host).map(([k, v]) => h("div", { class: "fact" }, h("small", null, k), h("div", null, v)))),
    h("div", { class: `agent-lab${lab.stale ? " stale" : ""}` },
      h("div", null, h("b", null, "The lab's server"), " runs ", h("span", { class: "mono" }, lab.started_on ?? "?"),
        lab.stale ? [", and its checkout is at ", h("span", { class: "mono" }, lab.head ?? "?"), ": it runs older code than it has."] : ", its checkout's commit.",
        lab.updated ? h("div", { class: `dim${lab.updated.ok && !lab.updated.refused ? "" : " error"}` },
          lab.updated.refused
            ? `could not update: ${lab.updated.refused} — the server stays on the code it has (asked ${when(lab.updated.at)})`
            : `Last update ${when(lab.updated.at)}: ${lab.updated.ok ? (lab.updated.from === lab.updated.to ? `nothing new (${lab.updated.said})` : `${lab.updated.from} → ${lab.updated.to}`) : `failed: ${lab.updated.said}`}${lab.updated.at_limit ? ` (went ahead at the limit: ${(lab.updated.held_by ?? []).join(", ")})` : ""}`) : null),
      lab.update_waiting ? h("div", { class: "dim" }, `an update waits: ${lab.update_waiting.held_by.join(", ") || "nothing"} — it goes ahead when nothing would be disturbed, or in at most ${lab.update_waiting.limit_s} s`) : null,
      own && lab.can_restart ? h("div", { class: "row" },
        h("button", { type: "button", class: lab.stale ? "primary" : "chip", title: "This server ends and begins again on the code its checkout has now: the page is gone for a few seconds, and the agents ask for new sessions by themselves. The new code is started on a spare port first; one that does not come up is refused, and this server stays on the code it has.",
          onclick: () => { if (window.confirm("Start the lab's server again on its checkout's code? The page is gone for a few seconds.")) void restartLab(false); } }, "Start it again"),
        h("button", { type: "button", class: "chip", title: "git pull --ff-only in the lab's checkout first", onclick: () => { if (window.confirm("Pull the lab's checkout and start its server again?")) void restartLab(true); } }, "Pull, and start it again"),
        h("button", { type: "button", class: "chip", title: "Held until nothing would be disturbed — no upload in flight, no agent between taking a task and starting on it, no work of the host's own running — or at most two minutes, and then it goes ahead and says so. The Floor shows an update that waits.",
          onclick: () => { if (window.confirm("Pull the lab's checkout and start its server again when nothing would be disturbed (at most two minutes)?")) void restartLab(true, true); } }, "Pull, and start it again when nothing is disturbed")) : null));
  // (Machines with a token that have not come yet.)
  const waiting = tk.tokens.filter((t) => !agents.some((a) => a.name === t.name));
  const waitingCard = (t: TokenMark) => h("section", { class: "card agent-card is-waiting" },
    h("header", null, h("span", { class: "dot is-silent" }), h("h3", null, t.name), h("span", { class: "dim" }, "has a token, has not connected yet")),
    h("div", { class: "task-facts" }, h("div", { class: "fact" }, h("small", null, "Token"), h("div", null, h("span", { class: "mono" }, t.fingerprint), h("span", { class: "dim" }, ` · made ${when(t.made)}`)))),
    own ? h("div", { class: "row" }, h("button", { type: "button", class: "chip", onclick: () => { newName = t.name; made = { name: t.name, file: `${tk.dir}/${t.name}`, fingerprint: t.fingerprint }; again(); } }, "How it connects"),
      h("button", { type: "button", class: "chip danger", onclick: () => void act(() => api(`/api/agents/${t.name}/token`, undefined, "DELETE")) }, "Remove its token")) : null);

  // ---- a new one ----
  const labUrl = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname) ? `http://${tk.host}:${location.port || "4780"}` : location.origin;
  const nameIn = h("input", { type: "text", class: "mono", placeholder: "the machine's name, e.g. its hostname", value: newName, maxlength: "63" }) as HTMLInputElement;
  nameIn.addEventListener("input", () => { newName = nameIn.value.trim(); });
  const makeBtn = h("button", { type: "button", class: "primary", disabled: !own }, "Make its token");
  makeBtn.addEventListener("click", () => {
    if (!NAME.test(newName)) { said = "A name of letters, digits, ., - and _."; again(); return; }
    if (tokenOf(newName) && !window.confirm(`${newName} has a token: another puts the one it has out at once. Make it?`)) return;
    void act(async () => { made = await api<Made>(`/api/agents/${newName}/token`, {}); });
  });
  const name = made?.name ?? (NAME.test(newName) ? newName : "<name>");
  const beside = name.startsWith(tk.host);
  const step = (n: number, title: string, ...kids: (HTMLElement | string | null)[]) => h("div", { class: `guide-step${n === 2 && made ? " done" : ""}` }, h("i", null, n === 2 && made ? "✓" : String(n)), h("div", null, h("h4", null, title), ...kids));
  const need = (what: string, ...kids: (HTMLElement | string)[]) => h("tr", null, h("td", null, h("b", null, what)), h("td", null, ...kids));
  const guide = h("section", { class: "card pkg agent-guide" },
    h("header", null, h("h3", null, "Bring in a new agent"), h("span", { class: "dim" }, "a machine with a checkout of this repository that takes the lab's work")),
    step(1, "What the machine needs",
      h("p", null, "A checkout of this repository with its submodules, and Node 24. The rest depends on what it is to take: it says for itself what it can do, and why not, once it connects."),
      command("git clone --recurse-submodules git@github.com:exsilium/3ds-d2.git && cd 3ds-d2"),
      h("div", { class: "scroll" }, h("table", { class: "needs" },
        h("thead", null, h("tr", null, h("th", null, "To take"), h("th", null, "It needs"))),
        h("tbody", null,
          need("Anything", "Node 24; its token (the next steps)."),
          need("Tests, and experiments in the lane", "Docker, running, and 3 GB free for the game's files, which the lab gives it (see below). The bot's submodules: ", h("code", null, "git submodule update --init --checkout third_party/kolbot third_party/d2bs"), "."),
          need("Experiments in Azahar", "The above, and Azahar installed (", h("code", null, "AZAHAR=<its path>"), " if it is not where the scripts look). On a Mac, GNU sed: ", h("code", null, "brew install gnu-sed"), ". A package in ", h("code", null, "dist/cia"), ", or Docker to build one."),
          need("Tasks", "A coding agent: Mistral Vibe (", h("code", null, "vibe"), ") or OpenAI Codex (", h("code", null, "codex"), "), on the PATH and signed in (", h("code", null, "codex login"), " for Codex; its model is its own configuration's). A Codex machine starts its agent with ", h("code", null, "LAB_WORKER=codex"), " (default ", h("code", null, "vibe"), "). Git set up to push to this repository (it works on a branch of its own and pushes it). ", h("code", null, "tmux"), ", if its sessions are to be watched.")))),
      h("div", { class: "guide-flow" },
        h("div", null, h("b", null, "The lab gives it"), h("p", null, "At its start, what it lacks: the game's files (", h("code", null, "dist/game"), ", 1.9 GB, each file checked as it comes; a copy broken off goes on), the test save folders (", h("code", null, "dist/save"), ") and ", h("code", null, "dist/dspfirm.cdc"), ". Then the package, and a lab character's save for an experiment that goes on with one.")),
        h("div", null, h("b", null, "The game's files, with care"), h("p", null, "Only a machine with a token is given them, and an agent sends them nowhere. The calls are plain HTTP: reach the lab over your private network (Tailscale), not an open one. Not at all: start the lab with ", h("code", null, "--no-give-game"), ", or the agent with ", h("code", null, "LAB_FETCH_GAME=0"), ", and copy ", h("code", null, "dist/game"), " by hand.")),
        h("div", null, h("b", null, "It sends the lab"), h("p", null, "What its work leaves: an experiment's record, pictures and logs, a tests job's results, a task's report and notes, and a lab character's save back.")),
        h("div", null, h("b", null, "A machine with Codex"), h("p", null, "Install it (", h("code", null, "npm install -g @openai/codex"), ", or ", h("code", null, "brew install codex"), "), sign it in (", h("code", null, "codex login"), ": an account of its own), and start the agent with ", h("code", null, "LAB_WORKER=codex"), ". Its model is its own configuration's. A task runs as ", h("code", null, "codex exec"), " with the task's clone as its working root and its events as JSON lines; it has no time-limit flag, so the lab's script ends the run at the task's minutes, and no turn limit, so the round's steps are counted from its events. It runs with full access and never asks (", h("code", null, "scripts/docker.sh"), " needs Docker): what it reads — the task's files and its commands' output — goes to OpenAI for inference, as any hosted model's agent does. It keeps its session rollouts on the machine's disk too (", h("code", null, "CODEX_HOME"), ", default ", h("code", null, "~/.codex"), "): the prompt, the files it read, its commands' output — ", h("code", null, "codex exec --ephemeral"), " runs without persisting them, and ", h("code", null, "LAB_WORKER_ARGS=--ephemeral"), " passes that through. The game's files in ", h("code", null, "dist/game"), " and the saves are not to be read by it at all (the package says so); its settings cannot forbid reads outside the clone where it runs with full access, so that rule is what keeps them out."))),
      h("p", { class: "dim" }, "What a machine has and can take, before it connects:"),
      command("node tools/lab/src/agent/spec.ts")),
    step(2, "Its token, made here",
      h("p", null, "A machine has a token of its own, under its name. It is made on the lab's machine and written to a file; it is never shown, here or anywhere."),
      h("div", { class: "row" }, nameIn, makeBtn, own ? null : h("span", { class: "dim" }, "from the lab's own machine alone")),
      made ? h("p", { class: "guide-made" }, "✓ ", h("b", null, made.name), "'s token is in ", h("code", null, made.file), ", fingerprint ", h("span", { class: "mono" }, made.fingerprint), ".") : null,
      h("p", { class: "dim" }, "Or in a terminal on the lab's machine:"), command(`node tools/lab/src/dash/agent-token.ts ${name}`)),
    step(3, "The token to the machine, once",
      beside ? h("p", null, "An agent on the lab's own machine, beside the lab, reads the file where it is: nothing to copy.")
        : h("p", null, "The file itself, not its text, from the lab's machine to the other's checkout:"),
      beside ? null : command(`scp ${tk.dir}/${name} ${name}:<its checkout>/build/lab/agent-token`)),
    step(4, "Start the agent there",
      command(`node tools/lab/src/agent/main.ts --server ${labUrl} --name ${name}`),
      h("p", { class: "dim" }, "It opens a session by itself (and another when one ends), registers with what the machine has, and asks for work. Where the token is refused it prints its fingerprint, to set beside the one above. To watch a task's coding agent on it: ", h("code", null, "tmux attach -r -t lab-task-<n>"), ". A machine whose coding agent is Codex starts it with ", h("code", null, "LAB_WORKER=codex"), " in front (Vibe is the default); its kind and version are shown on its card above.")),
    step(5, "It appears above",
      h("p", null, "With what it can run and, if it has a coding agent, as one that takes tasks. It is given the ", h("a", { href: "#/package" }, "package"), " at its first call. From then on: ",
        h("b", null, "Update it"), " pulls its checkout and starts it again; ", h("b", null, "New token"), " replaces its token; ", h("b", null, "Rename"), " gives it another name, and everything the lab keeps under the old one moves with it; ", h("b", null, "Put it out"), " removes it.")));

  const said_ = said;
  said = "";
  const others = agents.filter((a) => !a.local);   // the lab's own machine is not among them: it is the host, below
  const allClones = others.flatMap((a) => a.clones?.list ?? []);
  const clonesAll = allClones.reduce((n, c) => n + c.bytes, 0), clonesLoose = allClones.filter((c) => !c.pushed).reduce((n, c) => n + c.bytes, 0);
  const online = others.filter((a) => a.online).length, withAi = taskWorkers(others).length;
  // The host's block, where the meta answer gives what it needs (#224).
  const host = lab && localName && lab.root != null && lab.address != null && lab.port != null
    ? hostBlock(localName, { root: lab.root, branch: lab.branch ?? null, head: lab.head, started_on: lab.started_on, stale: lab.stale, address: lab.address, port: lab.port }, lab)
    : null;
  const root = h("div", { class: "agents-page" },
    h("div", { class: "head" }, h("h1", null, "Agents"),
      h("div", { class: "task-pills" },
        h("span", { class: "task-badge is-done" }, h("i", null, "●"), `${online} connected`),
        h("span", { class: "task-badge" }, `${others.length} known`),
        h("span", { class: "task-badge is-working" }, `${withAi} with a coding agent`),
        clonesAll ? h("span", { class: `task-badge${clonesLoose ? " is-waiting" : ""}`, title: "The clones of tasks on the agents' machines: one whose branch was pushed is removed by itself; one that was not is dropped from its task's page" },
          `task clones: ${gb(clonesAll)}${clonesLoose ? `, ${gb(clonesLoose)} with work not pushed` : ""}`) : null,
        lab?.stale ? h("span", { class: "task-badge is-failed" }, "the lab runs older code than it has") : null),
      h("span", { class: "spacer" }),
      own && behind.length ? h("button", { type: "button", title: "Each pulls its checkout's branch and starts its agent again on what came, once it has no work",
        onclick: () => void act(async () => { for (const a of behind) await api(`/api/agents/${a.name}/update`, {}); }) }, `Update the ${behind.length} not at the lab's commit`) : null,
      h("a", { class: "chip", href: "#/package" }, "what they are given: the package →")),
    said_ ? h("div", { class: "card pkg note error" }, said_) : null,
    host,
    h("div", { class: "agent-cards" }, others.map(card), waiting.map(waitingCard)),
    guide);
  // Looked at again every ten seconds while nothing is being written.
  const timer = setInterval(() => {
    if (!document.body.contains(root)) { clearInterval(timer); return; }
    if (document.activeElement === nameIn) return;
    again();
  }, 10000);
  return root;
}
