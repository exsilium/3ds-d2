// The dashboard's charts, drawn as SVG by hand: time series that share one cursor and one zoom,
// the events' lanes, a sparkline, and the overlaid distributions of a comparison.
import { h, svg, onWidth, mss, auto, num } from "./lib.ts";
import type { LabEvent } from "./lib.ts";

// The plot's margins. The left one is the same for every chart of a stack, so their time axes
// line up and one cursor runs straight through them.
const LEFT = 80, RIGHT = 10, TOP = 6, BOTTOM = 18;

export interface Series {
  name: string;
  color: string;                 // a CSS colour, a variable as a rule
  values: (number | null)[];
  style?: "line" | "step";       // step: a level that holds until it changes (a limit)
  dashed?: boolean;
}

export interface ChartOpts {
  title: string;
  unit: string;                  // of the y axis, one for the whole chart
  note?: string;
  t: number[];
  series: Series[];
  stacked?: boolean;             // the series as areas, one on another
  height?: number;
  fmt?: (v: number) => string;   // a value in the readout and on the axis
  marks?: number[];              // times marked by a line down the plot (a change of area)
}

/** Round steps for an axis from zero to `max`: about `count` of them. */
function ticks(max: number, count: number): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count, pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.999; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

const TIME_STEPS = [10, 20, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400];
function timeTicks(a: number, b: number, width: number): number[] {
  const step = TIME_STEPS.find((s) => (b - a) / s <= Math.max(2, width / 90)) ?? 28800;
  const out: number[] = [];
  for (let v = Math.ceil(a / step) * step; v <= b; v += step) out.push(v);
  return out;
}

/** The place in sorted `t` nearest to `x`. */
function nearest(t: number[], x: number): number {
  let lo = 0, hi = t.length - 1;
  if (hi < 0) return -1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= x) lo = mid; else hi = mid;
  }
  return Math.abs(t[lo] - x) <= Math.abs(t[hi] - x) ? lo : hi;
}

/** The longest step between two windows that is still the same stretch of play, not a pause. */
function gapOf(t: number[]): number {
  const d: number[] = [];
  for (let i = 1; i < t.length; i++) d.push(t[i] - t[i - 1]);
  d.sort((x, y) => x - y);
  return Math.max(30, 3 * (d[d.length >> 1] ?? 10));
}

interface Member { draw(): void; cursor(t: number | null): void }

/**
 * The charts of one session: one span of time, one cursor. Hovering any of them moves the cursor
 * in all; dragging across one zooms all; a double click shows the whole session again.
 */
export class TimeGroup {
  full: [number, number];
  domain: [number, number];
  members: Member[] = [];
  events: LabEvent[] = [];
  /** Spans the game was away (HOME), drawn as bands: [from, to] in seconds. */
  bands: [number, number][] = [];
  onCursor: (t: number | null) => void = () => {};
  onZoom: () => void = () => {};

  constructor(from: number, to: number) {
    this.full = [from, Math.max(to, from + 10)];
    this.domain = [...this.full];
  }
  hover(t: number | null): void {
    for (const m of this.members) m.cursor(t);
    this.onCursor(t);
  }
  zoom(a: number, b: number): void {
    if (b - a < 20) return;
    this.domain = [Math.max(this.full[0], a), Math.min(this.full[1], b)];
    for (const m of this.members) m.draw();
    this.onZoom();
  }
  reset(): void { this.zoom(...this.full); }
  /**
   * The span has grown (a session still running): the charts follow it, unless the reader has
   * zoomed in on a part. The charts' own arrays are the caller's to have filled before.
   */
  extend(from: number, to: number): void {
    const followed = !this.zoomed;
    this.full = [from, Math.max(to, from + 10)];
    if (followed) this.domain = [...this.full];
    for (const m of this.members) m.draw();
    this.onZoom();
  }
  get zoomed(): boolean { return this.domain[0] !== this.full[0] || this.domain[1] !== this.full[1]; }
}

// The part every member of a group shares: its SVG, the time scale, the grid and the time axis,
// the bands and marks of the events, and the pointer (cursor, zoom).
class Plot {
  group: TimeGroup;
  root: HTMLElement;
  box: SVGElement;
  width = 600;
  height: number;
  private live: SVGElement | null = null;
  private drag: { x0: number; rect: SVGElement } | null = null;

