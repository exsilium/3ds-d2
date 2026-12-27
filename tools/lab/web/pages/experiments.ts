// Experiments: bot sessions started from here. A form queues one; the server runs them one at a
// time; the one running is watched as it goes (the bot's state, the game's picture as last taken,
// its record as charts, the controller's log), asked for again every two seconds while this page is open; the queue and what
// came of each are in a table under it. #/experiments/<id> shows that one in place of the running one.
import { api, h, num, mss, when, areaName, sourceChip } from "../lib.ts";
import type { Experiment, ExperimentDetail, Profile, BotRecord, Shot } from "../lib.ts";
import { reason, shortReason, thumb, openViewer } from "../shots.ts";
import type { Viewer } from "../shots.ts";
import type { Agent, Character, SoloInfo } from "../lib.ts";
import { TimeGroup, timeChart, spanLane } from "../charts.ts";
import type { Span } from "../charts.ts";

const EVERY_MS = 2000;
const TAIL = 400;                       // lines of lab.log kept in the box
const PRESETS = [5, 10, 20, 40];        // minutes
const defaultMode = (target: string) => (target === "lane" ? "held" : "free");

// The form's choices, kept while the dashboard is open: a look at a session and back keeps them.
// (An empty label is the one made from the choices.)
const form = { agent: "", commit: "", profile: "", target: "lane", mode: "held", seconds: 600, runs: 1, label: "", entry: "", cia: "", host: "", port: 4777, character: "", newCharacter: "", fresh: false };

// A followed branch's commit, played, against the commit before it on the same machine: the frames per 10 s.
function sinceChip(e: Experiment): (HTMLElement | string)[] {
  const s = e.since;
  if (!s || s.was == null || s.now == null) return [];
  const v = s.verdict.verdict;
  return [" ", h("a", { class: `chip st ${v === "worse" ? "st-failed" : v === "better" ? "st-done" : ""}`, href: `#/experiments/${s.experiment}`,
    title: `Frames per 10 s, median: ${num(s.was, 0)} at ${(s.commit ?? "").slice(0, 12)} (#${s.experiment}), ${num(s.now, 0)} here. On the same machine.`
      + (v === "same" ? " Within what two runs of one commit differ by (10%): not a change that one run shows." : " More than two runs of one commit differ by (10%).") },
    `${num(s.was, 0)} → ${num(s.now, 0)}${s.verdict.pct != null && Math.abs(s.verdict.pct) >= 1 ? ` (${s.verdict.pct > 0 ? "+" : ""}${s.verdict.pct.toFixed(1)}%)` : ""}`)];
}

export function statusChip(status: string): HTMLElement {
  return h("span", { class: `chip st st-${status}` }, status);
}

function ran(e: Experiment): string {
  if (e.started == null) return "–";
  if (e.status === "running") return mss(e.progress?.elapsed_s ?? null);
  return e.ended == null ? "–" : mss(e.ended - e.started);
}

// A share as a small bar, with the figures beside it: the bar for a glance, the figures for the fact.
function meter(kind: "life" | "mana"): { el: HTMLElement; set: (v: number | null, max: number | null) => void } {
  const fill = h("i");
  const text = h("b", { class: "mono" }, "–");
  const el = h("span", { class: "fig" }, kind === "life" ? "Life " : "Mana ", h("span", { class: `meter ${kind}` }, fill), " ", text);
  return { el, set: (v, max) => {
    const share = v == null || !max ? 0 : Math.max(0, Math.min(1, v / max));
    fill.style.width = `${(100 * share).toFixed(1)}%`;
    text.textContent = v == null ? "–" : `${num(v)} / ${num(max)}`;
  } };
}

interface View { id: number; el: HTMLElement; show: (d: ExperimentDetail) => void }

