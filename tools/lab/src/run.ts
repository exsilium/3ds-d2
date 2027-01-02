// Runs kolbot against a game: the game's bot port on one side, kolbot's scripts (third_party/kolbot,
// unchanged) on the other.
//   node src/run.ts [--host 127.0.0.1] [--port 4777] [--profile lab] [--entry default.dbj] [--ms <game ms>]
// The script tree kolbot sees is layers: what a run writes (build/lab/run/<profile>), the lab's own
// files for it (tools/lab/kolbot: the character's config), kolbot's setup files where its setup
// script would have copied them, and kolbot itself.
import fs from "node:fs";
import path from "node:path";
import { Port } from "./port.ts";
import { Broker } from "./d2bs/broker.ts";
import { loadHeaders } from "./d2bs/headers.ts";
import { png, apng, type Picture } from "./png.ts";

const here = path.dirname(new URL(import.meta.url).pathname);
const repo = path.resolve(here, "../../..");
const arg = (name: string, dflt: string) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const host = arg("host", "127.0.0.1"), port = Number(arg("port", "4777")), profile = arg("profile", "lab");
const most = Number(arg("ms", "0")), charName = arg("char", "Exile");
const experiment = arg("experiment", "");   // a file of profiles/: the character's settings for kolbot
let entry = arg("entry", "default.dbj");

/** kolbot's +setup files, where its setup.ps1 puts them (a copy under build/, made again each run). */
function setupLayer(): string {
  const from = path.join(repo, "third_party/kolbot/+setup");
  const to = path.join(repo, "build/lab/setup");
  fs.rmSync(to, { recursive: true, force: true });
  const put = (src: string, dst: string) => {
    const s = path.join(from, src);
    if (!fs.existsSync(s)) return;
    fs.mkdirSync(path.dirname(path.join(to, dst)), { recursive: true });
    fs.copyFileSync(s, path.join(to, dst));
  };
  for (const dir of fs.readdirSync(from, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(from, dir.name))) {
      const src = `${dir.name}/${f}`;
      if (dir.name === "config" || dir.name === "starter") put(src, `libs/${dir.name}/${f}`);
      else if (dir.name === "automule") put(src, `libs/systems/automule/config/${f}`);
      else if (dir.name !== "data" && dir.name !== "logs") put(src, `libs/systems/${dir.name}/${f}`);
    }
  }
  // kolbot-SoloPlay's own (its setup puts its settings beside its code), when it is there.
  const solo = path.join(repo, "third_party/kolbot/d2bs/kolbot/libs/SoloPlay/+setup");
  if (fs.existsSync(solo)) {
    for (const [f, dir] of [["Settings.js", "Settings"], ["AdvancedSettings.js", "Settings"], ["StarterConfig.js", "OOG"]]) {
      if (!fs.existsSync(path.join(solo, f))) continue;
      fs.mkdirSync(path.join(to, "libs/SoloPlay", dir), { recursive: true });
      fs.copyFileSync(path.join(solo, f), path.join(to, "libs/SoloPlay", dir, f));
    }
  }
  return to;
}

// kolbot and D2BS are submodules that an ordinary clone and the cloud's builds leave out (.gitmodules:
// update = none): the lab alone reads them.
for (const need of ["third_party/kolbot/d2bs/kolbot/default.dbj", "third_party/d2bs/D2Ptrs.h"]) {
  if (!fs.existsSync(path.join(repo, need))) {
    console.error(`the lab needs ${need.split("/").slice(0, 2).join("/")}: git submodule update --init --checkout third_party/kolbot third_party/d2bs`);
    process.exit(2);
  }
}
const runDir = path.join(repo, "build/lab/run", profile);
fs.mkdirSync(runDir, { recursive: true });

/**
 * The character's config file as kolbot wants it (libs/config/<Class>.<name>.js): kolbot's own
 * template for the class with the profile's settings put in, written into the run's folder.
 * A setting is a line of the template ("Scripts.Baal = false;"): its value is replaced.
 */