  constructor(group: TimeGroup, root: HTMLElement, height: number, redraw: () => void) {
    this.group = group;
    this.root = root;
    this.height = height;
    this.box = svg("svg", { class: "plot", height, role: "img" });
    root.append(this.box);
    onWidth(root, (w) => { this.width = w; redraw(); });
  }

  x(t: number): number {
    const [a, b] = this.group.domain;
    return LEFT + ((t - a) / (b - a)) * (this.width - LEFT - RIGHT);
  }
  tAt(px: number): number {
    const [a, b] = this.group.domain;
    return a + ((px - LEFT) / (this.width - LEFT - RIGHT)) * (b - a);
  }
  get bottom(): number { return this.height - BOTTOM; }

  /** Empties the SVG and lays the frame; returns the layer the data is drawn in, clipped to the plot. */
  frame(clipId: string): SVGElement {
    const { box, width, height, group } = this;
    box.replaceChildren();
    box.setAttribute("width", String(width));
    box.setAttribute("viewBox", `0 0 ${width} ${height}`);
    box.append(svg("clipPath", { id: clipId }, svg("rect", { x: LEFT, y: 0, width: Math.max(0, width - LEFT - RIGHT), height: this.bottom })));
    const [a, b] = group.domain;
    for (const [from, to] of group.bands) {
      if (to < a || from > b) continue;
      const x0 = Math.max(LEFT, this.x(from)), x1 = Math.min(width - RIGHT, this.x(to));
      box.append(svg("rect", { class: "band", x: x0, y: TOP, width: Math.max(1, x1 - x0), height: this.bottom - TOP }));
    }
    for (const v of timeTicks(a, b, width - LEFT - RIGHT)) {
      const px = this.x(v);
      box.append(svg("line", { class: "tick", x1: px, x2: px, y1: this.bottom, y2: this.bottom + 3 }),
        // (A label at the plot's right edge is set against it, not cut by it.)
        svg("text", { class: "axis", x: Math.min(px, width - 2), y: height - 4, "text-anchor": px > width - RIGHT - 16 ? "end" : "middle" }, mss(v)));
    }
    box.append(svg("line", { class: "base", x1: LEFT, x2: width - RIGHT, y1: this.bottom, y2: this.bottom }));
    const data = svg("g", { "clip-path": `url(#${clipId})` });
    box.append(data);
    return data;
  }

  /** The layer the cursor is drawn in, and the pointer's handling. Call last, so it lies on top. */
  pointer(): void {
    const { box, width, group } = this;
    this.live = svg("g", { class: "live" });
    const hit = svg("rect", { class: "hit", x: LEFT, y: 0, width: Math.max(0, width - LEFT - RIGHT), height: this.bottom });
    box.append(this.live, hit);
    const px = (e: PointerEvent) => Math.max(LEFT, Math.min(width - RIGHT, e.clientX - box.getBoundingClientRect().left));
    hit.addEventListener("pointermove", (e) => {
      const p = px(e as PointerEvent);
      if (this.drag) {
        const x0 = Math.min(this.drag.x0, p), w = Math.abs(p - this.drag.x0);
        this.drag.rect.setAttribute("x", String(x0));
        this.drag.rect.setAttribute("width", String(w));
      }
      group.hover(this.tAt(p));
    });
    hit.addEventListener("pointerleave", () => { if (!this.drag) group.hover(null); });
    hit.addEventListener("pointerdown", (e) => {
      const p = px(e as PointerEvent);
      const rect = svg("rect", { class: "select", x: p, y: TOP, width: 0, height: this.bottom - TOP });
      box.insertBefore(rect, hit);
      this.drag = { x0: p, rect };
      (hit as Element).setPointerCapture((e as PointerEvent).pointerId);
    });
    const end = (e: Event) => {
      if (!this.drag) return;
      const p = px(e as PointerEvent), { x0, rect } = this.drag;
      this.drag = null;
      rect.remove();
      if (Math.abs(p - x0) > 6) group.zoom(this.tAt(Math.min(p, x0)), this.tAt(Math.max(p, x0)));
    };
    hit.addEventListener("pointerup", end);
    hit.addEventListener("pointercancel", () => { this.drag?.rect.remove(); this.drag = null; });
    hit.addEventListener("dblclick", () => group.reset());
  }

