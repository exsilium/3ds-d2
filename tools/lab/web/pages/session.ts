// One session: what it ran on, its headline figures, its ten-second windows as charts over one
// time axis with the events marked on it, a bot's record under them where a bot played, the run's
// pictures at their moments on that axis and all of them in a strip, and the label, notes and tags
// a person gives it.
import { api, h, num, mss, when, kib, bytes, sourceChip, orb, areaName } from "../lib.ts";
import type { SessionDetail, Columns, LabEvent, Shot } from "../lib.ts";
import { TimeGroup, timeChart, eventLanes, spanLane, pinLane, kindRank } from "../charts.ts";
import type { ChartOpts, Series, Span, Pin } from "../charts.ts";
import { SORTS, sortOf, rankOf, reason, shortReason, thumb, openViewer } from "../shots.ts";

const MiB = (v: number) => num(v, v >= 100 ? 0 : 1);

// A pause (HOME, the lid) can be longer than the play around it, and on the game's clock it would
// take most of every chart. The charts' axis is the time played instead: the clock with each pause
// cut down to a sliver, which is shaded. `at` takes a time of the clock to its place on that axis.
const PAUSE = 60, SLIVER = 30;
function playedAxis(clock: number[]): { axis: number[]; pauses: [number, number][]; at: (t: number) => number; clockAt: (x: number) => number } {
  const axis: number[] = [], pauses: [number, number][] = [];
  clock.forEach((t, i) => {
    if (i === 0) { axis.push(Math.min(t, 10)); return; }
    const dt = t - clock[i - 1];
    if (dt > PAUSE) pauses.push([axis[i - 1] + 10, axis[i - 1] + 10 + SLIVER]);
    axis.push(axis[i - 1] + (dt > PAUSE ? 10 + SLIVER : Math.max(0, dt)));
  });
  // The last window at or before a time, then as far past it as the time is, but never into the next.
  const at = (t: number) => {
    if (!clock.length) return t;
    let i = 0;
    while (i < clock.length - 1 && clock[i + 1] <= t) i++;
    if (t < clock[0]) return Math.max(0, axis[0] - (clock[0] - t));
    const room = i < clock.length - 1 ? axis[i + 1] - axis[i] : 10;
    return axis[i] + Math.min(t - clock[i], Math.max(0, room - 1));
  };
  const clockAt = (x: number) => {
    let i = 0;
    while (i < axis.length - 1 && axis[i + 1] <= x) i++;
    return clock.length ? clock[i] + Math.min(x - axis[i], 10) : x;
  };
  return { axis, pauses, at, clockAt };
}

