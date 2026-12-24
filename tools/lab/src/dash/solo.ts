// What the Experiments page needs to know of kolbot-SoloPlay and of the lab's own characters and
// profiles: the classes and builds SoloPlay has (read from its own files, so that an update of the
// submodule is an update of the form), the characters kept in build/lab/chars, and the profiles a
// reader makes in the page (build/lab/profiles: beside the repository's own, never in it).
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./db.ts";
import { Refused } from "./refused.ts";

const SOLO = "third_party/kolbot/d2bs/kolbot/libs/SoloPlay";
export const CLASSES = ["Amazon", "Sorceress", "Necromancer", "Paladin", "Barbarian", "Druid", "Assassin"];
/** A profile's name, a character's: a file's and a folder's name, and a word of a command. */
export const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{1,40}$/, CHARACTER = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
/** A character's name in the game: letters, two to fifteen. */
export const GAME_NAME = /^[A-Za-z]{2,15}$/;
/** A setting of kolbot's config a profile may set: it becomes a line of script, so a name and nothing else. */
export const SETTING = /^(Config|Scripts)(\.[A-Za-z_][A-Za-z0-9_]*){1,4}$/;

export interface SoloBuild { name: string; about: string; expansionOnly: boolean }
export interface SoloInfo { available: boolean; how: string; classes: { name: string; builds: SoloBuild[] }[] }

/** SoloPlay's classes and their final builds, from BuildFiles/<class>/<class>.<Name>Build.js and its README. */
export function soloInfo(root: string = REPO_ROOT): SoloInfo {
  const dir = path.join(root, SOLO, "BuildFiles");
  const how = "git -C third_party/kolbot submodule update --init d2bs/kolbot/libs/SoloPlay";
  if (!fs.existsSync(path.join(root, SOLO, "SoloPlay.js"))) return { available: false, how, classes: [] };
  // (the README marks the builds that need the expansion: *`Name`* in its table)
  let readme = "";
  try { readme = fs.readFileSync(path.join(root, SOLO, "README.md"), "utf8"); } catch { /* none */ }
  const expOnly = new Set([...readme.matchAll(/\*`([A-Za-z]+)`\*/g)].map((m) => m[1].toLowerCase()));
  const classes: SoloInfo["classes"] = [];
  for (const name of CLASSES) {
    const cdir = path.join(dir, name.toLowerCase());
    let files: string[] = [];
    try { files = fs.readdirSync(cdir).sort(); } catch { continue; }
    const builds: SoloBuild[] = [];
    for (const f of files) {
      const m = /^[a-z]+\.([A-Za-z]+)Build\.js$/.exec(f);
      // (Start, Stepping and Leveling are the stages every character goes through, not ends to choose)
      if (!m || ["Start", "Stepping", "Leveling"].includes(m[1])) continue;
      let about = "";
      try {
        const head = fs.readFileSync(path.join(cdir, f), "utf8").slice(0, 1500);
        const d = /@desc\s+([^\n]*)/.exec(head);
        about = d ? d[1].trim().slice(0, 200) : "";
      } catch { /* no description */ }
      builds.push({ name: m[1], about, expansionOnly: expOnly.has(m[1].toLowerCase()) });
    }
    if (builds.length) classes.push({ name, builds });
  }
  return { available: true, how, classes };
}

export interface Character {
  id: string; profile: string | null; class: string | null; name: string | null; build: string | null;
  runs: number; lastRun: string | null; level: number | null; currentBuild: string | null; highestDifficulty: string | null;
  area: number | null; gameSeconds: number; hasSave: boolean;
}

/** The characters kept in build/lab/chars (the ones put aside by a fresh start, <name>.<date>, are not listed). */
export function listCharacters(root: string = REPO_ROOT): Character[] {
  const dir = path.join(root, "build/lab/chars");
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((n) => CHARACTER.test(n)).sort(); } catch { return []; }
  const out: Character[] = [];
  for (const id of names) {
    let c: Record<string, unknown> = {};
    try { c = JSON.parse(fs.readFileSync(path.join(dir, id, "char.json"), "utf8")); } catch { /* not played yet */ }
    const str = (v: unknown) => (typeof v === "string" ? v : null), num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    let hasSave = false;
    try { hasSave = fs.readdirSync(path.join(dir, id, "save/Diablo II/Save")).some((f) => f.endsWith(".d2s")); } catch { /* none */ }
    out.push({
      id, profile: str(c.profile), class: str(c.class), name: str(c.name), build: str(c.build), runs: num(c.runs) ?? 0, lastRun: str(c.lastRun),
      level: num(c.level), currentBuild: str(c.currentBuild), highestDifficulty: str(c.highestDifficulty), area: num(c.area), gameSeconds: num(c.gameSeconds) ?? 0, hasSave,
    });
  }
  return out;
}

