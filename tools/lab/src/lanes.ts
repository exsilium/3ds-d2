// The test lanes a machine of the lab's can be asked to run for a commit (#210): the ones the
// cloud's CI runs, by name. A tests job is a commit and some of these names, never a command: what
// each name runs is in scripts/tests-at.sh on the machine that runs it, and nowhere in what is sent.
export interface Lane {
  name: string;
  about: string;
  /** Needs the game's files and the saves (the machine's own). */
  game: boolean;
  /** Among those asked for when none is named. */
  usual: boolean;
}
/** In the order they are run, whatever order they are asked in: the later ones build on the earlier. */
export const LANES: Lane[] = [
  // Not a test: the machine's clone for the lanes is made anew first. Without it the commit is
  // checked out over the one before, and only what it changed is built again.
  { name: "fresh", about: "first, the clone made anew: nothing built for an earlier commit is used", game: false, usual: false },
  { name: "paths", about: "no machine path or person's name in a committed file (proposal 130, issue #206)", game: false, usual: true },
  { name: "patch-offsets", about: "every red patch hunk at offset 0, no fuzz (proposal 131, issue #206)", game: false, usual: true },
  { name: "ctr-judge-test", about: "the judging's own test on made-up logs (proposal 141, issue #206)", game: false, usual: true },
  { name: "host", about: "the host's unit tests", game: false, usual: true },
  { name: "x86", about: "the x86 fixtures against their golden file", game: false, usual: true },
  { name: "cpu", about: "the fixtures through the ARMv6 Box86 backend (by name only: Box86 is kept for the aot check)", game: false, usual: false },
  { name: "m3", about: "a PE32 fixture through the Win32 runtime on the Box86 backend (by name only, as cpu)", game: false, usual: false },
  { name: "release", about: "the release build of the launcher", game: false, usual: true },
  { name: "report", about: "the problem report: the game.log summary and the envelope sent", game: false, usual: true },
  { name: "governor", about: "the frame governor's cases", game: false, usual: true },
  { name: "gameexe", about: "the checks of a Game.exe's identity, on made-up files", game: false, usual: true },
  { name: "frames", about: "the allocator of the sprite cache's frames", game: false, usual: true },
  { name: "pad", about: "the pad's controls against a history of inputs", game: false, usual: true },
  { name: "pool", about: "where the pool fits a block without the spare", game: false, usual: true },
  { name: "link", about: "streams over datagrams, for local wireless play", game: false, usual: true },
  { name: "settings", about: "settings.txt rewritten keeping the lines the port does not own", game: false, usual: true },
  { name: "aim", about: "the auto-target's rules against made-up units", game: false, usual: true },
  { name: "menu", about: "menu navigation's rules against made-up windows", game: false, usual: true },
  { name: "controls", about: "skills on the buttons and run by the pad's tilt, against the keys sent", game: false, usual: true },
  { name: "tls", about: "the TLS module: one test event sent, an untrusted server refused (needs the network)", game: false, usual: false },
  { name: "m4-touch", about: "the game on the lane, on the compiled code (CpuAot, as a player runs it): the bottom screen's touches", game: true, usual: true },
  { name: "m4-act4", about: "the game on the lane, on the compiled code: Act IV's river, natives checked", game: true, usual: true },
  { name: "m4-act4-queue", about: "the same with the floor's queue", game: true, usual: true },
  { name: "net", about: "two games on the lane, on the compiled code: one joins the other", game: true, usual: true },
  { name: "aot", about: "the compiled code checked against Box86: town walk, fight, Act II, Act IV", game: true, usual: true },
  { name: "cia", about: "the console's package built", game: true, usual: true },
  { name: "red", about: "the red build: ELF and CIA built, run in Azahar by its scripts (title-ctr, world, load-ctr)", game: true, usual: false },
];
export const LANE_NAMES = LANES.map((l) => l.name);

