// What every page uses: the calls to the server, the making of elements, and the one way a number,
// a size or a time is written.

// ---- the server's answers -------------------------------------------------------------------

export interface Summary {
  blocks: number; windows: number; play_s: number; frames_total: number;
  frames_median: number | null; frames_p10: number | null; frames_min: number | null; share50: number | null;
  over100_total: number; over250_total: number; longest_ms: number | null;
  sprites_in: number; sprites_out: number; decode_s: number; file_wait_ft_s: number;
  snd_loads_per10: number | null; snd_late: number; snd_over1s: number;
  pool_free_median: number | null; pool_free_min: number | null; linear_free_min: number | null; heap_room_min: number | null;
}

export interface Session {
  id: number; label: string; source: string; build_id: string | null; source_id: string | null; aot_id: string | null;
  version: string | null; cpu: string | null; environment: string | null; started_at: number | null; duration_s: number;
  outcome: string | null; layout: string | null; heap_kib: number | null; linear_kib: number | null;
  app_memory_kib: number | null; beyond_arena_kib: number | null; sprite_cache_kib: number | null;
  sound_memory_kib: number | null; file_path: string; file_size: number; file_hash: string; ingested_at: number;
  notes: string; tags: string[];
  agent: string | null;   // the machine it was measured on, where that is known
  settings?: Record<string, string | string[]>;
}
/** `shots`: the pictures a bot's run left of it, and `clips`: those of them that are clips. */
export interface SessionSummary extends Session { summary: Summary; spark: number[]; shots: number; clips: number }

export interface LabEvent { id: number; t: number; kind: string; text: string; data: Record<string, unknown> | null }
export type Columns = Record<string, (number | null)[]> & { t: number[] };
// A picture of the game's a bot's run took (the server's shots.ts): `t` on the game's clock as the
// events', `why` the reason in the run's words, `file` its name, `url` where it is served. A clip
// is an animated PNG, which an <img> plays.
export interface Shot { t: number; why: string; file: string; clip: boolean; frames: number | null; width: number | null; height: number | null; url: string }
/** (The pictures are not among the events: the server lists them apart.) */
export interface SessionDetail { session: Session; summary: Summary; windows: Columns; events: LabEvent[]; shots: Shot[] }

export interface Stats { n: number; median: number | null; p10: number | null; p90: number | null; min: number | null; max: number | null; mean: number | null }
export interface Verdict { diff: number | null; pct: number | null; verdict: "better" | "worse" | "same" | null }
export interface MetricRow {
  key: string; label: string; unit: string; group: string; better: "higher" | "lower" | null; agg: "median" | "mean"; main?: boolean;
  per: Stats[]; diff: (Verdict | null)[]; hist: { edges: number[]; counts: number[][] } | null;
}
export interface Comparison { sessions: SessionSummary[]; metrics: MetricRow[]; machines?: (string | null)[]; other_machine?: boolean[] }
// A machine that runs experiments for the lab (the server's experiments.ts, src/agent/spec.ts).
export interface Agent {
  name: string; local: boolean; online: boolean; registered: number; last_seen: number; running: number | null;
  can: { targets?: string[]; why_not?: Record<string, string> };
  baseline: { experiment?: number; commit?: string; at?: number; frames_median?: number | null; frames_p10?: number | null; frames_p90?: number | null; windows?: number; seconds?: number } | null;
  baseline_stale?: boolean;
  /** Its own update (#224): when it was asked (null: not), and what it said of the last. */
  update_asked?: number | null;
  /** What it said of the last: refused: the new checkout did not start, and it stays on the code it has. */
  updated?: { at: number; ok: boolean; from: string; to: string; said: string; restarts: boolean; refused?: string } | null;
  /** Its session at the lab now (#224): each start of an agent has one. */
  session?: string | null; protocol?: number;
  /** Whether it updates by itself when it is not at the lab's commit, and the task clones it holds as it last said. */
  auto_update?: boolean; clones?: { at: number; list: { task: number; bytes: number; pushed: boolean; aside?: string }[] } | null;
  spec: {
    worker?: { kind?: string | null; command?: string; version?: string | null } | null; soloplay?: boolean; kolbot?: boolean; saves?: string[];
    host?: string; arch?: string; memory_mb?: number; gpu?: string | null; gpus?: string[]; node?: string; virtual?: boolean | null;
    os?: { platform?: string; version?: string }; cpu?: { model?: string; cores?: number; performance_cores?: number | null };
    docker?: { version?: string; cpus?: number | null; memory_mb?: number | null } | null; azahar?: { version?: string | null; renderer?: { name?: string; api?: number } | null } | null;
    repo?: { commit?: string | null; branch?: string | null; dirty?: boolean | null }; game_files?: boolean; cias?: string[];
    bench?: { single_ms?: number; work?: string };
  };
}
/** The machines a task may be given to (#224): the agents beside the lab that have a coding
 * agent — the Tasks page's form. The lab's own machine is not among them: it is the host, shown
 * in a block of its own on the Agents page, and it takes no tasks. (Where a lane or an experiment
 * is given to a machine, the host still is: the Experiments page's form lists every machine.) */