  /** The cursor's line at time `t`; returns its layer for a member to add its own marks. */
  cursorLine(t: number | null): SVGElement | null {
    if (!this.live) return null;
    this.live.replaceChildren();
    const [a, b] = this.group.domain;
    if (t == null || t < a || t > b) return null;
    const px = this.x(t);
    this.live.append(svg("line", { class: "cursor", x1: px, x2: px, y1: TOP, y2: this.bottom }));
    return this.live;
  }
}

let chartNo = 0;

/** One chart of a session's stack: its title and legend above, the plot below. */
export function timeChart(group: TimeGroup, o: ChartOpts): HTMLElement {
  const id = `clip${++chartNo}`;
  const fmt = o.fmt ?? auto;
  // (Measured again at each drawing: a running session's chart is given more windows as they come.)
  let gap = gapOf(o.t);
  let n = o.t.length;

  const readouts = o.series.map(() => h("span", { class: "val" }, ""));
  // A legend's key mirrors the mark: a block for an area, a stroke for a line.
  const legend = h("div", { class: "legend" }, o.series.map((s, i) =>
    h("span", { class: "key" },
      h("i", { class: o.stacked ? "sw area" : s.dashed || s.style === "step" ? "sw line dashed" : "sw line", style: `--c:${s.color}` }),
      s.name, readouts[i])));
  const root = h("section", { class: "chart" },
    h("header", null, h("h3", null, o.title, h("span", { class: "unit" }, o.unit)), o.note ? h("span", { class: "note" }, o.note) : null, legend));

  // For a stack, each series' top at each window; a window with any hole in it is a hole in all.
  let tops: (number | null)[][] = [];
  const measure = () => {
    gap = gapOf(o.t);
    n = o.t.length;
    tops = o.series.map(() => new Array(n).fill(null));
    if (!o.stacked) return;
    for (let i = 0; i < n; i++) {
      if (o.series.some((s) => s.values[i] == null)) continue;
      let sum = 0;
      o.series.forEach((s, k) => { sum += s.values[i] as number; tops[k][i] = sum; });
    }
  };

  let plot: Plot;
  let y = (_v: number) => 0;

  const draw = () => {
    measure();
    const [a, b] = group.domain;
    const data = plot.frame(id);
    for (const t of o.marks ?? []) {
      if (t < a || t > b) continue;
      data.append(svg("line", { class: "mark", x1: plot.x(t), x2: plot.x(t), y1: TOP, y2: plot.bottom }));
    }
    // The windows in view, and one each side so a line runs to the plot's edge.
    let i0 = 0, i1 = n - 1;
    while (i0 < n - 1 && o.t[i0 + 1] < a) i0++;
    while (i1 > 0 && o.t[i1 - 1] > b) i1--;

    let max = 0;
    const lines = o.stacked ? [tops[tops.length - 1]] : o.series.map((s) => s.values);
    for (const vals of lines) for (let i = i0; i <= i1; i++) if (vals[i] != null && (vals[i] as number) > max) max = vals[i] as number;
    const tk = ticks(max, Math.max(2, Math.floor((plot.height - TOP - BOTTOM) / 34)));
    const top = tk[tk.length - 1];
    y = (v: number) => plot.bottom - (v / top) * (plot.bottom - TOP);

    for (const v of tk) {
      const py = y(v);
      if (v > 0) plot.box.insertBefore(svg("line", { class: "grid", x1: LEFT, x2: plot.width - RIGHT, y1: py, y2: py }), data);
      plot.box.append(svg("text", { class: "axis", x: LEFT - 6, y: py + 3.5, "text-anchor": "end" }, fmt(v)));
    }

    // A run: a stretch of windows with values and no pause inside it.
    const runs = (vals: (number | null)[]): [number, number][] => {
      const out: [number, number][] = [];
      let start = -1;
      for (let i = i0; i <= i1 + 1; i++) {
        const ok = i <= i1 && vals[i] != null && (start < 0 || i === start || o.t[i] - o.t[i - 1] <= gap);
        if (ok && start < 0) start = i;
        if (!ok && start >= 0) {
          out.push([start, i - 1]);
          start = i <= i1 && vals[i] != null ? i : -1;
        }
      }
      return out;
    };
    const X = (i: number) => plot.x(o.t[i]).toFixed(1);
    const Y = (v: number) => y(v).toFixed(1);

    if (o.stacked) {
      for (let k = o.series.length - 1; k >= 0; k--) {
        let d = "";
        for (const [r0, r1] of runs(tops[k])) {
          d += `M${X(r0)},${Y(tops[k][r0] as number)}`;
          for (let i = r0 + 1; i <= r1; i++) d += `L${X(i)},${Y(tops[k][i] as number)}`;
          // (A run of one window still has to show: it is given a window's width.)
          if (r0 === r1) d += `h3`;
          d += `V${Y(0)}H${X(r0)}Z`;
        }
        // Each area runs down to the baseline and the ones below are painted over it: the edge
        // between two is then a clean line of the surface's colour.
        data.append(svg("path", { class: "area", d, style: `fill:${o.series[k].color}` }));
      }
    } else {
      o.series.forEach((s) => {
        let d = "";
        for (const [r0, r1] of runs(s.values)) {
          d += `M${X(r0)},${Y(s.values[r0] as number)}`;
          for (let i = r0 + 1; i <= r1; i++)
            d += s.style === "step" ? `H${X(i)}V${Y(s.values[i] as number)}` : `L${X(i)},${Y(s.values[i] as number)}`;
          if (r0 === r1) d += `h2`;
        }
        data.append(svg("path", { class: `line${s.dashed ? " dashed" : ""}`, d, style: `stroke:${s.color}` }));
      });
    }
    plot.pointer();
  };

  const cursor = (t: number | null) => {
    const i = t == null ? -1 : nearest(o.t, t);
    const there = i >= 0 && Math.abs(o.t[i] - (t as number)) <= gap;
    const layer = plot.cursorLine(there ? o.t[i] : null);
    o.series.forEach((s, k) => {
      const v = there ? s.values[i] : null;
      readouts[k].textContent = v == null ? "" : fmt(v);
      if (layer && v != null) {
        const at = o.stacked ? tops[k][i] : v;
        if (at != null) layer.append(svg("circle", { class: "dot", cx: plot.x(o.t[i]), cy: y(at), r: 3, style: `fill:${s.color}` }));
      }
    });
  };

  plot = new Plot(group, root, o.height ?? 132, draw);
  group.members.push({ draw, cursor });
  return root;
}