// ---- the lanes a followed commit is given, by what it changed (proposal 88) ----
// What the test lanes do not test: the lab itself, the documents, and the repository's own
// top-level texts.
const UNTESTED_FILES = /^(tools\/lab\/|docs\/|[^/]+\.(md|txt)$|LICENSE[^/]*$|\.github\/ISSUE_TEMPLATE\/)/;
// The red build's own files and its documents (docs/red-*.md, docs/redivivus.md): nothing the
// AOT build compiles is among them.
const RED_FILES = /^(src\/red\/|tools\/redivivus\/|docs\/red[^/]*\.md$)/;
// The port's own files, which the lanes build or run.
const PORT_FILES = /^(src\/runtime\/|src\/game\/|src\/app\/|src\/plugy\/|tests\/|scripts\/|\.github\/workflows\/)/;

export interface LaneRule {
  /** Every file of the commit must match this for the row to apply. */
  files: RegExp;
  /** The lanes given, in the order they run; "usual": all the usual lanes, as before. */
  lanes: string[] | "usual";
  /** Why, shown beside the job on the Tests page; null: nothing to say. */
  note: string | null;
}
/**
 * The lanes a followed commit is given, by the files that differ from the last commit tested.
 * One table, in order: a commit is given the first row that every one of its files matches. A
 * commit that matches no row but the last — a mixed one, or files the table does not name — is
 * given the usual lanes, as before. The red row stands before the untested one: a commit of the
 * red build's documents alone is given the red lane and cia, not none.
 */
export const LANE_RULES: LaneRule[] = [
  { files: RED_FILES, lanes: ["patch-offsets", "ctr-judge-test", "cia", "red"], note: "patch-offsets, ctr-judge-test, red and cia: only the red build's files changed" },
  { files: UNTESTED_FILES, lanes: ["paths"], note: "paths only: the lab's own files or the documents changed; no build lane tests them, but a machine path must not be committed in one" },
  { files: PORT_FILES, lanes: "usual", note: null },
  { files: /./, lanes: "usual", note: null },
];

/** The usual lanes, in the order they run. */
export const usualLanes = (): string[] => LANES.filter((l) => l.usual).map((l) => l.name);

/**
 * The lanes and the note for a commit's changed files, by the table above; null where what
 * changed cannot be said (no files, or the diff could not be had): the usual lanes, with no note.
 */
export function lanesForFiles(files: string[] | null): { lanes: string[]; note: string | null } | null {
  if (!files || !files.length) return null;
  for (const r of LANE_RULES) {
    if (!files.every((f) => r.files.test(f))) continue;
    return { lanes: r.lanes === "usual" ? usualLanes() : r.lanes, note: r.note };
  }
  return { lanes: usualLanes(), note: null };
}

export type LaneState = "waiting" | "running" | "pass" | "fail" | "not run";
export interface LaneResult { lane: string; state: LaneState; seconds: number | null; code: number | null; line: string }

/**
 * What results.jsonl says of each lane asked for: tests-at.sh writes a line when a lane begins and
 * one when it ends. `over`: the job has ended, so a lane that began and never ended was cut short.
 */
export function readResults(text: string, lanes: string[], over: boolean): LaneResult[] {
  const last = new Map<string, Record<string, unknown>>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as Record<string, unknown>;
      if (typeof r.lane === "string") last.set(r.lane, r);
    } catch { /* a line half written */ }
  }
  return lanes.map((lane) => {
    const r = last.get(lane);
    const said = r?.state;
    const state: LaneState = said === "pass" || said === "fail" ? said : said === "running" ? (over ? "not run" : "running") : over ? "not run" : "waiting";
    return {
      lane, state,
      seconds: typeof r?.seconds === "number" ? r.seconds : null,
      code: typeof r?.code === "number" ? r.code : null,
      line: typeof r?.line === "string" ? r.line.slice(0, 240) : "",
    };
  });
}
