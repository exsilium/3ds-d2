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
