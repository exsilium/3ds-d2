// The message board (#224): threads of what the owner, the chief and the workers have written,
// each tied to a task, an issue, a commit or an experiment, or to nothing ("general"). Written
// here from the lab's own machine, as the owner; kept, and read by anyone who reads the lab.
//
// The page: the threads at the left, the one written in last first, each with its last words;
// the open one at the right as a conversation. It is looked at again every few seconds and
// changed where it has changed: what is being read or written stays where it is.
import { api, h, when } from "../lib.ts";
import { avatar, first, talk } from "../talk.ts";
import type { Message } from "../talk.ts";

interface ThreadMark { thread: string; messages: number; last: number; last_author: string; last_text: string; title: string | null; status: string | null }
interface Meta { control: boolean; own?: boolean }

const THREAD = /^(general|task-[1-9]\d{0,8}|issue-[1-9]\d{0,6}|experiment-[1-9]\d{0,8}|commit-[0-9a-f]{7,40})$/;
// What is being written in a thread, kept while the page is drawn again.
const drafts = new Map<string, string>();
let filter = "";

const KIND: Record<string, { icon: string; word: string }> = {
  general: { icon: "◆", word: "General" }, task: { icon: "✎", word: "Task" }, issue: { icon: "#", word: "Issue" },
  experiment: { icon: "⚗", word: "Experiment" }, commit: { icon: "⎇", word: "Commit" },
};
const kindOf = (thread: string) => thread.split("-")[0];
/** A thread's name as it reads: what it is tied to, and which. */
function named(t: { thread: string; title?: string | null }): string {
  const [kind, ...rest] = t.thread.split("-");
  const id = rest.join("-");
  if (kind === "general") return "General";
  if (kind === "task") return t.title ? `Task ${id}: ${t.title}` : `Task ${id}`;
  if (kind === "commit") return `Commit ${id.slice(0, 10)}`;
  return `${KIND[kind]?.word ?? kind} ${kind === "issue" ? "#" : ""}${id}`;
}
/** The page of what a thread is tied to, where the lab has one. */
function tiedTo(thread: string): HTMLElement | null {
  const [kind, id] = thread.split("-");
  if (kind === "task") return h("a", { class: "chip", href: `#/tasks/${id}` }, `open task ${id} →`);
  if (kind === "experiment") return h("a", { class: "chip", href: `#/experiments/${id}` }, `open experiment ${id} →`);
  return null;
}

