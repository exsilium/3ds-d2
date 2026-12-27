// The tasks (#224): work given to an agent on another machine. A task is a goal, its scope, what
// done means and a branch of its own, for one agent, whose coding agent works on it there and
// leaves a report or a question. Given, cancelled and offered again from the lab's own machine.
import { api, h, mss, when } from "../lib.ts";
import type { Agent } from "../lib.ts";
import { authorChip, messagesOf, postBox } from "./board.ts";
import type { Message } from "./board.ts";

interface Task {
  id: number; created: number; title: string; goal: string; scope: string; done_when: string; branch: string; base: string;
  issue: number | null; agent: string; turns: number; status: string; round: number; started: number | null; ended: number | null;
  exit_status: number | null; error: string | null; thread: string; result: { branch?: string; commit?: string; pushed?: boolean; commits?: number } | null;
}
interface Detail { task: Task; messages: Message[]; log: string[]; report: string | null; question: string | null }
interface Meta { control: boolean; own?: boolean }

const form = { agent: "", title: "", branch: "task/", base: "development", issue: "", turns: "60", goal: "", scope: "", done_when: "" };
let said = "";

const CHIP: Record<string, string> = { offered: "st-queued", working: "st-running", waiting: "st-queued", done: "st-done", failed: "st-failed", cancelled: "" };
const WORD: Record<string, string> = { waiting: "waiting for a decision" };
function statusOf(t: Task): HTMLElement {
  return h("span", { class: `chip st ${CHIP[t.status] ?? ""}`, title: t.error ?? "" }, WORD[t.status] ?? t.status);
}

