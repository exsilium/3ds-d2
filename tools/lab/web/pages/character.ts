// A character of the lab's own: what it is, wears and carries, its quests, where it has been (the
// game's own map of each area, as last seen), and how it came on from run to run.
import { api, h, num, mss, when, areaName } from "../lib.ts";
import type { Character, Shot } from "../lib.ts";
import { openViewer } from "../shots.ts";

interface Item { name: string; inv?: string; desc?: string; classid: number; code: string; quality: number; ilvl: number; mode: number; location: number; body: number; x: number; y: number; w: number; h: number; ethereal: boolean; runeword: boolean; sockets: number }
interface Sheet {
  when?: string; name: string; classid: number; level: number; exp: number; gold: number; stashGold: number;
  strength: number; energy: number; dexterity: number; vitality: number; statPoints: number; skillPoints: number;
  hpmax: number; mpmax: number; fire: number; lightning: number; cold: number; poison: number; act: number; diff: number; area: number;
  items: Item[]; merc: { classid: number; name: string; level: number; hp: number; hpmax: number; items: Item[] } | null; quests: number[];
}
interface Detail {
  character: Character; sheet: Sheet | null; history: { when: string; level: number; gold: number; gameSeconds: number; area: number; quests: number | null }[];
  portrait: string | null; last: string | null; maps: { area: number; url: string }[];
}

// Where a thing is worn (the game's body locations), and the qualities by their names and the game's colours for them.
const BODY = ["", "Helm", "Amulet", "Armour", "Right hand", "Left hand", "Right ring", "Left ring", "Belt", "Boots", "Gloves", "Right hand (swap)", "Left hand (swap)"];
const QUALITY = ["", "low", "normal", "superior", "magic", "set", "rare", "unique", "crafted"];
const DIFF = ["Normal", "Nightmare", "Hell"];
const CLASSES = ["Amazon", "Sorceress", "Necromancer", "Paladin", "Barbarian", "Druid", "Assassin"];
// The game's marks that are no quests (they have numbers among the quests'): the way on to the next act.
const PASSAGE: Record<string, [number, string]> = { "Act I": [7, "may go on to Act II"], "Act II": [15, "may go on to Act III"], "Act III": [23, "may go on to Act IV"], "Act IV": [28, "may go on to Act V"] };
// The quests by the game's numbers for them (kolbot's sdk.quest.id), act by act.
const QUESTS: [string, [number, string][]][] = [
  ["Act I", [[1, "Den of Evil"], [2, "Sisters' Burial Grounds"], [4, "The Search for Cain"], [5, "The Forgotten Tower"], [3, "Tools of the Trade"], [6, "Sisters to the Slaughter"]]],
  ["Act II", [[9, "Radament's Lair"], [10, "The Horadric Staff"], [11, "Tainted Sun"], [12, "Arcane Sanctuary"], [13, "The Summoner"], [14, "The Seven Tombs"]]],
  ["Act III", [[20, "The Golden Bird"], [19, "Blade of the Old Religion"], [18, "Khalim's Will"], [17, "Lam Esen's Tome"], [21, "The Blackened Temple"], [22, "The Guardian"]]],
  ["Act IV", [[25, "The Fallen Angel"], [27, "Hell's Forge"], [26, "Terror's End"]]],
  ["Act V", [[35, "Siege on Harrogath"], [36, "Rescue on Mount Arreat"], [37, "Prison of Ice"], [38, "Betrayal of Harrogath"], [39, "Rite of Passage"], [40, "Eve of Destruction"]]],
];

// ---- an item as the game shows it: its picture in a square of the grid, and what the game says of
// it when the mouse is over it ----
const CELL = 29;   // a square of the game's inventory, in its pixels
// The game's text has its colours as codes (ÿc and a character): a class for each, whose colour is
// the scheme's (the game's own on a dark box; darker ones of the same hues on a light one).
const CODE_CLASS: Record<string, string> = { "0": "white", "1": "red", "2": "set", "3": "magic", "4": "unique", "5": "grey", "6": "black", "7": "tan", "8": "crafted", "9": "rare", ":": "darkgreen", ";": "purple" };
const QUALITY_CLASS = ["white", "white", "white", "white", "magic", "set", "rare", "unique", "crafted"];
/**
 * The game's text as coloured lines, in the order the game has them (the last line first). A colour
 * holds from its code on, over the lines after it, until another code: a thing's magic properties
 * are one code and several lines.
 */
