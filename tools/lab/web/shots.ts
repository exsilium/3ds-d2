// A run's pictures on the pages: what one is called and which sort it is, a thumbnail, the two
// small glyphs that say "pictures" and "clips", and the one large view with its keys.
import { h, svg, areaName } from "./lib.ts";
import type { Shot } from "./lib.ts";

/** The reason a picture was taken, in the page's words: an area by its name, the rest as the run said it. */
export function reason(why: string): string {
  const m = /^area (\d+)$/.exec(why);
  return m ? `entered ${areaName(Number(m[1]))}` : why || "a picture";
}

/** The same in less room, for a narrow thumbnail: an area's name alone. */
export function shortReason(why: string): string {
  const m = /^area (\d+)$/.exec(why);
  return m ? areaName(Number(m[1])) : reason(why);
}

// The sorts a filter tells apart. Each picture is of one: a clip is a clip whatever it was taken
// for, so a chip's count is of what the chip hides.
export const SORTS = ["areas", "deaths", "bosses", "stood still", "every 30 s", "other", "clips"];
export function sortOf(s: Shot): string {
  if (s.clip) return "clips";
  if (/^area \d+$/.test(s.why)) return "areas";
  if (s.why === "death") return "deaths";
  if (s.why.startsWith("boss")) return "bosses";
  if (/^every \d+ s$/.test(s.why)) return "every 30 s";   // (the timed ones, whatever their spacing: two minutes over a far line)
  return s.why === "stood still" ? s.why : "other";
}

/** Which of two pictures is shown where there is room for one: the rarer moment. */
export function rankOf(s: Shot): number {
  const by: Record<string, number> = { deaths: 5, bosses: 4, areas: 3, "stood still": 2, other: 1.5, "every 30 s": 1 };
  return s.clip ? (s.why === "death" ? 5.5 : 4.5) : by[sortOf(s)];
}

// The glyphs, drawn here in the text's colour: a camera for pictures, a strip of film for clips.
const glyph = (name: string, ...paths: string[]) =>
  svg("svg", { class: "glyph", viewBox: "0 0 16 12", role: "img", "aria-label": name }, paths.map((d) => svg("path", { d })));
export const cameraGlyph = () => glyph("pictures", "M2.2 2.8h2.6l1-1.6h4.4l1 1.6h2.6a1.4 1.4 0 0 1 1.4 1.4v5.6a1.4 1.4 0 0 1-1.4 1.4H2.2A1.4 1.4 0 0 1 .8 9.8V4.2a1.4 1.4 0 0 1 1.4-1.4Z", "M8 4.6a2.3 2.3 0 1 0 0 4.6a2.3 2.3 0 1 0 0-4.6Z");
export const filmGlyph = () => glyph("clips", "M1.6.8h12.8v10.4H1.6Z", "M4.4.8v10.4M11.6.8v10.4", "M1.6 3.4h2.8M1.6 6h2.8M1.6 8.6h2.8M11.6 3.4h2.8M11.6 6h2.8M11.6 8.6h2.8");

/** "12 pictures and 2 clips", as the two glyphs with their counts; null where a session has none. */
export function shotCount(shots: number, clips: number): HTMLElement | null {
  if (!shots) return null;
  const stills = shots - clips, n = (v: number, one: string) => `${v} ${one}${v === 1 ? "" : "s"}`;
  return h("span", { class: "pics", title: [stills ? n(stills, "picture") : "", clips ? n(clips, "clip") : ""].filter(Boolean).join(" and ") + " of the game's, taken by the bot's run" },
    stills ? [cameraGlyph() as unknown as HTMLElement, String(stills)] : null, clips ? [filmGlyph() as unknown as HTMLElement, String(clips)] : null);
}

export const clipBadge = (s: Shot) => h("span", { class: "badge" }, filmGlyph() as unknown as HTMLElement, s.frames ? `clip · ${s.frames}` : "clip");

/**
 * A picture small, as a button that opens it: the picture (asked for only when it comes near the
 * window; scaled down by the browser as any picture is), its time and its reason under it, and a
 * badge on a clip, which plays as it stands (an animated PNG in an <img> does). `words` are for
 * where the reason's own are too long.
 */
export function thumb(s: Shot, time: string, open: () => void, words: string = reason(s.why)): HTMLButtonElement {
  const size = s.width && s.height ? { width: s.width, height: s.height } : {};
  return h("button", { type: "button", class: `shot${s.clip ? " clip" : ""}`, title: `${time}  ${reason(s.why)}${s.clip ? " (a clip)" : ""}`, onclick: open },
    h("span", { class: "pic", style: s.width && s.height ? `aspect-ratio:${s.width}/${s.height}` : undefined },
      // (`loading` before `src`: the attributes are set in this order, and one set after the address would come too late.)
      h("img", { loading: "lazy", decoding: "async", alt: `The game at ${time}: ${reason(s.why)}`, ...size, src: s.url }),
      s.clip ? clipBadge(s) : null),
    h("span", { class: "cap" }, h("b", { class: "mono" }, time), words));
}

export interface ViewerOpts {
  /** A picture's time as the page writes it. */
  time: (s: Shot) => string;
  /** What else is known of that moment (the bot's area, its life, what was near), as names and values. */
  facts?: (s: Shot) => [string, string][];
  /** A run that is still going: while its newest picture is the one shown, a newer one takes its place. */
  live?: boolean;
}