// Which kinds of event come first in the lanes: the ones that explain a bad stretch.
const KIND_ORDER = ["crash", "fatal", "oom", "home", "heap-rescue", "frames-room", "pool-return", "cache-limit", "autoplay", "lab", "bot", "session"];
export function kindRank(kind: string): number {
  const i = KIND_ORDER.indexOf(kind);
  return i < 0 ? KIND_ORDER.length : i;
}

/** The session's events on the group's time axis: a lane for each kind, a tick for each event. */
export function eventLanes(group: TimeGroup, events: LabEvent[], shown: () => Set<string>): HTMLElement {
  const id = `clip${++chartNo}`;
  const said = h("span", { class: "note said" }, "");
  const root = h("section", { class: "chart lanes" }, h("header", null, h("h3", null, "Events"), said));
  const ROW = 15;
  let plot: Plot;
  let kinds: string[] = [];

  const draw = () => {
    kinds = [...new Set(events.map((e) => e.kind))].filter((k) => shown().has(k)).sort((p, q) => kindRank(p) - kindRank(q) || p.localeCompare(q));
    plot.height = TOP + Math.max(1, kinds.length) * ROW + BOTTOM;
    plot.box.setAttribute("height", String(plot.height));
    const data = plot.frame(id);
    kinds.forEach((k, r) => {
      const cy = TOP + r * ROW + ROW / 2;
      plot.box.append(svg("text", { class: "axis", x: LEFT - 6, y: cy + 3.5, "text-anchor": "end" }, k));
      plot.box.insertBefore(svg("line", { class: "grid", x1: LEFT, x2: plot.width - RIGHT, y1: cy, y2: cy }), data);
      for (const e of events) {
        if (e.kind !== k) continue;
        data.append(svg("rect", { class: `ev ev-${k}`, x: plot.x(e.t) - 1, y: cy - 5, width: 2, height: 10, rx: 1 }));
      }
    });
    if (!kinds.length) plot.box.append(svg("text", { class: "axis", x: LEFT + 6, y: TOP + 11 }, "no events"));
    plot.pointer();
  };
  const cursor = (t: number | null) => {
    plot.cursorLine(t);
    if (t == null) { said.textContent = ""; return; }
    // What happened by the cursor: within the width of a few pixels, at least a window's ten seconds.
    const reach = Math.max(10, (group.domain[1] - group.domain[0]) / 150);
    const near = events.filter((e) => shown().has(e.kind) && Math.abs(e.t - t) <= reach).sort((p, q) => Math.abs(p.t - t) - Math.abs(q.t - t));
    said.textContent = near.length ? `${mss(near[0].t)}  ${near[0].kind}: ${near[0].text}${near.length > 1 ? `  (+${near.length - 1} more)` : ""}` : "";
  };
  plot = new Plot(group, root, TOP + ROW + BOTTOM, draw);
  group.members.push({ draw, cursor });
  return root;
}