function colouredLines(text: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  let colour = "white";
  for (const line of text.split("\n")) {
    const row = h("div", null);
    let any = false;
    for (const part of line.split(/(\u00ffc.)/)) {
      if (/^\u00ffc.$/.test(part)) colour = CODE_CLASS[part[2]] ?? colour;
      else if (part.trim()) { row.append(h("span", { class: `gc-${colour}` }, part)); any = true; }
      else if (part) row.append(part);
    }
    if (any) out.push(row);
  }
  return out;
}
/** What the game says of an item, as it lays it out: its name first (the game keeps the lines the last first). */
function describe(i: Item): HTMLElement {
  const lines = colouredLines(i.desc ?? "").reverse();
  if (!lines.length) return h("div", { class: "d2tip" }, h("div", { class: `gc-${QUALITY_CLASS[i.quality] ?? "white"}` }, i.name), h("div", { class: "gc-grey" }, "(what the game says of it was not recorded)"));
  // The thing's name stands out: its first line, and the line under it where that is of the name too
  // (a rare or a unique thing's own name over its kind's, both in the quality's colour).
  const cls = (row: HTMLElement) => row.querySelector("span")?.className ?? "";
  lines[0].classList.add("name");
  if (lines[1] && cls(lines[1]) === cls(lines[0]) && cls(lines[0]) !== "gc-white") lines[1].classList.add("kind");
  return h("div", { class: "d2tip" }, lines);
}
let tip: HTMLElement | null = null;
const hideTip = () => { tip?.remove(); tip = null; };
function showTip(i: Item, e: MouseEvent | FocusEvent): void {
  hideTip();
  tip = describe(i);
  document.body.append(tip);
  placeTip(e);
}
function placeTip(e: MouseEvent | FocusEvent): void {
  if (!tip) return;
  const r = tip.getBoundingClientRect();
  let x: number, y: number;
  if (e instanceof MouseEvent) { x = e.clientX + 16; y = e.clientY + 16; }
  else { const b = (e.target as HTMLElement).getBoundingClientRect(); x = b.right + 8; y = b.top; }
  if (x + r.width > window.innerWidth - 6) x = Math.max(6, x - r.width - 32);
  if (y + r.height > window.innerHeight - 6) y = Math.max(6, window.innerHeight - r.height - 6);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
window.addEventListener("hashchange", hideTip);
/** An item's picture, as many squares as it takes. Its name where the picture is not to be had. */
function itemBox(i: Item, style = ""): HTMLElement {
  const w = Math.max(1, i.w || 1), hh = Math.max(1, i.h || 1);
  const box = h("div", { class: `itembox q${i.quality}${i.ethereal ? " eth" : ""}`, tabIndex: 0, style: `width:${w * CELL}px;height:${hh * CELL}px;${style}`, "aria-label": i.name,
    onmouseenter: (e: MouseEvent) => showTip(i, e), onmousemove: placeTip, onmouseleave: hideTip, onfocus: (e: FocusEvent) => showTip(i, e), onblur: hideTip });
  if (i.inv) {
    const img = h("img", { src: `/api/items/${i.inv}.png`, alt: "", onerror: () => { img.remove(); box.append(h("span", { class: "noimg" }, i.name)); } });
    box.append(img);
  } else box.append(h("span", { class: "noimg" }, i.name));
  return box;
}
/** A grid of the game's (the inventory's ten by four, the stash's six by eight): each item where it lies. */
function gridOf(cols: number, rows: number, items: Item[]): HTMLElement {
  const g = h("div", { class: "d2grid", style: `width:${cols * CELL}px;height:${rows * CELL}px;background-size:${CELL}px ${CELL}px` });
  for (const i of items) {
    if (i.x < 0 || i.y < 0 || i.x >= cols || i.y >= rows) continue;
    g.append(itemBox(i, `position:absolute;left:${i.x * CELL}px;top:${i.y * CELL}px`));
  }
  return g;
}
// Where each worn thing is on the figure, in squares of the grid: left, top, and the place's width and height.
const DOLL: Record<number, [number, number, number, number]> = {
  1: [4, 0.3, 2, 2], 2: [6.25, 1.3, 1, 1], 3: [4, 2.55, 2, 3], 4: [0.5, 1.3, 2, 4], 5: [7.5, 1.3, 2, 4], 6: [2.75, 5.8, 1, 1], 7: [6.25, 5.8, 1, 1],
  8: [4, 5.8, 2, 1], 9: [7.5, 5.8, 2, 2], 10: [0.5, 5.8, 2, 2],
};
// A mercenary's: a helm, an armour and a weapon are what it can wear, and a shield too for the one
// kind that carries one (the third act's Iron Wolf, 359) or wherever one is found worn.
const MERC_DOLL: Record<number, [number, number, number, number]> = { 1: [3, 0.3, 2, 2], 3: [3, 2.55, 2, 3], 4: [0.5, 0.9, 2, 4] };
const MERC_SHIELD: [number, number, number, number] = [5.5, 0.9, 2, 4];
function mercDoll(m: { classid: number; items: Item[] }): HTMLElement {
  const shield = m.classid === 359 || m.items.some((i) => i.body === 5);
  return shield ? dollOf(m.items, { ...MERC_DOLL, 5: MERC_SHIELD }, 8, 5.85) : dollOf(m.items, MERC_DOLL, 5.5, 5.85);
}
function dollOf(items: Item[], DOLL_ = DOLL, cols = 10, rows = 8.1): HTMLElement {
  const DOLL = DOLL_;
  const g = h("div", { class: "d2doll", style: `width:${cols * CELL}px;height:${rows * CELL}px` });
  for (const [body, [x, y, w, hh]] of Object.entries(DOLL)) {
    g.append(h("div", { class: "place", style: `left:${x * CELL}px;top:${y * CELL}px;width:${w * CELL}px;height:${hh * CELL}px`, title: BODY[Number(body)] }));
  }
  for (const i of items) {
    const at = DOLL[i.body];
    if (!at) continue;
    const [x, y, w, hh] = at, iw = Math.max(1, i.w || 1), ih = Math.max(1, i.h || 1);
    // (in the middle of its place, as the game sets a small thing in a large place)
    g.append(itemBox(i, `position:absolute;left:${(x + (w - iw) / 2) * CELL}px;top:${(y + (hh - ih) / 2) * CELL}px`));
  }
  return g;
}

const itemLine = (i: Item) => h("span", { class: `item q${i.quality}`, title: `${QUALITY[i.quality] ?? "?"}, item level ${i.ilvl}${i.sockets ? `, ${i.sockets} sockets` : ""}${i.ethereal ? ", ethereal" : ""}` },
  i.name, i.runeword ? h("small", null, " rune word") : "", i.ethereal ? h("small", null, " ethereal") : "");

export async function characterPage(id: string): Promise<HTMLElement> {
  const d = await api<Detail>(`/api/characters/${encodeURIComponent(id)}`);
  const c = d.character, s = d.sheet;
  const fig = (name: string, value: string | number | null | undefined) => h("div", { class: "fig" }, h("span", null, name), h("b", { class: "mono" }, value == null ? "–" : String(value)));
  const head = h("div", { class: "card sheet-head" },
    d.portrait ? h("img", { class: "portrait", src: d.portrait, alt: `${c.name ?? c.id} as last seen`, width: 160, height: 200, title: d.last ? "Open the whole picture" : "", style: d.last ? "cursor:zoom-in" : "", onclick: (e: Event) => { if (d.last) later.view(d.last)(e); } }) : h("div", { class: "portrait none" }, "No picture yet"),
    h("div", { class: "who" },
      h("h2", null, s?.name ?? c.name ?? c.id, h("small", { class: "mono" }, ` ${c.id}`)),
      h("div", { class: "dim" }, `${s ? CLASSES[s.classid] ?? "?" : c.class ?? "?"}${c.build ? `, towards ${c.build}` : ""}${c.currentBuild ? ` (now ${c.currentBuild})` : ""} · ${s ? DIFF[s.diff] ?? "?" : c.highestDifficulty ?? "?"}${s ? `, Act ${s.act}` : ""}`),
      h("div", { class: "figs" },
        fig("Level", s?.level ?? c.level), fig("Experience", s ? num(s.exp) : null), fig("Gold", s ? num(s.gold + s.stashGold) : null),
        fig("Runs", c.runs), fig("Played", mss(c.gameSeconds)), fig("Last seen in", areaName(s?.area ?? c.area)),
        fig("Last run", c.lastRun ? when(Math.floor(Date.parse(c.lastRun) / 1000)) : null)),
      s ? h("div", { class: "figs" },
        fig("Strength", s.strength), fig("Dexterity", s.dexterity), fig("Vitality", s.vitality), fig("Energy", s.energy),
        fig("Life", s.hpmax), fig("Mana", s.mpmax), fig("Stat points left", s.statPoints), fig("Skill points left", s.skillPoints),
        fig("Fire", `${s.fire}%`), fig("Cold", `${s.cold}%`), fig("Lightning", `${s.lightning}%`), fig("Poison", `${s.poison}%`)) : h("div", { class: "dim" }, "No sheet yet: it is taken while a run with this character goes, a minute and a half into it and after."),
      h("div", { class: "row" }, h("a", { class: "button", href: "#/experiments" }, "← The experiments"))));

  const later: { view: (url: string) => (e: Event) => void } = { view: () => () => {} };
  const parts: (HTMLElement | string)[] = [head];
  if (s) {
    const worn = s.items.filter((i) => i.mode === 1).sort((a, b) => a.body - b.body);
    const belt = s.items.filter((i) => i.mode === 2);
    // (where a thing is kept, by the game's numbers: 3 the inventory, 6 the cube, 7 the stash)
    const stored = (loc: number) => s.items.filter((i) => i.mode === 0 && i.location === loc);
    const card = (title: string, count: number, ...kids: (HTMLElement | string)[]) => h("div", { class: "card items" },
      h("header", null, h("span", { class: "dim" }, title), h("span", { class: "spacer" }), h("span", { class: "dim mono" }, String(count))), ...kids);
    const names = (items: Item[], how?: (i: Item) => string) => items.length
      ? h("ul", null, items.map((i) => h("li", null, how ? h("span", { class: "slot" }, how(i)) : "", itemLine(i)))) : h("div", { class: "empty dim" }, "nothing");
    // (the belt's places are numbered along its rows, the bottom row first: four to a row)
    const beltItems = belt.map((i) => ({ ...i, y: 3 - Math.floor(i.x / 4), x: i.x % 4, w: 1, h: 1 }));
    const swap = worn.filter((i) => i.body === 11 || i.body === 12);
    parts.push(h("h3", null, "What it wears and carries ", h("small", { class: "dim" }, "the mouse over a thing says what the game says of it")),
      h("div", { class: "itemgrid" },
        card("Worn", worn.length, h("div", { class: "pad" }, dollOf(worn)), swap.length ? h("div", { class: "pad dim" }, "On the other hands: ", swap.map((i) => itemBox(i, "display:inline-block;vertical-align:middle;margin-left:6px"))) : "", names(worn, (i) => BODY[i.body] ?? `place ${i.body}`)),
        card("Inventory", stored(3).length, h("div", { class: "pad" }, gridOf(10, 4, stored(3))), h("div", { class: "pad dim" }, "Belt"), h("div", { class: "pad" }, gridOf(4, 4, beltItems))),
        card("Stash", stored(7).length, h("div", { class: "pad" }, gridOf(6, 8, stored(7)))),
        card("Cube", stored(6).length, stored(6).length ? h("div", { class: "pad" }, gridOf(3, 4, stored(6))) : h("div", { class: "empty dim" }, "nothing in it, or none carried")),
        s.merc ? card(`Mercenary${s.merc.name ? `: ${s.merc.name}` : ""} (level ${s.merc.level})`, s.merc.items.length, h("div", { class: "pad" }, mercDoll(s.merc)), names(s.merc.items, (i) => BODY[i.body] ?? ""))
          : card("Mercenary", 0, h("div", { class: "empty dim" }, "none hired, or not with it"))));
    // the quests: bit 0 of a quest's flags is "done"; any other bit, that something of it has happened
    const doneAll = QUESTS.reduce((n, [, list]) => n + list.filter(([q]) => (s.quests[q] ?? 0) & 1).length, 0);
    parts.push(h("h3", null, "Quests ", h("small", { class: "dim" }, `${DIFF[s.diff] ?? ""}: ${doneAll} of 27 done`)),
      h("div", { class: "questgrid" }, QUESTS.map(([act, list]) => h("div", { class: "card" },
        h("header", null, h("span", { class: "dim" }, act), h("span", { class: "spacer" }), h("span", { class: "dim mono" }, `${list.filter(([q]) => (s.quests[q] ?? 0) & 1).length}/${list.length}`)),
        h("ul", { class: "quests" }, list.map(([q, name]) => {
          const bits = s.quests[q] ?? 0, done = (bits & 1) !== 0, begun = !done && (bits & 0x0ffe) !== 0;
          return h("li", { class: done ? "done" : begun ? "begun" : "", title: `the game's flags for it: ${bits.toString(2).padStart(16, "0")}` }, h("span", { class: "mark" }, done ? "✓" : begun ? "…" : "·"), name);
        })),
        PASSAGE[act] ? h("div", { class: `passage${(s.quests[PASSAGE[act][0]] ?? 0) & 1 ? " open" : ""}` }, (s.quests[PASSAGE[act][0]] ?? 0) & 1 ? `✓ ${PASSAGE[act][1]}` : `not yet: ${PASSAGE[act][1]}`) : ""))),
      h("div", { class: "dim legend" }, "✓ done · … begun · · not begun, as the game's own flags have it. A quest the game has set no flag for yet reads as not begun, though the character may hold what it needs (the Horadric Staff's has none until the staff is made)."));
  }
  // The pictures open in the page's own large view (as an experiment's do), the arrows going through them.
  const shotOf = (url: string, why: string): Shot => ({ t: 0, why, file: url, clip: false, frames: null, width: 640, height: 480, url });
  const gallery: Shot[] = d.maps.map((m) => shotOf(m.url, `the map of ${areaName(m.area)}`));
  if (d.last) gallery.push(shotOf(d.last, "as last seen"));
  const view = (url: string) => (e: Event) => {
    e.preventDefault();
    openViewer(gallery, Math.max(0, gallery.findIndex((g) => g.url === url)), { time: () => s?.name ?? c.name ?? c.id });
  };
  later.view = view;
  if (d.maps.length) {
    parts.push(h("h3", null, "Where it has been ", h("small", { class: "dim" }, "the game's own map of each area, as last seen")),
      h("div", { class: "mapgrid" }, d.maps.map((m) => h("a", { class: "card map", href: m.url, onclick: view(m.url) },
        h("img", { src: m.url, alt: `The map of ${areaName(m.area)}` }), h("span", null, areaName(m.area))))));
  }
  if (d.history.length) {
    parts.push(h("h3", null, "Run by run"),
      h("div", { class: "card scroll" }, h("table", null,
        h("thead", null, h("tr", null, h("th", null, "When"), h("th", { class: "n" }, "Level"), h("th", { class: "n" }, "Gold"), h("th", { class: "n" }, "Quests done"), h("th", null, "Ended in"), h("th", { class: "n" }, "Played in all"))),
        h("tbody", null, d.history.slice().reverse().map((r) => h("tr", null,
          h("td", null, when(Math.floor(Date.parse(r.when) / 1000))), h("td", { class: "n mono" }, String(r.level ?? "–")), h("td", { class: "n mono" }, r.gold != null ? num(r.gold) : "–"),
          h("td", { class: "n mono" }, r.quests != null ? String(r.quests) : "–"), h("td", null, areaName(r.area)), h("td", { class: "n mono" }, mss(r.gameSeconds))))))));
  }
  if (d.last) parts.push(h("h3", null, "As last seen"), h("a", { class: "card lastpic", href: d.last, onclick: view(d.last), title: "Open it large" }, h("img", { src: d.last, alt: "The game's picture when the sheet was last taken", loading: "lazy" })));
  // #/character/<name>/<n>: the nth thing's words shown on the page itself (a link to one thing; and
  // how the box is looked at where no mouse is).
  const nth = Number(location.hash.split("/")[3]);
  if (s && Number.isInteger(nth) && s.items[nth]) {
    const box = describe(s.items[nth]);
    box.style.position = "static";
    box.style.display = "inline-block";
    parts.splice(1, 0, h("div", { class: "pinned" }, box));
  }
  return h("div", null, ...parts);
}
