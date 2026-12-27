// Proposals (#224): what an agent, the chief or the owner thinks the lab or the port should have.
// An agent proposes and does not build; the chief accepts or declines, or passes one to the owner,
// whose word is the last. Each has a thread of its own on the board. Decided from the lab's own
// machine: this page is the owner's, the chief decides through the lab's API.
import { api, h, when } from "../lib.ts";
import { avatar } from "../talk.ts";
import { md } from "../md.ts";
import { prefillTask } from "./tasks.ts";

interface Proposal {
  id: number; created: number; author: string; session: string | null; about: string; title: string; text: string;
  task: number | null; issue: number | null; status: string; decided_by: string | null; decided: number | null; reason: string | null;
  thread: string; messages: number;
}
interface Meta { control: boolean; own?: boolean }

const form = { about: "lab", title: "", text: "", issue: "" };
let formOpen = false;
/** The form for a proposal, opened with some of it written (a message that is to become one). */
export function prefillProposal(f: Partial<typeof form>): void { Object.assign(form, f); formOpen = true; }
let said = "";
let about = "";   // "", "lab" or "3ds-d2": which are shown
const reasons = new Map<number, string>();

const WORD: Record<string, string> = { proposed: "with the chief", escalated: "waits for you", accepted: "accepted", declined: "declined" };
const BADGE: Record<string, string> = { proposed: "offered", escalated: "waiting", accepted: "done", declined: "failed" };
const ICON: Record<string, string> = { proposed: "◌", escalated: "?", accepted: "✓", declined: "✕" };

