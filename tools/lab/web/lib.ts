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
  settings?: Record<string, string | string[]>;
}
export interface SessionSummary extends Session { summary: Summary; spark: number[] }

export interface LabEvent { id: number; t: number; kind: string; text: string; data: Record<string, unknown> | null }
export type Columns = Record<string, (number | null)[]> & { t: number[] };
export interface SessionDetail { session: Session; summary: Summary; windows: Columns; events: LabEvent[] }

export interface Stats { n: number; median: number | null; p10: number | null; p90: number | null; min: number | null; max: number | null; mean: number | null }
export interface Verdict { diff: number | null; pct: number | null; verdict: "better" | "worse" | "same" | null }
export interface MetricRow {
  key: string; label: string; unit: string; group: string; better: "higher" | "lower" | null; agg: "median" | "mean"; main?: boolean;
  per: Stats[]; diff: (Verdict | null)[]; hist: { edges: number[]; counts: number[][] } | null;
}
export interface Comparison { sessions: SessionSummary[]; metrics: MetricRow[] }
export interface Build {
  build_id: string; source_id: string | null; aot_id: string | null; version: string | null; cpu: string | null;
  sessions: SessionSummary[]; summary: Summary; first_started: number | null; last_started: number | null;
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? undefined : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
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

export function sourceChip(source: string): HTMLElement {
  return h("span", { class: `chip src-${source}` }, source);
}

export function buildName(s: { build_id: string | null; source_id: string | null; aot_id: string | null }): HTMLElement {
  if (!s.build_id) return h("span", { class: "dim" }, "no build id");
  return h("span", { class: "mono", title: s.build_id }, s.source_id ?? s.build_id,
    s.aot_id ? h("span", { class: "dim" }, ` aot ${s.aot_id}`) : h("span", { class: "dim" }, " x86"));
}