export function taskWorkers(agents: Agent[]): Agent[] {
  return agents.filter((a) => !a.local && !!(a.can as { work?: boolean }).work);
}
// An experiment: a bot session asked for from the page (the server's experiments.ts).
export interface BotState {
  t: number; area: number | null; x: number | null; y: number | null; hp: number | null; hpmax: number | null;
  mp: number | null; mpmax: number | null; near: number | null; champions: number | null; kills: number | null; dead: boolean;
}
export interface Experiment {
  id: number; created: number; label: string; target: string; profile: string; mode: string; seconds: number; runs: number;
  entry: string | null; cia: string | null; host: string | null; port: number | null; character: string | null; fresh: number | null; status: "queued" | "running" | "done" | "failed" | "cancelled";
  started: number | null; ended: number | null; exit_status: number | null; out_dir: string | null;
  session_id: number | null; session_there: boolean; error: string | null;
  agent: string | null; agent_spec: string | null; commit_asked: string | null; ran_commit: string | null; ran_dirty: number | null;
  /** "baseline", "commit:<branch>" (queued by the lab itself), or null; and such a commit's run against the one before it on the same machine. */
  purpose?: string | null;
  since?: { experiment: number; commit: string | null; was: number | null; now: number | null; verdict: Verdict } | null;
  progress?: { elapsed_s: number; latest: BotState | null; run: number | null; deaths: number };
}
export interface BotRecord {
  lines: number; latest: BotState | null; run: number | null; deaths: number;
  series: { t: number[]; area: (number | null)[]; hp: (number | null)[]; mp: (number | null)[]; near: (number | null)[]; kills: (number | null)[] };
  areas: { t: number; area: number }[];
}
/** `shot`: the last picture that is no clip (what the bot sees); `shots`: the last few of any kind, the oldest first. */
export interface Link { far: boolean; roundTripMs: number | null; carryMs: number | null; upKBs: number | null; downKBs: number | null; most: string }
export interface ExperimentDetail { experiment: Experiment; log: string[]; record: BotRecord; link?: Link | null; shot: Shot | null; shots: Shot[] }
export interface SoloInfo { available: boolean; how: string; classes: { name: string; builds: { name: string; about: string; expansionOnly: boolean }[] }[] }
export interface Character {
  id: string; profile: string | null; class: string | null; name: string | null; build: string | null; runs: number; lastRun: string | null;
  level: number | null; currentBuild: string | null; highestDifficulty: string | null; area: number | null; gameSeconds: number; hasSave: boolean;
  /** Out with an experiment, queued or running: not to be given to another until that one has ended. */
  out?: { experiment: number; agent: string; status: string } | null;
}
export interface Profile { name: string; about: string; mode: "held" | "free" | null; otherwise: string; like: string | null; class: string | null; solo: { build: string; prefix: string; name: string } | null; own: boolean; entry: string | null; config: Record<string, unknown>; append: string[] }

export interface Build {
  build_id: string; source_id: string | null; aot_id: string | null; version: string | null; cpu: string | null;
  sessions: SessionSummary[]; summary: Summary; first_started: number | null; last_started: number | null;
}

