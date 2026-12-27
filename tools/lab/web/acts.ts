// What a message can become (#224), from the lab's own machine: a task, or a proposal, begun
// with its words and tied to its thread's issue.
import { h } from "./lib.ts";
import type { Message } from "./talk.ts";
import { prefillTask } from "./pages/tasks.ts";
import { prefillProposal } from "./pages/proposals.ts";

export function messageActs(issue: () => number | null): (m: Message) => HTMLElement[] {
  const line = (m: Message) => m.text.replace(/[#*`>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  const from = (m: Message) => `\n\n(From ${m.author}'s message in ${m.thread}.)`;
  return (m) => [
    h("button", { type: "button", class: "chip", title: "A task begun with this message's words", onclick: () => {
      prefillTask({ title: line(m), goal: m.text.slice(0, 6000) + from(m), issue: issue() ? String(issue()) : "" });
      location.hash = "#/tasks";
    } }, "→ a task"),
    h("button", { type: "button", class: "chip", title: "A proposal begun with this message's words", onclick: () => {
      prefillProposal({ title: line(m), text: m.text.slice(0, 6000) + from(m), issue: issue() ? String(issue()) : "" });
      location.hash = "#/proposals";
    } }, "→ a proposal"),
  ];
}
