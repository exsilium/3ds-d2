// What the dashboard measures a session by: the metrics, which way is good for each, and the
// figures drawn from a session's windows. The browser asks the server for this list, so the two
// never disagree on a name or a direction.
import type { Window } from "./parse.ts";

export interface Metric {
  key: string;
  label: string;
  unit: string;
  group: string;
  /** Which way is good; null where neither is (a count of work done, a size). */
  better: "higher" | "lower" | null;
  /**
   * The figure a comparison judges by. Counts of rare things (a frame over 250 ms) have a median
   * of zero in a good session and a bad one alike: those go by their mean.
   */
  agg: "median" | "mean";
  /** One of the few shown first, and with its distribution. */
  main?: boolean;
  get: (w: Window) => number | null;
}

const col = (k: string) => (w: Window): number | null => w[k] ?? null;

export const METRICS: Metric[] = [
  { key: "frames", label: "Frames per 10 s", unit: "frames", group: "Frames", better: "higher", agg: "median", main: true, get: col("frames") },
  { key: "share50", label: "Frames within 50 ms", unit: "%", group: "Frames", better: "higher", agg: "median", main: true,
    get: (w) => (w.frames ? (100 * (w.f50 ?? 0)) / w.frames : null) },
  { key: "over100", label: "Frames over 100 ms", unit: "per 10 s", group: "Frames", better: "lower", agg: "mean", main: true,
    get: (w) => (w.frames == null ? null : (w.f250 ?? 0) + (w.fbig ?? 0)) },
  { key: "fbig", label: "Frames over 250 ms", unit: "per 10 s", group: "Frames", better: "lower", agg: "mean", get: col("fbig") },
  { key: "longest_ms", label: "Longest frame", unit: "ms", group: "Frames", better: "lower", agg: "median", main: true, get: col("longest_ms") },
  { key: "drawn_ms", label: "Drawing a frame", unit: "ms", group: "Frames", better: "lower", agg: "median", get: col("drawn_ms") },
  { key: "skipped", label: "Frames skipped", unit: "per 10 s", group: "Frames", better: "lower", agg: "mean", get: col("skipped") },

  { key: "sprites_in", label: "Sprites in", unit: "per 10 s", group: "Sprites", better: "lower", agg: "mean", get: col("sprites_in") },
  { key: "sprites_out", label: "Sprites out", unit: "per 10 s", group: "Sprites", better: "lower", agg: "mean", get: col("sprites_out") },
  { key: "decode_ms", label: "Sprite decode", unit: "ms per 10 s", group: "Sprites", better: "lower", agg: "mean", main: true, get: col("decode_ms") },
  { key: "dcc_ft_ms", label: "Decode on the frame thread", unit: "ms per 10 s", group: "Sprites", better: "lower", agg: "mean", get: col("dcc_ft_ms") },
  { key: "cache_use", label: "Sprite cache in use", unit: "KiB", group: "Sprites", better: null, agg: "median", get: col("cache_use") },
  { key: "cache_cap", label: "Sprite cache limit", unit: "KiB", group: "Sprites", better: null, agg: "median", get: col("cache_cap") },

  { key: "file_wait_ft_ms", label: "Frame thread waiting on files", unit: "ms per 10 s", group: "Files", better: "lower", agg: "mean", main: true, get: col("file_wait_ft_ms") },
  { key: "frame_read_wait_ms", label: "Frame reads, waited", unit: "ms per 10 s", group: "Files", better: "lower", agg: "mean", get: col("frame_read_wait_ms") },
  { key: "ft_fileio", label: "Frame thread in file I/O", unit: "ms per 10 s", group: "Files", better: "lower", agg: "mean", get: col("ft_fileio") },
  { key: "disk_ms", label: "Disk reads", unit: "ms per 10 s", group: "Files", better: null, agg: "mean", get: col("disk_ms") },
  { key: "disk_kib", label: "Read from disk", unit: "KiB per 10 s", group: "Files", better: null, agg: "mean", get: col("disk_kib") },

  { key: "ft_ready", label: "Frame thread ready, not running", unit: "ms per 10 s", group: "Frame thread", better: "lower", agg: "median", get: col("ft_ready") },
  { key: "ft_event", label: "Frame thread waiting on events", unit: "ms per 10 s", group: "Frame thread", better: "lower", agg: "mean", get: col("ft_event") },
  { key: "ft_critsec", label: "Frame thread waiting on locks", unit: "ms per 10 s", group: "Frame thread", better: "lower", agg: "mean", get: col("ft_critsec") },
  { key: "floor_wait_ms", label: "Floor worker, waited", unit: "ms a frame", group: "Frame thread", better: "lower", agg: "median", get: col("floor_wait_ms") },

  { key: "snd_loads", label: "Sound loads for a play", unit: "per 10 s", group: "Sound", better: null, agg: "mean", get: col("snd_loads") },
  { key: "snd_over250", label: "Sound loads over 250 ms", unit: "per 10 s", group: "Sound", better: "lower", agg: "mean", main: true, get: col("snd_over250") },
  { key: "snd_median_ms", label: "Sound load, median", unit: "ms", group: "Sound", better: "lower", agg: "median", get: col("snd_median_ms") },
  { key: "snd_p90_ms", label: "Sound load, 9 in 10 within", unit: "ms", group: "Sound", better: "lower", agg: "median", get: col("snd_p90_ms") },
  { key: "snd_held_kib", label: "Sound memory held", unit: "KiB", group: "Sound", better: null, agg: "median", get: col("snd_held_kib") },

  { key: "pool_free", label: "Pool free", unit: "KiB", group: "Memory", better: "higher", agg: "median", main: true, get: col("pool_free") },
  { key: "sys_linear", label: "Linear memory free", unit: "KiB", group: "Memory", better: "higher", agg: "median", get: col("sys_linear") },
  { key: "sys_app", label: "System memory free (app)", unit: "KiB", group: "Memory", better: "higher", agg: "median", get: col("sys_app") },
  { key: "heap_room", label: "Heap room", unit: "KiB", group: "Memory", better: "higher", agg: "median", get: col("heap_room") },
];