/** A stretch of the time axis with a name: the area the bot was in from `t` until the next one's. */
export interface Span { t: number; name: string }

/**
 * The areas the bot went through, on the group's time axis: a band for each stay with the area's
 * name in it where it fits, and the name by the cursor always. `spans` is asked at each drawing,
 * so a running session's lane grows.
 */
export function spanLane(group: TimeGroup, title: string, spans: () => Span[]): HTMLElement {
  const id = `clip${++chartNo}`;
  const said = h("span", { class: "note said" }, "");
  const root = h("section", { class: "chart lanes" }, h("header", null, h("h3", null, title), said));
  const ROW = 18;
  let plot: Plot;
  const draw = () => {
    const data = plot.frame(id);
    const all = spans();
    all.forEach((s, i) => {
      const x0 = plot.x(s.t), x1 = plot.x(i + 1 < all.length ? all[i + 1].t : group.full[1]);
      if (x1 < LEFT || x0 > plot.width - RIGHT) return;
      data.append(svg("rect", { class: `span${i % 2 ? " alt" : ""}`, x: x0, y: TOP, width: Math.max(1, x1 - x0 - 1), height: ROW }));
      // The name where its band has the room, from the band's start or the plot's edge.
      const from = Math.max(x0, LEFT), room = Math.min(x1, plot.width - RIGHT) - from;
      if (room > s.name.length * 6.2 + 8) data.append(svg("text", { class: "axis strong", x: from + 4, y: TOP + ROW / 2 + 3.5 }, s.name));
    });
    if (!all.length) plot.box.append(svg("text", { class: "axis", x: LEFT + 6, y: TOP + 12 }, "nothing yet"));
    plot.pointer();
  };
  const cursor = (t: number | null) => {
    plot.cursorLine(t);
    const all = spans();
    let at: Span | null = null;
    if (t != null) for (const s of all) if (s.t <= t) at = s;
    said.textContent = at ? `${at.name}, from ${mss(at.t)}` : "";
  };
  plot = new Plot(group, root, TOP + ROW + BOTTOM, draw);
  group.members.push({ draw, cursor });
  return root;
}

/**
 * Something with a picture of its own at a moment (a run's picture of the game): `el` is shown
 * under its tick where there is room, and `rank` says which of two that would overlap is.
 */
export interface Pin { t: number; rank: number; said: string; strong?: boolean; el: HTMLElement }

/**
 * Pictures on the group's time axis: a tick for each at its moment, and under the axis as many of
 * them as fit side by side, each under its own tick (at the plot's edge, beside it). Zooming in
 * makes room for more. The cursor names the picture nearest to it and marks it; the pointer on a
 * picture moves the cursor of every chart to its moment; a click on a tick picks it. `pins` is
 * asked at each drawing (a filter changes them); `size` is one picture's, in pixels.
 */