export async function tasksPage(arg: string): Promise<HTMLElement> {
  const again = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const meta0 = await api<Meta>("/api/meta");
  // (Written from the lab's own machine alone: "control" is the experiments', which a lab can open further.)
  const meta = { control: meta0.own ?? meta0.control };
  const tasks = await api<Task[]>("/api/tasks");
  const agents = await api<Agent[]>("/api/agents");
  const workers = agents.filter((a) => !a.local && (a.can as { work?: boolean }).work);
  const openId = /^\d+$/.test(arg) ? Number(arg) : 0;
  let open: Detail | null = null;
  if (openId) { try { open = await api<Detail>(`/api/tasks/${openId}?tail=120`); } catch { /* no such task: the list alone */ } }
  const act = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { said = (e as Error).message; } again(); };

  // ---- a task given ----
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
  const give = h("button", { type: "button", class: "primary", disabled: !meta.control || !workers.length }, "Give the task");
  give.addEventListener("click", () => act(async () => {
    const made = await api<Task>("/api/tasks", { agent: form.agent, title: form.title, goal: form.goal, scope: form.scope, done_when: form.done_when, branch: form.branch, base: form.base, issue: form.issue || null, turns: form.turns || null, as: "owner" });
    Object.assign(form, { title: "", branch: "task/", issue: "", goal: "", scope: "", done_when: "" });
    location.hash = `#/tasks/${made.id}`;
  }));
  const others = agents.filter((a) => !a.local && !(a.can as { work?: boolean }).work);
  const why = !meta.control ? "A task is given from the lab's own machine."
    : !workers.length ? "No machine of the lab's has a coding agent to work with. An agent says it has one once its checkout has tasks (pull, and start the agent again) and the coding agent is installed there." : "";
  const formCard = h("section", { class: "card pkg" },
    h("header", null, h("h3", null, "Give a task to an agent on another machine")),
    h("div", { class: "form" },
      h("div", null, h("label", null, "Machine"), agentSel),
      h("div", null, h("label", null, "Title"), field("title", { placeholder: "what it is, in a line", maxlength: "160" })),
      h("div", null, h("label", null, "Branch", h("small", null, " its own: feature/…, fix/…, docs/…, task/…")), field("branch", { class: "mono" })),
      h("div", null, h("label", null, "Cut from"), field("base", { class: "mono" })),
      h("div", null, h("label", null, "Issue", h("small", null, " its number, if it is for one")), field("issue", { inputmode: "numeric" })),
      h("div", null, h("label", null, "Turns", h("small", null, " the most its coding agent takes")), field("turns", { inputmode: "numeric" })),
      h("div", { class: "full" }, h("label", null, "The goal"), field("goal", { rows: "4", placeholder: "what is to be done, and why" }, true)),
      h("div", { class: "full" }, h("label", null, "The scope", h("small", null, " what it may touch, what it may not")), field("scope", { rows: "2" }, true)),
      h("div", { class: "full" }, h("label", null, "Done when", h("small", null, " what can be checked")), field("done_when", { rows: "2" }, true)),
      h("div", { class: "full" }, give, " ", h("span", { class: "dim" }, why)),
      others.length ? h("div", { class: "full dim" }, others.map((a) => `${a.name}: ${(a.can.why_not as Record<string, string> | undefined)?.work ?? "its checkout is from before tasks"}`).join("; ")) : null));

  // ---- the tasks ----
  const took = (t: Task) => (t.started ? mss((t.ended ?? Math.floor(Date.now() / 1000)) - t.started) : "–");
  const list = tasks.length
    ? h("section", { class: "card pkg" }, h("div", { class: "scroll" }, h("table", null,
      h("thead", null, h("tr", null, h("th", null, "Task"), h("th", null, ""), h("th", null, "Machine"), h("th", null, "Branch"), h("th", { class: "n" }, "Round"),
        h("th", { class: "n" }, "Given"), h("th", { class: "n" }, "Took", h("small", null, "m:ss")), h("th", null, "Came back"))),
      h("tbody", null, tasks.map((t) => h("tr", { class: t.id === openId ? "on" : "" },
        h("td", null, h("a", { class: "name", href: `#/tasks/${t.id}` }, `#${t.id} ${t.title}`), t.issue ? h("small", null, `for issue #${t.issue}`) : null),
        h("td", null, statusOf(t)),
        h("td", null, h("span", { class: "mono" }, t.agent)),
        h("td", { class: "mono" }, t.branch),
        h("td", { class: "n" }, t.round ? String(t.round) : "–"),
        h("td", { class: "n" }, when(t.created)),
        h("td", { class: "n" }, took(t)),
        h("td", { class: "mono" }, t.result?.commit ? [t.result.commit.slice(0, 9), h("small", null, `${t.result.commits ?? "?"} commits${t.result.pushed ? ", at the remote" : ", not pushed"}`)] : "–")))))))
    : h("div", { class: "card empty" }, "No task yet.");

  // ---- one of them open ----
  let openCard: HTMLElement | null = null;
  if (open) {
    const t = open.task;
    const part = (title: string, text: string) => (text ? [h("h4", null, title), h("div", { class: "msg-text" }, text)] : []);
    const buttons: HTMLElement[] = [];
    if (meta.control && ["offered", "working", "waiting"].includes(t.status))
      buttons.push(h("button", { type: "button", onclick: () => { if (window.confirm(`Cancel task ${t.id}?`)) void act(() => api(`/api/tasks/${t.id}/cancel`, {})); } }, "Cancel"));
    if (meta.control && ["waiting", "failed"].includes(t.status))
      buttons.push(h("button", { type: "button", class: "primary", title: "Its worker is started again and reads the thread: write the answer there first", onclick: () => void act(() => api(`/api/tasks/${t.id}/resume`, {})) }, t.status === "waiting" ? "Offer it again, with the answer" : "Offer it again"));
    openCard = h("section", { class: "card pkg" },
      h("header", null, h("h3", null, `#${t.id} ${t.title}`), statusOf(t), h("span", { class: "dim" }, `${t.agent} · ${t.branch} from ${t.base}${t.issue ? ` · issue #${t.issue}` : ""} · at most ${t.turns} turns`),
        h("span", { class: "spacer" }), buttons),
      t.error ? h("p", { class: "error" }, t.error) : null,
      t.status === "working" ? h("p", { class: "dim" }, `Its coding agent's session can be watched on ${t.agent} while it works: `, h("span", { class: "mono" }, `tmux attach -r -t lab-task-${t.id}`),
        " (-r: to look, without a hand on it).") : null,
      t.result?.commit ? h("p", null, "Came back: ", h("b", { class: "mono" }, t.result.branch ?? t.branch), " at ", h("span", { class: "mono" }, t.result.commit.slice(0, 12)),
        `, ${t.result.commits ?? "?"} commits past ${t.base}, ${t.result.pushed ? "at the remote" : "not pushed"}.`) : null,
      part("The goal", t.goal), part("The scope", t.scope), part("Done when", t.done_when),
      h("h4", null, "Its thread"),
      messagesOf(open.messages),
      postBox(t.thread, meta.control, again),
      open.log.length ? [h("h4", null, "What its worker said", h("small", null, " the last lines")), h("pre", { class: "package-old" }, open.log.join("\n"))] : null);
  }

  // A task that is not over is looked at again by itself, unless something is being written.
  if ((open && ["offered", "working"].includes(open.task.status)) || tasks.some((t) => t.status === "working")) {
    const was = location.hash;
    setTimeout(() => {
      const typing = document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLInputElement;
      if (location.hash === was && !typing) again();
    }, 5000);
  }

  const said_ = said;
  said = "";
  return h("div", null,
    h("div", { class: "head" }, h("h1", null, "Tasks"),
      h("span", { class: "sub" }, "work given to an agent on another machine: a goal, a branch of its own, what done means")),
    said_ ? h("div", { class: "card pkg note error" }, said_) : null,
    openCard, list, formCard,
    h("p", { class: "dim" }, "Who writes in a thread: ", authorChip("owner"), " from this page, ", authorChip("chief"), " the agent on the lab's machine, and a worker by its machine's name."));
}