// The charts, top to bottom. Each has one unit and one axis; a pair of measures in different units
// is two charts. A chart whose columns the log did not have is left out.
function charts(w: Columns, t: number[]): ChartOpts[] {
  const c = (k: string) => w[k] as (number | null)[] | undefined;
  const inMiB = (s: Series | null): Series | null => s && { ...s, values: s.values.map((v) => (v == null ? null : v / 1024)) };
  const line = (name: string, key: string, color: string, more: Partial<Series> = {}): Series | null =>
    c(key) ? { name, color, values: c(key)!, ...more } : null;
  const limit = (name: string, key: string): Series | null => line(name, key, "var(--ink2)", { style: "step", dashed: true });
  const some = (...s: (Series | null)[]) => s.filter((x): x is Series => x != null);
  const out: (ChartOpts | null)[] = [
    { title: "Frames", unit: "per 10 s", t, height: 150, series: some(line("frames", "frames", "var(--s1)")) },
    c("f50") ? {
      title: "Frame times", unit: "frames per 10 s, by how long each took", t, stacked: true, height: 150,
      series: some(line("≤ 50 ms", "f50", "var(--o1)"), line("≤ 100 ms", "f100", "var(--o2)"), line("≤ 250 ms", "f250", "var(--o3)"), line("> 250 ms", "fbig", "var(--o4)")),
    } : null,
    { title: "Longest frame", unit: "ms", t, height: 104, series: some(line("longest", "longest_ms", "var(--s1)")) },
    { title: "Sprite cache", unit: "MiB", t, fmt: MiB, series: some(inMiB(line("in use", "cache_use", "var(--s1)")), inMiB(limit("limit", "cache_cap"))) },
    { title: "Sprites in and out of the cache", unit: "per 10 s", t, height: 110, series: some(line("in", "sprites_in", "var(--s1)"), line("out", "sprites_out", "var(--s2)")) },
    { title: "Decoding and waiting on files", unit: "ms per 10 s", t,
      series: some(line("sprite decode", "decode_ms", "var(--s1)"), line("frame thread waiting on files", "file_wait_ft_ms", "var(--s2)")) },
    { title: "Sound loads", unit: "per 10 s", t, height: 110, series: some(line("for a play", "snd_loads", "var(--s1)"), line("over 250 ms", "snd_over250", "var(--s2)")) },
    { title: "Sound memory", unit: "MiB", t, height: 96, fmt: MiB, series: some(inMiB(line("held at most", "snd_held_kib", "var(--s1)")), inMiB(limit("limit", "snd_cap_kib"))) },
    { title: "Memory free", unit: "MiB", t, height: 150, fmt: MiB,
      series: some(inMiB(line("pool", "pool_free", "var(--s1)")), inMiB(line("linear", "sys_linear", "var(--s2)")), inMiB(line("system", "sys_sys", "var(--s3)")), inMiB(line("heap room", "heap_room", "var(--s4)"))) },
  ];
  return out.filter((o): o is ChartOpts => o != null && o.series.length > 0);
}

// The bot's record is among the session's events: a line a second of kind "bot" with no words,
// its figures in the data (area, hp, hpmax, mp, mpmax, near, kills, dead). Those are charts, not
// events; what a line says happened (an area entered, a death, standing still) is an event.
const isRecord = (e: LabEvent) => e.kind === "bot" && !e.text && typeof e.data?.hp === "number";
function happened(e: LabEvent): string | null {
  const d = e.data ?? {};
  const parts: string[] = [];
  if (typeof d.entered === "number") parts.push(`entered ${areaName(d.entered)}`);
  if (d.died === true) parts.push("died");
  if (d.stuck && typeof d.stuck === "object") parts.push(`stood still for ${num((d.stuck as { secs?: number }).secs ?? null)} s`);
  return parts.length ? parts.join("; ") : null;
}

// The record as charts on the session's axis: life and mana as shares of their most, the monsters
// near, the kills; and the areas gone through, which the charts mark with a line at each change.
function botCharts(record: LabEvent[], at: (t: number) => number): { spans: Span[]; charts: ChartOpts[] } {
  const t = record.map((e) => at(e.t));
  const col = (k: string) => record.map((e) => (typeof e.data?.[k] === "number" ? (e.data[k] as number) : null));
  const share = (v: (number | null)[], max: (number | null)[]) => v.map((x, i) => (x == null || !max[i] ? null : (100 * x) / (max[i] as number)));
  const spans: Span[] = [];
  let last: number | null = null;
  col("area").forEach((a, i) => {
    if (a == null || a === last) return;
    last = a;
    spans.push({ t: t[i], name: areaName(a) });
  });
  const marks = spans.slice(1).map((x) => x.t);
  const pct = (v: number) => `${num(v, 0)}%`;
  return { spans, charts: [
    { title: "Bot: life and mana", unit: "% of the most", t, marks, height: 120, fmt: pct,
      series: [{ name: "life", color: "var(--life)", values: share(col("hp"), col("hpmax")) }, { name: "mana", color: "var(--mana)", values: share(col("mp"), col("mpmax")) }] },
    { title: "Bot: monsters near", unit: "count", t, marks, height: 96, series: [{ name: "near", color: "var(--s1)", values: col("near") }, { name: "champions", color: "var(--s2)", values: col("champions") }] },
    { title: "Bot: kills", unit: "in all", t, marks, height: 96, series: [{ name: "kills", color: "var(--s3)", values: col("kills") }] },
  ] };
}