export function pinLane(group: TimeGroup, title: string, pins: () => Pin[], size: { width: number; height: number }, pick: (p: Pin) => void): HTMLElement {
  const id = `clip${++chartNo}`;
  const said = h("span", { class: "note said" }, "");
  const root = h("section", { class: "chart lanes" }, h("header", null, h("h3", null, title), said));
  const row = h("div", { class: "pinrow", style: `height:${size.height}px` });
  const ROW = 16, GAP = 4;
  let plot: Plot;
  let seen: Pin[] = [];
  let at: Pin | null = null;
  const placed = new Map<HTMLElement, Pin>();

  const draw = () => {
    const data = plot.frame(id);
    const [a, b] = group.domain;
    seen = pins().filter((p) => p.t >= a && p.t <= b);
    // The rarer moments take their places first, then the others where room is left.
    const lo = LEFT, hi = plot.width - RIGHT - size.width;
    const taken: number[] = [];
    placed.clear();
    for (const p of [...seen].sort((p, q) => q.rank - p.rank || p.t - q.t)) {
      if (hi < lo) break;
      const x = Math.round(Math.max(lo, Math.min(hi, plot.x(p.t) - size.width / 2)));
      if (taken.some((x0) => Math.abs(x - x0) < size.width + GAP)) continue;
      taken.push(x);
      p.el.style.left = `${x}px`;
      p.el.style.width = `${size.width}px`;
      placed.set(p.el, p);
    }
    const shown = new Set(placed.values());
    for (const p of seen) {
      const on = shown.has(p);
      data.append(svg("rect", { class: `pin${on ? " on" : ""}${p.strong ? " strong" : ""}`, x: plot.x(p.t) - 1, y: on ? TOP : TOP + 5, width: 2, height: on ? ROW : ROW - 5, rx: 1 }));
    }
    if (!seen.length) plot.box.append(svg("text", { class: "axis", x: LEFT + 6, y: TOP + 11 }, "no pictures here"));
    // (In time's order, which is the order the Tab key goes through them. One that stays keeps its
    // place in the document, and with it its picture.)
    const els = [...placed.keys()].sort((p, q) => placed.get(p)!.t - placed.get(q)!.t);
    for (const el of [...row.children]) if (!placed.has(el as HTMLElement)) el.remove();
    els.forEach((el, i) => { if (row.children[i] !== el) row.insertBefore(el, row.children[i] ?? null); });
    plot.pointer();
  };
  const cursor = (t: number | null) => {
    plot.cursorLine(t);
    // The picture by the cursor: within the width of a few pixels, at least a window's ten seconds.
    const reach = Math.max(10, (group.domain[1] - group.domain[0]) / 150);
    let best: Pin | null = null;
    if (t != null) for (const p of seen) if (Math.abs(p.t - t) <= reach && (!best || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p;
    if (best !== at) {
      at?.el.classList.remove("at");
      best?.el.classList.add("at");
      at = best;
    }
    said.textContent = best ? best.said : "";
  };
  plot = new Plot(group, root, TOP + ROW + BOTTOM, draw);
  root.append(row);

  const under = (e: Event): Pin | undefined => {
    for (let el = e.target as HTMLElement | null; el && el !== row; el = el.parentElement) if (placed.has(el)) return placed.get(el);
    return undefined;
  };
  row.addEventListener("pointerover", (e) => { const p = under(e); if (p) group.hover(p.t); });
  row.addEventListener("pointerleave", () => group.hover(null));
  // A click on the axis that was no drag (a drag is a zoom): the picture whose tick is under it.
  let down = 0;
  plot.box.addEventListener("pointerdown", (e) => { down = (e as PointerEvent).clientX; });
  plot.box.addEventListener("click", (e) => {
    const cx = (e as MouseEvent).clientX;
    if (Math.abs(cx - down) > 3) return;
    const px = cx - plot.box.getBoundingClientRect().left;
    let best: Pin | null = null;
    for (const p of seen) if (Math.abs(plot.x(p.t) - px) <= 5 && (!best || Math.abs(plot.x(p.t) - px) < Math.abs(plot.x(best.t) - px))) best = p;
    if (best) pick(best);
  });
  group.members.push({ draw, cursor });
  return root;
}

/** A session's frames per ten seconds, small, for a table's row. `max` is the table's, so rows compare. */
export function sparkline(values: number[], max: number, width = 96, height = 22): SVGElement {
  const box = svg("svg", { class: "spark", width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "frames per 10 s over the session" });
  if (values.length < 2 || !(max > 0)) return box;
  const x = (i: number) => (i / (values.length - 1)) * (width - 2) + 1;
  const y = (v: number) => height - 1.5 - (Math.min(v, max) / max) * (height - 3);
  box.append(svg("path", { d: values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("") }));
  return box;
}

export interface DistOpts {
  title: string;
  unit: string;
  edges: number[];
  counts: number[][];                       // a row of bins for each session
  boxes: { p10: number | null; median: number | null; p90: number | null }[];
  colors: string[];
  letters: string[];
}

/**
 * The sessions' distributions of one metric over each other: each an outline of the share of its
 * windows in each bin, and under the axis a bar from its 10th to its 90th percentile with a tick
 * at the median, lettered so a colour is never the only thing telling two apart.
 */
export function distribution(o: DistOpts): HTMLElement {
  const said = h("span", { class: "note said" }, "");
  const root = h("section", { class: "chart dist" }, h("header", null, h("h3", null, o.title, h("span", { class: "unit" }, o.unit)), said));
  const box = svg("svg", { class: "plot", role: "img" });
  root.append(box);
  const L = 34, R = 10, PLOT = 86, ROW = 12;
  const height = TOP + PLOT + 16 + o.boxes.length * ROW + 4;
  const bins = o.edges.length - 1, lo = o.edges[0], hi = o.edges[bins];
  const shares = o.counts.map((c) => { const total = c.reduce((p, q) => p + q, 0) || 1; return c.map((v) => (100 * v) / total); });
  const tk = ticks(Math.max(...shares.flat(), 1), 2);
  const top = tk[tk.length - 1];

  onWidth(root, (width) => {
    box.replaceChildren();
    box.setAttribute("width", String(width));
    box.setAttribute("height", String(height));
    box.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const x = (v: number) => L + ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (width - L - R);
    const y = (v: number) => TOP + PLOT - (v / top) * PLOT;
    for (const v of tk) {
      if (v > 0) box.append(svg("line", { class: "grid", x1: L, x2: width - R, y1: y(v), y2: y(v) }));
      box.append(svg("text", { class: "axis", x: L - 5, y: y(v) + 3.5, "text-anchor": "end" }, `${auto(v)}%`));
    }
    box.append(svg("line", { class: "base", x1: L, x2: width - R, y1: y(0), y2: y(0) }));
    const xt = Math.max(2, Math.min(5, Math.floor((width - L - R) / 70)));
    for (let i = 0; i <= xt; i++) {
      const v = lo + ((hi - lo) * i) / xt;
      box.append(svg("text", { class: "axis", x: x(v), y: TOP + PLOT + 12, "text-anchor": i === 0 ? "start" : i === xt ? "end" : "middle" }, auto(v)));
    }
    shares.forEach((sh, k) => {
      let d = `M${x(o.edges[0]).toFixed(1)},${y(0).toFixed(1)}`;
      sh.forEach((v, i) => { d += `V${y(v).toFixed(1)}H${x(o.edges[i + 1]).toFixed(1)}`; });
      d += `V${y(0).toFixed(1)}`;
      box.append(svg("path", { class: "line", d, style: `stroke:${o.colors[k]}` }));
    });
    o.boxes.forEach((b, k) => {
      const cy = TOP + PLOT + 16 + k * ROW + ROW / 2;
      box.append(svg("text", { class: "axis strong", x: L - 5, y: cy + 3.5, "text-anchor": "end" }, o.letters[k]));
      if (b.p10 == null || b.p90 == null || b.median == null) return;
      box.append(
        svg("rect", { x: x(b.p10), y: cy - 2, width: Math.max(2, x(b.p90) - x(b.p10)), height: 4, rx: 2, style: `fill:${o.colors[k]}` }),
        svg("rect", { class: "median", x: x(b.median) - 1.5, y: cy - 5, width: 3, height: 10, rx: 1, style: `fill:${o.colors[k]}` }));
    });
    // Hovering names the bin and each session's share of its windows in it.
    const hit = svg("rect", { class: "hit", x: L, y: 0, width: Math.max(0, width - L - R), height: TOP + PLOT });
    const mark = svg("rect", { class: "binmark", y: TOP, height: PLOT, width: 0 });
    box.append(mark, hit);
    hit.addEventListener("pointermove", (e) => {
      const px = (e as PointerEvent).clientX - box.getBoundingClientRect().left;
      const i = Math.max(0, Math.min(bins - 1, Math.floor(((px - L) / (width - L - R)) * bins)));
      mark.setAttribute("x", String(x(o.edges[i])));
      mark.setAttribute("width", String(x(o.edges[i + 1]) - x(o.edges[i])));
      said.textContent = `${auto(o.edges[i])} to ${auto(o.edges[i + 1])}:  ` + shares.map((sh, k) => `${o.letters[k]} ${num(sh[i], 1)}%`).join("   ");
    });
    hit.addEventListener("pointerleave", () => { mark.setAttribute("width", "0"); said.textContent = ""; });
  });
  return root;
}