/** One experiment watched: built once, then given what the server says each time it is asked. */
function makeView(id: number, control: boolean, act: (what: "cancel", e: Experiment) => void): View {
  let cur: Experiment | null = null;
  const chip = h("span");
  const label = h("b");
  const clock = h("span", { class: "mono" });
  const link = h("span");
  const cancel = h("button", { hidden: true, onclick: () => { if (cur) act("cancel", cur); } }, "Cancel");
  const why = h("div", { class: "error", hidden: true });
  const fig = (k: string) => { const b = h("b", { class: "mono" }, "–"); return { el: h("span", { class: "fig" }, `${k} `, b), b }; };
  const area = fig("Area"), near = fig("Monsters near"), kills = fig("Kills"), deaths = fig("Deaths"), run = fig("Run"), at = fig("Game clock");
  const life = meter("life"), mana = meter("mana");

  // The charts' arrays are filled again at each answer; the charts read them when they draw.
  const t: number[] = [], hp: (number | null)[] = [], mp: (number | null)[] = [], nearV: (number | null)[] = [], killsV: (number | null)[] = [];
  const spans: Span[] = [], marks: number[] = [];
  const group = new TimeGroup(0, 10);
  const pct = (v: number) => `${num(v, 0)}%`;
  const charts = h("div", { class: "stack" },
    spanLane(group, "Area", () => spans),
    timeChart(group, { title: "Life and mana", unit: "% of the most", t, marks, height: 92, fmt: pct,
      series: [{ name: "life", color: "var(--life)", values: hp }, { name: "mana", color: "var(--mana)", values: mp }] }),
    timeChart(group, { title: "Monsters near", unit: "count", t, marks, height: 84, series: [{ name: "near", color: "var(--s1)", values: nearV }] }),
    timeChart(group, { title: "Kills", unit: "in all", t, marks, height: 84, series: [{ name: "kills", color: "var(--s3)", values: killsV }] }));
  const noRecord = h("div", { class: "card empty" }, "The bot has written no record yet: the game is starting.");

  // What the bot sees: the game's picture as last taken, and the last few (clips among them)
  // beside it. The picture's address changes only when another is taken, and only then is the
  // <img> given it: one asked for again every two seconds would flicker.
  let pics: Shot[] = [], nowShot: Shot | null = null, nowUrl = "", fewSig = "";
  const large = (x: Shot | null) => {
    if (!x) return;
    const i = pics.findIndex((y) => y.url === x.url);   // (the last few have scrolled past one taken long ago)
    viewer = openViewer(i < 0 ? [x] : pics, Math.max(0, i), { time: (y) => `game clock ${mss(y.t)}`, live: running });
  };
  // The large view, while it is open: it follows the run's newest picture as the small one does.
  let viewer: Viewer | null = null, running = false;
  const nowImg = h("img", { alt: "The game's picture, as last taken" });
  const nowCap = h("div", { class: "cap" });
  const few = h("div", { class: "few" });
  const nowButton = h("button", { type: "button", class: "shot now", hidden: true, title: "Open it large", onclick: () => large(nowShot) }, h("span", { class: "pic" }, nowImg));
  // Before a run's first picture: a place for it that says so, and no image with nothing in it.
  const nowWait = h("div", { class: "shot now wait" }, h("span", null, "No picture yet"), h("small", null, "The first comes when the bot is in the game: within a minute of a run's start, more when the game has to be built first."));
  const linkLine = h("header", { class: "linkline", hidden: true });
  const seen = h("div", { class: "card seen", hidden: true },
    nowButton, nowWait,
    h("div", { class: "side" }, h("div", { class: "dim" }, "What the bot sees: the game's picture, as last taken"), nowCap, few));
  const pictures = (d: ExperimentDetail) => {
    pics = d.shots ?? [];
    nowShot = d.shot ?? null;
    // Shown while the run goes (waiting for its first picture, then with the newest), and afterwards
    // only if it took any.
    const going = d.experiment.status === "running";
    seen.hidden = !nowShot && !pics.length && !going;
    nowButton.hidden = !nowShot;
    nowWait.hidden = !!nowShot;
    if (nowShot && nowShot.url !== nowUrl) {
      nowUrl = nowShot.url;
      nowImg.src = nowUrl;
      if (nowShot.width && nowShot.height) (nowImg.parentElement as HTMLElement).style.aspectRatio = `${nowShot.width} / ${nowShot.height}`;
    }
    const s = d.record.latest;
    nowCap.replaceChildren(h("span", null, nowShot ? [h("b", { class: "mono" }, mss(nowShot.t)), ` ${reason(nowShot.why)}`,
      s && d.experiment.status === "running" ? h("span", { class: "dim" }, ` · ${num(Math.max(0, s.t - nowShot.t))} s before the bot's last line`) : null] : pics.length ? "Clips only so far." : ""));
    const sig = pics.map((x) => x.url).join(" ");
    running = d.experiment.status === "running";
    if (sig !== fewSig) {
      fewSig = sig;
      if (viewer?.open()) viewer.setShots(pics);
      few.replaceChildren(...pics.map((x) => thumb(x, mss(x.t), () => large(x), shortReason(x.why))));
    }
  };

  // The log's box stays at its end as lines come, unless the reader has scrolled up to read:
  // then it is left as it is until they ask for the end again.
  const box = h("pre", { class: "logbox mono", tabIndex: 0 });
  let follow = true;
  const toEnd = h("button", { hidden: true, onclick: () => { follow = true; toEnd.hidden = true; box.textContent = held; box.scrollTop = box.scrollHeight; } }, "New lines below: go to the end");
  let held = "";
  box.addEventListener("scroll", () => {
    follow = box.scrollHeight - box.scrollTop - box.clientHeight < 12;
    if (follow && !toEnd.hidden) { toEnd.hidden = true; box.textContent = held; box.scrollTop = box.scrollHeight; }
  });

  const fill = <T,>(to: T[], from: T[]) => { to.length = 0; for (const v of from) to.push(v); };
  const record = (r: BotRecord) => {
    fill(t, r.series.t); fill(hp, r.series.hp); fill(mp, r.series.mp); fill(nearV, r.series.near); fill(killsV, r.series.kills);
    fill(spans, r.areas.map((a) => ({ t: a.t, name: areaName(a.area) })));
    fill(marks, r.areas.slice(1).map((a) => a.t));
    charts.hidden = !t.length;
    noRecord.hidden = !!t.length;
    if (t.length) group.extend(t[0], t[t.length - 1]);
  };

  const el = h("div", null,
    h("div", { class: "card live" },
      h("header", null, chip, label, clock, h("span", { class: "spacer" }), link, cancel),
      h("header", { class: "botstate" }, area.el, life.el, mana.el, near.el, kills.el, deaths.el, run.el, at.el),
      linkLine,
      why),
    seen, charts, noRecord,
    h("div", { class: "card", style: "margin-top:8px" },
      h("header", { class: "loghead" }, h("span", { class: "dim" }, "lab.log, its last lines"), h("span", { class: "spacer" }), toEnd),
      box));

  return { id, el, show(d) {
    const e = d.experiment;
    // The line to the game: how far it is, and what crossed it in the last half minute.
    const L = d.link;
    linkLine.hidden = !L;
    if (L) {
      linkLine.replaceChildren(
        h("span", { class: `chip ${L.far ? "far" : ""}`, title: L.far ? "A slow line (a console over Wi-Fi): memory is read in small pieces, what belongs together is asked in one message, pictures come in parts" : "The game answers at once (this machine)" }, L.far ? "far" : "near"),
        h("span", null, "round trip ", h("b", { class: "mono" }, `${num(L.roundTripMs ?? 0)} ms`)),
        ...(L.carryMs != null ? [h("span", null, "64 KiB in ", h("b", { class: "mono" }, `${num(L.carryMs)} ms`))] : []),
        ...(L.upKBs != null ? [h("span", { title: L.most ? `What brought most down (KiB): ${L.most}` : "" }, "the line ", h("b", { class: "mono" }, `${num(L.upKBs)} KB/s`), " up, ", h("b", { class: "mono" }, `${num(L.downKBs ?? 0)} KB/s`), " down")] : [h("span", { class: "dim" }, "what crosses the line is said every half minute of the game")]));
    }
    cur = e;
    chip.replaceChildren(statusChip(e.status));
    label.textContent = `#${e.id} ${e.label}`;
    clock.textContent = e.status === "queued" ? "waiting for its turn" : `${ran(e)} of ${mss(e.seconds)} asked`;
    link.replaceChildren(e.session_id != null && e.session_there ? h("a", { href: `#/session/${e.session_id}` }, `its session (${e.session_id}) →`) : "");
    cancel.hidden = !(e.status === "running" || e.status === "queued");
    cancel.disabled = !control;
    cancel.title = control ? "" : "Only from the machine the server runs on";
    why.hidden = !e.error;
    why.textContent = e.error ?? "";
    const s = d.record.latest;
    area.b.textContent = s ? areaName(s.area) : "–";
    life.set(s?.hp ?? null, s?.hpmax ?? null);
    mana.set(s?.mp ?? null, s?.mpmax ?? null);
    near.b.textContent = s ? `${num(s.near)}${s.champions ? ` (${num(s.champions)} champions)` : ""}` : "–";
    kills.b.textContent = s ? num(s.kills) : "–";
    deaths.b.textContent = `${num(d.record.deaths)}${s?.dead ? " (dead now)" : ""}`;
    run.b.textContent = d.record.run == null ? "–" : `${d.record.run} of ${e.runs}`;
    at.b.textContent = s ? mss(s.t) : "–";
    record(d.record);
    pictures(d);
    held = d.log.join("\n");
    if (follow) { box.textContent = held || "(nothing in lab.log yet)"; box.scrollTop = box.scrollHeight; }
    else if (box.textContent !== held) toEnd.hidden = false;
  } };
}

