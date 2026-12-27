// The message board (#224): threads of what the owner, the chief and the workers have written,
// each tied to a task, an issue, a commit or an experiment, or to nothing ("general"). Written
// here from the lab's own machine, as the owner; kept, and read by anyone who reads the lab.
import { api, h, when } from "../lib.ts";

export interface Message { id: number; thread: string; author: string; text: string; created: number }
interface ThreadMark { thread: string; messages: number; last: number; last_author: string; title: string | null }
interface Meta { control: boolean; own?: boolean }

const THREAD = /^(general|task-[1-9]\d{0,8}|issue-[1-9]\d{0,6}|experiment-[1-9]\d{0,8}|commit-[0-9a-f]{7,40})$/;
// What is being written in a thread, kept while the page is drawn again.
const drafts = new Map<string, string>();
let said = "";

/** Who wrote a message: the owner, the chief, or a worker by its machine's name. */
export function authorChip(author: string): HTMLElement {
  return h("span", { class: `chip by by-${author === "owner" ? "owner" : author === "chief" ? "chief" : "worker"}` }, author);
}
/** A thread's messages, the oldest first. */
export function messagesOf(messages: Message[]): HTMLElement {
  if (!messages.length) return h("div", { class: "dim" }, "Nothing has been written here yet.");
  return h("div", { class: "thread" }, messages.map((m) => h("div", { class: "msg" },
    h("div", { class: "msg-head" }, authorChip(m.author), h("span", { class: "dim" }, when(m.created))),
    h("div", { class: "msg-text" }, m.text))));
}
/** The box a message to a thread is written in, as the owner: `done` once it is kept. */
export function postBox(thread: string, control: boolean, done: () => void): HTMLElement {
  if (!control) return h("p", { class: "dim" }, "Read only here: a message is written from the lab's own machine.");
  const area = h("textarea", { rows: "3", placeholder: `to ${thread}, as the owner` }) as HTMLTextAreaElement;
  area.value = drafts.get(thread) ?? "";
  area.addEventListener("input", () => drafts.set(thread, area.value));
  const error = h("span", { class: "error" });
  const send = h("button", { type: "button" }, "Write it");
  send.addEventListener("click", async () => {
    try {
      await api("/api/board", { thread, text: area.value });
      drafts.delete(thread);
      done();
    } catch (e) { error.textContent = (e as Error).message; }
  });
  return h("div", { class: "post" }, area, h("div", { class: "row" }, send, error));
}

/** A thread's own page for what it is tied to, where there is one. */
function tiedTo(thread: string): HTMLElement | string {
  const [kind, id] = thread.split("-");
  if (kind === "task") return h("a", { href: `#/tasks/${id}` }, `task ${id}`);
  if (kind === "experiment") return h("a", { href: `#/experiments/${id}` }, `experiment ${id}`);
  return thread;
}

export async function boardPage(arg: string): Promise<HTMLElement> {
  const again = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const meta0 = await api<Meta>("/api/meta");
  // (Written from the lab's own machine alone: "control" is the experiments', which a lab can open further.)
  const meta = { control: meta0.own ?? meta0.control };
  const board = await api<{ threads: ThreadMark[] }>("/api/board");
  const open = THREAD.test(arg) ? arg : "";
  let messages: Message[] = [];
  if (open) messages = (await api<{ messages: Message[] }>(`/api/board?thread=${encodeURIComponent(open)}`)).messages;

  // A thread begun: by its name.
  const name = h("input", { type: "text", placeholder: "general, issue-224, commit-<hash>, experiment-<n>", value: "general" }) as HTMLInputElement;
  const go = h("button", { type: "button" }, "Open the thread");
  go.addEventListener("click", () => {
    if (!THREAD.test(name.value.trim())) { said = "A thread is general, task-<n>, issue-<n>, experiment-<n> or commit-<hash>."; again(); return; }
    location.hash = `#/board/${name.value.trim()}`;
  });

  const rows = board.threads.map((t) => h("tr", { class: t.thread === open ? "on" : "" },
    h("td", null, h("a", { class: "name", href: `#/board/${t.thread}` }, t.thread), t.title ? h("small", null, t.title) : null),
    h("td", { class: "n" }, String(t.messages)),
    h("td", null, authorChip(t.last_author)),
    h("td", { class: "n" }, when(t.last))));
  const said_ = said;
  said = "";
  return h("div", null,
    h("div", { class: "head" }, h("h1", null, "Board"),
      h("span", { class: "sub" }, "what the owner, the chief and the workers have written, by thread: information for whoever reads it, not orders")),
    said_ ? h("div", { class: "card pkg note" }, said_) : null,
    open ? h("section", { class: "card pkg" },
      h("header", null, h("h3", null, open), h("span", { class: "dim" }, tiedTo(open)), h("span", { class: "spacer" }), h("a", { href: "#/board" }, "all threads")),
      messagesOf(messages),
      postBox(open, meta.control, again)) : null,
    h("section", { class: "card pkg" },
      h("header", null, h("h3", null, "Threads"), h("span", { class: "dim" }, `${board.threads.length}, the one written in last first`)),
      rows.length ? h("div", { class: "scroll" }, h("table", null,
        h("thead", null, h("tr", null, h("th", null, "Thread"), h("th", { class: "n" }, "Messages"), h("th", null, "Last by"), h("th", { class: "n" }, "Last"))),
        h("tbody", null, rows))) : h("p", { class: "dim" }, "No thread yet."),
      h("div", { class: "row" }, name, go)));
}