export async function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const r = await fetch(path, body === undefined ? (method ? { method } : undefined) : {
    method: method ?? "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({ error: `${r.status} ${r.statusText}` }));
  if (!r.ok) throw new Error(j.error ?? `${r.status} ${r.statusText}`);
  return j as T;
}

// ---- elements -------------------------------------------------------------------------------

type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown>;

function fill(el: Element, attrs: Attrs | null, kids: Child[]): void {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.setAttribute("class", String(v));
    else if (k in el && !(el instanceof SVGElement)) (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  const add = (c: Child) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    // Text always goes in as text: a label or a log's line is never read as markup.
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  fill(el, attrs ?? null, kids);
  return el;
}

export function svg(tag: string, attrs?: Attrs | null, ...kids: Child[]): SVGElement {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  fill(el, attrs ?? null, kids);
  return el;
}

/** Calls `draw` with the element's width, now and whenever the width changes. */
export function onWidth(el: HTMLElement, draw: (width: number) => void): void {
  let last = -1;
  new ResizeObserver(() => {
    const w = Math.floor(el.clientWidth);
    if (w > 0 && w !== last) { last = w; draw(w); }
  }).observe(el);
}

// ---- the writing of figures -----------------------------------------------------------------

const DASH = "–";
const nf = [0, 1, 2, 3].map((d) => new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));

/** A number with thousands separators and `digits` decimals. */
export function num(v: number | null | undefined, digits = 0): string {
  return v == null || !Number.isFinite(v) ? DASH : nf[Math.min(3, Math.max(0, digits))].format(v);
}

/** As few decimals as show the figure: 249, 21.4, 0.19. */
export function auto(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const a = Math.abs(v);
  return num(v, a >= 100 || Number.isInteger(v) ? 0 : a >= 10 ? 1 : 2);
}

export function withUnit(v: number | null | undefined, unit: string, digits?: number): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const s = digits === undefined ? auto(v) : num(v, digits);
  return unit === "%" ? `${s}%` : `${s} ${unit}`;
}

export const kib = (v: number | null | undefined): string => withUnit(v, "KiB", 0);
export const mib = (v: number | null | undefined): string => (v == null ? DASH : `${num(v / 1024, 1)} MiB`);

