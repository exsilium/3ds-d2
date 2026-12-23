// The sessions: one row each with its summary, filtered by build and source, sorted by any column,
// grouped by build if asked; two or more picked go to a comparison.
import { api, h, num, mss, when, sourceChip, buildName } from "../lib.ts";
import type { SessionSummary } from "../lib.ts";
import { sparkline } from "../charts.ts";
import { shotCount } from "../shots.ts";

interface Col {
  key: string;
  label: string;
  sub?: string;                                   // the unit, under the label
  title?: string;
  n?: boolean;                                    // a figure: right-aligned, monospace
  value?: (s: SessionSummary) => number | string | null;   // what it sorts by
  cell: (s: SessionSummary) => Node | string;
}

const COLS: Col[] = [
  { key: "label", label: "Session", value: (s) => s.label.toLowerCase(),
    cell: (s) => h("span", null, h("a", { class: "name", href: `#/session/${s.id}` }, s.label),
      s.outcome && s.outcome !== "closed" ? h("span", { class: "chip end " + (s.outcome === "out of memory" ? "end-oom" : s.outcome === "crash" ? "end-crash" : "end-fatal"), style: "margin-left:6px", title: "how the run ended" }, s.outcome) : null,
      s.tags.map((t) => h("span", { class: "chip tag", style: "margin-left:4px" }, t)),
      // (A bot's run leaves pictures of the game: how many, by the session's name.)
      shotCount(s.shots ?? 0, s.clips ?? 0)) },
  { key: "source", label: "Source", value: (s) => s.source, cell: (s) => sourceChip(s.source) },
  { key: "machine", label: "Machine", title: "The machine it was measured on (a console's session is the console's own measure)", value: (s) => machineOf(s),
    cell: (s) => (machineOf(s) ? h("span", { class: "mono" }, machineOf(s)) : h("span", { class: "dim" }, "–")) },
  { key: "build", label: "Build", value: (s) => s.build_id ?? "", cell: (s) => buildName(s) },
  // (The lane's log has no time of its own: a lane's session goes by when it was taken in, shown dim,
  // so that the newest are first whatever they ran on. Without it they sorted last, as if oldest.)
  { key: "started", label: "Started", n: true, value: (s) => s.started_at ?? s.ingested_at,
    cell: (s) => s.started_at ? when(s.started_at) : h("span", { class: "dim", title: "The log has no time of its own: when the session was taken in" }, when(s.ingested_at)) },
  { key: "play", label: "Play", sub: "m:ss", n: true, title: "Time in windows with frame statistics (ten seconds each)", value: (s) => s.summary.play_s, cell: (s) => (s.summary.windows ? mss(s.summary.play_s) : "–") },
  { key: "frames", label: "Frames / 10 s", sub: "median", n: true, value: (s) => s.summary.frames_median, cell: (s) => num(s.summary.frames_median, 0) },
  { key: "p10", label: "", sub: "p10", n: true, title: "One window in ten had fewer frames than this", value: (s) => s.summary.frames_p10, cell: (s) => num(s.summary.frames_p10, 0) },
  { key: "spark", label: "", sub: "over the session", cell: () => "" },
  { key: "share50", label: "≤ 50 ms", sub: "% of frames", n: true, value: (s) => s.summary.share50, cell: (s) => num(s.summary.share50, 1) },
  { key: "over250", label: "> 250 ms", sub: "frames", n: true, value: (s) => (s.summary.windows ? s.summary.over250_total : null), cell: (s) => (s.summary.windows ? num(s.summary.over250_total) : "–") },
  { key: "sprites", label: "Sprites", sub: "in / out", n: true, value: (s) => (s.summary.windows ? s.summary.sprites_in : null),
    cell: (s) => (s.summary.windows ? `${num(s.summary.sprites_in)} / ${num(s.summary.sprites_out)}` : "–") },
  { key: "decode", label: "Decode", sub: "s", n: true, value: (s) => (s.summary.windows ? s.summary.decode_s : null), cell: (s) => (s.summary.windows ? num(s.summary.decode_s, 1) : "–") },
  { key: "snd", label: "Sound loads", sub: "per 10 s", n: true, value: (s) => s.summary.snd_loads_per10, cell: (s) => num(s.summary.snd_loads_per10, 1) },
  { key: "late", label: "", sub: "> 250 ms", n: true, title: "Sound loads that took over 250 ms", value: (s) => (s.summary.snd_loads_per10 == null ? null : s.summary.snd_late), cell: (s) => (s.summary.snd_loads_per10 == null ? "–" : num(s.summary.snd_late)) },
  { key: "pool", label: "Pool free", sub: "median KiB", n: true, value: (s) => s.summary.pool_free_median, cell: (s) => num(s.summary.pool_free_median) },
  { key: "poolmin", label: "", sub: "least KiB", n: true, value: (s) => s.summary.pool_free_min, cell: (s) => num(s.summary.pool_free_min) },
];