/** A large view that is open: its pictures can be given anew as a run takes more. */
export interface Viewer {
  open: () => boolean;
  /** The pictures now. The one shown stays shown, unless it was the newest and there is a newer: then that one. */
  setShots: (list: Shot[]) => void;
}

let closeOpen: (() => void) | null = null;

/**
 * One of `shots` large, over the page: Escape or a click outside it closes it, the left and right
 * arrows step through the others. (A <dialog> shown as modal: the browser keeps the keys and the
 * focus in it and gives the focus back after.)
 */
export function openViewer(first: Shot[], start: number, opts: ViewerOpts): Viewer | null {
  if (!first.length) return null;
  closeOpen?.();
  let shots = first;
  let i = Math.max(0, Math.min(shots.length - 1, start));
  const img = h("img", { alt: "" });
  const when = h("b", { class: "mono" }), why = h("span"), badge = h("span"), count = h("span", { class: "dim mono" });
  const following = h("span", { class: "chip live", hidden: true, title: "The run is still going: a newer picture takes this one's place. Step back with the left arrow to stay on one." }, "newest, following");
  const facts = h("div", { class: "row facts2" });
  const step = (d: number) => { if (shots[i + d]) { i += d; show(); } };
  const prev = h("button", { type: "button", title: "The one before (left arrow)", "aria-label": "The picture before", onclick: () => step(-1) }, "←");
  const next = h("button", { type: "button", title: "The next (right arrow)", "aria-label": "The next picture", onclick: () => step(1) }, "→");
  const close = h("button", { type: "button", title: "Close (Escape)", onclick: () => dialog.close() }, "Close");
  const dialog = h("dialog", { class: "viewer", tabIndex: -1, "aria-label": "A picture of the run" },
    h("div", { class: "stage" }, img),
    h("div", { class: "said2" },
      h("div", { class: "row" }, when, why, badge, following, h("span", { class: "spacer" }), count, prev, next, close),
      facts));

  // The picture at its own size, or at twice or three times it where the window has the room (whole
  // multiples, each of the game's pixels a square: only then is the browser told not to smooth it);
  // made smaller, in the browser's ordinary way, where the window is smaller than the picture.
  const fit = () => {
    const s = shots[i], w = s.width ?? img.naturalWidth, hgt = s.height ?? img.naturalHeight;
    if (!w || !hgt) return;
    const room = Math.min((window.innerWidth - 40) / w, (window.innerHeight - 150) / hgt);
    const k = room >= 2 ? Math.min(3, Math.floor(room)) : room >= 1 ? 1 : Math.max(0.1, room);
    img.style.width = `${Math.round(w * k)}px`;
    img.classList.toggle("up", k > 1);
  };
  function show(): void {
    const s = shots[i];
    img.src = s.url;
    img.alt = `The game at ${opts.time(s)}: ${reason(s.why)}`;
    when.textContent = opts.time(s);
    why.textContent = reason(s.why);
    badge.replaceChildren(s.clip ? h("span", { class: "chip" }, s.frames ? `clip, ${s.frames} frames` : "clip") : "");
    count.textContent = `${i + 1} of ${shots.length}`;
    following.hidden = !(opts.live && i === shots.length - 1);
    prev.disabled = i === 0;
    next.disabled = i === shots.length - 1;
    // (A button that stops answering while it has the focus would take the arrow keys with it.)
    if ((prev.disabled && document.activeElement === prev) || (next.disabled && document.activeElement === next)) dialog.focus();
    const f = opts.facts?.(s) ?? [];
    facts.hidden = !f.length;
    facts.replaceChildren(...f.map(([k, v]) => h("span", { class: "fig" }, `${k} `, h("b", { class: "mono" }, v))));
    fit();
  }

  img.addEventListener("load", fit);
  dialog.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    step(e.key === "ArrowLeft" ? -1 : 1);
  });
  // (A click on the dark around the box lands on the dialog itself; one in the box, on what is in it.)
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  const away = () => dialog.close();   // another page of the dashboard: the picture is not left over it
  dialog.addEventListener("close", () => {
    window.removeEventListener("resize", fit);
    window.removeEventListener("hashchange", away);
    dialog.remove();
    closeOpen = null;
  });
  window.addEventListener("resize", fit);
  window.addEventListener("hashchange", away);
  closeOpen = away;
  document.body.append(dialog);
  show();
  dialog.showModal();
  dialog.focus();
  return {
    open: () => dialog.open,
    setShots: (list: Shot[]) => {
      if (!dialog.open || !list.length) return;
      const shown = shots[i], wasNewest = i === shots.length - 1;
      // (The page keeps a run's last few: one shown from longer ago stays in the list, before them.)
      shots = list.some((x) => x.url === shown.url) ? list : [shown, ...list];
      const at = shots.findIndex((x) => x.url === shown.url);
      const to = wasNewest ? shots.length - 1 : at;
      if (to === i && shots[to].url === shown.url) {   // the same picture: only what is said of the list
        count.textContent = `${i + 1} of ${shots.length}`;
        next.disabled = i === shots.length - 1;
        following.hidden = !(opts.live && i === shots.length - 1);
        return;
      }
      i = to;
      show();
    },
  };
}
