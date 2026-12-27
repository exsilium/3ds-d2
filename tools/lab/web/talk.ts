// A thread as a conversation (#224), for the Tasks page and the Board: who wrote (the owner, the
// chief, a worker by its machine's name), a message as a bubble with its Markdown read, and the
// agent's session that wrote it.
import { h, when } from "./lib.ts";
import { md } from "./md.ts";

export interface Message { id: number; thread: string; author: string; text: string; created: number; session?: string | null }

export function who(author: string): string { return author === "owner" ? "owner" : author === "chief" ? "chief" : "worker"; }
export function avatar(author: string): HTMLElement {
  return h("span", { class: `avatar by-${who(author)}`, title: author }, author === "owner" ? "O" : author === "chief" ? "C" : author.slice(0, 1).toUpperCase());
}
/** A text's first words, its Markdown marks left out. */
export const first = (text: string, n: number) => { const l = text.replace(/[#*`>|-]+/g, " ").replace(/\s+/g, " ").trim(); return l.length > n ? `${l.slice(0, n)}…` : l; };

// Messages read whole, by their number: kept while the page is drawn again.
const unfolded = new Set<number>();
/** A message. A long one is shown by its beginning, and whole when asked (`redraw` puts the whole one in its place). */
export function bubble(m: Message, acts?: (m: Message) => HTMLElement[]): HTMLElement {
  const box = h("div", { class: `say by-${who(m.author)}` });
  const draw = () => {
    const long = m.text.length > 1100 && !unfolded.has(m.id);
    box.replaceChildren(avatar(m.author), h("div", { class: "say-box" },
      h("div", { class: "say-head" }, h("b", null, m.author), h("span", { class: "dim" }, when(m.created)),
        m.session ? h("span", { class: "chip session", title: `Written by ${m.author}'s session ${m.session}: each start of an agent has a session of its own` }, m.session) : null),
      md(long ? `${m.text.slice(0, 900)}…` : m.text),
      long ? h("button", { type: "button", class: "chip", onclick: () => { unfolded.add(m.id); draw(); } }, `read all of it (${m.text.length.toLocaleString()} characters)`) : null,
      acts ? h("div", { class: "say-acts" }, acts(m)) : null));
  };
  draw();
  return box;
}
/** A box that holds a thread and takes what has come since: `show(messages)` adds the new ones under the others. */
export function talk(acts?: (m: Message) => HTMLElement[]): { el: HTMLElement; show: (messages: Message[]) => void } {
  const el = h("div", { class: "talk" });
  let shown = -1, thread = "";
  return {
    el,
    show(messages) {
      const same = thread === (messages[0]?.thread ?? "") && shown >= 0 && messages.length >= shown;
      if (same) for (const m of messages.slice(shown)) { const b = bubble(m, acts); b.classList.add("new"); el.append(b); }
      else el.replaceChildren(...(messages.length ? messages.map((m) => bubble(m, acts)) : [h("div", { class: "dim" }, "Nothing has been written here yet.")]));
      if (same && shown === 0 && messages.length) el.querySelector(".dim")?.remove();
      shown = messages.length;
      thread = messages[0]?.thread ?? "";
    },
  };
}