export function publicMetrics() {
  return METRICS.map(({ get: _get, ...m }) => m);
}

/** The q-th quantile of sorted values, between neighbours where it falls between (median: q 0.5). */
export function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export interface Stats { n: number; median: number | null; p10: number | null; p90: number | null; min: number | null; max: number | null; mean: number | null; sum: number }

export function stats(values: (number | null | undefined)[]): Stats {
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  const sum = v.reduce((a, b) => a + b, 0);
  return {
    n: v.length, median: quantile(v, 0.5), p10: quantile(v, 0.1), p90: quantile(v, 0.9),
    min: v.length ? v[0] : null, max: v.length ? v[v.length - 1] : null, mean: v.length ? sum / v.length : null, sum,
  };
}

/**
 * The windows a session is judged by: the ones with frame statistics. A block from the menus or
 * from before the profile began has none, and would pull every median toward nothing.
 */
export function played(windows: Window[]): Window[] {
  return windows.filter((w) => w.frames != null);
}

export interface Summary {
  blocks: number;            // every block of statistics
  windows: number;           // those with frame statistics
  play_s: number;            // ten seconds a window
  frames_total: number;
  frames_median: number | null;
  frames_p10: number | null;
  frames_min: number | null;
  share50: number | null;    // % of all frames within 50 ms
  over100_total: number;
  over250_total: number;
  longest_ms: number | null;
  sprites_in: number;
  sprites_out: number;
  decode_s: number;
  file_wait_ft_s: number;
  snd_loads_per10: number | null;
  snd_late: number;          // loads over 250 ms
  snd_over1s: number;
  pool_free_median: number | null;
  pool_free_min: number | null;
  linear_free_min: number | null;
  heap_room_min: number | null;
}