export async function experimentsPage(arg: string): Promise<HTMLElement> {
  const [profiles0, meta, first, solo, characters0] = await Promise.all([
    api<Profile[]>("/api/profiles"), api<{ control: boolean; local_agent?: string }>("/api/meta"), api<Experiment[]>("/api/experiments"),
    api<SoloInfo>("/api/solo").catch(() => ({ available: false, how: "", classes: [] }) as SoloInfo),
    api<Character[]>("/api/characters").catch(() => [] as Character[]),
  ]);
  let profiles = profiles0, characters = characters0;
  let agents = await api<Agent[]>("/api/agents").catch(() => [] as Agent[]);
  const localAgent = meta.local_agent ?? agents.find((a) => a.local)?.name ?? "";
  if (!agents.some((a) => a.name === form.agent)) form.agent = localAgent;
  const control = meta.control !== false;
  // (An agent's update is the lab's own machine's to ask for, whatever a lab opens of its experiments: #224.)
  const own = (meta as { own?: boolean }).own ?? control;
  const pinned = /^\d+$/.test(arg) ? Number(arg) : null;
  let list = first;

  // ---- the form ----
  if (!profiles.some((p) => p.name === form.profile)) form.profile = (profiles.find((p) => p.mode === form.mode) ?? profiles[0])?.name ?? "";
  const made = () => `${form.profile} · ${form.target === "console" && form.host ? `console ${form.host}` : form.target} ${form.mode} · ${Math.round(form.seconds / 60)} min${form.runs > 1 ? ` · ${form.runs} runs` : ""}`;
  const option = (value: string, text: string, chosen: string) => h("option", { value, selected: value === chosen }, text);
  const about = h("div", { class: "about" });
  const labelIn = h("input", { type: "text", value: form.label || made(), maxLength: 200, oninput: () => { form.label = labelIn.value.trim() === made() ? "" : labelIn.value; } });
  const secondsIn = h("input", { type: "number", min: 30, max: 14400, step: 30, value: String(form.seconds), oninput: () => { form.seconds = Number(secondsIn.value); changed(); } });
  const secondsSaid = h("span", { class: "dim mono" });
  const presets = PRESETS.map((min) => h("button", { type: "button", class: "chip", onclick: () => { form.seconds = min * 60; secondsIn.value = String(form.seconds); changed(); } }, `${min} min`));
  const runsIn = h("input", { type: "number", min: 1, max: 50, step: 1, value: String(form.runs), oninput: () => { form.runs = Number(runsIn.value); changed(); } });
  // The profile follows the way chosen while the reader has not chosen one of their own.
  let profileChosen = false;
  const follow = () => {
    if (profileChosen) return;
    const fit = profiles.find((x) => x.mode === form.mode);
    if (fit && fit.name !== form.profile) { form.profile = fit.name; profileSel.value = fit.name; }
  };
  const modeSel = h("select", { onchange: () => { form.mode = modeSel.value; follow(); changed(); } }, option("held", "held: the game pauses while the bot thinks", form.mode), option("free", "free: the game keeps running while the bot thinks", form.mode));
  // What the two ways are, for whoever starts a run: a small "?" beside the choice opens it.
  const row = (what: string, held: string, free: string) => h("tr", null, h("th", null, what), h("td", null, held), h("td", null, free));
  const modeHelp = h("dialog", { class: "help", onclick: (e: Event) => { if (e.target === modeHelp) modeHelp.close(); } },
    h("h3", null, "Held or free: what the game does while the bot thinks"),
    h("p", null, "The bot is a program outside the game. Each time it wants to know something (where a monster is, how much life is left) it asks the game, and each time it acts (a click, a spell) it tells the game. The two ways differ in what the game does meanwhile."),
    h("table", null,
      h("thead", null, h("tr", null, h("th", null, ""), h("th", null, "Held"), h("th", null, "Free"))),
      h("tbody", null,
        row("The game, while the bot thinks", "Pauses. It moves on only when the bot says it is waiting.", "Keeps running at its own speed, as when a person plays."),
        row("What the bot sees", "One still moment for as long as it looks, and its actions take effect at once.", "A game that moves on while it looks: it reacts late, like a player on a slow line."),
        row("How the bot plays", "At its best: Baal in 5 to 7 minutes, hardly ever a death.", "Slower and more careful: the Throne after about 13 minutes."),
        row("Frame rate and frame times", "Not the game's own: the pauses are in them. Do not judge speed from a held run.", "The game's own (about 250 frames in 10 s when all is well). Use this to judge speed."),
        row("Memory, sprite cache, sounds, crashes", "Valid.", "Valid."),
        row("The same run twice", "Nearly the same each time.", "Differs from run to run, as real play does."),
        row("Use it for", "The lane. Getting far into the game fast; looking for crashes and memory trouble; comparing what the bot can do.", "Azahar and the console. Anything about how fast or smooth the game is."))),
    h("p", { class: "dim" }, "Each profile is made for one of the two and says which. The lane has no frame times of its own either way."),
    h("div", { class: "bar" }, h("button", { type: "button", onclick: () => modeHelp.close() }, "Close")));
  const modeAsk = h("button", { type: "button", class: "ask", title: "What held and free mean", "aria-label": "What held and free mean", onclick: () => modeHelp.showModal() }, "?");
  // (Each target has its way: the lane's clock is virtual and a held game there runs the same each
  // time; the emulator's is real, and a game held there is a slow one.)
  const targetSel = h("select", { onchange: () => { form.target = targetSel.value; form.mode = defaultMode(form.target); modeSel.value = form.mode; follow(); changed(); } },
    option("lane", "lane: the compiled game on Linux", form.target), option("azahar", "azahar: the console build, emulated", form.target),
    option("console", "console: a real console on the network", form.target));
  // The machine that runs it: the lab's own, or one that has registered (#195). Chosen, never found:
  // a figure belongs to the machine it was measured on.
  const agentText = (a: Agent) => `${a.name}${a.local ? " (this lab's own)" : a.online ? "" : " (not heard from)"}${a.spec.cpu?.model ? ` · ${a.spec.cpu.model.replace(/\(R\)|\(TM\)| CPU| @.*$/g, "")}` : ""}`;
  const agentSel = h("select", { onchange: () => { form.agent = agentSel.value; follow(); changed(); } }, agents.map((a) => option(a.name, agentText(a), form.agent)));
  const agentSaid = h("div", { class: "said" });
  const commitIn = h("input", { type: "text", value: form.commit, placeholder: "its checkout as it stands", autocomplete: "off", spellcheck: false, oninput: () => { form.commit = commitIn.value.trim(); changed(); } });
  // A console: where its bot port is, and what has to be done there first.
  const hostIn = h("input", { type: "text", value: form.host, placeholder: "192.168.1.20", autocomplete: "off", spellcheck: false, oninput: () => { form.host = hostIn.value.trim(); changed(); } });
  const portIn = h("input", { type: "number", min: 1, max: 65535, step: 1, value: String(form.port), oninput: () => { form.port = Number(portIn.value); changed(); } });
  const consoleSaid = h("span", { class: "said" });
  const consoleBox = h("div", { class: "full console", hidden: true },
    h("div", { class: "row" },
      h("div", null, h("label", null, "Console's address"), hostIn),
      h("div", null, h("label", null, "Port"), portIn),
      consoleSaid),
    h("ol", { class: "steps" },
      h("li", null, "Install a build that has the bot port (the newest CIA under dist/cia) and start the game on the console, on the same network as this machine."),
      h("li", null, "On the console's lower screen: INFO, then options, then more (the second page), and turn on ", h("b", null, "test: bot port"), ". Its note then shows the address to type here (", h("span", { class: "mono" }, "listening: 192.168.1.20:4777"), "). It is on for that session of the game only: the next start has it off."),
      h("li", null, "Leave the game at its main menu (the lab enters a game with the character the game's list has chosen) or stand in a game with the character. The profiles here are for a hammerdin in Act V with the waypoints open."),
      h("li", null, "Queue the experiment. The lab tries the address for two minutes; the game's own log comes over the same connection.")),
    h("div", { class: "dim" }, "Nothing asks who connects to that port: use it on a network you trust, and turn the row off (or leave the game) afterwards."));
  const profileText = (p: Profile) => `${p.name}${p.solo ? ` · SoloPlay ${p.class} ${p.solo.build}` : ""}${p.mode ? ` (for ${p.mode})` : ""}${p.own ? " · made here" : ""}`;
  const profileSel = h("select", { onchange: () => { form.profile = profileSel.value; profileChosen = true; changed(); } },
    profiles.map((p) => option(p.name, profileText(p), form.profile)));
  const reloadProfiles = async (choose?: string) => {
    profiles = await api<Profile[]>("/api/profiles");
    if (choose) { form.profile = choose; profileChosen = true; }
    if (!profiles.some((p) => p.name === form.profile)) form.profile = profiles[0]?.name ?? "";
    profileSel.replaceChildren(...profiles.map((p) => option(p.name, profileText(p), form.profile)));
    changed();
  };

  // ---- a character of the lab's own: its save kept from run to run ----
  const NEW = "\u0000new";
  // A kept character is its profile's: choosing it, by the list or by its row's button, chooses the
  // profile it was made with and the lane, where it is played. In whatever order the form is filled.
  const takeCharacter = (id: string) => {
    form.character = id;
    const c = characters.find((x) => x.id === id);
    if (c?.profile && profiles.some((p) => p.name === c.profile)) { form.profile = c.profile; profileSel.value = c.profile; profileChosen = true; }
    if (c) { form.target = "lane"; targetSel.value = "lane"; form.mode = "held"; modeSel.value = "held"; }
  };
  const charSel = h("select", { onchange: () => { takeCharacter(charSel.value); changed(); } });
  const charNew = h("input", { type: "text", placeholder: "a name for it here: labpal", maxLength: 32, spellcheck: false, value: form.newCharacter, oninput: () => { form.newCharacter = charNew.value.trim(); changed(); } });
  const freshIn = h("input", { type: "checkbox", checked: form.fresh, onchange: () => { form.fresh = freshIn.checked; changed(); } });
  const charSaid = h("div", { class: "dim" });
  const charBox = h("div", { class: "full console" },
    h("div", { class: "row" },
      h("div", null, h("label", null, "Character"), charSel),
      h("div", null, h("label", null, "New character's name in the lab"), charNew),
      h("label", { class: "check" }, freshIn, " begin anew (what is there is kept aside, not overwritten)")),
    charSaid);
  // The lab's characters, as a table under the form: where each stands.
  const charRows = h("tbody");
  const charCard = h("div", { class: "card chars", style: "margin-top:8px", hidden: true },
    h("header", null, h("span", { class: "dim" }, "Characters of the lab's own"), h("span", { class: "spacer" }), h("span", { class: "dim mono", title: "Where the characters' saves are kept" }, "build/lab/chars")),
    h("div", { class: "scroll" }, h("table", null,
      h("thead", null, h("tr", null, h("th", null, "Character"), h("th", null, "In the game"), h("th", null, "Class"), h("th", null, "Build", h("small", null, "now")),
        h("th", { class: "n" }, "Level"), h("th", null, "Difficulty"), h("th", null, "Last seen in"), h("th", { class: "n" }, "Runs"), h("th", { class: "n" }, "Played"), h("th", null, "Last run"), h("th", null, ""))),
      charRows)));
  const fillCharTable = () => {
    charCard.hidden = !characters.length;
    charRows.replaceChildren(...characters.map((c) => h("tr", null,
      h("td", { class: "mono" }, h("a", { href: `#/character/${c.id}`, title: "Its sheet: what it wears and carries, its quests, where it has been" }, c.id)), h("td", null, c.name ?? "–"), h("td", null, c.class ?? "–"),
      h("td", null, c.build ?? "–", c.currentBuild ? h("small", null, c.currentBuild) : ""),
      h("td", { class: "n mono" }, c.level != null ? String(c.level) : "–"), h("td", null, c.highestDifficulty ?? "–"),
      h("td", null, c.area != null ? areaName(c.area) : "–"), h("td", { class: "n mono" }, String(c.runs)), h("td", { class: "n mono" }, mss(c.gameSeconds)),
      h("td", null, c.lastRun ? when(Math.floor(Date.parse(c.lastRun) / 1000)) : "–"),
      h("td", null, c.out ? h("a", { class: "chip run", href: `#/experiments/${c.out.experiment}`, title: "It is one run's at a time: back when that experiment has ended" },
        `out: #${c.out.experiment} on ${c.out.agent}${c.out.status === "queued" ? " (waiting)" : ""}`) : h("button", { type: "button", title: "Choose this character in the form above", onclick: () => {
        takeCharacter(c.id);
        fillCharacters();
        changed();
        formCard.scrollIntoView({ behavior: "smooth", block: "center" });
      } }, c.hasSave ? "Go on with it" : "Begin it")))));
  };
  const fillCharacters = () => {
    fillCharTable();
    charSel.replaceChildren(
      option("", "the save as it is (no character of the lab's own)", form.character),
      ...characters.map((c) => {
        const o = option(c.id, `${c.id}${c.level != null ? ` · level ${c.level}` : ""}${c.class ? ` ${c.class}` : ""}${c.build ? ` → ${c.build}` : ""} · ${c.runs} run${c.runs === 1 ? "" : "s"}${c.out ? ` · out with #${c.out.experiment} on ${c.out.agent}` : ""}`, form.character);
        if (c.out) o.disabled = true;
        return o;
      }),
      option(NEW, "a new character…", form.character));
  };
  fillCharacters();
  const chosenCharacter = (): string => (form.character === NEW ? form.newCharacter : form.character);

  // ---- a profile made here ----
  const newProfile = h("button", { type: "button", disabled: !control, title: "A profile of your own: a SoloPlay character, or a run of kolbot's scripts with your settings", onclick: () => profileDialog() }, "New profile…");
  const removeProfile = h("button", { type: "button", hidden: true, onclick: async () => {
    const p = profiles.find((x) => x.name === form.profile);
    if (!p?.own || !confirm(`Remove the profile ${p.name}? (Its characters and sessions stay.)`)) return;
    try { await api(`/api/profiles/${p.name}`, undefined, "DELETE"); await reloadProfiles(); } catch (err) { formSaid.className = "error"; formSaid.textContent = (err as Error).message; }
  } }, "Remove this profile");
  function profileDialog(): void {
    const f = { kind: "solo", name: "", class: solo.classes[0]?.name ?? "Paladin", build: "", charName: "", hardcore: false, classic: false, mode: "held", about: "", from: "", config: [] as [string, string][] };
    const said = h("span", { class: "said" });
    const kindSel = h("select", { onchange: () => { f.kind = kindSel.value; draw(); } },
      option("solo", "SoloPlay: a character played from the game's start", f.kind), option("kolbot", "kolbot: its scripts with settings of your own", f.kind));
    const nameIn = h("input", { type: "text", placeholder: "solo-sorc-blizzard", maxLength: 41, spellcheck: false, oninput: () => { f.name = nameIn.value.trim(); } });
    const classSel = h("select", { onchange: () => { f.class = classSel.value; f.build = ""; draw(); } });
    const buildSel = h("select", { onchange: () => { f.build = buildSel.value; draw(); } });
    const buildSaid = h("div", { class: "dim" });
    const charIn = h("input", { type: "text", placeholder: "letters only: Frostine", maxLength: 15, spellcheck: false, oninput: () => { f.charName = charIn.value.trim(); } });
    const hcIn = h("input", { type: "checkbox", onchange: () => { f.hardcore = hcIn.checked; } }), ccIn = h("input", { type: "checkbox", onchange: () => { f.classic = ccIn.checked; } });
    const modeSel2 = h("select", { onchange: () => { f.mode = modeSel2.value; } }, option("held", "held (the lane)", f.mode), option("free", "free (Azahar, the console)", f.mode));
    const aboutIn = h("textarea", { rows: 2, maxLength: 600, placeholder: "What this profile is for, in a line or two", oninput: () => { f.about = aboutIn.value; } });
    const fromSel = h("select", { onchange: () => { f.from = fromSel.value; const b = profiles.find((x) => x.name === f.from); f.config = Object.entries(b?.config ?? {}).map(([k, v]) => [k, JSON.stringify(v)]); if (b?.class) f.class = b.class; draw(); } });
    const rows = h("tbody");
    const soloPart = h("div", { class: "part" }), kolbotPart = h("div", { class: "part" });
    const kolbotProfiles = () => profiles.filter((x) => !x.solo);
    function draw(): void {
      const all = ["Amazon", "Sorceress", "Necromancer", "Paladin", "Barbarian", "Druid", "Assassin"];
      const names = f.kind === "solo" ? solo.classes.map((c) => c.name) : all;
      if (!names.includes(f.class)) f.class = names[0] ?? "Paladin";
      classSel.replaceChildren(...names.map((n) => option(n, n, f.class)));
      const builds = solo.classes.find((c) => c.name === f.class)?.builds ?? [];
      if (!builds.some((b) => b.name === f.build)) f.build = builds[0]?.name ?? "";
      buildSel.replaceChildren(...builds.map((b) => option(b.name, `${b.name}${b.expansionOnly ? " (expansion)" : ""}`, f.build)));
      const b = builds.find((x) => x.name === f.build);
      buildSaid.textContent = b ? b.about || "SoloPlay's file says nothing more of it." : "";
      soloPart.hidden = f.kind !== "solo";
      kolbotPart.hidden = f.kind !== "kolbot";
      fromSel.replaceChildren(option("", "nothing (kolbot's own settings for the class)", f.from), ...kolbotProfiles().map((x) => option(x.name, x.name, f.from)));
      rows.replaceChildren(...f.config.map((row, i) => {
        const k = h("input", { type: "text", value: row[0], placeholder: "Config.TownHP", spellcheck: false, oninput: () => { row[0] = k.value.trim(); } });
        const v = h("input", { type: "text", value: row[1], placeholder: "55, true, \"text\" or [1, 2]", spellcheck: false, oninput: () => { row[1] = v.value.trim(); } });
        return h("tr", null, h("td", null, k), h("td", null, v), h("td", null, h("button", { type: "button", title: "Take this setting out", onclick: () => { f.config.splice(i, 1); draw(); } }, "×")));
      }));
    }
    const save = h("button", { type: "button", class: "primary", onclick: async () => {
      said.className = "said";
      said.textContent = "";
      try {
        const config: Record<string, unknown> = {};
        for (const [k, v] of f.config) {
          if (!k) continue;
          try { config[k] = JSON.parse(v); } catch { throw new Error(`${k}: its value is not a number, true or false, "text" in quotes, or a [list]`); }
        }
        const body = f.kind === "solo"
          ? { kind: "solo", name: f.name, class: f.class, build: f.build, charName: f.charName, hardcore: f.hardcore, classic: f.classic, mode: f.mode, about: f.about }
          : { kind: "kolbot", name: f.name, class: f.class, mode: f.mode, about: f.about, config };
        const r = await api<{ name: string }>("/api/profiles", body);
        dialog.close();
        await reloadProfiles(r.name);
      } catch (err) {
        said.className = "error";
        said.textContent = (err as Error).message;
      }
    } }, "Save the profile");
    soloPart.append(
      h("div", { class: "grid2" },
        h("div", null, h("label", null, "Final build"), buildSel, buildSaid),
        h("div", null, h("label", null, "The character's name in the game"), charIn)),
      h("div", { class: "row" }, h("label", { class: "check" }, hcIn, " hardcore"), h("label", { class: "check" }, ccIn, " classic (no expansion)")),
      solo.available ? "" : h("div", { class: "warn" }, `kolbot-SoloPlay is not fetched here: ${solo.how}`));
    kolbotPart.append(
      h("div", null, h("label", null, "Begin from the settings of"), fromSel),
      h("table", { class: "settings" }, h("thead", null, h("tr", null, h("th", null, "Setting"), h("th", null, "Value"), h("th", null, ""))), rows),
      h("div", { class: "row" }, h("button", { type: "button", onclick: () => { f.config.push(["", ""]); draw(); } }, "Add a setting"),
        h("span", { class: "dim" }, "A setting is a name of kolbot's config (Config.TownHP, Scripts.Baal) and a value. Lines of script of your own are for a profile written by hand.")));
    const dialog = h("dialog", { class: "help profile", onclick: (e: Event) => { if (e.target === dialog) dialog.close(); } },
      h("h3", null, "A profile of your own"),
      h("div", { class: "grid2" },
        h("div", null, h("label", null, "What it runs"), kindSel),
        h("div", null, h("label", null, "The profile's name"), nameIn),
        h("div", null, h("label", null, "Class"), classSel),
        h("div", null, h("label", null, "Made for"), modeSel2)),
      soloPart, kolbotPart,
      h("div", null, h("label", null, "About"), aboutIn),
      h("div", { class: "bar" }, said, h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), save));
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    draw();
    dialog.showModal();
  }
  const entryIn = h("input", { type: "text", value: form.entry, placeholder: "the profile's", oninput: () => { form.entry = entryIn.value.trim(); } });
  const ciaIn = h("input", { type: "text", value: form.cia, placeholder: "the newest under dist/cia", oninput: () => { form.cia = ciaIn.value.trim(); } });
  const formSaid = h("span", { class: "said" });
  const queue = h("button", { class: "primary", disabled: !control || !profiles.length, onclick: async () => {
    queue.disabled = true;
    formSaid.className = "said";
    formSaid.textContent = "";
    try {
      const e = await api<Experiment>("/api/experiments", {
        profile: form.profile, target: form.target, mode: form.mode, seconds: form.seconds, runs: form.runs,
        label: form.label || made(), entry: form.entry || undefined, cia: form.target === "azahar" && form.cia ? form.cia : undefined,
        host: form.target === "console" ? form.host : undefined, port: form.target === "console" ? form.port : undefined,
        character: chosenCharacter() || undefined, fresh: chosenCharacter() && form.fresh ? true : undefined,
        agent: form.agent || undefined, commit: form.agent !== localAgent && form.target === "azahar" && form.commit ? form.commit : undefined,
      });
      formSaid.textContent = `Queued as #${e.id}.`;
      if (form.character === NEW) { form.character = form.newCharacter; form.newCharacter = ""; charNew.value = ""; }
      characters = await api<Character[]>("/api/characters").catch(() => characters);
      fillCharacters();
      await refresh();
    } catch (err) {
      formSaid.className = "error";
      formSaid.textContent = (err as Error).message;
    }
    changed();   // (the button again, by what the form holds)
  } }, "Queue");

  function changed(): void {
    const p = profiles.find((x) => x.name === form.profile);
    const settings = Object.entries(p?.config ?? {});
    // What the profile is for and, when the way chosen is not its own, what goes wrong then; and
    // for a variant, what it sets otherwise than the profile it is a variant of.
    const base = p?.like ? profiles.find((x) => x.name === p.like) : undefined;
    const differs = p && base ? Object.entries(p.config).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(base.config[k])) : [];
    // (replaceChildren writes a null as the word "null": the parts that do not apply are left out)
    about.replaceChildren(...[

      p ? h("div", null, p.about || "This profile says nothing of itself.") : h("div", { class: "error" }, "There are no profiles in tools/lab/profiles."),
      p && p.mode ? h("div", { class: "made" }, "Made for: ", h("b", null, p.mode), p.mode === form.mode ? " (the way chosen)" : null) : null,
      p && p.mode && p.mode !== form.mode
        ? h("div", { class: "warn" }, h("b", null, `This profile is made for ${p.mode}, and ${form.mode} is chosen. `), p.otherwise || "") : null,
      p && base ? h("div", { class: "made" }, `Otherwise than ${base.name}: `,
        differs.map(([k, v], i) => h("span", { class: "mono" }, `${i ? ", " : ""}${k.replace(/^Config\./, "")} ${JSON.stringify(v)} (${JSON.stringify(base.config[k])})`)),
        p.append.length ? h("span", null, `${differs.length ? "; and " : ""}kolbot's wait for what it did: 250 ms (25)`) : null) : null,
      p ? h("details", null,
        h("summary", null, `${p.class ?? "its class"}, ${p.entry ?? "default.dbj"}; ${settings.length} settings${p.append.length ? ` and ${p.append.length} line${p.append.length === 1 ? "" : "s"} of its own` : ""}`),
        h("table", null, h("tbody", null,
          settings.map(([k, v]) => h("tr", null, h("td", { class: "dim mono" }, k), h("td", { class: "mono wrap" }, JSON.stringify(v)))),
          p.append.map((l) => h("tr", null, h("td", { class: "dim" }, "added"), h("td", { class: "mono wrap" }, l)))))) : null
    ].filter((x): x is HTMLElement => x !== null));
    if (!form.label) labelIn.value = made();
    const ok = Number.isInteger(form.seconds) && form.seconds >= 30 && form.seconds <= 14400;
    secondsSaid.textContent = ok ? `= ${mss(form.seconds)}` : "30 to 14400";
    secondsSaid.classList.toggle("error", !ok);
    presets.forEach((b, i) => b.classList.toggle("on", form.seconds === PRESETS[i] * 60));
    ciaIn.disabled = form.target !== "azahar";
    // What the machine chosen can run, and why not the rest.
    const ag = agents.find((a) => a.name === form.agent);
    const far = !!ag && !ag.local;
    const cannot = ag && !(ag.can.targets ?? []).includes(form.target) && (far || form.target !== "console")
      ? (form.target === "console" ? "a console is reached from the lab's own machine" : ag.can.why_not?.[form.target] ?? `it has not said it can run ${form.target}`) : "";
    const commitOk = !form.commit || /^[0-9a-f]{7,40}$/.test(form.commit);
    const atCommit = far && form.target === "azahar";   // a commit's package is built for a run in Azahar
    commitIn.disabled = !atCommit;
    agentSaid.textContent = !ag ? "" : cannot ? `${ag.name} cannot run ${form.target}: ${cannot}`
      : far && !ag.online ? `${ag.name} has not been heard from since ${when(ag.last_seen)}: the experiment waits for it`
      : atCommit && !commitOk ? "the commit: its hash, seven to forty of 0-9 and a-f"
      : atCommit && form.commit ? `runs on ${ag.name}, which builds the package of ${form.commit} first, beside its checkout (an hour and more where it is not built yet)`
      : far ? `runs on ${ag.name}, with its checkout as it stands${form.target === "azahar" ? " and its newest package" : ""}` : "";
    agentSaid.className = cannot || (atCommit && !commitOk) ? "error" : "said";
    const agentBad = !!cannot || (atCommit && !commitOk);
    const con = form.target === "console";
    consoleBox.hidden = !con;
    const hostOk = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(form.host), portOk = Number.isInteger(form.port) && form.port >= 1 && form.port <= 65535;
    consoleSaid.textContent = !con ? "" : !form.host ? "the address the console shows" : !hostOk ? "not an address" : !portOk ? "the port: 1 to 65535" : `the lab will connect to ${form.host}:${form.port}`;
    consoleSaid.classList.toggle("error", con && !!form.host && (!hostOk || !portOk));
    // A character of the lab's own: which, and what is known of it.
    const pNow = profiles.find((x) => x.name === form.profile);
    removeProfile.hidden = !pNow?.own;
    charNew.disabled = form.character !== NEW;
    const cid = chosenCharacter(), c = characters.find((x) => x.id === cid);
    const cidOk = !cid || /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(cid);
    freshIn.disabled = !c;
    let charLine = "";
    if (form.character === NEW && !cid) charLine = "Give the new character a name for the lab (its folder's): letters, digits, - and _.";
    else if (!cidOk) charLine = "Not a name: letters, digits, - and _, beginning with a letter.";
    else if (cid && form.target !== "lane") charLine = "A character of the lab's own is played in the lane so far: choose the lane, or the save as it is.";
    else if (c && form.fresh) charLine = `${c.id} begins anew: a new level-1 ${pNow?.class ?? "character"} made in the game's menus. The one there now is kept aside under its date.`;
    else if (c) charLine = `${c.id} goes on where its last run ended: ${c.name ?? "?"}, ${c.class ?? "?"}${c.level != null ? ` of level ${c.level}` : ""}${c.build ? `, towards ${c.build}` : ""}${c.currentBuild ? ` (now ${c.currentBuild})` : ""}${c.highestDifficulty ? `, ${c.highestDifficulty}` : ""}; ${c.runs} run${c.runs === 1 ? "" : "s"}, ${mss(c.gameSeconds)} of the game.${c.hasSave ? "" : " (No save of it is there: it begins anew.)"}`;
    else if (cid) charLine = `${cid} is new: a level-1 ${pNow?.class ?? "character"}${pNow?.solo ? ` named ${pNow.solo.name}` : ""} made in the game's menus, and its save kept for the next run.`;
    else charLine = pNow?.solo ? "With no character of the lab's own, SoloPlay plays the save as it is (the end-game paladin), and nothing is kept." : "The save as it is; nothing is kept from the run.";
    charSaid.textContent = charLine;
    // (A kept character with a profile that is not its own: another class's or another build's
    // settings over its save. Said, and not queued, unless it begins anew.)
    const other = !!c && c.hasSave && !form.fresh && !!c.profile && c.profile !== form.profile;
    if (other && form.target === "lane") charLine = `${c!.id} was made with the profile ${c!.profile}: choose that profile, another character, or begin it anew with this one.`;
    charSaid.textContent = charLine;
    // (One that is out with an experiment is that experiment's until it has ended.)
    const isOut = !!c?.out;
    if (isOut) charLine = `${c!.id} is out with experiment ${c!.out!.experiment} on ${c!.out!.agent}${c!.out!.status === "queued" ? ", which waits its turn" : ""}: it is back when that one has ended.`;
    charSaid.textContent = charLine;
    const charBad = (form.character === NEW && !cid) || !cidOk || (!!cid && form.target !== "lane") || other || isOut;
    charSaid.classList.toggle("error", charBad);
    queue.disabled = !control || !profiles.length || (con && (!hostOk || !portOk)) || charBad || agentBad;
    // Why it cannot be queued, said beside the button itself: the reason is otherwise under the
    // field it is about, which may be a screen away.
    const why = !control ? "" : !profiles.length ? "There is no profile to run."
      : con && (!hostOk || !portOk) ? "The console's address and port are needed."
      : charBad ? charLine
      : agentBad ? agentSaid.textContent ?? "" : "";
    if (queue.disabled && why) { formSaid.className = "error"; formSaid.textContent = `Not queued yet: ${why}`; formSaid.dataset.why = "1"; }
    else if (formSaid.dataset.why) { formSaid.className = "said"; formSaid.textContent = ""; delete formSaid.dataset.why; }
  }
  changed();

  const field = (name: string, ...kids: (Node | string)[]) => h("div", null, h("label", null, name), ...kids);
  const formCard = h("div", { class: "card form" },
    h("div", { class: "full" }, h("label", null, "Profile"), h("div", { class: "row" }, profileSel, newProfile, removeProfile), about),
    h("div", null, h("label", null, "Machine"), agentSel, agentSaid),
    field("Target", targetSel),
    h("div", null, h("label", null, "Mode ", modeAsk), modeSel, modeHelp),
    field("Seconds", h("div", { class: "row" }, secondsIn, secondsSaid), h("div", { class: "row presets" }, presets)),
    field("Runs", runsIn),
    consoleBox,
    charBox,
    field("Entry script (optional)", entryIn),
    field("CIA, an absolute path (azahar; optional)", ciaIn),
    field("Commit (Azahar on another machine; optional)", commitIn),
    h("div", { class: "full" }, h("label", null, "Label"), labelIn),
    h("div", { class: "full row" }, queue, formSaid));

  // ---- the queue and what came of each ----
  const body = h("tbody");
  const count = h("span", { class: "sub" });
  const said = h("span", { class: "said" });
  let drawn = "", ranCell: HTMLElement | null = null;

  async function act(what: "cancel" | "remove", e: Experiment): Promise<void> {
    said.className = "said";
    said.textContent = "";
    try {
      if (what === "cancel") await api(`/api/experiments/${e.id}/cancel`, {});
      else await api(`/api/experiments/${e.id}`, undefined, "DELETE");
      await refresh();
    } catch (err) {
      said.className = "error";
      said.textContent = (err as Error).message;
    }
  }

  function table(): void {
    const running = list.find((e) => e.status === "running");
    // (The table is made again only when something in it has changed: a row replaced every two
    // seconds would take a click with it. The running one's time is the one cell that always moves.)
    const now = JSON.stringify(list.map(({ progress: _progress, ...e }) => e));
    if (now !== drawn) {
      drawn = now;
      ranCell = null;
      body.replaceChildren(...list.map((e) => {
        const ranTd = h("td", { class: "n" }, ran(e));
        if (e === running) ranCell = ranTd;
        const active = e.status === "queued" || e.status === "running";
        return h("tr", null,
          h("td", null, statusChip(e.status), sinceChip(e)),
          h("td", { class: e.error ? "wrap" : "" }, h("a", { class: "name", href: `#/experiments/${e.id}`, title: "Show its record and its log" }, e.label),
            e.error ? h("small", { class: "error" }, e.error) : null),
          h("td", null, sourceChip(e.target), " ", h("span", { class: "dim" }, e.mode), e.host ? h("small", { class: "mono" }, `${e.host}:${e.port ?? 4777}`) : null),
          h("td", { class: "mono" }, e.profile),
          h("td", { class: "mono" }, e.agent ?? localAgent, e.ran_commit ? h("small", { title: e.ran_dirty ? "its checkout had changes that were not committed" : "its commit" }, `${e.ran_commit.slice(0, 9)}${e.ran_dirty ? "+" : ""}`) : null),
          h("td", { class: "n" }, mss(e.seconds), e.runs > 1 ? h("small", null, `${e.runs} runs`) : null),
          h("td", { class: "n" }, when(e.started)),
          ranTd,
          h("td", null, e.session_id != null && e.session_there ? h("a", { href: `#/session/${e.session_id}` }, `session ${e.session_id}`) : h("span", { class: "dim" }, "–")),
          h("td", null, active
            ? h("button", { disabled: !control, title: control ? "" : "Only from the machine the server runs on", onclick: () => act("cancel", e) }, e.status === "queued" ? "Take out" : "Cancel")
            : h("button", { title: "Takes this row away; its session and its files stay", onclick: () => act("remove", e) }, "Remove")));
      }));
      if (!list.length) body.append(h("tr", null, h("td", { class: "empty", colSpan: 9 }, "No experiment yet. Queue one above.")));
    } else if (ranCell && running) ranCell.textContent = ran(running);
    const waiting = list.filter((e) => e.status === "queued").length;
    count.textContent = `${running ? "one running" : "none running"}, ${waiting} waiting, ${list.length} in all`;
  }

  // ---- the one watched ----
  const slot = h("div");
  const idle = h("div", { class: "card empty" }, "Nothing is running.");
  slot.append(idle);
  let view: View | null = null, shown = "";

  async function watch(): Promise<void> {
    const running = list.find((e) => e.status === "running");
    // The one asked for by the address; else the one running; else the one that was being watched
    // when it ended, so its end is seen.
    const want = (pinned != null ? list.find((e) => e.id === pinned) : undefined) ?? running ?? (view ? list.find((e) => e.id === view!.id) : undefined);
    if (!want) {
      view = null;
      idle.textContent = pinned != null ? `There is no experiment ${pinned}.` : "Nothing is running.";
      if (slot.firstChild !== idle) slot.replaceChildren(idle);
      return;
    }
    // (One that is over does not change: it is asked for once.)
    const sig = `${want.id}:${want.status}:${want.session_id}`;
    if (view?.id === want.id && want.status !== "running" && sig === shown) return;
    const d = await api<ExperimentDetail>(`/api/experiments/${want.id}?tail=${TAIL}`);
    if (view?.id !== want.id) {
      view = makeView(want.id, control, (what, e) => { act(what, e); });
      slot.replaceChildren(view.el);
    }
    view.show(d);
    shown = `${d.experiment.id}:${d.experiment.status}:${d.experiment.session_id}`;
  }

  let busy = false;
  async function refresh(): Promise<void> {
    list = await api<Experiment[]>("/api/experiments");
    table();
    void reloadAgents();
    // (And the characters: which is out, and what a run that ended has made of one.)
    void api<Character[]>("/api/characters").then((next) => {
      const key = (l: Character[]) => JSON.stringify(l.map((c) => [c.id, c.runs, c.level, c.out?.experiment ?? 0, c.out?.status ?? ""]));
      if (key(next) === key(characters)) return;
      characters = next;
      fillCharacters();
      changed();
    }).catch(() => {});
    await watch();
  }

  // ---- the machines: what each is, and what it can run ----
  const agentsBody = h("tbody");
  const gib = (mb?: number | null) => (mb ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : "–");
  function fillAgents(): void {
    agentsBody.replaceChildren(...agents.map((a) => {
      const sp = a.spec, cannot = Object.entries(a.can.why_not ?? {});
      const state = a.running != null ? h("a", { class: "chip run", href: `#/experiments/${a.running}` }, `runs #${a.running}`)
        : a.local || a.online ? h("span", { class: "chip ok" }, "free") : h("span", { class: "chip", title: `last heard from ${when(a.last_seen)}` }, "not heard from");
      return h("tr", null,
        h("td", null, h("b", { class: "mono" }, a.name), a.local ? h("small", null, "this lab's own") : h("small", null, `since ${when(a.registered)}`)),
        h("td", null, state),
        h("td", null, (a.can.targets ?? []).join(", ") || h("span", { class: "dim" }, "nothing"),
          cannot.length ? h("small", { class: "wrap" }, cannot.map(([t, why]) => `${t}: ${why}`).join("; ")) : null),
        h("td", null, sp.cpu?.model?.replace(/\(R\)|\(TM\)/g, "") ?? h("span", { class: "dim" }, "not said yet"),
          h("small", null, [sp.cpu?.cores ? `${sp.cpu.cores} cores${sp.cpu.performance_cores ? ` (${sp.cpu.performance_cores} fast)` : ""}` : null, sp.arch, sp.virtual ? "a machine inside another" : null].filter(Boolean).join(" · "))),
        h("td", { class: "n" }, gib(sp.memory_mb), sp.docker ? h("small", { title: "What Docker has of it, where the lanes run" }, `Docker ${gib(sp.docker.memory_mb)}, ${sp.docker.cpus ?? "?"} cores`) : null),
        h("td", null, (sp.gpus?.length ? sp.gpus : sp.gpu ? [sp.gpu] : []).map((g, i) => h("div", { class: i ? "dim" : "" }, g)),
          !(sp.gpus?.length || sp.gpu) ? h("span", { class: "dim" }, "–") : null, h("small", null, [sp.os?.platform, sp.os?.version].filter(Boolean).join(" "))),
        h("td", null, sp.azahar ? `Azahar ${sp.azahar.version ?? "?"}` : h("span", { class: "dim" }, "no Azahar"), h("small", null, sp.docker ? `Docker ${sp.docker.version}` : "no Docker")),
        h("td", { class: "n", title: `One core's time for a fixed piece of work (${sp.bench?.work ?? "not measured"}): less is faster. Beside a machine's results, never a correction of them.` }, sp.bench?.single_ms != null ? `${sp.bench.single_ms} ms` : "–"),
        h("td", { class: "n", title: "The same five minutes on every machine (the Baal run in Azahar, a named commit's package): frames per 10 s. What the machine is, beside its results, never a correction of them." },
          a.baseline?.frames_median != null ? [h("a", { href: `#/experiments/${a.baseline.experiment}` }, num(a.baseline.frames_median, 0)),
            h("small", null, `${num(a.baseline.frames_p10 ?? null, 0)}–${num(a.baseline.frames_p90 ?? null, 0)} · ${(a.baseline.commit ?? "").slice(0, 9)}`),
            a.baseline_stale ? h("small", { class: "error", title: "Its Azahar, its processor, its system or its graphics is another now" }, "of what it was: measure again") : null] : "–",
          h("small", null, h("button", { type: "button", class: "chip", disabled: !control || !(a.can.targets ?? []).includes("azahar"), onclick: async () => {
            const commit = (window.prompt(`The commit whose package ${a.name}'s baseline is run with (the same on every machine):`, agents.find((x) => x.baseline?.commit)?.baseline?.commit ?? "") ?? "").trim();
            if (!commit) return;
            try { await api(`/api/agents/${encodeURIComponent(a.name)}/baseline`, { commit }); } catch (e) { window.alert((e as Error).message); }
          } }, a.baseline ? "again" : "measure"))),
        h("td", { class: "mono" }, sp.repo?.commit ? `${sp.repo.commit.slice(0, 9)}${sp.repo.dirty ? "+" : ""}` : "–", sp.repo?.branch ? h("small", null, sp.repo.branch) : null,
          // Its own update (#224): its checkout pulled and the agent started again, asked for here.
          a.local ? null : h("small", null,
            a.update_asked != null ? h("span", { class: "chip", title: `asked ${when(a.update_asked)}: it does it when it has no work` }, "update asked")
              : h("button", { type: "button", class: "chip", disabled: !own, title: "Its checkout pulled (its own branch, fast-forward only) and the agent started again, when it next has no work", onclick: async () => {
                if (!window.confirm(`Ask ${a.name} to pull its checkout and start again?`)) return;
                try { await api(`/api/agents/${encodeURIComponent(a.name)}/update`, {}); } catch (e) { window.alert((e as Error).message); }
              } }, "update")),
          a.updated ? h("small", { class: a.updated.ok ? "dim" : "error", title: a.updated.said },
            `${when(a.updated.at)}: ${a.updated.ok ? (a.updated.from === a.updated.to ? "nothing new" : `${a.updated.from.slice(0, 9)} to ${a.updated.to.slice(0, 9)}`) : "not updated"}${a.updated.ok && !a.updated.restarts ? ", not started again" : ""}`) : null));
    }));
  }
  const agentsCard = h("div", { class: "card scroll" }, h("table", { class: "agents" },
    h("thead", null, h("tr", null, h("th", null, "Machine"), h("th", null, ""), h("th", null, "Can run"), h("th", null, "Processor"), h("th", { class: "n" }, "Memory"),
      h("th", null, "Graphics", h("small", null, "system")), h("th", null, "Has"), h("th", { class: "n" }, "One core", h("small", null, "fixed work")), h("th", { class: "n" }, "Baseline", h("small", null, "frames / 10 s")), h("th", null, "Checkout"))),
    agentsBody),
    h("div", { class: "dim", style: "padding:10px 14px 12px" }, "Another machine joins with ", h("span", { class: "mono" }, "node src/agent/main.ts --server <this lab's address>"),
      " in its own checkout's tools/lab, with a token of its own made here: ", h("a", { href: "#/agents" }, "the Agents page"), " has the steps, and each machine with what it can do. A machine with no game files of its own is given the lab's at its start."));
  fillAgents();
  const reloadAgents = async () => {
    const next = await api<Agent[]>("/api/agents").catch(() => null);
    if (!next) return;
    const names = (l: Agent[]) => l.map((a) => `${a.name}:${a.online}:${(a.can.targets ?? []).join()}`).join("|");
    const listChanged = names(next) !== names(agents);
    agents = next;
    fillAgents();
    if (listChanged) {
      if (!agents.some((a) => a.name === form.agent)) form.agent = localAgent;
      agentSel.replaceChildren(...agents.map((a) => option(a.name, agentText(a), form.agent)));
      changed();
    }
  };

  const root = h("div", null,
    h("div", { class: "head" }, h("h1", null, "Experiments"), count, h("span", { class: "spacer" }),
      pinned != null ? h("a", { href: "#/experiments" }, "← the one running") : null),
    control ? null : h("div", { class: "card notice" },
      h("b", null, "Watching only. "),
      "This server listens beyond its own machine (it was started with --host), and experiments are started and cancelled only from that machine: ",
      "open the dashboard there, or start the server with --allow-remote-control to allow it from here. The queue, the one running and its log can be watched all the same."),
    h("h2", null, pinned != null ? `Experiment ${pinned}` : "Running"), slot,
    h("h2", null, "Start one"), formCard, charCard,
    h("h2", null, "Machines ", h("small", { class: "dim" }, "the lab's own, and the agents that have registered")), agentsCard,
    h("h2", null, "Queue and history"),
    h("div", { class: "bar" }, h("span", { class: "dim" }, "One runs at a time on a machine; the others for it wait their turn, the oldest first."), h("span", { class: "spacer" }), said),
    h("div", { class: "card scroll" }, h("table", null,
      h("thead", null, h("tr", null, h("th", null, "Status"), h("th", null, "Label"), h("th", null, "Target", h("small", null, "mode")), h("th", null, "Profile"), h("th", null, "Machine"),
        h("th", { class: "n" }, "Asked", h("small", null, "m:ss")), h("th", { class: "n" }, "Started"), h("th", { class: "n" }, "Ran", h("small", null, "m:ss")),
        h("th", null, "Session"), h("th", null, ""))),
      body)));

  table();
  await watch().catch(() => {});

  // Asked again every two seconds for as long as this page is the one shown (and the tab is looked
  // at). The page is put in the document after this function returns: until it has been seen
  // there, a few turns are waited.
  let seen = false, waited = 0;
  const timer = setInterval(async () => {
    if (root.isConnected) seen = true;
    else if (seen || ++waited > 5) { clearInterval(timer); return; }
    if (!seen || busy || document.hidden) return;
    busy = true;
    try {
      await refresh();
      if (said.dataset.lost) { said.textContent = ""; delete said.dataset.lost; }
    } catch (err) {
      said.className = "error";
      said.dataset.lost = "1";
      said.textContent = `The server does not answer: ${(err as Error).message}`;
    }
    busy = false;
  }, EVERY_MS);

  return root;
}