export async function sessionPage(id: number): Promise<HTMLElement> {
  const d = await api<SessionDetail>(`/api/sessions/${id}`);
  const { session: s, summary: m, windows: w } = d;
  const record = d.events.filter(isRecord);
  const events = d.events.flatMap((e): LabEvent[] => {
    if (!isRecord(e)) return [e];
    const text = happened(e);
    return text ? [{ ...e, text }] : [];
  });

  // ---- what it ran on ----
  const fact = (k: string, v: Node | string | null | undefined, title?: string) =>
    v == null || v === "" ? null : h("div", null, h("dt", null, k), h("dd", { title: title ?? (typeof v === "string" ? v : undefined) }, v));
  const facts = h("dl", { class: "card facts", style: "margin:0" },
    fact("Build", s.build_id ?? "no build id"),
    fact("Source", s.source_id),
    fact("Compiled game", s.aot_id ? `aot ${s.aot_id}` : s.build_id ? "none (x86)" : null),
    fact("Version", s.version),
    fact("CPU", s.cpu),
    fact("Environment", s.environment),
    fact("Started", when(s.started_at)),
    fact("Length", `${mss(s.duration_s)}  (${mss(m.play_s)} played)`, "The game's clock at the last block, and the time in windows with frame statistics"),
    fact("Ended", s.outcome),
    fact("Layout", s.layout),
    fact("Heap", s.heap_kib == null ? null : kib(s.heap_kib)),
    fact("Linear memory", s.linear_kib == null ? null : kib(s.linear_kib)),
    fact("App memory", s.app_memory_kib == null ? null : kib(s.app_memory_kib)),
    fact("Beyond the arena", s.beyond_arena_kib == null ? null : kib(s.beyond_arena_kib)),
    fact("Sprite cache", s.sprite_cache_kib == null ? null : kib(s.sprite_cache_kib)),
    fact("Sound memory", s.sound_memory_kib == null ? null : kib(s.sound_memory_kib)),
    fact("Log", `${s.file_path}`, `${s.file_path}\n${bytes(s.file_size)}, sha256 ${s.file_hash}`),
    fact("Ingested", `${when(s.ingested_at)}, ${bytes(s.file_size)}`));

  // ---- headline figures ----
  const tile = (k: string, v: string, unit: string, sub?: string) =>
    h("div", { class: "card tile" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v, unit ? h("span", null, unit) : null), sub ? h("div", { class: "s" }, sub) : null);
  const has = m.windows > 0;
  const tiles = h("div", { class: "tiles" },
    tile("Played", mss(m.play_s), "m:ss", `${num(m.windows)} windows of ${num(m.blocks)}`),
    has ? tile("Frames per 10 s", num(m.frames_median, 0), "median", `p10 ${num(m.frames_p10, 0)} · least ${num(m.frames_min)}`) : null,
    has ? tile("Frames within 50 ms", num(m.share50, 1), "%", `of ${num(m.frames_total)} frames`) : null,
    has ? tile("Frames over 250 ms", num(m.over250_total), "", `${num(m.over100_total)} over 100 ms · longest ${num(m.longest_ms)} ms`) : null,
    has ? tile("Sprites in / out", `${num(m.sprites_in)}`, `/ ${num(m.sprites_out)}`, `decode ${num(m.decode_s, 1)} s in all`) : null,
    has ? tile("Frame thread on files", num(m.file_wait_ft_s, 1), "s", "waiting, in all") : null,
    m.snd_loads_per10 != null ? tile("Sound loads", num(m.snd_loads_per10, 1), "per 10 s", `${num(m.snd_late)} over 250 ms · ${num(m.snd_over1s)} over 1 s`) : null,
    tile("Pool free", num(m.pool_free_median), "KiB median", `least ${num(m.pool_free_min)} KiB`),
    m.linear_free_min != null ? tile("Linear free, least", num(m.linear_free_min), "KiB", m.heap_room_min != null ? `heap room least ${num(m.heap_room_min)} KiB` : undefined) : null);

  const mid = (a: (number | null)[] | undefined) => {
    const v = (a ?? []).filter((x): x is number => x != null).sort((x, y) => x - y);
    return v.length ? v[v.length >> 1] : null;
  };
  const poolFree = mid(w.pool_free), poolSize = mid(w.pool_size);
  const poolShare = poolFree != null && poolSize ? poolFree / poolSize : null;

  // ---- the charts ----
  const played = playedAxis(w.t);
  // The events at their places on the charts' axis; the list below keeps the clock's times.
  const placed: LabEvent[] = events.map((e) => ({ ...e, t: played.at(e.t) }));
  const group = new TimeGroup(0, played.axis.length ? played.axis[played.axis.length - 1] : 10);
  group.events = placed;
  group.bands = played.pauses;
  const kinds = [...new Set(events.map((e) => e.kind))].sort((a, b) => kindRank(a) - kindRank(b) || a.localeCompare(b));
  // (The cache's limit moves a hundred times a session and the chart of the cache shows it: its
  // lane starts hidden so the rarer kinds are seen.)
  const shown = new Set(kinds.filter((k) => k !== "cache-limit" || kinds.length <= 2));

  const at = h("span", { class: "t" }, "");
  const reset = h("button", { hidden: true, onclick: () => group.reset() }, "Whole session");
  group.onCursor = (t) => { at.textContent = t == null ? "" : `played ${mss(t)} · clock ${mss(played.clockAt(t))}`; };
  group.onZoom = () => { reset.hidden = !group.zoomed; span.textContent = `${mss(group.domain[0])} – ${mss(group.domain[1])}`; };
  const span = h("span", { class: "mono" }, `${mss(group.domain[0])} – ${mss(group.domain[1])}`);

  const list = h("tbody");
  const fillEvents = () => {
    const rows = events.filter((e) => shown.has(e.kind));
    list.replaceChildren(...rows.map((e: LabEvent) => h("tr", null,
      h("td", { class: "n" }, h("a", { href: `#/session/${id}`, title: "Show the two minutes either side", onclick: (ev: Event) => { ev.preventDefault(); group.zoom(played.at(e.t) - 120, played.at(e.t) + 120); stack.scrollIntoView({ block: "start" }); } }, mss(e.t))),
      h("td", null, h("span", { class: "chip" }, e.kind)),
      h("td", { class: "wrap mono" }, e.text))));
    if (!rows.length) list.append(h("tr", null, h("td", { class: "empty", colSpan: 3 }, events.length ? "Every kind is hidden." : "The log has no events.")));
  };
  const lanes = eventLanes(group, placed, () => shown);
  const chips = h("div", { class: "bar" }, kinds.map((k) => {
    const b = h("button", { class: `chip${shown.has(k) ? " on" : ""}`, "aria-pressed": String(shown.has(k)), onclick: () => {
      if (shown.has(k)) shown.delete(k); else shown.add(k);
      b.classList.toggle("on", shown.has(k));
      b.setAttribute("aria-pressed", String(shown.has(k)));
      fillEvents();
      group.zoom(...group.domain);
    } }, `${k} ${events.filter((e) => e.kind === k).length}`);
    return b;
  }));
  fillEvents();

  // ---- the run's pictures ----
  // On the charts' axis each has a tick, and as many as fit are shown under it (the lane, last in
  // the stack); all of them are in a strip under the charts, in time's order. Both show the sorts
  // the chips leave in, and the large view steps through those.
  const shots = d.shots ?? [];
  const sorts = SORTS.filter((k) => shots.some((x) => sortOf(x) === k));
  const sortsOn = new Set(sorts);
  const inView = () => shots.filter((x) => sortsOn.has(sortOf(x)));
  // A picture's time is written as the charts write theirs: the time played.
  const playedAt = (x: Shot) => (w.t.length ? played.at(x.t) : x.t);
  // What the bot's record says of that moment: its line nearest to it, if one is within a few seconds.
  const botAt = (x: Shot): [string, string][] => {
    let best: LabEvent | null = null;
    for (const e of record) if (!best || Math.abs(e.t - x.t) < Math.abs(best.t - x.t)) best = e;
    if (!best || Math.abs(best.t - x.t) > 5) return [];
    const v = best.data ?? {}, n = (k: string) => (typeof v[k] === "number" ? (v[k] as number) : null);
    const out: [string, string][] = [["Area", areaName(n("area"))], ["Life", `${num(n("hp"))} / ${num(n("hpmax"))}`], ["Mana", `${num(n("mp"))} / ${num(n("mpmax"))}`],
      ["Monsters near", `${num(n("near"))}${n("champions") ? ` (${num(n("champions"))} champions)` : ""}`], ["Kills", num(n("kills"))]];
    if (v.dead === true) out.push(["", "dead"]);
    return out;
  };
  const view = (x: Shot) => {
    const list = inView();
    openViewer(list, Math.max(0, list.indexOf(x)), {
      time: (y) => (Math.abs(playedAt(y) - y.t) < 1 ? mss(y.t) : `played ${mss(playedAt(y))} · clock ${mss(y.t)}`),
      facts: botAt,
    });
  };
  // (Each picture's two thumbnails are made once: a filter or a zoom moves them, and does not ask for them again.)
  const pinOf = new Map<Shot, Pin>(), cardOf = new Map<Shot, HTMLElement>();
  const pin = (x: Shot): Pin => {
    let p = pinOf.get(x);
    if (!p) {
      // (One taken a moment after the last window is still within the charts' span.)
      p = { t: Math.min(playedAt(x), group.full[1]), rank: rankOf(x), strong: x.why === "death", said: `${mss(playedAt(x))}  ${reason(x.why)}${x.clip ? " (a clip)" : ""}`,
        el: thumb(x, mss(playedAt(x)), () => view(x), shortReason(x.why)) };
      pinOf.set(x, p);
    }
    return p;
  };
  const card = (x: Shot): HTMLElement => {
    let el = cardOf.get(x);
    if (!el) cardOf.set(x, el = thumb(x, mss(playedAt(x)), () => view(x)));
    return el;
  };
  const strip = h("div", { class: "shots" });
  const stripSaid = h("span", { class: "dim" });
  const fillShots = () => {
    const list = inView();
    strip.replaceChildren(...list.map(card));
    if (!list.length) strip.append(h("div", { class: "card empty" }, "Every sort is hidden."));
    stripSaid.textContent = list.length === shots.length ? "A click opens one large; the arrow keys step through them." : `${list.length} of ${shots.length} shown.`;
  };
  // (The chips are for a session with many pictures of more than one sort; a handful needs no filter.)
  const shotChips = sorts.length > 1 && shots.length > 6 ? sorts.map((k) => {
    const b = h("button", { class: "chip on", "aria-pressed": "true", onclick: () => {
      if (sortsOn.has(k)) sortsOn.delete(k); else sortsOn.add(k);
      b.classList.toggle("on", sortsOn.has(k));
      b.setAttribute("aria-pressed", String(sortsOn.has(k)));
      fillShots();
      for (const m of group.members) m.draw();
    } }, `${k} ${shots.filter((x) => sortOf(x) === k).length}`);
    return b;
  }) : null;
  fillShots();

  const bot = record.length ? botCharts(record, played.at) : null;
  const stack = h("div", { class: "stack" }, events.length ? lanes : null, charts(w, played.axis).map((o) => timeChart(group, o)),
    bot ? [spanLane(group, "Bot: area", () => bot.spans), bot.charts.map((o) => timeChart(group, o))] : null,
    shots.length ? pinLane(group, "Pictures", () => inView().map(pin), { width: 120, height: 114 }, (p) => { for (const [x, q] of pinOf) if (q === p) view(x); }) : null);

  // ---- label, notes, tags ----
  const labelIn = h("input", { type: "text", value: s.label });
  const tagsIn = h("input", { type: "text", value: s.tags.join(", "), placeholder: "comma, separated" });
  const notesIn = h("textarea", { value: s.notes, placeholder: "What this run was for, and what it showed." });
  const saved = h("span", { class: "said" }, "");
  const title = h("h1", null, s.label);
  const save = h("button", { class: "primary", onclick: async () => {
    save.disabled = true;
    try {
      const r = await api<SessionDetail>(`/api/sessions/${id}`, { label: labelIn.value, notes: notesIn.value, tags: tagsIn.value.split(",").map((t) => t.trim()).filter(Boolean) });
      title.textContent = r.session.label;
      labelIn.value = r.session.label;
      tagsIn.value = r.session.tags.join(", ");
      saved.className = "said";
      saved.textContent = "Saved.";
    } catch (e) {
      saved.className = "error";
      saved.textContent = (e as Error).message;
    }
    save.disabled = false;
  } }, "Save");
  const edit = h("div", { class: "card edit" },
    h("div", null, h("label", null, "Label"), labelIn),
    h("div", null, h("label", null, "Tags"), tagsIn),
    h("div", { class: "full" }, h("label", null, "Notes"), notesIn),
    h("div", { class: "full row" }, save, saved));

  const settings = Object.entries(s.settings ?? {});
  return h("div", null,
    h("div", { class: "head" }, title, sourceChip(s.source), h("span", { class: "sub mono" }, s.build_id ?? "no build id"),
      h("span", { class: "sub" }, when(s.started_at)), h("span", { class: "spacer" }), h("a", { href: "#/sessions" }, "← all sessions")),
    // The figures between two orbs: how much of the session's frames came in time, and how much of
    // the game's pool stood free.
    h("div", { class: "hud" },
      orb("life", has && m.share50 != null ? m.share50 / 100 : null, "Frames in time", has && m.share50 != null ? `${num(m.share50, 1)}%` : "no frames"),
      tiles,
      orb("mana", poolShare, "Pool free", poolShare == null ? "unknown" : `${num(100 * poolShare, 0)}%`)),
    h("h2", null, "Ran on"), facts,
    h("h2", null, "Over the session"),
    w.t.length ? [
      h("div", { class: "cursorbar" }, span, at, h("span", { class: "spacer" }), h("span", null, played.pauses.length ? `time played; ${played.pauses.length} pause${played.pauses.length === 1 ? "" : "s"} cut short (shaded) · ` : "time played · ", "drag across a chart to zoom, double-click for the whole session"), reset),
      stack,
    ] : h("div", { class: "card empty" }, "The log has no blocks of statistics."),
    shots.length ? [h("h2", null, `Pictures (${num(shots.length)})`), h("div", { class: "bar" }, shotChips, stripSaid), strip] : null,
    h("h2", null, `Events (${num(events.length)})`),
    events.length ? [chips, h("div", { class: "card scroll", style: "max-height:420px; overflow-y:auto" }, h("table", null,
      h("thead", null, h("tr", null, h("th", { class: "n" }, "At", h("small", null, "the game's clock, to 10 s")), h("th", null, "Kind"), h("th", null, "What the log said"))), list))]
      : h("div", { class: "card empty" }, "The log has no events."),
    h("h2", null, "Label, notes and tags"), edit,
    settings.length ? [h("h2", null, "Settings"), h("details", { class: "card" },
      h("summary", null, `What the game said at its start (${settings.length} lines)`),
      h("div", { class: "scroll" }, h("table", null, h("tbody", null, settings.map(([k, v]) =>
        h("tr", null, h("td", { class: "dim" }, k), h("td", { class: "wrap mono" }, Array.isArray(v) ? v.map((x) => h("div", null, x)) : v)))))))] : null);
}
