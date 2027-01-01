// Tests (#210): a commit's test lanes, run by another machine of the lab's. A job is asked for
// with a commit and the lanes' names; each lane shows as waiting, running, passed, failed or not
// run, with its result line, and its own output a click away.
import { api, h, mss, when } from "../lib.ts";
import type { Agent } from "../lib.ts";

interface Lane { name: string; about: string; game: boolean; usual: boolean }
interface LaneResult { lane: string; state: "waiting" | "running" | "pass" | "fail" | "not run"; seconds: number | null; code: number | null; line: string }
interface Job {
  id: number; created: number; label: string; agent: string; commit_asked: string; lanes: string[]; status: string;
  started: number | null; ended: number | null; exit_status: number | null; error: string | null;
  results: LaneResult[]; passed: number; failed: number; all_passed: boolean;
  auto: string | null; since: { id: number; commit: string; changed: { lane: string; was: string; now: string }[] } | null;
  /** Why these lanes: the rule that chose them by what the commit changed; null: the usual ones. */
  lane_note: string | null;
}
interface Followed { branch: string; agent: string | null; head: string | null; checked: number | null; error: string | null; play_s: number | null; skipped?: { commit: string; files: number } | null }
interface Detail { job: Job; lane: string | null; log: string[] }

const form = { agent: "", commit: "", label: "", lanes: null as Set<string> | null };
const STATE: Record<string, string> = { pass: "st-done", fail: "st-failed", running: "st-running", waiting: "st-queued", "not run": "" };
const laneChip = (r: LaneResult, onclick?: () => void) =>
  h(onclick ? "button" : "span", { class: `chip st ${STATE[r.state]}`, type: onclick ? "button" : undefined, onclick,
    title: `${r.lane}: ${r.state}${r.seconds != null ? `, ${mss(r.seconds)}` : ""}${r.line ? `\n${r.line}` : ""}` }, r.lane);
// How a job stands, in a word: what it is while it goes, and what its lanes came to once it is over.
function verdict(j: Job): HTMLElement {
  const [text, cls] = j.status === "done" ? (j.all_passed ? ["passed", "st-done"] : [`${j.failed} failed`, "st-failed"])
    : j.status === "quiet" ? ["not heard from", "st-queued"] : [j.status, `st-${j.status}`];
  return h("span", { class: `chip st ${cls}`, title: j.status === "quiet" ? (j.error ?? "") : "" }, text);
}

// A followed branch's job against the commit before it on the same machine: the lanes that came out otherwise.
function changedSince(j: Job): (HTMLElement | string)[] {
  return (j.since?.changed ?? []).flatMap((c) => [" ", h("span", { class: `chip st ${c.now === "pass" ? "st-done" : "st-failed"}`, title: `${c.lane} ${c.was === "pass" ? "passed" : c.was} at ${j.since!.commit.slice(0, 12)} (#${j.since!.id}), and ${c.now === "pass" ? "passes" : c.now === "fail" ? "fails" : `is ${c.now}`} here` },
    `${c.lane}: ${c.was} → ${c.now}`)]);
}
// Why a job has the lanes it has: the rule that chose them by what the commit changed (proposal 88).
function laneNote(j: Job): HTMLElement | null {
  return j.lane_note ? h("span", { class: "chip", title: "The lanes were chosen by the files that differ from the last commit tested (the table in tools/lab/src/lanes.ts)" }, j.lane_note) : null;
}

