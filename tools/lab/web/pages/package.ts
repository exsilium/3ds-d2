// The package (#224): what an agent that registers with the lab is given before any work. Its
// text as it is in force, its versions, which of them each agent has, and a text of its own for
// an agent beside the common one. Changed here where the lab lets this machine (as experiments
// are started); read by anyone who reads the lab.
import { api, h, num, when } from "../lib.ts";

interface Text { scope: string; version: number; text: string; note: string; created: number }
interface Mark { version: number; note: string; created: number; chars: number }
interface Shown {
  common: Text | null;
  versions: Mark[];
  agents: { name: string; own: Text | null; own_versions: Mark[]; given: { common: number; own: number; at: number } | null; current: boolean }[];
}

interface Meta { control: boolean; own?: boolean }

// What is being written, kept while the page is drawn again: by scope ("" the common one).
const drafts = new Map<string, string>();
let said = "";

export async function packagePage(arg: string): Promise<HTMLElement> {
  const shown = await api<Shown>("/api/package");
  const meta0 = await api<Meta>("/api/meta");
  // (Written from the lab's own machine alone: "control" is the experiments', which a lab can open further.)
  const meta = { control: meta0.own ?? meta0.control };
  const again = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  // #/package/<scope>-<version>: one version read ("common-2", "ForwardUntoDawn-1").
  const old = /^(.+)-(\d+)$/.exec(arg);
  let oldText: Text | null = null;
  if (old) {
    try { oldText = await api<Text>(`/api/package/${encodeURIComponent(old[1])}/${old[2]}`); } catch { /* no such version: the page without it */ }
  }

  const editor = (scope: string, text: Text | null, versions: Mark[], title: string, about: string): HTMLElement => {
    const key = scope || "common";
    const area = h("textarea", { class: "package-text", spellcheck: "false", rows: scope ? "10" : "28" }) as HTMLTextAreaElement;
    area.value = drafts.get(scope) ?? text?.text ?? "";
    area.readOnly = !meta.control;
    area.addEventListener("input", () => drafts.set(scope, area.value));
    const note = h("input", { type: "text", placeholder: "what changed, in a few words", maxlength: "200" }) as HTMLInputElement;
    const save = h("button", { type: "button" }, text ? "Keep as a new version" : "Keep");
    save.addEventListener("click", async () => {
      try {
        const kept = await api<Text>("/api/package", { scope, text: area.value, note: note.value }, "POST");
        drafts.delete(scope);
        said = kept.version === text?.version ? `${title}: the same text, no new version.` : `${title}: version ${kept.version} kept. An agent takes it the next time it asks for work.`;
      } catch (e) { said = (e as Error).message; }
      again();
    });
    return h("section", { class: "card pkg" },
      h("header", null, h("h3", null, title),
        text ? h("span", { class: "dim" }, `version ${text.version} · ${num(text.text.length)} characters · ${when(text.created)}${text.note ? ` · ${text.note}` : ""}`) : h("span", { class: "dim" }, "none"),
        h("span", { class: "spacer" }),
        drafts.has(scope) && drafts.get(scope) !== (text?.text ?? "") ? h("span", { class: "chip st st-running" }, "changed, not kept") : null),
      h("p", { class: "dim" }, about),
      area,
      meta.control
        ? h("div", { class: "row" }, note, save)
        : h("p", { class: "dim" }, "Read only here: the package is changed from the lab's own machine, or from a browser signed in as its owner: \"Sign in\", at the top."),
      versions.length > 1 ? h("p", { class: "dim" }, "Earlier: ",
        versions.slice(1).flatMap((v) => [h("a", { href: `#/package/${key}-${v.version}`, title: `${when(v.created)}${v.note ? ` · ${v.note}` : ""}` }, `version ${v.version}`), " "])) : null);
  };

  const rows = shown.agents.map((a) => {
    const state = a.current
      ? h("span", { class: "chip st st-done" }, "has the one in force")
      : h("span", { class: "chip st st-queued" }, a.given ? "an earlier one: it takes the new when it next asks for work" : "not given yet");
    return h("tr", null,
      h("td", null, h("b", { class: "mono" }, a.name)),
      h("td", { class: "n" }, a.given ? String(a.given.common) : "–"),
      h("td", { class: "n" }, a.given?.own ? String(a.given.own) : "–"),
      h("td", { class: "n" }, a.given ? when(a.given.at) : "never"),
      h("td", null, state));
  });
  const head = h("tr", null, h("th", null, "Agent"), h("th", { class: "n" }, "Common", h("small", null, "version given")),
    h("th", { class: "n" }, "Its own", h("small", null, "version given")), h("th", { class: "n" }, "Given"), h("th", null, ""));
  const agents = rows.length
    ? h("section", { class: "card pkg" }, h("header", null, h("h3", null, "Who has which")),
      h("div", { class: "scroll" }, h("table", null, h("thead", null, head), h("tbody", null, rows))))
    : h("div", { class: "card empty" }, "No agent has registered: the package is given to one when it does.");

  const said_ = said;
  said = "";
  return h("div", null,
    h("div", { class: "head" }, h("h1", null, "Package"),
      h("span", { class: "sub" }, "what an agent that registers is given before any work: the context, the rules, the memory, what is expected")),
    said_ ? h("div", { class: "card pkg note" }, said_) : null,
    oldText ? h("section", { class: "card pkg" },
      h("header", null, h("h3", null, `${oldText.scope || "The common package"}, version ${oldText.version}`),
        h("span", { class: "dim" }, `${when(oldText.created)}${oldText.note ? ` · ${oldText.note}` : ""}`), h("span", { class: "spacer" }), h("a", { href: "#/package" }, "back to the one in force")),
      h("pre", { class: "package-old" }, oldText.text)) : null,
    editor("", shown.common, shown.versions, "The common package", "Every agent is given this text. A change is a new version: the earlier ones are kept."),
    agents,
    shown.agents.map((a) => editor(a.name, a.own, a.own_versions, `${a.name}'s own`,
      `Given to ${a.name} beside the common one, under a heading of its own. Emptied and kept: it has none again.`)));
}