export function summarize(windows: Window[]): Summary {
  const p = played(windows);
  const of = (k: string) => stats(p.map((w) => w[k]));
  const frames = of("frames"), f50 = of("f50"), pool = stats(windows.map((w) => w.pool_free));
  const snd = of("snd_loads");
  return {
    blocks: windows.length,
    windows: p.length,
    play_s: p.length * 10,
    frames_total: frames.sum,
    frames_median: frames.median,
    frames_p10: frames.p10,
    frames_min: frames.min,
    share50: frames.sum ? (100 * f50.sum) / frames.sum : null,
    over100_total: of("f250").sum + of("fbig").sum,
    over250_total: of("fbig").sum,
    longest_ms: of("longest_ms").max,
    sprites_in: of("sprites_in").sum,
    sprites_out: of("sprites_out").sum,
    decode_s: of("decode_ms").sum / 1000,
    file_wait_ft_s: of("file_wait_ft_ms").sum / 1000,
    snd_loads_per10: snd.mean,
    snd_late: of("snd_over250").sum,
    snd_over1s: of("snd_over1s").sum,
    pool_free_median: pool.median,
    pool_free_min: pool.min,
    linear_free_min: stats(windows.map((w) => w.sys_linear)).min,
    heap_room_min: stats(windows.map((w) => w.heap_room)).min,
  };
}

export interface Verdict { diff: number | null; pct: number | null; verdict: "better" | "worse" | "same" | null }

/**
 * How far apart two runs of one commit on one machine come out, in parts of a hundred of the
 * frames per 10 s (#210): a commit's run is better or worse than the commit before's only past
 * this. Measured, not chosen: the same package played five times in a row on one agent
 * (ForwardUntoDawn, 2026-12-26, five minutes each, development at f8e340c) had medians of 219.5,
 * 223.5, 226, 228 and 238.5, the furthest two 8.7% apart. A change under that is not to be told
 * from no change by one run of this length.
 */
export const PLAY_NOISE_PCT = 10;

/**
 * A figure against the first session's: the difference, and whether it is the good way.
 * `within`: parts of a hundred under which the two are the same figure.
 */
export function judge(m: Metric, base: number | null, value: number | null, within = 1): Verdict {
  if (base == null || value == null) return { diff: null, pct: null, verdict: null };
  const diff = value - base;
  const pct = base !== 0 ? (100 * diff) / Math.abs(base) : null;
  // Under one part in a hundred is the same figure for any of these: no colour for noise.
  const small = pct != null ? Math.abs(pct) < within : diff === 0;
  let verdict: Verdict["verdict"] = null;
  if (small) verdict = "same";
  else if (m.better) verdict = (diff > 0) === (m.better === "higher") ? "better" : "worse";
  return { diff, pct, verdict };
}

/** Counts of each session's values in bins the sessions share, so their shapes lie over each other. */
export function histogram(perSession: number[][], bins = 28): { edges: number[]; counts: number[][] } | null {
  const all = perSession.flat();
  if (!all.length) return null;
  const sorted = [...all].sort((a, b) => a - b);
  // The middle 98%: one freak window must not squeeze every other into a single bin.
  let lo = quantile(sorted, 0.01)!, hi = quantile(sorted, 0.99)!;
  if (hi === lo) { lo = sorted[0]; hi = sorted[sorted.length - 1]; }
  if (hi === lo) { hi = lo + 1; }
  const edges = Array.from({ length: bins + 1 }, (_, i) => lo + ((hi - lo) * i) / bins);
  const counts = perSession.map((vals) => {
    const c = new Array(bins).fill(0);
    for (const v of vals) c[Math.max(0, Math.min(bins - 1, Math.floor(((v - lo) / (hi - lo)) * bins)))]++;
    return c;
  });
  return { edges, counts };
}