function writeConfig(profileFile: string, charName: string, more: string[] = []) {
  const prof = JSON.parse(fs.readFileSync(profileFile, "utf8"));
  if (more.length) prof.append = [...(prof.append ?? []), ...more];   // (the lab's own lines, after the profile's: the last said holds)
  let text = fs.readFileSync(path.join(repo, "third_party/kolbot/d2bs/kolbot/libs/config", prof.class + ".js"), "utf8");
  const missing: string[] = [];
  for (const [key, value] of Object.entries(prof.config ?? {})) {
    const re = new RegExp("^(\\s*" + key.replace(/[.[\]]/g, "\\$&") + "\\s*=\\s*)[^;]*;", "m");
    if (!re.test(text)) missing.push(key);
    else text = text.replace(re, (_m, head) => `${head}${JSON.stringify(value)};`);
  }
  // Settings the template has no line for go in at the end of LoadConfig, and after them the
  // profile's own lines ("append": statements of the script's language, run where the config is).
  if (missing.length || (prof.append ?? []).length) {
    const extra = missing.map((k) => `  ${k} = ${JSON.stringify(prof.config[k])};`).concat((prof.append ?? []).map((l: string) => "  " + l)).join("\n");
    const at = text.lastIndexOf("}");
    text = text.slice(0, at) + extra + "\n" + text.slice(at);
  }
  const out = path.join(runDir, "libs/config", `${prof.class}.${charName}.js`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text);
  return { prof, out, appended: missing };
}
const roots = [runDir, path.join(repo, "tools/lab/kolbot"), setupLayer(), path.join(repo, "third_party/kolbot/d2bs/kolbot")];
const logFile = fs.createWriteStream(path.join(runDir, "lab.log"), { flags: "w" });
// What the lab's own thread says of the game (kolbot/threads/LabTelemetry.js), a line of JSON each
// second of the game's clock, beside the game's log for the dashboard.
const events = fs.createWriteStream(path.join(runDir, "events.jsonl"), { flags: "w" });
let clock = 0;
let quitAsked = false;   // a script of the run in hand has called quit()
// The game's quests by its numbers for them (the six of each act, Act IV's three). The other numbers
// are not quests but marks ("spoke to Warriv", "may go to Act II"): counted with them, a character
// with nine quests done was said to have twelve.
const QUEST_IDS = [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14, 17, 18, 19, 20, 21, 22, 25, 26, 27, 35, 36, 37, 38, 39, 40];
let characterKept = false;
let lastSheet: Record<string, unknown> | null = null, portraitWanted = false, mapWanted = 0;
let lineAt = performance.now();
let lastBot: { area?: number } | null = null;   // the bot's last line (LabTelemetry.js)
// A run's pictures (--shots off|on, on unless said; --clips off|on): the game's own picture at the
// moments that matter (an area entered, a death, standing stuck, a boss, a run's end) and every 30 s
// of the game's clock, as PNGs in the run's shots/ folder with a line each in events.jsonl; and
// with clips, five seconds at five frames a second from a death or a boss's fight on, as one
// animated PNG.
const shotsOn = arg("shots", "on") !== "off";
let clipsOn = arg("clips", "on") !== "off";
// Over a far line the bot's own askings come first: a picture is 308 KiB, a third of a second of a
// console's line, and a clip twenty-five of them. There: no clips unless asked for by name, a
// picture every two minutes in place of every thirty seconds (those of a moment that matters are
// still taken), and the game's log fetched every ten seconds in place of every two.
let shotEveryMs = 30000, logEveryMs = 2000, halfShots = false;
let farConfig: string[] = [];
const shotsDir = path.join(runDir, "shots");
fs.rmSync(shotsDir, { recursive: true, force: true });
let shotWanted = "", shotAt = -1e9, shotCount = 0;
let clip: { why: string; from: number; next: number; frames: Picture[] } | null = null;
const wantShot = (why: string, withClip = false) => {
  if (!shotsOn) return;
  shotWanted ||= why;
  if (withClip && clipsOn && !clip) clip = { why, from: clock, next: clock, frames: [] };
  if (withClip && trickle && clipsFar && !farClip) farClip = { why, frames: [], nextAt: clock, want: 8 };
};
// Over a far line with a port that holds a picture for fetching in parts (its version 4): the
// picture is taken by the game and fetched 4 KiB at a time, a tenth of a second apart, between the
// bot's own askings: forty kilobytes a second at the most, where a picture sent whole stood in the
// way of everything for as long as it took. A clip there is eight pictures a second apart, at a
// quarter of the size (160x120, 19 KiB each).
let trickle = false, clipsFar = false;
let farClip: { why: string; frames: Picture[]; nextAt: number; want: number } | null = null;
let fetching: { why: string; width: number; height: number; rgb: Buffer; pixels: Buffer; got: number; clip: boolean; stamp: string } | null = null;
let fetchedAt = 0;
const mediaStep = async (now: number) => {
  const stamp = String(Math.round(now / 100)).padStart(7, "0");
  const name = (why: string) => why.replace(/[^a-z0-9]+/gi, "-");
  if (fetching) {
    if (performance.now() - fetchedAt < 100) return;
    fetchedAt = performance.now();
    const f = fetching, want = Math.min(4096, f.pixels.length - f.got);
    if (want > 0) {
      (await p.picturePart(f.got, want)).copy(f.pixels, f.got);
      f.got += want;
    }
    if (f.got < f.pixels.length) return;
    fetching = null;
    await p.picturePart(0, 0);   // (the game lets its copy go)
    const pic: Picture = { width: f.width, height: f.height, rgb: f.rgb, pixels: f.pixels };
    if (f.clip && farClip) {
      farClip.frames.push(pic);
      if (farClip.frames.length >= farClip.want) {
        saveShot(farClip.why, `${f.stamp}-${name(farClip.why)}-clip.png`, apng(farClip.frames, 400), { clip: true, frames: farClip.frames.length });
        farClip = null;
      } else farClip.nextAt = now + 1000;
    } else if (f.width && f.height) saveShot(f.why, `${f.stamp}-${name(f.why)}.png`, png(pic), { width: f.width, height: f.height });
    return;
  }
  const take = async (why: string, scale: 1 | 2 | 4, clipFrame: boolean) => {
    const h = await p.pictureHold(scale);
    if (!h.width || !h.height) return;   // none shown yet
    fetching = { why, width: h.width, height: h.height, rgb: h.rgb, pixels: Buffer.alloc(h.width * h.height), got: 0, clip: clipFrame, stamp };
    fetchedAt = 0;
  };
  if (!shotWanted && now - shotAt >= shotEveryMs) shotWanted = `every ${shotEveryMs / 1000} s`;
  if (shotWanted) {   // a moment that matters (or its time): before a clip's next picture
    const why = shotWanted;
    shotWanted = "";
    shotAt = now;
    await take(why, halfShots ? 2 : 1, false);
  } else if (farClip && now >= farClip.nextAt) await take(farClip.why, 4, true);
};
const log = (line: string) => {
  if (line.includes("[lab] quit() from")) quitAsked = true;
  const plain = line.replace(/\u00ffc./g, "");   // (kolbot colours its words: "Kill ::" has a colour's code inside)
  if (/Kill :: /.test(plain)) wantShot("boss", true);
  else if (/Killed :: /.test(plain)) wantShot("boss killed");
  const at = line.indexOf("@lab {");
  if (at >= 0) {
    try {
      const rec = JSON.parse(line.slice(at + 5));
      // (a character's sheet and its map's moment are the character's folder's, not the session's record)
      if (rec.kind === "sheet") { lastSheet = rec; portraitWanted = true; return; }
      if (rec.kind === "mapshot") { mapWanted = Number(rec.area) || 0; return; }
      events.write(JSON.stringify({ t: clock, ...rec }) + "\n");
      if (rec.kind === "bot") lastBot = rec;
      if (rec.died) wantShot("death", true);
      else if (rec.entered !== undefined) wantShot(`area ${rec.entered}`);
      else if (rec.stuck && rec.stuck.secs === 6 && rec.area !== 109) wantShot("stood still");
    } catch {
      /* not a whole line */
    }
    return;
  }
  const clean = line.replace(/ÿc./g, "");   // the game's colour codes
  console.log(clean);
  logFile.write(clean + "\n");
};

