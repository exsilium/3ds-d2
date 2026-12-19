// Experiments: bot sessions started from here. A form queues one; the server runs them one at a
// time; the one running is watched as it goes (the bot's state, the game's picture as last taken,
// its record as charts, the controller's log), asked for again every two seconds while this page is open; the queue and what
// came of each are in a table under it. #/experiments/<id> shows that one in place of the running one.
import { api, h, num, mss, when, areaName, sourceChip } from "../lib.ts";
import type { Experiment, ExperimentDetail, Profile, BotRecord, Shot } from "../lib.ts";
import { reason, shortReason, thumb, openViewer } from "../shots.ts";
import type { Viewer } from "../shots.ts";
import { TimeGroup, timeChart, spanLane } from "../charts.ts";
import type { Span } from "../charts.ts";

const EVERY_MS = 2000;
const TAIL = 400;                       // lines of lab.log kept in the box
const PRESETS = [5, 10, 20, 40];        // minutes
const defaultMode = (target: string) => (target === "lane" ? "held" : "free");

// The form's choices, kept while the dashboard is open: a look at a session and back keeps them.
// (An empty label is the one made from the choices.)
const form = { profile: "", target: "lane", mode: "held", seconds: 600, runs: 1, label: "", entry: "", cia: "", host: "", port: 4777 };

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
      why),
    seen, charts, noRecord,
    h("div", { class: "card", style: "margin-top:8px" },
      h("header", { class: "loghead" }, h("span", { class: "dim" }, "lab.log, its last lines"), h("span", { class: "spacer" }), toEnd),
      box));

  return { id, el, show(d) {
    const e = d.experiment;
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
  const [profiles, meta, first] = await Promise.all([
    api<Profile[]>("/api/profiles"), api<{ control: boolean }>("/api/meta"), api<Experiment[]>("/api/experiments"),
  ]);
  const control = meta.control !== false;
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
  const profileSel = h("select", { onchange: () => { form.profile = profileSel.value; profileChosen = true; changed(); } },
    profiles.map((p) => option(p.name, p.mode ? `${p.name} (for ${p.mode})` : p.name, form.profile)));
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
      });
      formSaid.textContent = `Queued as #${e.id}.`;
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
    const con = form.target === "console";
    consoleBox.hidden = !con;
    const hostOk = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(form.host), portOk = Number.isInteger(form.port) && form.port >= 1 && form.port <= 65535;
    consoleSaid.textContent = !con ? "" : !form.host ? "the address the console shows" : !hostOk ? "not an address" : !portOk ? "the port: 1 to 65535" : `the lab will connect to ${form.host}:${form.port}`;
    consoleSaid.classList.toggle("error", con && !!form.host && (!hostOk || !portOk));
    queue.disabled = !control || !profiles.length || (con && (!hostOk || !portOk));
  }
  changed();

  const field = (name: string, ...kids: (Node | string)[]) => h("div", null, h("label", null, name), ...kids);
  const formCard = h("div", { class: "card form" },
    h("div", { class: "full" }, h("label", null, "Profile"), profileSel, about),
    field("Target", targetSel),
    h("div", null, h("label", null, "Mode ", modeAsk), modeSel, modeHelp),
    field("Seconds", h("div", { class: "row" }, secondsIn, secondsSaid), h("div", { class: "row presets" }, presets)),
    field("Runs", runsIn),
    consoleBox,
    field("Entry script (optional)", entryIn),
    field("CIA, an absolute path (azahar; optional)", ciaIn),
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
          h("td", null, statusChip(e.status)),
          h("td", { class: e.error ? "wrap" : "" }, h("a", { class: "name", href: `#/experiments/${e.id}`, title: "Show its record and its log" }, e.label),
            e.error ? h("small", { class: "error" }, e.error) : null),
          h("td", null, sourceChip(e.target), " ", h("span", { class: "dim" }, e.mode), e.host ? h("small", { class: "mono" }, `${e.host}:${e.port ?? 4777}`) : null),
          h("td", { class: "mono" }, e.profile),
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
    await watch();
  }

  const root = h("div", null,
    h("div", { class: "head" }, h("h1", null, "Experiments"), count, h("span", { class: "spacer" }),
      pinned != null ? h("a", { href: "#/experiments" }, "← the one running") : null),
    control ? null : h("div", { class: "card notice" },
      h("b", null, "Watching only. "),
      "This server listens beyond its own machine (it was started with --host), and experiments are started and cancelled only from that machine: ",
      "open the dashboard there, or start the server with --allow-remote-control to allow it from here. The queue, the one running and its log can be watched all the same."),
    h("h2", null, pinned != null ? `Experiment ${pinned}` : "Running"), slot,
    h("h2", null, "Start one"), formCard,
    h("h2", null, "Queue and history"),
    h("div", { class: "bar" }, h("span", { class: "dim" }, "One runs at a time; the others wait their turn, the oldest first."), h("span", { class: "spacer" }), said),
    h("div", { class: "card scroll" }, h("table", null,
      h("thead", null, h("tr", null, h("th", null, "Status"), h("th", null, "Label"), h("th", null, "Target", h("small", null, "mode")), h("th", null, "Profile"),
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