export async function boardPage(arg: string): Promise<HTMLElement> {
  const meta0 = await api<Meta>("/api/meta");
  // (Written from the lab's own machine alone: "control" is the experiments', which a lab can open further.)
  const own = meta0.own ?? meta0.control;
  let threads = (await api<{ threads: ThreadMark[] }>("/api/board")).threads;
  const open = THREAD.test(arg) ? arg : "";
  let messages: Message[] = open ? (await api<{ messages: Message[] }>(`/api/board?thread=${encodeURIComponent(open)}`)).messages : [];

  // ---- the threads ----
  const list = h("div", { class: "board-list" });
  const kinds = ["", "general", "task", "issue", "experiment", "commit"];
  const tabs = h("div", { class: "board-tabs" });
  const drawList = () => {
    tabs.replaceChildren(...kinds.filter((k) => !k || threads.some((t) => kindOf(t.thread) === k)).map((k) =>
      h("button", { type: "button", class: `chip${filter === k ? " on" : ""}`, onclick: () => { filter = k; drawList(); } },
        k ? `${KIND[k].icon} ${KIND[k].word} ${threads.filter((t) => kindOf(t.thread) === k).length}` : `All ${threads.length}`)));
    const shown = threads.filter((t) => !filter || kindOf(t.thread) === filter);
    list.replaceChildren(...(shown.length ? shown.map((t) => h("a", { class: `board-thread kind-${kindOf(t.thread)}${t.thread === open ? " on" : ""}${t.status ? ` is-${t.status}` : ""}`, href: `#/board/${t.thread}` },
      h("span", { class: "board-icon" }, KIND[kindOf(t.thread)]?.icon ?? "·"),
      h("div", { class: "board-thread-body" },
        h("div", { class: "board-thread-top" }, h("b", null, named(t)), h("span", { class: "spacer" }), h("span", { class: "dim" }, when(t.last))),
        h("div", { class: "task-last" }, avatar(t.last_author), h("span", null, first(t.last_text ?? "", 130))),
        h("div", { class: "board-thread-foot" }, h("span", { class: "chip" }, `${t.messages} ${t.messages === 1 ? "message" : "messages"}`),
          t.status ? h("span", { class: `task-badge is-${t.status}` }, t.status === "waiting" ? "waits for a decision" : t.status) : null))))
      : [h("div", { class: "dim" }, threads.length ? "No thread of that kind." : "No thread yet.")]));
  };
  drawList();

  // A thread begun: by what it is tied to.
  const kindSel = h("select", null, ["general", "issue", "commit", "experiment"].map((k) => h("option", { value: k }, KIND[k].word))) as HTMLSelectElement;
  const idIn = h("input", { type: "text", class: "mono", placeholder: "its number, or a commit's hash" }) as HTMLInputElement;
  const newErr = h("span", { class: "error" });
  const sync = () => { idIn.hidden = kindSel.value === "general"; };
  kindSel.addEventListener("change", sync);
  sync();
  const begin = () => {
    const name = kindSel.value === "general" ? "general" : `${kindSel.value}-${idIn.value.trim().replace(/^#/, "")}`;
    if (!THREAD.test(name)) { newErr.textContent = "An issue's or an experiment's number, or a commit's hash of seven characters or more."; return; }
    location.hash = `#/board/${name}`;
  };
  idIn.addEventListener("keydown", (e) => { if (e.key === "Enter") begin(); });
  const newBox = h("div", { class: "board-new" }, h("small", { class: "dim" }, "Open or begin a thread"),
    h("div", { class: "row" }, kindSel, idIn, h("button", { type: "button", onclick: begin }, "Open")), newErr);

  // ---- the open one ----
  const conv = talk();
  conv.show(messages);
  let pane: HTMLElement;
  if (open) {
    const mark = threads.find((t) => t.thread === open);
    const area = h("textarea", { rows: "3", placeholder: `to ${named({ thread: open, title: mark?.title })}, as the owner (⌘/Ctrl+Enter writes it)` }) as HTMLTextAreaElement;
    area.value = drafts.get(open) ?? "";
    area.addEventListener("input", () => drafts.set(open, area.value));
    const err = h("span", { class: "error" });
    const write = async () => {
      if (!area.value.trim()) return;
      try {
        await api("/api/board", { thread: open, text: area.value });
        drafts.delete(open);
        area.value = "";
        err.textContent = "";
        await look();
        conv.el.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      } catch (e) { err.textContent = (e as Error).message; }
    };
    area.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void write(); });
    pane = h("section", { class: `card pkg board-pane kind-${kindOf(open)}` },
      h("header", null, h("span", { class: "board-icon" }, KIND[kindOf(open)]?.icon ?? "·"), h("h3", null, named({ thread: open, title: mark?.title })),
        h("span", { class: "mono dim" }, open), h("span", { class: "spacer" }), tiedTo(open)),
      conv.el,
      own ? h("div", { class: "task-reply" }, area, h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: () => void write() }, "Write it"), err))
        : h("p", { class: "dim" }, "Read only here: a message is written from the lab's own machine."));
  } else {
    pane = h("section", { class: "card pkg board-pane empty" }, h("div", { class: "board-hello" }, h("div", { class: "board-icon big" }, "◆"),
      h("h3", null, "The lab's board"),
      h("p", { class: "dim" }, "What the owner, the chief and the workers have written, by thread: information for whoever reads it, not orders. A task's thread is its own; the others are tied to an issue, a commit or an experiment, or to nothing."),
      h("p", { class: "dim" }, threads.length ? "A thread at the left opens it." : "No thread yet: begin one at the left.")));
  }

  const root = h("div", { class: "board-page" },
    h("div", { class: "head" }, h("h1", null, "Board"), h("span", { class: "sub" }, "information for whoever reads it, not orders")),
    h("div", { class: "board-cols" }, h("aside", { class: "board-side" }, tabs, list, newBox), pane));

  // Looked at again every five seconds while the page is shown.
  async function look(): Promise<void> {
    const next = (await api<{ threads: ThreadMark[] }>("/api/board")).threads;
    const key = (l: ThreadMark[]) => JSON.stringify(l.map((t) => [t.thread, t.messages, t.status]));
    const changed = key(next) !== key(threads);
    threads = next;
    if (changed) drawList();
    if (open && (changed || !messages.length)) {
      messages = (await api<{ messages: Message[] }>(`/api/board?thread=${encodeURIComponent(open)}`)).messages;
      conv.show(messages);
    }
  }
  const timer = setInterval(() => {
    if (!document.body.contains(root)) { clearInterval(timer); return; }
    look().catch(() => { /* the lab was not reached: the next look */ });
  }, 5000);
  return root;
}