// What the page remembers while the dashboard is open: a look at a session and back keeps the
// filter, the order and the sessions picked.
// (A session whose log named no build still has to be a choice of the build filter that is not "all".)
const NONE = "(none)";
const buildOf = (s: SessionSummary) => s.build_id ?? NONE;
const machineOf = (s: SessionSummary) => (s.source === "console" ? "console" : s.agent ?? "");
const state = { build: "", source: "", machine: "", text: "", sort: "started", down: true, grouped: false, picked: new Set<number>() };

export async function sessionsPage(): Promise<HTMLElement> {
  let sessions = await api<SessionSummary[]>("/api/sessions");
  for (const id of state.picked) if (!sessions.some((s) => s.id === id)) state.picked.delete(id);

  const body = h("tbody");
  const count = h("span", { class: "sub" });
  const compare = h("button", { class: "primary", onclick: () => { location.hash = `#/compare/${[...state.picked].join(",")}`; } }, "Compare");
  const clear = h("button", { onclick: () => { state.picked.clear(); fill(); } }, "Clear");
  const headRow = h("tr");

  const option = (value: string, text: string, chosen: string) => h("option", { value, selected: value === chosen }, text);
  const buildSel = h("select", { onchange: (e: Event) => { state.build = (e.target as HTMLSelectElement).value; fill(); } });
  const sourceSel = h("select", { onchange: (e: Event) => { state.source = (e.target as HTMLSelectElement).value; fill(); } });
  const machineSel = h("select", { title: "Figures of different machines are not set against each other", onchange: (e: Event) => { state.machine = (e.target as HTMLSelectElement).value; fill(); } });
  const selects = () => {
    const machines = [...new Set(sessions.map(machineOf))].sort();
    machineSel.replaceChildren(option("", "All machines", state.machine), ...machines.map((m) => option(m || NONE, m || "not known", state.machine)));
    machineSel.hidden = machines.length < 2;
    const builds = [...new Set(sessions.map(buildOf))].sort();
    buildSel.replaceChildren(option("", `All builds (${builds.length})`, state.build), ...builds.map((b) => option(b, b === NONE ? "no build id" : b, state.build)));
    const sources = [...new Set(sessions.map((s) => s.source))].sort();
    sourceSel.replaceChildren(option("", "All sources", state.source), ...sources.map((s) => option(s, s, state.source)));
  };

  function head(): void {
    headRow.replaceChildren(h("th", null, ""), ...COLS.map((c) => {
      const on = state.sort === c.key;
      return h("th", {
        class: `${c.n ? "n " : ""}${c.value ? "sort" : ""}`, title: c.title,
        "aria-sort": on ? (state.down ? "descending" : "ascending") : undefined,
        onclick: c.value ? () => { state.down = on ? !state.down : c.n === true; state.sort = c.key; fill(); } : undefined,
      }, c.label, c.value ? h("span", { class: "arrow" }, on ? (state.down ? "↓" : "↑") : "") : null, c.sub ? h("small", null, c.sub) : null);
    }));
  }

  function fill(): void {
    head();
    const text = state.text.trim().toLowerCase();
    const shown = sessions.filter((s) =>
      (!state.build || buildOf(s) === state.build) && (!state.source || s.source === state.source) &&
      (!state.machine || (machineOf(s) || NONE) === state.machine) &&
      (!text || [s.label, s.build_id ?? "", s.notes, s.environment ?? "", ...s.tags].some((x) => x.toLowerCase().includes(text))));
    const col = COLS.find((c) => c.key === state.sort) ?? COLS[0];
    const dir = state.down ? -1 : 1;
    shown.sort((a, b) => {
      const x = col.value!(a), y = col.value!(b);
      // A session without the figure goes last, whichever way the column is sorted.
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
      return x < y ? -dir : x > y ? dir : b.id - a.id;
    });
    // One scale for every row's sparkline, so a tall one is a quick session and not a zoomed one.
    const max = Math.max(1, ...sessions.flatMap((s) => s.spark));
    const row = (s: SessionSummary) => h("tr", { class: state.picked.has(s.id) ? "picked" : "" },
      h("td", null, h("input", {
        type: "checkbox", checked: state.picked.has(s.id), "aria-label": `pick ${s.label} for a comparison`,
        onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) state.picked.add(s.id); else state.picked.delete(s.id); fill(); },
      })),
      ...COLS.map((c) => h("td", { class: c.n ? "n" : "" }, c.key === "spark" ? sparkline(s.spark, max) : c.cell(s))));

    body.replaceChildren();
    if (state.grouped) {
      // Builds in the order their first session has in the sort.
      const order = [...new Set(shown.map(buildOf))];
      for (const b of order) {
        const mine = shown.filter((s) => buildOf(s) === b);
        body.append(h("tr", { class: "group" }, h("td", { colSpan: COLS.length + 1 },
          h("span", { class: "mono" }, b === NONE ? "no build id" : b), `  ·  ${mine.length} session${mine.length === 1 ? "" : "s"}`,
          mine[0].version ? `  ·  ${mine[0].version}` : "", mine[0].cpu ? `  ·  ${mine[0].cpu}` : "")));
        body.append(...mine.map(row));
      }
    } else body.append(...shown.map(row));
    if (!shown.length)
      body.append(h("tr", null, h("td", { class: "empty", colSpan: COLS.length + 1 },
        sessions.length ? "No session matches the filter." : "No sessions yet. Ingest a log below, or: node src/dash/ingest.ts <game.log or a directory>")));

    count.textContent = `${shown.length} of ${sessions.length}`;
    const n = state.picked.size;
    compare.disabled = n < 2 || n > 8;
    compare.textContent = n < 2 ? "Compare (pick two or more)" : n > 8 ? "Compare (eight at most)" : `Compare ${n}`;
    clear.hidden = n === 0;
  }

  // Ingesting from the page: a path on this machine, read by the server.
  const pathIn = h("input", { type: "text", placeholder: "/absolute/path/to/game.log, or a directory of them", style: "flex:1 1 320px" });
  const labelIn = h("input", { type: "text", placeholder: "label (optional)", style: "flex:0 1 160px" });
  const said = h("div", { class: "said mono", style: "white-space:pre-wrap; margin-top:6px" });
  const ingest = h("button", { onclick: async () => {
    if (!pathIn.value.trim()) return;
    ingest.disabled = true;
    said.className = "said mono";
    said.textContent = "Reading…";
    try {
      const r = await api<{ ingested: { line: string }[] }>("/api/ingest", { path: pathIn.value.trim(), label: labelIn.value.trim() || undefined });
      said.textContent = r.ingested.length ? r.ingested.map((x) => x.line).join("\n") : "No game.log under that directory.";
      sessions = await api<SessionSummary[]>("/api/sessions");
      selects();
      fill();
    } catch (e) {
      said.className = "error mono";
      said.textContent = (e as Error).message;
    }
    ingest.disabled = false;
  } }, "Ingest");

  selects();
  fill();
  return h("div", null,
    h("div", { class: "head" }, h("h1", null, "Sessions"), count),
    h("div", { class: "bar" },
      buildSel, sourceSel, machineSel,
      h("input", { type: "search", placeholder: "label, build, tag, note", value: state.text, style: "flex:0 1 220px",
        oninput: (e: Event) => { state.text = (e.target as HTMLInputElement).value; fill(); } }),
      h("label", null, h("input", { type: "checkbox", checked: state.grouped, onchange: (e: Event) => { state.grouped = (e.target as HTMLInputElement).checked; fill(); } }), "group by build"),
      h("span", { class: "spacer" }), clear, compare),
    h("div", { class: "card scroll" }, h("table", null, h("thead", null, headRow), body)),
    h("h2", null, "Ingest a log"),
    h("div", { class: "card", style: "padding:10px 12px" }, h("div", { class: "bar", style: "margin:0" }, pathIn, labelIn, ingest), said));
}