export async function testsPage(arg: string): Promise<HTMLElement> {
  const [lanes, agents, meta, first, followed] = await Promise.all([
    api<Lane[]>("/api/lanes"), api<Agent[]>("/api/agents"), api<{ control?: boolean }>("/api/meta"), api<Job[]>("/api/tests"), api<Followed | null>("/api/follow"),
  ]);
  const control = meta.control !== false;
  let list = first;
  let open: { id: number; lane: string | null } | null = /^\d+$/.test(arg) ? { id: Number(arg), lane: null } : null;
  const root = h("div");

  // ---- the form ----
  const can = (a: Agent) => !a.local && (a.can as { tests?: boolean }).tests === true;
  const able = agents.filter(can);
  if (!able.some((a) => a.name === form.agent)) form.agent = (able.find((a) => a.online) ?? able[0])?.name ?? "";
  form.lanes ??= new Set(lanes.filter((l) => l.usual).map((l) => l.name));
  const chosen = form.lanes;
  const said = h("div", { class: "said" });
  const error = h("div", { class: "error", hidden: true });
  const agentSel = h("select", { onchange: () => { form.agent = agentSel.value; changed(); } },
    able.map((a) => h("option", { value: a.name, selected: a.name === form.agent }, `${a.name}${a.online ? "" : " (not heard from)"}`)));
  const commitIn = h("input", { type: "text", value: form.commit, placeholder: "a pushed commit's hash", autocomplete: "off", spellcheck: false, maxLength: 40,
    oninput: () => { form.commit = commitIn.value.trim(); changed(); } });
  const labelIn = h("input", { type: "text", value: form.label, placeholder: "what it is for (optional)", maxLength: 80, oninput: () => { form.label = labelIn.value; } });
  const boxes = lanes.map((l) => {
    const box = h("input", { type: "checkbox", checked: chosen.has(l.name), onchange: () => { if (box.checked) chosen.add(l.name); else chosen.delete(l.name); changed(); } });
    return h("label", { class: "pick", title: l.about }, box, ` ${l.name}`, h("small", { class: "dim" }, ` ${l.about}${l.game ? " · the game's files" : ""}`));
  });
  const queue = h("button", { type: "button", class: "primary", onclick: async () => {
    error.hidden = true;
    queue.disabled = true;
    try {
      const made = await api<Job>("/api/tests", { agent: form.agent, commit: form.commit, lanes: [...chosen], label: form.label });
      open = { id: made.id, lane: null };
      await refresh();
    } catch (e) {
      error.textContent = (e as Error).message;
      error.hidden = false;
    }
    changed();
  } }, "Queue the lanes");
  function changed() {
    const a = agents.find((x) => x.name === form.agent);
    const why = !control ? "Jobs are queued from the lab's own machine."
      : !able.length ? "No other machine of the lab's runs tests jobs. An agent says it does once its checkout has them (pull, and start the agent again) and its Docker runs."
      : !/^[0-9a-f]{7,40}$/.test(form.commit) ? "The commit's hash: 7 to 40 hex digits, of a commit the agent can fetch (a pushed one)."
      : !chosen.size ? "No lane is chosen."
      : a && !a.online ? `${a.name} has not been heard from: the job waits until its agent runs.` : "";
    said.textContent = why;
    queue.disabled = !control || !able.length || !/^[0-9a-f]{7,40}$/.test(form.commit) || !chosen.size;
  }
  const others = agents.filter((a) => !a.local && !can(a));
  const formCard = h("section", { class: "card" },
    h("header", null, h("h3", null, "Run a commit's lanes on another machine")),
    h("div", { class: "form" },
      h("div", null, h("label", null, "Machine"), agentSel),
      h("div", null, h("label", null, "Commit"), commitIn),
      h("div", null, h("label", null, "Label"), labelIn),
      h("div", { class: "full lanes" }, h("label", null, "Lanes, run in this order"), boxes),
      h("div", { class: "full" }, queue, " ", said, error),
      others.length ? h("div", { class: "full dim" }, others.map((a) => `${a.name}: ${(a.can.why_not as Record<string, string> | undefined)?.tests ?? "its checkout is from before tests jobs"}`).join(" · ")) : null));

  // ---- the jobs, and one of them open ----
  const listBox = h("div"), openBox = h("div");
  const act = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { error.textContent = (e as Error).message; error.hidden = false; } await refresh(); };
  function drawList() {
    if (!list.length) { listBox.replaceChildren(h("div", { class: "card empty" }, "No tests job yet.")); return; }
    listBox.replaceChildren(h("section", { class: "card" }, h("div", { class: "scroll" }, h("table", null,
      h("thead", null, h("tr", null, h("th", null, "Job"), h("th", null, ""), h("th", null, "Machine"), h("th", null, "Commit"), h("th", null, "Lanes"),
        h("th", { class: "n" }, "Asked"), h("th", { class: "n" }, "Took", h("small", null, "m:ss")), h("th", null, ""))),
      h("tbody", null, list.map((j) => h("tr", { class: open?.id === j.id ? "on" : "" },
        h("td", null, h("a", { class: "name", href: `#/tests/${j.id}`, onclick: (e: Event) => { e.preventDefault(); open = { id: j.id, lane: null }; history.replaceState(null, "", `#/tests/${j.id}`); void refresh(); } }, `#${j.id}${j.label ? ` ${j.label}` : ""}`)),
        h("td", null, verdict(j), changedSince(j), laneNote(j) ? [" ", laneNote(j)] : null),
        h("td", null, j.agent),
        h("td", { class: "mono" }, j.commit_asked.slice(0, 12)),
        h("td", null, j.results.map((r) => [laneChip(r, () => { open = { id: j.id, lane: r.lane }; void refresh(); }), " "])),
        h("td", { class: "n" }, when(j.created)),
        h("td", { class: "n" }, j.started ? mss((j.ended ?? Math.floor(Date.now() / 1000)) - j.started) : "–"),
        h("td", null,
          j.status === "queued" || j.status === "running" || j.status === "quiet"
            ? h("button", { type: "button", disabled: !control, onclick: () => act(() => api(`/api/tests/${j.id}/cancel`, {})) }, "Cancel")
            : h("button", { type: "button", onclick: () => act(async () => { if (open?.id === j.id) open = null; await api(`/api/tests/${j.id}`, undefined, "DELETE"); }) }, "Remove")))))))));
  }
  async function drawOpen() {
    if (!open) { openBox.replaceChildren(); return; }
    let d: Detail;
    try {
      d = await api<Detail>(`/api/tests/${open.id}?tail=400${open.lane ? `&lane=${encodeURIComponent(open.lane)}` : ""}`);
    } catch (e) {
      openBox.replaceChildren(h("div", { class: "card empty error" }, (e as Error).message));
      return;
    }
    const j = d.job;
    const box = h("pre", { class: "logbox mono", tabIndex: 0 }, d.log.length ? d.log.join("\n") : "Nothing of it has come yet.");
    openBox.replaceChildren(h("section", { class: "card", style: "margin-top:8px" },
      h("header", null, h("h3", null, `#${j.id}${j.label ? ` ${j.label}` : ""}`), verdict(j), laneNote(j), h("span", { class: "dim" }, `${j.agent} · ${j.commit_asked}`), h("span", { class: "spacer" }),
        h("button", { type: "button", onclick: () => { open = null; history.replaceState(null, "", "#/tests"); void refresh(); } }, "Close")),
      j.error ? h("div", { class: j.status === "quiet" ? "dim" : "error" }, j.error) : null,
      j.since ? h("header", null, h("span", { class: "dim" }, `Against ${j.since.commit.slice(0, 12)} (#${j.since.id}) on ${j.agent}: `, j.since.changed.length ? "" : "every lane came out the same"), changedSince(j)) : null,
      h("div", { class: "scroll" }, h("table", null,
        h("thead", null, h("tr", null, h("th", null, "Lane"), h("th", null, ""), h("th", { class: "n" }, "Took", h("small", null, "m:ss")), h("th", null, "Its result"))),
        h("tbody", null, j.results.map((r) => h("tr", { class: d.lane === r.lane ? "on" : "" },
          h("td", null, h("a", { class: "name", href: `#/tests/${j.id}`, onclick: (e: Event) => { e.preventDefault(); open = { id: j.id, lane: r.lane }; void refresh(); } }, r.lane)),
          h("td", null, laneChip({ ...r, lane: r.state })),
          h("td", { class: "n" }, r.seconds != null ? mss(r.seconds) : "–"),
          h("td", { class: "mono" }, r.line)))))),
      h("header", { class: "loghead" },
        h("span", { class: "dim" }, d.lane ? `What the lane ${d.lane} said, its last lines` : "What the agent's script said of the job"),
        h("span", { class: "spacer" }),
        d.lane ? h("button", { type: "button", onclick: () => { open = { id: j.id, lane: null }; void refresh(); } }, "The job's own") : null),
      box));
    box.scrollTop = box.scrollHeight;
  }
  async function refresh() {
    try { list = await api<Job[]>("/api/tests"); } catch { /* the list as it was */ }
    drawList();
    await drawOpen();
  }
  changed();
  drawList();
  await drawOpen();

  // Drawn again while a job waits or runs, and while this page is the one shown.
  let seen = false, waited = 0;
  const timer = setInterval(() => {
    if (root.isConnected) seen = true;
    else if (seen || ++waited > 5) { clearInterval(timer); return; }
    if (list.some((j) => j.status === "queued" || j.status === "running" || j.status === "quiet")) void refresh();
  }, 3000);

  root.append(
    h("div", { class: "head" }, h("h1", null, "Tests"), h("span", { class: "sub" }, "a commit's test lanes, run by another machine")),
    followed
      ? h("div", { class: "card", style: "margin-bottom:8px" }, h("header", null,
          h("span", null, "Following ", h("b", null, followed.branch), followed.agent ? ` on ${followed.agent}` : "", ": each new commit's usual lanes are queued by the lab itself", followed.play_s ? `, and it is played in Azahar for ${mss(followed.play_s)} (Experiments).` : "."),
          followed.head ? h("span", { class: "dim mono" }, `at ${followed.head.slice(0, 12)}`) : null,
          followed.checked ? h("span", { class: "dim" }, `asked ${when(followed.checked)}`) : h("span", { class: "dim" }, "not asked yet"),
          followed.skipped ? h("span", { class: "chip", title: "Every file that differs from the last commit tested is the lab's own (tools/lab) or a document: the lanes test none of it. The next commit that changes more is tested against the same last one." }, `no lanes for ${followed.skipped.commit.slice(0, 12)}: ${followed.skipped.files} files, the lab's or documents`) : null,
          followed.error ? h("span", { class: "error" }, followed.error) : null))
      : null,
    formCard, h("div", { style: "margin-top:8px" }, listBox), openBox);
  return root;
}