/** A character with all that is kept of it: its sheet (what it is, wears and carries, its quests), how it came on run by run, and its pictures. */
export interface CharacterDetail {
  character: Character;
  sheet: Record<string, unknown> | null;
  history: Record<string, unknown>[];
  portrait: string | null; last: string | null;
  maps: { area: number; url: string }[];
}

export function characterDetail(id: string, root: string = REPO_ROOT): CharacterDetail {
  if (!CHARACTER.test(id)) throw new Refused(404, "no such character");
  const character = listCharacters(root).find((c) => c.id === id);
  if (!character) throw new Refused(404, `no character ${id}`);
  const dir = path.join(root, "build/lab/chars", id);
  let sheet: Record<string, unknown> | null = null;
  try { sheet = JSON.parse(fs.readFileSync(path.join(dir, "sheet.json"), "utf8")); } catch { /* none taken yet */ }
  const history: Record<string, unknown>[] = [];
  try {
    for (const line of fs.readFileSync(path.join(dir, "history.jsonl"), "utf8").split("\n")) {
      if (!line.startsWith("{")) continue;
      try { history.push(JSON.parse(line)); } catch { /* half a line */ }
    }
  } catch { /* no runs with a sheet yet */ }
  // (a picture's address carries its time, so that a new one is fetched and an old one kept)
  const pic = (rel: string): string | null => {
    try { return `/api/characters/${id}/media/${rel}?v=${Math.floor(fs.statSync(path.join(dir, rel)).mtimeMs)}`; } catch { return null; }
  };
  const maps: CharacterDetail["maps"] = [];
  try {
    for (const f of fs.readdirSync(path.join(dir, "maps"))) {
      const m = /^(\d+)\.png$/.exec(f);
      const url = m && pic(`maps/${f}`);
      if (m && url) maps.push({ area: Number(m[1]), url });
    }
  } catch { /* none */ }
  maps.sort((a, b) => a.area - b.area);
  return { character, sheet, history: history.slice(-500), portrait: pic("portrait.png"), last: pic("last.png"), maps };
}

/** A character's picture by its name (portrait.png, last.png, maps/<area>.png): the file, or null. */
export function characterMedia(id: string, name: string, root: string = REPO_ROOT): string | null {
  if (!CHARACTER.test(id) || !/^(portrait\.png|last\.png|maps\/\d{1,3}\.png)$/.test(name)) return null;
  const f = path.join(root, "build/lab/chars", id, name);
  return fs.existsSync(f) ? f : null;
}

/** Where a reader's own profiles are kept. */
export const ownProfilesDir = (root: string = REPO_ROOT) => path.join(root, "build/lab/profiles");

/**
 * A profile made in the page, checked and written. What a profile may hold from there is narrow on
 * purpose: its settings become lines of kolbot's config, which is script run on this machine, so a
 * setting is a name (Config.x, Scripts.x) and a value that is data. Lines of script of the
 * reader's own ("append") and another entry script are for a profile written by hand.
 */
