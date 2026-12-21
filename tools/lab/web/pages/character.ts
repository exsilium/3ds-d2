// A character of the lab's own: what it is, wears and carries, its quests, where it has been (the
// game's own map of each area, as last seen), and how it came on from run to run.
import { api, h, num, mss, when, areaName } from "../lib.ts";
import type { Character } from "../lib.ts";

interface Item { name: string; classid: number; code: string; quality: number; ilvl: number; mode: number; location: number; body: number; x: number; y: number; w: number; h: number; ethereal: boolean; runeword: boolean; sockets: number }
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
// The quests by the game's numbers for them (kolbot's sdk.quest.id), act by act.
const QUESTS: [string, [number, string][]][] = [
  ["Act I", [[1, "Den of Evil"], [2, "Sisters' Burial Grounds"], [4, "The Search for Cain"], [5, "The Forgotten Tower"], [3, "Tools of the Trade"], [6, "Sisters to the Slaughter"]]],
  ["Act II", [[9, "Radament's Lair"], [10, "The Horadric Staff"], [11, "Tainted Sun"], [12, "Arcane Sanctuary"], [13, "The Summoner"], [14, "The Seven Tombs"]]],
  ["Act III", [[20, "The Golden Bird"], [19, "Blade of the Old Religion"], [18, "Khalim's Will"], [17, "Lam Esen's Tome"], [21, "The Blackened Temple"], [22, "The Guardian"]]],
  ["Act IV", [[25, "The Fallen Angel"], [27, "Hell's Forge"], [26, "Terror's End"]]],
  ["Act V", [[35, "Siege on Harrogath"], [36, "Rescue on Mount Arreat"], [37, "Prison of Ice"], [38, "Betrayal of Harrogath"], [39, "Rite of Passage"], [40, "Eve of Destruction"]]],
];

const itemLine = (i: Item) => h("span", { class: `item q${i.quality}`, title: `${QUALITY[i.quality] ?? "?"}, item level ${i.ilvl}${i.sockets ? `, ${i.sockets} sockets` : ""}${i.ethereal ? ", ethereal" : ""}` },
  i.name, i.runeword ? h("small", null, " rune word") : "", i.ethereal ? h("small", null, " ethereal") : "");

export async function characterPage(id: string): Promise<HTMLElement> {
  const d = await api<Detail>(`/api/characters/${encodeURIComponent(id)}`);
  const c = d.character, s = d.sheet;
  const fig = (name: string, value: string | number | null | undefined) => h("div", { class: "fig" }, h("span", null, name), h("b", { class: "mono" }, value == null ? "–" : String(value)));
  const head = h("div", { class: "card sheet-head" },
    d.portrait ? h("img", { class: "portrait", src: d.portrait, alt: `${c.name ?? c.id} as last seen`, width: 160, height: 200 }) : h("div", { class: "portrait none" }, "No picture yet"),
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

  const parts: (HTMLElement | string)[] = [head];
  if (s) {
    const worn = s.items.filter((i) => i.mode === 1).sort((a, b) => a.body - b.body);
    const belt = s.items.filter((i) => i.mode === 2);
    const stored = (loc: number) => s.items.filter((i) => i.mode === 0 && i.location === loc);
    const group = (title: string, items: Item[], how?: (i: Item) => string) => h("div", { class: "card items" },
      h("header", null, h("span", { class: "dim" }, title), h("span", { class: "spacer" }), h("span", { class: "dim mono" }, String(items.length))),
      items.length ? h("ul", null, items.map((i) => h("li", null, how ? h("span", { class: "slot" }, how(i)) : "", itemLine(i)))) : h("div", { class: "empty dim" }, "nothing"));
    parts.push(h("h3", null, "What it wears and carries"),
      h("div", { class: "itemgrid" },
        group("Worn", worn, (i) => BODY[i.body] ?? `place ${i.body}`),
        group("Belt", belt),
        group("Inventory", stored(0)),
        group("Stash", stored(4)),
        group("Cube", stored(3)),
        s.merc ? group(`Mercenary${s.merc.name ? `: ${s.merc.name}` : ""} (level ${s.merc.level})`, s.merc.items, (i) => BODY[i.body] ?? "") : h("div", { class: "card items" }, h("header", null, h("span", { class: "dim" }, "Mercenary")), h("div", { class: "empty dim" }, "none hired, or not with it"))));
    // the quests: bit 0 of a quest's flags is "done"; any other bit, that something of it has happened
    parts.push(h("h3", null, "Quests ", h("small", { class: "dim" }, DIFF[s.diff] ?? "")),
      h("div", { class: "questgrid" }, QUESTS.map(([act, list]) => h("div", { class: "card" },
        h("header", null, h("span", { class: "dim" }, act), h("span", { class: "spacer" }), h("span", { class: "dim mono" }, `${list.filter(([q]) => (s.quests[q] ?? 0) & 1).length}/${list.length}`)),
        h("ul", { class: "quests" }, list.map(([q, name]) => {
          const bits = s.quests[q] ?? 0, done = (bits & 1) !== 0, begun = !done && (bits & 0x0ffe) !== 0;
          return h("li", { class: done ? "done" : begun ? "begun" : "", title: `the game's flags for it: ${bits.toString(2).padStart(16, "0")}` }, h("span", { class: "mark" }, done ? "✓" : begun ? "…" : "·"), name);
        }))))));
  }
  if (d.maps.length) {
    parts.push(h("h3", null, "Where it has been ", h("small", { class: "dim" }, "the game's own map of each area, as last seen")),
      h("div", { class: "mapgrid" }, d.maps.map((m) => h("a", { class: "card map", href: m.url, target: "_blank", rel: "noopener" },
        h("img", { src: m.url, alt: `The map of ${areaName(m.area)}`, loading: "lazy" }), h("span", null, areaName(m.area))))));
  }
  if (d.history.length) {
    parts.push(h("h3", null, "Run by run"),
      h("div", { class: "card scroll" }, h("table", null,
        h("thead", null, h("tr", null, h("th", null, "When"), h("th", { class: "n" }, "Level"), h("th", { class: "n" }, "Gold"), h("th", { class: "n" }, "Quests done"), h("th", null, "Ended in"), h("th", { class: "n" }, "Played in all"))),
        h("tbody", null, d.history.slice().reverse().map((r) => h("tr", null,
          h("td", null, when(Math.floor(Date.parse(r.when) / 1000))), h("td", { class: "n mono" }, String(r.level ?? "–")), h("td", { class: "n mono" }, r.gold != null ? num(r.gold) : "–"),
          h("td", { class: "n mono" }, r.quests != null ? String(r.quests) : "–"), h("td", null, areaName(r.area)), h("td", { class: "n mono" }, mss(r.gameSeconds))))))));
  }
  if (d.last) parts.push(h("h3", null, "As last seen"), h("div", { class: "card lastpic" }, h("img", { src: d.last, alt: "The game's picture when the sheet was last taken", loading: "lazy" })));
  return h("div", null, ...parts);
}