// kolbot-SoloPlay (a profile with "solo": a character played from the game's start): it has its
// own config for each class, wants a profile named as its starter reads one (SCNL-PAL-...: softcore,
// not ladder, the class), and its starter script running beside default.dbj, which then loads
// SoloPlay in place of kolbot's own scripts. The lab's stand-in for that starter
// (kolbot/D2BotSoloPlay.dbj) is told the build by a file in the run's folder.
// A profile by its name: the repository's own (tools/lab/profiles), or one made in the dashboard (build/lab/profiles).
function profileFile(name: string): string {
  if (fs.existsSync(name)) return name;
  const base = name.replace(/\.json$/, "") + ".json";
  const own = path.join(here, "../profiles", base), made = path.join(repo, "build/lab/profiles", base);
  return fs.existsSync(own) || !fs.existsSync(made) ? own : made;
}
let solo: { tag: string; prefix: string; meProfile: string; cls: string; name: string } | null = null;
let soloDir = "";
const charDirArg = arg("chardir", "");
const charDir = charDirArg ? path.resolve(repo, charDirArg) : "";
const CLASS3: Record<string, string> = { Amazon: "ZON", Sorceress: "SOR", Necromancer: "NEC", Paladin: "PAL", Barbarian: "BAR", Druid: "DRU", Assassin: "SIN" };
if (experiment) {
  const file = profileFile(experiment);
  const prof0 = JSON.parse(fs.readFileSync(file, "utf8"));
  if (prof0.solo) {
    if (!fs.existsSync(path.join(repo, "third_party/kolbot/d2bs/kolbot/libs/SoloPlay/SoloPlay.js"))) {
      console.error("this profile needs kolbot-SoloPlay: git -C third_party/kolbot submodule update --init d2bs/kolbot/libs/SoloPlay");
      process.exit(2);
    }
    const prefix = String(prof0.solo.prefix ?? "SCNL").toUpperCase();
    const meProfile = `${prefix}-${CLASS3[prof0.class] ?? "PAL"}-${String(prof0.solo.name ?? "LAB").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) || "LAB"}`;
    // (the character's name in the game: letters, as the game takes them)
    const made = String(prof0.solo.name ?? "Lab").replace(/[^A-Za-z]/g, "").slice(0, 15);
    solo = { tag: String(prof0.solo.build ?? ""), prefix, meProfile, cls: String(prof0.class ?? "Paladin").toLowerCase(), name: made.length >= 2 ? made[0].toUpperCase() + made.slice(1).toLowerCase() : "Labchar" };
    const dir = path.join(runDir, "libs/SoloPlay/.soloplay", meProfile);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    // A character of the lab's own (--chardir): SoloPlay's record of it (its build so far, what
    // it has done in each difficulty, its mercenary) goes with its save from run to run.
    if (charDir && fs.existsSync(path.join(charDir, "soloplay"))) fs.cpSync(path.join(charDir, "soloplay"), dir, { recursive: true });
    soloDir = dir;
    fs.writeFileSync(path.join(dir, "lab.json"), JSON.stringify({ tag: solo.tag }));
    entry = arg("entry", prof0.entry ?? "default.dbj");
    log(`[lab] ${path.basename(file)}: ${prof0.about ?? ""}`);
    log(`[lab] SoloPlay: profile ${meProfile}, final build ${solo.tag}`);
  } else {
    const c = writeConfig(file, charName);
    entry = arg("entry", c.prof.entry ?? "default.dbj");
    log(`[lab] ${path.basename(file)}: ${c.prof.about ?? ""}`);
    log(`[lab] the character's config: ${path.relative(repo, c.out)}${c.appended.length ? " (added at its end: " + c.appended.join(", ") + ")" : ""}`);
  }
}
fs.writeFileSync(path.join(runDir, "lab-telemetry.json"), JSON.stringify({ sheet: !!charDir, maps: !!charDir }));
const names0 = loadHeaders(path.join(repo, "third_party/d2bs")).ptrs;
const names = new Map<number, string>();   // the game's functions by address, as D2BS names them
for (const [name, p2] of Object.entries(loadHeaders(path.join(repo, "third_party/d2bs")).ptrs)) names.set(0x400000 + p2.off, name);
// The game gone in the middle of a run (closed, the console off, the network): said in a line, and
// what was gathered is kept, in place of Node's own account of a broken socket.
process.on("uncaughtException", (e: NodeJS.ErrnoException) => {
  // (the port's own word for the same: "the game closed the bot port")
  const gone = ["ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"].includes(e.code ?? "") || /closed the bot port/.test(e.message ?? "");
  if (!gone) throw e;
  const line = `[lab] the connection to the game at ${host}:${port} was lost (${e.code}): the game was closed, or the network between went; the run ends here`;
  console.log(line);
  try {
    fs.appendFileSync(path.join(runDir, "lab.log"), line + "\n");
  } catch {
    /* said on the console at least */
  }
  // What the run gathered of its character is kept all the same (its save is the game's to have written).
  try { keepCharacter(); } catch { /* as far as it got */ }
  process.exit(4);
});
log(`[lab] connecting to the bot port at ${host}:${port}`);
const p = await Port.connect(host, port, Number(arg("tries", "1800")), 1000);
// The game's own log, over the port (--gamelog <file>): for a game on another machine (a console,
// whose log is on its card), so that the session has the game's figures beside the bot's. Its
// beginning first, then what is written, every two seconds of the game's clock.
const gameLogPath = arg("gamelog", "");
let gameLog: fs.WriteStream | null = null, gameLogAt = 0, gameLogBytes = 0;
if (gameLogPath) {
  try {
    const head = await p.gameLog(false);
    gameLog = fs.createWriteStream(gameLogPath, { flags: "w" });
    gameLog.write(head);
    gameLogBytes = head.length;
    log(`[lab] the game's log comes over the port (its first ${head.length} bytes are here)`);
  } catch (e) {
    log(`[lab] the game's log does not come over the port (${(e as Error).message}): this build has no such request; the session will have the bot's record only`);
  }
}
const pullLog = async () => {
  if (!gameLog) return;
  try {
    const b = await p.gameLog(true);
    if (b.length) gameLog.write(b);
    gameLogBytes += b.length;
  } catch {
    /* the game is gone: what came is kept */
  }
};
let first = 0, last = 0, timeUp = false;
const free = arg("mode", "held") === "free";
if (free) {
  await p.mode(true);
  log("[lab] free: the game runs beside the scripts (their reads do not hold it)");
}
const saveShot = (why: string, name: string, data: Buffer, extra: object = {}) => {
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.writeFileSync(path.join(shotsDir, name), data);
  events.write(JSON.stringify({ t: clock, kind: "shot", text: why, file: `shots/${name}`, ...extra }) + "\n");
  shotCount++;
};
/** A part of a picture, as a picture. */
const crop = (f: Picture, x0: number, y0: number, w: number, h: number): Picture => {
  x0 = Math.max(0, Math.min(f.width - 1, x0)); y0 = Math.max(0, Math.min(f.height - 1, y0));
  w = Math.min(w, f.width - x0); h = Math.min(h, f.height - y0);
  const pixels = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) f.pixels.copy(pixels, y * w, (y0 + y) * f.width + x0, (y0 + y) * f.width + x0 + w);
  return { width: w, height: h, rgb: f.rgb, pixels };
};
const afterStep = async (now: number) => {
  // A character of the lab's own: its picture (the middle of the game's, where the character stands)
  // with each sheet, and the game's map of an area while the bot's record has it shown.
  if (charDir && (portraitWanted || mapWanted) && !fetching) {
    try {
      const f = await p.frame(false);
      if (f && f.width >= 320 && f.height >= 240) {
        fs.mkdirSync(path.join(charDir, "maps"), { recursive: true });
        if (mapWanted) fs.writeFileSync(path.join(charDir, "maps", `${mapWanted}.png`), png(f));
        else {
          // (the character's feet are a little under the middle of the picture, 300 of 480 down: from its
          // head's height above that to a little under them)
          const cx = f.width >> 1, top = Math.round(f.height * 0.354);
          fs.writeFileSync(path.join(charDir, "portrait.png"), png(crop(f, cx - 80, top, 160, 200)));
          fs.writeFileSync(path.join(charDir, "last.png"), png(f));
        }
      }
    } catch { /* no picture this time */ }
    if (mapWanted) mapWanted = 0; else portraitWanted = false;
  }
  if (gameLog && now - gameLogAt >= logEveryMs) {
    gameLogAt = now;
    await pullLog();
  }
  if (!shotsOn || shotCount > 2000) return;
  if (trickle) return mediaStep(now);
  const stamp = String(Math.round(now / 100)).padStart(7, "0");
  if (clip && now >= clip.next) {
    const f = await p.frame(halfShots);
    if (f) clip.frames.push(f);
    clip.next = now + 200;
    if (clip.frames.length >= 25 || now - clip.from > 8000) {
      if (clip.frames.length > 1) saveShot(clip.why, `${stamp}-${clip.why.replace(/[^a-z0-9]+/gi, "-")}-clip.png`, apng(clip.frames, 200), { clip: true, frames: clip.frames.length });
      clip = null;
    }
    return;
  }
  if (!shotWanted && now - shotAt >= shotEveryMs) shotWanted = `every ${shotEveryMs / 1000} s`;
  if (!shotWanted) return;
  const f = await p.frame(halfShots);
  const why = shotWanted;
  shotWanted = "";
  shotAt = now;
  if (f) saveShot(why, `${stamp}-${why.replace(/[^a-z0-9]+/gi, "-")}.png`, png(f), { width: f.width, height: f.height });
};
// How far the game is: the middle of nine round trips of the smallest asking. A game on this
// machine answers in a millisecond or two; a console over Wi-Fi in ten.
const trips: number[] = [];
for (let i = 0; i < 9; i++) {
  const t0 = performance.now();
  await p.info();
  trips.push(performance.now() - t0);
}
trips.sort((a, b) => a - b);
const linkAsked = arg("link", process.env.LAB_LINK ?? "");   // far | near: said, not measured (a test of the far way against a near game)
// ... and what the line carries: 64 KiB of the game's own image read at once. (A console answered
// the smallest asking in 2.7 ms and was taken for near, though each of its real askings took 15:
// it sends about a megabyte a second, and a call waits for the game's pump.)
let carryMs = 0;
try {
  const t0 = performance.now();
  await p.read(0x401000, 0x10000);
  carryMs = performance.now() - t0;
} catch {
  /* not readable there: the round trip alone decides */
}
const far = linkAsked === "far" || (linkAsked !== "near" && (trips[4] > 2 || carryMs > 12));
log(`[lab] a round trip to the game: ${trips[4].toFixed(1)} ms, 64 KiB in ${carryMs.toFixed(1)} ms${far ? ": far away; memory is read in small pieces and what belongs together is asked for in one message" : ""}`);
if (far && experiment && !solo) {
  // kolbot's own measure of a slow line: how long it waits for what it did to show (a scroll of
  // town portal used, an item moved). Far away the answer to "has it shown?" is itself a few
  // round trips late: 600 ms, where the free way's profile says 250. (With 250 the portal to town
  // was "not made" and the character died beside it.)
  const file = profileFile(experiment);
  farConfig = ["me.getPingDelay = function () { return 600; };"];
  const c = writeConfig(file, charName, farConfig);
  log(`[lab] far: kolbot's ping delay is 600 ms (${path.relative(repo, c.out)})`);
}
if (far) {
  shotEveryMs = 60000;
  logEveryMs = 10000;
  halfShots = arg("shots", "") !== "full";   // 320x240, 77 KiB: a quarter of a whole one
  const version = (await p.info()).version;
  trickle = version >= 4 && arg("trickle", "on") !== "off";
  clipsFar = trickle && arg("clips", "on") !== "off";
  if (arg("clips", "") !== "on" || trickle) clipsOn = false;   // (whole frames five times a second: only where asked for by name, and not beside the trickled kind)
  log(`[lab] far: a picture${halfShots ? " at half size" : ""} every ${shotEveryMs / 1000} s and at the moments that matter${trickle ? ", fetched a few kilobytes at a time" : ""}, ${clipsFar ? "clips of eight small pictures a second apart" : clipsOn ? "clips as asked for" : "no clips"}, the game's log every ${logEveryMs / 1000} s`);
}
const lab = new Broker(p, {
  afterStep,
  far,
  shareReads: process.env.LAB_SHARE !== "off",
  playerAt: 0x400000 + names0.D2CLIENT_PlayerUnit.off,
  controlsAt: 0x400000 + names0.D2WIN_FirstControl.off,
  free, roots, d2bsDir: path.join(repo, "third_party/d2bs"), profile: solo ? solo.meProfile : profile, log,
  tick: (now) => {
    clock = now;
    if (!first) first = now;
    if (now - last >= 30000) {
      last = now;
      const top = [...lab.callsBy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([va, n]) => `${names.get(va) ?? va.toString(16)} ${n}`).join(", ");
      log(`[lab] game clock ${(now / 1000).toFixed(1)} s; to the game: ${lab.stats.reads} reads, ${lab.stats.batches} reads of many, ${lab.stats.calls} calls, ${lab.stats.writes} writes; ${lab.stats.waits} waits; scripts ran ${Math.round(lab.stats.scriptMs)} ms`);
      if (top) log(`[lab]   most called: ${top}`);
      // What crossed the line since the last such line: up, down, and the kinds of asking that brought most down.
      {
        const NAMES: Record<number, string> = { 2: "read", 4: "call", 7: "batch", 9: "read many", 13: "packets", 14: "picture", 15: "log", 16: "read changed", 17: "read changed", 18: "picture", 19: "picture", 20: "read changed" };
        const by = [...p.downBy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([op, n]) => `${NAMES[op] ?? "op " + op} ${Math.round(n / 1024)}`).join(", ");
        const secs = Math.max(1, (performance.now() - lineAt) / 1000);
        lineAt = performance.now();
        log(`[lab]   the line: ${Math.round(p.up / 1024)} KiB up, ${Math.round(p.down / 1024)} KiB down in ${secs.toFixed(0)} s (${by})`);
        if (lab.verified.pieces) log(`[lab]   verified: ${lab.verified.pieces} pieces against the game's, ${lab.verified.bad} differed`);
        if (lab.shared.asked) {
          log(`[lab]   pieces: ${lab.shared.asked} asked for, ${lab.shared.down} came down whole, ${lab.shared.parts} in part, ${lab.shared.fromHere} were here already; lookings: ${lab.shared.withSleep} came with the sleep before them, ${lab.shared.noSleep} had no such sleep, ${lab.shared.late} came late, ${lab.shared.other} asked for more (${lab.shared.missing} pieces)`);
          lab.shared = { asked: 0, fromHere: 0, down: 0, parts: 0, withSleep: 0, noSleep: 0, late: 0, other: 0, missing: 0 };
        }
        p.up = 0;
        p.down = 0;
        p.downBy.clear();
      }
      // Whose turns the time went to since the last line: turns, their time, askings of the game, the longest turn.
      log(`[lab]   turns: ${[...lab.share.entries()].map(([f, x]) => `${f.replace(/^threads\//, "")} ${x.turns}x ${Math.round(x.ms)} ms ${x.asks} asks, longest ${Math.round(x.longest)}`).join("; ")}`);
      lab.share.clear();
    }
    if (most && now - first >= most) timeUp = true;
    return !timeUp;
  },
});
await lab.init();
log(`[lab] the game's clock is at ${lab.now} ms; starting ${entry}`);
// Run after run (--runs N, 1 unless said): when kolbot's scripts have ended (a run done, the
// character dead and the game quit, or an error), the game is left and the save entered again, as
// D2Bot# starts kolbot's next game: the monsters are there again, the character is in town.
const ptrs = loadHeaders(path.join(repo, "third_party/d2bs")).ptrs;
const at = (name: string) => 0x400000 + ptrs[name].off;
// In a game: the player's unit is there and no menu's controls are (D2BS's ClientState). The unit's
// pointer alone is not it: on the screen that follows a character's first Baal it is still set.
const player = async () =>
  (await p.read(at("D2CLIENT_PlayerUnit"), 4)).readUInt32LE(0) !== 0 && (await p.read(at("D2WIN_FirstControl"), 4)).readUInt32LE(0) === 0 ? 1 : 0;
const click = async (x: number, y: number) => {
  await p.input(3, x, y);
  await p.wait(120);
  await p.input(4, 0, 1);
  await p.wait(120);
  await p.input(4, 0, 0);
};
/** The buttons on the game's menu screen (D2BS's Control list; a button is type 6): their middles. */
async function buttons(): Promise<{ x: number; y: number }[]> {
  const out: { x: number; y: number }[] = [];
  let c = (await p.read(at("D2WIN_FirstControl"), 4)).readUInt32LE(0);
  for (let i = 0; c && i < 64; i++) {
    const b = await p.read(c, 0x40);
    if (b.readUInt32LE(0) === 6) out.push({ x: b.readUInt32LE(0x0c) + (b.readUInt32LE(0x14) >> 1), y: b.readUInt32LE(0x10) - (b.readUInt32LE(0x18) >> 1) });
    c = b.readUInt32LE(0x3c);
  }
  return out;
}
/**
 * From the game's menus into a game, by the places of their buttons (tests/m4/scripts/bot.txt):
 * single player, then the character's OK, until the character stands in a game.
 */
async function menus(): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    lab.now = await p.wait(1500);
    await pullLog();
    if (await player()) {
      lab.now = await p.wait(4000);   // the act loading
      return true;
    }
    // A screen with one button is a notice to acknowledge (the title a character earns by its first
    // Baal: "Congratulations! ... will henceforth be known as Slayer ..."): that button.
    const bs = await buttons();
    if (i < 12) log(`[lab] the menu has ${bs.length} buttons${bs.length ? " (" + bs.slice(0, 10).map((b) => `${b.x},${b.y}`).join(" ") + ")" : ""}`);
    if (bs.length === 1) {
      await click(bs[0].x, bs[0].y);
      continue;
    }
    // A character that has finished the game is asked which difficulty to play: the first of the
    // three (Normal, at 400,280), where the save's waypoints are. (Left to the clicks below, the
    // second was hit: a Nightmare game, begun in the Rogue Encampment.)
    const normal = bs.find((b) => Math.abs(b.x - 400) <= 6 && Math.abs(b.y - 280) <= 8);
    if (normal) {
      await click(normal.x, normal.y);
      continue;
    }
    await click(400, 307);
    lab.now = await p.wait(1500);
    if (await player()) continue;
    await click(690, 555);
  }
  return false;
}
async function newGame(): Promise<boolean> {
  if (await player()) {
    // Asked once: the game's leaving, asked for again while it is on its way out, never ends (kolbot
    // quits its own game at a run's end).
    // (Whether a script of this run has asked is known from its quit()'s line in the log: the game's
    // own mark of it stays set from one game to the next.)
    if (!quitAsked) await p.call(at("D2CLIENT_ExitGame"), { ecx: 0, edx: 0 });
    const since = lab.now;
    for (let i = 0; i < 40 && (await player()); i++) lab.now = await p.wait(500);
    // Still "in a game" after 20 s: the screen that follows a character's first Baal ("Congratulations!
    // ... will henceforth be known as Slayer ...") has the player's unit still and no menu's controls,
    // so nothing tells it from a game but the time. Its OK is at 400,505; in a game a click there is
    // on the belt's frame and does nothing.
    for (let i = 0; i < 30 && (await player()); i++) {
      await click(400, 505);
      lab.now = await p.wait(2000);
    }
    log(`[lab] the game ${(await player()) ? "was not left" : "was left"} ${((lab.now - since) / 1000).toFixed(1)} s after it was asked to`);
  }
  if (await player()) return false;
  return menus();
}
// A new character (--create on: a save with none in it). The game's own start goes to the screen
// where a class is chosen (single player, with no character to choose): the class's figure is
// clicked where kolbot's own starter clicks it, the name typed, and Enter is the screen's OK.
const FIGURES: Record<string, [number, number]> = {
  barbarian: [400, 280], amazon: [100, 280], necromancer: [300, 290], sorceress: [620, 270], assassin: [200, 280], druid: [700, 280], paladin: [521, 260],
};
if (arg("create", "off") === "on") {
  const cls = solo?.cls ?? "paladin", name = solo?.name ?? "Labchar";
  log(`[lab] a new character: ${name}, a ${cls}`);
  let made = false;
  for (let i = 0; i < 40 && !made; i++) {
    lab.now = await p.wait(1500);
    if (await player()) { made = true; break; }
    const bs = await buttons();
    if (i < 10) log(`[lab] the menu has ${bs.length} buttons${bs.length ? " (" + bs.slice(0, 10).map((b) => `${b.x},${b.y}`).join(" ") + ")" : ""}`);
    if (bs.length >= 5) {   // the main menu: single player
      await click(400, 307);
      continue;
    }
    const [fx, fy] = FIGURES[cls] ?? FIGURES.paladin;
    await click(fx, fy);
    lab.now = await p.wait(1200);
    for (let k = 0; k < 16; k++) await p.input(2, 8);   // (what a try before this one typed)
    for (const ch of name) {
      await p.input(2, ch.charCodeAt(0));
      await p.wait(60);
    }
    lab.now = await p.wait(400);
    await p.input(0, 13);
    await p.wait(100);
    await p.input(1, 13);
    lab.now = await p.wait(3000);
  }
  if (!made && !(await player())) {
    log("[lab] the new character did not come into a game");
    p.close();
    process.exit(3);
  }
  lab.now = await p.wait(4000);
  log("[lab] the new character is in the game");
}
// A game somebody else started (--enter on: a console): it may stand in its menus or in a game, and
// its character is whoever is there. From the menus the lab goes in itself (the character the
// game's own list has chosen); the character's config is written under the name found.
if (arg("enter", "off") === "on") {
  if (!(await player())) {
    log("[lab] the game is not in a game: through its menus (single player, the character chosen there)");
    if (!(await menus())) {
      log("[lab] the menus did not lead into a game: enter one on the console with the character, and start again");
      p.close();
      process.exit(3);
    }
  }
  const unit = (await p.read(at("D2CLIENT_PlayerUnit"), 4)).readUInt32LE(0);
  const data = unit ? (await p.read(unit + 0x14, 4)).readUInt32LE(0) : 0;
  const name = data ? (await p.read(data, 16)).toString("latin1").split("\0")[0] : "";
  log(`[lab] in a game; the character is ${name || "not named"}`);
  if (experiment && !solo && /^[A-Za-z_-]{2,15}$/.test(name) && name !== charName) {
    const file = profileFile(experiment);
    const c = writeConfig(file, name, farConfig);
    log(`[lab] the character's config: ${path.relative(repo, c.out)} (the profile is for a ${c.prof.class}: another class plays by kolbot's own settings for it)`);
  }
}
const runs = Number(arg("runs", "1"));
for (let n = 1; n <= runs; n++) {
  events.write(JSON.stringify({ t: lab.now, kind: "run", text: `run ${n} of ${runs} begins`, run: n }) + "\n");
  quitAsked = false;
  if (solo) lab.start("D2BotSoloPlay.dbj");   // (the lab's stand-in for SoloPlay's starter: default.dbj looks for it by name)
  lab.start(entry);
  lab.start("threads/LabTelemetry.js");
  // (LAB_ALSO: one more script beside them, for a look at something: threads/LabGround.js)
  if (process.env.LAB_ALSO) lab.start(process.env.LAB_ALSO);
  await lab.run();
  events.write(JSON.stringify({ t: lab.now, kind: "run", text: `run ${n} ended`, run: n }) + "\n");
  if (n === runs || timeUp) break;
  log(`[lab] run ${n} ended at ${(lab.now / 1000).toFixed(1)} s of the game's clock; a new game`);
  if (!(await newGame())) {
    log("[lab] no new game: the menus did not lead back into one");
    break;
  }
}
await pullLog();
if (gameLog) {
  gameLog.end();
  log(`[lab] the game's log: ${gameLogBytes} bytes over the port`);
}
keepCharacter();
function keepCharacter(): void {
  if (!charDir || characterKept) return;
  characterKept = true;
  fs.mkdirSync(charDir, { recursive: true });
  if (soloDir && fs.existsSync(soloDir)) {
    fs.rmSync(path.join(charDir, "soloplay"), { recursive: true, force: true });
    fs.cpSync(soloDir, path.join(charDir, "soloplay"), { recursive: true });
  }
  let was: Record<string, unknown> = {};
  try { was = JSON.parse(fs.readFileSync(path.join(charDir, "char.json"), "utf8")); } catch { /* its first run */ }
  let soloData: Record<string, unknown> = {};
  try { soloData = JSON.parse(fs.readFileSync(path.join(soloDir, `${solo?.meProfile}-CharData.json`), "utf8")); } catch { /* none */ }
  const last = lastBot;
  fs.writeFileSync(path.join(charDir, "char.json"), JSON.stringify({
    ...was, profile: experiment.replace(/\.json$/, ""), class: solo?.cls ?? was.class ?? null, name: solo?.name ?? was.name ?? null, build: solo?.tag ?? was.build ?? null,
    runs: (Number(was.runs) || 0) + 1, lastRun: new Date().toISOString(),
    level: lastSheet?.level ?? soloData.level ?? was.level ?? null, currentBuild: soloData.currentBuild ?? null, highestDifficulty: soloData.highestDifficulty ?? null,
    area: last?.area ?? was.area ?? null, gameSeconds: Math.round((Number(was.gameSeconds) || 0) + (lab.now - first) / 1000),
  }, null, 2) + "\n");
  if (lastSheet) {
    fs.writeFileSync(path.join(charDir, "sheet.json"), JSON.stringify({ ...lastSheet, when: new Date().toISOString() }) + "\n");
    // (a line a run: how the character came on)
    fs.appendFileSync(path.join(charDir, "history.jsonl"), JSON.stringify({ when: new Date().toISOString(), level: lastSheet.level, exp: lastSheet.exp, gold: lastSheet.gold, area: lastSheet.area, act: lastSheet.act, diff: lastSheet.diff,
      gameSeconds: Math.round((Number(was.gameSeconds) || 0) + (lab.now - first) / 1000), quests: Array.isArray(lastSheet.quests) ? QUEST_IDS.filter((q) => ((lastSheet!.quests as number[])[q] ?? 0) & 1).length : null }) + "\n");
  }
  log(`[lab] the character's record: ${path.relative(repo, path.join(charDir, "char.json"))}`);
}
events.end();
log(`[lab] no script left (or the time is up); ${lab.stats.asks} askings, ${lab.stats.waits} waits`);
try {
  await p.release();
} catch {
  /* the game is gone */
}
p.close();
// A script that ended nonzero without being asked to makes the run a failure: the run's last line
// says which script and its first error line, and the exit status is set after the cleanup, so the
// game is let go either way.
const failed = lab.failures;
if (failed.length) log(`[lab] the run failed: ${failed.map((f) => `${f.file}: ${f.error || `exit code ${f.code}`}`).join("; ")}`);
logFile.end();
if (failed.length) process.exitCode = 1;