export async function proposalsPage(): Promise<HTMLElement> {
  const again = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const meta = await api<Meta>("/api/meta");
  const own = meta.own ?? meta.control;
  const all = await api<Proposal[]>("/api/proposals");
  const act = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { said = (e as Error).message; } again(); };
  const shown = all.filter((p) => !about || p.about === about);
  const count = (s: string) => shown.filter((p) => p.status === s).length;

  const card = (p: Proposal): HTMLElement => {
    const open = p.status === "proposed" || p.status === "escalated";
    const area = h("textarea", { rows: "2", placeholder: p.status === "escalated" ? "your reason (needed to decline)" : "a reason (needed to decline); deciding here is the owner's word, over the chief's" }) as HTMLTextAreaElement;
    area.value = reasons.get(p.id) ?? "";
    area.addEventListener("input", () => reasons.set(p.id, area.value));
    const decide = (decision: string) => act(async () => { await api(`/api/proposals/${p.id}/decide`, { decision, reason: area.value }); reasons.delete(p.id); });
    return h("section", { class: `card proposal is-${p.status}` },
      h("header", null, h("span", { class: `chip about-${p.about === "lab" ? "lab" : "port"}` }, p.about === "lab" ? "the lab" : "3ds-d2"), h("span", { class: "task-id" }, `#${p.id}`),
        h("span", { class: `task-badge is-${BADGE[p.status]}` }, h("i", null, ICON[p.status]), WORD[p.status] ?? p.status), h("span", { class: "spacer" }), h("span", { class: "dim" }, when(p.created))),
      h("h3", null, p.title),
      h("div", { class: "task-last" }, avatar(p.author), h("span", null, h("b", null, p.author), p.session ? h("span", { class: "chip session" }, p.session) : null,
        p.task ? [" · from ", h("a", { href: `#/tasks/${p.task}` }, `task ${p.task}`)] : null, p.issue ? [" · adds to ", h("span", { class: "chip issue" }, `#${p.issue}`)] : null)),
      md(p.text),
      p.decided_by ? h("div", { class: `proposal-word by-${p.decided_by}` }, avatar(p.decided_by),
        h("div", null, h("b", null, p.status === "escalated" ? "The chief passed it to you" : `${p.decided_by === "chief" ? "The chief" : "The owner"} ${p.status}`), h("span", { class: "dim" }, ` · ${when(p.decided ?? 0)}`), p.reason ? md(p.reason) : null)) : null,
      h("div", { class: "row" },
        h("a", { class: "chip", href: `#/board/${p.thread}` }, `its thread · ${p.messages} ${p.messages === 1 ? "message" : "messages"}`),
        p.status === "accepted" && own ? h("button", { type: "button", class: "chip", onclick: () => {
          prefillTask({ title: p.title, goal: `${p.text}\n\n(From proposal ${p.id}, by ${p.author}.)`, issue: p.issue ? String(p.issue) : "", branch: p.about === "lab" ? "feature/" : "feature/" });
          location.hash = "#/tasks";
        } }, "Make a task of it →") : null),
      open && own ? h("div", { class: `proposal-decide${p.status === "escalated" ? " yours" : ""}` }, area,
        h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: () => void decide("accept") }, "Accept"),
          h("button", { type: "button", onclick: () => void decide("decline") }, "Decline"))) : null);
  };

  const field = (key: keyof typeof form, attrs: Record<string, string>, area = false): HTMLElement => {
    const el = (area ? h("textarea", attrs) : h("input", { type: "text", ...attrs })) as HTMLInputElement | HTMLTextAreaElement;
    el.value = form[key];
    el.addEventListener("input", () => { form[key] = el.value; });
    return el;
  };
  const aboutSel = h("select", null, h("option", { value: "lab" }, "the lab"), h("option", { value: "3ds-d2" }, "3ds-d2")) as HTMLSelectElement;
  aboutSel.value = form.about;
  aboutSel.addEventListener("change", () => { form.about = aboutSel.value; });
  const formCard = h("section", { class: "card pkg" },
    h("header", null, h("h3", null, "A proposal of your own"), h("span", { class: "spacer" }), h("button", { type: "button", class: "chip", onclick: () => { formOpen = false; again(); } }, "close")),
    h("div", { class: "form" },
      h("div", null, h("label", null, "For"), aboutSel),
      h("div", { class: "wide" }, h("label", null, "What, in a line"), field("title", { maxlength: "160" })),
      h("div", null, h("label", null, "Issue", h("small", null, " it adds to, if one")), field("issue", { inputmode: "numeric" })),
      h("div", { class: "full" }, h("label", null, "What, why, and what it would cost"), field("text", { rows: "4" }, true)),
      h("div", { class: "full" }, h("button", { type: "button", class: "primary", onclick: () => void act(async () => {
        await api("/api/proposals", { about: form.about, title: form.title, text: form.text, issue: form.issue || null });
        Object.assign(form, { title: "", text: "", issue: "" }); formOpen = false;
      }) }, "Propose it"))));

  const group = (title: string, sub: string, list: Proposal[]) => (list.length ? [h("h4", { class: "talk-head" }, title, h("span", { class: "dim proposal-sub" }, sub)), h("div", { class: "proposal-cards" }, list.map(card))] : null);
  const said_ = said;
  said = "";
  const tab = (v: string, label: string) => h("button", { type: "button", class: `chip${about === v ? " on" : ""}`, onclick: () => { about = v; again(); } }, label);
  return h("div", { class: "proposals-page" },
    h("div", { class: "head" }, h("h1", null, "Proposals"),
      h("div", { class: "task-pills" },
        count("escalated") ? h("span", { class: "task-badge is-waiting" }, h("i", null, "?"), `${count("escalated")} ${count("escalated") === 1 ? "waits" : "wait"} for you`) : null,
        count("proposed") ? h("span", { class: "task-badge is-offered" }, h("i", null, "◌"), `${count("proposed")} with the chief`) : null,
        h("span", { class: "task-badge is-done" }, h("i", null, "✓"), `${count("accepted")} accepted`), h("span", { class: "task-badge" }, `${count("declined")} declined`)),
      h("div", { class: "board-tabs" }, tab("", `All ${all.length}`), tab("lab", `the lab ${all.filter((p) => p.about === "lab").length}`), tab("3ds-d2", `3ds-d2 ${all.filter((p) => p.about === "3ds-d2").length}`)),
      h("span", { class: "spacer" }), formOpen ? null : h("button", { type: "button", class: "primary", disabled: !own, onclick: () => { formOpen = true; again(); } }, "+ A proposal")),
    h("p", { class: "dim" }, "An agent that sees something the lab or the port should have proposes it, and does not build it. The chief accepts or declines, or passes it to you; your word is the last, here, on any that is not decided."),
    said_ ? h("div", { class: "card pkg note error" }, said_) : null,
    formOpen ? formCard : null,
    group("Wait for you", " the chief passed these on: yours to decide", shown.filter((p) => p.status === "escalated")),
    group("With the chief", " not looked at yet", shown.filter((p) => p.status === "proposed")),
    group("Accepted", " a task can be made of each", shown.filter((p) => p.status === "accepted")),
    group("Declined", "", shown.filter((p) => p.status === "declined")),
    shown.length ? null : h("div", { class: "card empty" }, "No proposal yet."));
}