/** A time of a session: m:ss, the minutes running past sixty (112:07). */
export function mss(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return DASH;
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function when(unix: number | null | undefined): string {
  if (!unix) return DASH;
  const d = new Date(unix * 1000), p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function bytes(n: number): string {
  return n >= 1 << 20 ? `${num(n / (1 << 20), 1)} MiB` : `${num(n / 1024, 0)} KiB`;
}

export function signed(v: number, digits?: number): string {
  const s = digits === undefined ? auto(Math.abs(v)) : num(Math.abs(v), digits);
  return (v > 0 ? "+" : v < 0 ? "−" : "±") + s;
}

/** The colours a comparison gives its sessions, in this order always (the order is what keeps them apart). */
export const SLOTS = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];
export const LETTERS = "ABCDEFGH";

let orbs = 0;
/**
 * An orb filled to a share (0 to 1; null: empty and dim), as a figure's picture: glass in a
 * bronze ring, drawn here.
 */
export function orb(kind: "life" | "mana", share: number | null, label: string, value: string): HTMLElement {
  const id = `orb${++orbs}`;
  const f = share == null || !isFinite(share) ? 0 : Math.max(0, Math.min(1, share));
  const [hi, mid, lo] = kind === "life" ? ["#ff7a5c", "#c4261a", "#4d0b07"] : ["#8fb4ff", "#2c4fd0", "#0a1550"];
  const top = 8 + (1 - f) * 84;   // the liquid's surface, in a ball from y 8 to 92
  const el = svg("svg", { viewBox: "0 0 100 100", role: "img", "aria-label": `${label}: ${value}` },
    svg("defs", null,
      svg("radialGradient", { id: `${id}g`, cx: "38%", cy: "30%", r: "75%" },
        svg("stop", { offset: "0", "stop-color": hi }), svg("stop", { offset: "0.45", "stop-color": mid }), svg("stop", { offset: "1", "stop-color": lo })),
      svg("linearGradient", { id: `${id}r`, x1: "0", y1: "0", x2: "0", y2: "1" },
        svg("stop", { offset: "0", "stop-color": "var(--orb-ring1)" }), svg("stop", { offset: "1", "stop-color": "var(--orb-ring2)" })),
      svg("clipPath", { id: `${id}c` }, svg("circle", { cx: 50, cy: 50, r: 42 }))),
    svg("circle", { cx: 50, cy: 50, r: 47, fill: `url(#${id}r)` }),
    svg("circle", { cx: 50, cy: 50, r: 42, fill: "#0a0807" }),
    svg("g", { "clip-path": `url(#${id}c)`, opacity: share == null ? 0.25 : 1 },
      svg("rect", { x: 0, y: top, width: 100, height: 100, fill: `url(#${id}g)` }),
      svg("ellipse", { cx: 50, cy: top, rx: 44, ry: 3.2, fill: hi, opacity: 0.55 })),
    svg("ellipse", { cx: 36, cy: 28, rx: 15, ry: 9, fill: "#fff", opacity: 0.16, transform: "rotate(-28 36 28)" }),
    svg("circle", { cx: 50, cy: 50, r: 42, fill: "none", stroke: "#000", "stroke-opacity": 0.5, "stroke-width": 1.5 }));
  return h("div", { class: "orb", title: `${label}: ${value}` }, el as unknown as HTMLElement, h("div", { class: "k" }, label), h("div", { class: "v" }, value));
}

// ---- the game's areas -----------------------------------------------------------------------

// The game's level numbers the bot's record carries, with their names: Act V, where the bot's
// runs go, and the towns. Another number is shown as it is.
// The game's areas by their numbers (Levels.txt, 1.14d), every one: a character played from the start is anywhere.
const AREAS: Record<number, string> = Object.fromEntries(("Rogue Encampment|Blood Moor|Cold Plains|Stony Field|Dark Wood|Black Marsh|Tamoe Highland|Den of Evil|Cave Level 1|Underground Passage Level 1|Hole Level 1|Pit Level 1|Cave Level 2|Underground Passage Level 2|Hole Level 2|Pit Level 2|Burial Grounds|Crypt|Mausoleum|Forgotten Tower|Tower Cellar Level 1|Tower Cellar Level 2|Tower Cellar Level 3|Tower Cellar Level 4|Tower Cellar Level 5|Monastery Gate|Outer Cloister|Barracks|Jail Level 1|Jail Level 2|Jail Level 3|Inner Cloister|Cathedral|Catacombs Level 1|Catacombs Level 2|Catacombs Level 3|Catacombs Level 4|Tristram|Moo Moo Farm|Lut Gholein|Rocky Waste|Dry Hills|Far Oasis|Lost City|Valley of Snakes|Canyon of the Magi|Sewers Level 1 (Act II)|Sewers Level 2 (Act II)|Sewers Level 3 (Act II)|Harem Level 1|Harem Level 2|Palace Cellar Level 1|Palace Cellar Level 2|Palace Cellar Level 3|Stony Tomb Level 1|Halls of the Dead Level 1|Halls of the Dead Level 2|Claw Viper Temple Level 1|Stony Tomb Level 2|Halls of the Dead Level 3|Claw Viper Temple Level 2|Maggot Lair Level 1|Maggot Lair Level 2|Maggot Lair Level 3|Ancient Tunnels|Tal Rasha's Tomb 1|Tal Rasha's Tomb 2|Tal Rasha's Tomb 3|Tal Rasha's Tomb 4|Tal Rasha's Tomb 5|Tal Rasha's Tomb 6|Tal Rasha's Tomb 7|Duriel's Lair|Arcane Sanctuary|Kurast Docks|Spider Forest|Great Marsh|Flayer Jungle|Lower Kurast|Kurast Bazaar|Upper Kurast|Kurast Causeway|Travincal|Arachnid Lair|Spider Cavern|Swampy Pit Level 1|Swampy Pit Level 2|Flayer Dungeon Level 1|Flayer Dungeon Level 2|Swampy Pit Level 3|Flayer Dungeon Level 3|Sewers Level 1 (Act III)|Sewers Level 2 (Act III)|Ruined Temple|Disused Fane|Forgotten Reliquary|Forgotten Temple|Ruined Fane|Disused Reliquary|Durance of Hate Level 1|Durance of Hate Level 2|Durance of Hate Level 3|Pandemonium Fortress|Outer Steppes|Plains of Despair|City of the Damned|River of Flame|Chaos Sanctuary|Harrogath|Bloody Foothills|Frigid Highlands|Arreat Plateau|Crystalline Passage|Frozen River|Glacial Trail|Drifter Cavern|Frozen Tundra|The Ancients' Way|Icy Cellar|Arreat Summit|Nihlathak's Temple|Halls of Anguish|Halls of Pain|Halls of Vaught|Abaddon|Pit of Acheron|Infernal Pit|Worldstone Keep Level 1|Worldstone Keep Level 2|Worldstone Keep Level 3|Throne of Destruction|The Worldstone Chamber|Matron's Den|Forgotten Sands|Furnace of Pain|Tristram (Pandemonium)").split("|").map((n, i) => [i + 1, n]));
export function areaName(area: number | null | undefined): string {
  return area == null ? DASH : AREAS[area] ?? `area ${area}`;
}

export function sourceChip(source: string): HTMLElement {
  return h("span", { class: `chip src-${source}` }, source);
}

export function buildName(s: { build_id: string | null; source_id: string | null; aot_id: string | null }): HTMLElement {
  if (!s.build_id) return h("span", { class: "dim" }, "no build id");
  return h("span", { class: "mono", title: s.build_id }, s.source_id ?? s.build_id,
    s.aot_id ? h("span", { class: "dim" }, ` aot ${s.aot_id}`) : h("span", { class: "dim" }, " x86"));
}