export function saveProfile(b: Record<string, unknown>, builtIn: string[], root: string = REPO_ROOT): { name: string } {
  if (typeof b.name !== "string" || !PROFILE_NAME.test(b.name)) throw new Refused(400, "name: small letters, digits and -, two to forty-one of them, beginning with a letter or digit");
  if (builtIn.includes(b.name)) throw new Refused(409, `name: ${b.name} is one of the repository's own profiles; another name`);
  if (typeof b.class !== "string" || !CLASSES.includes(b.class)) throw new Refused(400, `class: one of ${CLASSES.join(", ")}`);
  const about = typeof b.about === "string" ? b.about.slice(0, 600) : "";
  const mode = b.mode === "free" ? "free" : "held";
  const out: Record<string, unknown> = { about, mode, otherwise: "", class: b.class, own: true };
  if (b.kind === "solo") {
    const info = soloInfo();   // (SoloPlay is the repository's; `root` is where the profile is written)
    if (!info.available) throw new Refused(409, `kolbot-SoloPlay is not there: ${info.how}`);
    const builds = info.classes.find((c) => c.name === b.class)?.builds ?? [];
    if (typeof b.build !== "string" || !builds.some((x) => x.name === b.build)) throw new Refused(400, `build: one of ${builds.map((x) => x.name).join(", ")}`);
    if (typeof b.charName !== "string" || !GAME_NAME.test(b.charName)) throw new Refused(400, "charName: the character's name in the game, two to fifteen letters");
    const prefix = `${b.hardcore === true ? "HC" : "SC"}${b.classic === true ? "CC" : ""}NL`;
    if (b.classic === true && (b.class === "Druid" || b.class === "Assassin")) throw new Refused(400, "classic: a druid and an assassin are the expansion's");
    out.solo = { build: b.build, prefix, name: b.charName };
  } else if (b.kind === "kolbot") {
    const config: Record<string, unknown> = {};
    const given = b.config && typeof b.config === "object" && !Array.isArray(b.config) ? (b.config as Record<string, unknown>) : {};
    const data = (v: unknown, depth = 0): boolean =>
      v === null || typeof v === "boolean" || typeof v === "string" || (typeof v === "number" && Number.isFinite(v)) ||
      (Array.isArray(v) && depth < 3 && v.length <= 64 && v.every((x) => data(x, depth + 1)));
    if (Object.keys(given).length > 200) throw new Refused(400, "config: two hundred settings at the most");
    for (const [k, v] of Object.entries(given)) {
      if (!SETTING.test(k)) throw new Refused(400, `config: ${k.slice(0, 60)} is not a setting's name (Config.Name, Scripts.Name)`);
      if (!data(v) || (typeof v === "string" && v.length > 300)) throw new Refused(400, `config: ${k}'s value is a number, true or false, text, or a list of those`);
      config[k] = v;
    }
    out.config = config;
  } else throw new Refused(400, "kind: solo or kolbot");
  const dir = ownProfilesDir(root);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${b.name}.json`), JSON.stringify(out, null, 2) + "\n");
  return { name: b.name };
}

/**
 * A profile made in a lab's page, as its file has it, checked again where it is to be run (an
 * agent's machine, #195): the same rules as when it was made, since its settings become lines of
 * script there. What is not one of its fields is left out; a script's lines are not among them.
 */
export function checkOwnProfile(name: unknown, given: unknown): Record<string, unknown> {
  if (typeof name !== "string" || !PROFILE_NAME.test(name)) throw new Refused(400, "the profile's name: small letters, digits and -");
  if (!given || typeof given !== "object" || Array.isArray(given)) throw new Refused(400, "the profile: an object");
  const b = given as Record<string, unknown>;
  if (typeof b.class !== "string" || !CLASSES.includes(b.class)) throw new Refused(400, `the profile's class: one of ${CLASSES.join(", ")}`);
  const out: Record<string, unknown> = { about: typeof b.about === "string" ? b.about.slice(0, 600) : "", mode: b.mode === "free" ? "free" : "held", otherwise: "", class: b.class, own: true };
  if (b.solo != null) {
    const s = b.solo as Record<string, unknown>;
    if (typeof s !== "object" || typeof s.build !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(s.build)) throw new Refused(400, "the profile's build: a name");
    if (typeof s.prefix !== "string" || !/^(SC|HC)(CC)?NL$/.test(s.prefix)) throw new Refused(400, "the profile's mode prefix");
    if (typeof s.name !== "string" || !GAME_NAME.test(s.name)) throw new Refused(400, "the profile's character name: two to fifteen letters");
    out.solo = { build: s.build, prefix: s.prefix, name: s.name };
  } else {
    const config: Record<string, unknown> = {};
    const c = b.config && typeof b.config === "object" && !Array.isArray(b.config) ? (b.config as Record<string, unknown>) : {};
    const data = (v: unknown, depth = 0): boolean =>
      v === null || typeof v === "boolean" || typeof v === "string" || (typeof v === "number" && Number.isFinite(v)) ||
      (Array.isArray(v) && depth < 3 && v.length <= 64 && v.every((x) => data(x, depth + 1)));
    if (Object.keys(c).length > 200) throw new Refused(400, "the profile's config: two hundred settings at the most");
    for (const [k, v] of Object.entries(c)) {
      if (!SETTING.test(k)) throw new Refused(400, `the profile's config: ${k.slice(0, 60)} is not a setting's name`);
      if (!data(v) || (typeof v === "string" && v.length > 300)) throw new Refused(400, `the profile's config: ${k}'s value is a number, true or false, text, or a list of those`);
      config[k] = v;
    }
    out.config = config;
  }
  return out;
}

export function removeProfile(name: string, root: string = REPO_ROOT): { removed: boolean } {
  if (!PROFILE_NAME.test(name)) throw new Refused(400, "no such profile");
  const f = path.join(ownProfilesDir(root), `${name}.json`);
  if (!fs.existsSync(f)) throw new Refused(404, `${name} is not one of the profiles made here (the repository's own are not removed from the page)`);
  fs.rmSync(f);
  return { removed: true };
}
