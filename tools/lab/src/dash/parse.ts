// A game log (game.log, or a lane's err.txt) read into a session: its facts from the first lines,
// one window for each block of statistics the game logs every ten seconds or so, and the events
// worth a mark on a timeline. A line this file does not know is skipped: the logs change with the
// game, and a new line must never stop an ingest.

export type Source = "console" | "azahar" | "lane" | "unknown";

/** A window's columns, in the order the table has them. `t` and `seq` come first and are not here. */
export const WINDOW_COLUMNS: [name: string, type: "INTEGER" | "REAL"][] = [
  // the block's first line
  ["frames_total", "INTEGER"], ["heap_used", "INTEGER"], ["heap_size", "INTEGER"],
  ["pool_used", "INTEGER"], ["pool_size", "INTEGER"], ["pool_free", "INTEGER"], ["host_kib", "INTEGER"],
  // prof hitch
  ["frames", "INTEGER"], ["f50", "INTEGER"], ["f100", "INTEGER"], ["f250", "INTEGER"], ["fbig", "INTEGER"],
  ["longest_ms", "INTEGER"], ["hitch_in", "INTEGER"], ["hitch_out", "INTEGER"], ["hitch_wait_ms", "INTEGER"],
  ["hitch_ready_ms", "INTEGER"], ["hitch_host_ms", "INTEGER"], ["skipped", "INTEGER"], ["famine", "INTEGER"],
  // sprite cache
  ["cache_use", "INTEGER"], ["cache_cap", "INTEGER"], ["cache_sprites", "INTEGER"],
  ["sprites_in", "INTEGER"], ["sprites_out", "INTEGER"], ["decoded", "INTEGER"], ["decode_ms", "INTEGER"],
  ["dcc_ft_groups", "INTEGER"], ["dcc_ft_ms", "INTEGER"], ["rescue_kib", "INTEGER"],
  // sprite frames (the blocks beyond the arena)
  ["frames_use_kib", "INTEGER"], ["frames_held_kib", "INTEGER"], ["frames_blocks", "INTEGER"], ["frames_to_pool", "INTEGER"],
  // the frame thread's ten seconds
  ["ft_run", "INTEGER"], ["ft_ready", "INTEGER"], ["ft_host", "INTEGER"], ["ft_sleep", "INTEGER"],
  ["ft_critsec", "INTEGER"], ["ft_event", "INTEGER"], ["ft_fileio", "INTEGER"],
  ["aot_ms", "INTEGER"], ["level", "INTEGER"],
  // files
  ["frame_reads", "INTEGER"], ["frame_read_files", "INTEGER"], ["frame_read_kib", "INTEGER"], ["frame_read_wait_ms", "INTEGER"],
  ["file_reads", "INTEGER"], ["disk_reads", "INTEGER"], ["disk_kib", "INTEGER"], ["disk_ms", "INTEGER"],
  ["file_wait_ms", "INTEGER"], ["file_wait_reads", "INTEGER"], ["file_wait_ft_ms", "INTEGER"], ["file_stalled_ms", "INTEGER"],
  // sound
  ["snd_loads", "INTEGER"], ["snd_median_ms", "INTEGER"], ["snd_p90_ms", "INTEGER"], ["snd_longest_ms", "INTEGER"],
  ["snd_over250", "INTEGER"], ["snd_over1s", "INTEGER"], ["snd_ahead", "INTEGER"],
  ["snd_held_kib", "INTEGER"], ["snd_cap_kib", "INTEGER"],
  // the system's memory
  ["sys_app", "INTEGER"], ["sys_sys", "INTEGER"], ["sys_base", "INTEGER"], ["sys_linear", "INTEGER"], ["sys_heap", "INTEGER"],
  ["heap_room", "INTEGER"], ["heap_room_low", "INTEGER"], ["heap_refused", "INTEGER"],
  // floor queue and screen
  ["floor_frames", "INTEGER"], ["floor_tiles", "INTEGER"], ["floor_wait_ms", "REAL"],
  ["floor_again", "INTEGER"], ["floor_differed", "INTEGER"],
  ["screen_hz", "REAL"], ["held_back", "INTEGER"], ["drawn_frames", "INTEGER"], ["drawn_ms", "REAL"],
];

export type Window = { t: number } & Record<string, number | null>;

export interface LogEvent {
  t: number;      // seconds on the game's clock
  kind: string;
  text: string;
  data: Record<string, unknown> | null;
}

export interface ParsedSession {
  source: Source;
  build_id: string | null;
  source_id: string | null;
  aot_id: string | null;
  version: string | null;
  cpu: string | null;
  environment: string | null;
  started_at: number | null;
  duration_s: number;
  outcome: string | null;
  layout: string | null;
  heap_kib: number | null;
  linear_kib: number | null;
  app_memory_kib: number | null;
  beyond_arena_kib: number | null;
  arena_address: string | null;   // the arena's address, as the log gives it: two launches of one build must show the same
  sprite_cache_kib: number | null;
  sound_memory_kib: number | null;
  settings: Record<string, string | string[]>;
  windows: Window[];
  events: LogEvent[];
}

// One rule: a line of a block, and the columns its groups fill in order (null: a group not kept).
// A later line of the same kind in a block replaces an earlier one, as build/session.py has it.
const RULES: [RegExp, (string | null)[]][] = [
  [/prof hitch: frames (\d+), <=50ms (\d+), <=100ms (\d+), <=250ms (\d+), >250ms (\d+), longest (\d+)(?: ms, sprites in (\d+) out (\d+))?(?:, wait (\d+) ms)?(?:, ready (\d+) ms)?(?:, host (\d+) ms)?(?:, heartbeat (\d+) ms)?(?:, skipped (\d+))?(?:, famine (\d+))?/,
    ["frames", "f50", "f100", "f250", "fbig", "longest_ms", "hitch_in", "hitch_out", "hitch_wait_ms", "hitch_ready_ms", "hitch_host_ms", null, "skipped", "famine"]],
  [/sprite cache (\d+)\/(\d+) KiB, (\d+) sprites, in (\d+), out (\d+), decoded (\d+) in (\d+) ms/,
    ["cache_use", "cache_cap", "cache_sprites", "sprites_in", "sprites_out", "decoded", "decode_ms"]],
  [/dcc on the frame thread: (\d+) groups in (\d+) ms/, ["dcc_ft_groups", "dcc_ft_ms"]],
  [/prof frame thread 1: run (\d+) ready (\d+) host (\d+) sleep (\d+) critsec (\d+) event (\d+) fileio (\d+)/,
    ["ft_run", "ft_ready", "ft_host", "ft_sleep", "ft_critsec", "ft_event", "ft_fileio"]],
  [/units: level \w+ \(no\. (\d+)\)/, ["level"]],
  [/frame reads: (\d+) reads of (\d+) files, (\d+) KiB, waited (\d+) ms/,
    ["frame_reads", "frame_read_files", "frame_read_kib", "frame_read_wait_ms"]],
  [/aot time: (\d+) ms/, ["aot_ms"]],
  [/sound loads: (\d+) for a play, median (\d+) ms, 9 in 10 within (\d+) ms, longest (\d+) ms, (\d+) over 250 ms, (\d+) over 1 s(?:; (\d+) ahead of a play)?/,
    ["snd_loads", "snd_median_ms", "snd_p90_ms", "snd_longest_ms", "snd_over250", "snd_over1s", "snd_ahead"]],
  [/the sounds held (\d+) of (\d+) KiB/, ["snd_held_kib", "snd_cap_kib"]],
  [/system: free KiB app (\d+) sys (\d+) base (\d+) linear (\d+) heap (\d+), heap room (\d+) low (\d+)(?:, heap refused (\d+))?/,
    ["sys_app", "sys_sys", "sys_base", "sys_linear", "sys_heap", "heap_room", "heap_room_low", "heap_refused"]],
  [/sprite frames (\d+)\/(\d+) KiB in (\d+) blocks(?:.*?to the pool (\d+))?/,
    ["frames_use_kib", "frames_held_kib", "frames_blocks", "frames_to_pool"]],
  [/prof files: (\d+) reads.*?disk (\d+) reads (\d+) KiB in (\d+) ms;.*?waited (\d+) ms in (\d+) reads \(frame thread (\d+) ms\)(?:, stalled (\d+) ms)?/,
    ["file_reads", "disk_reads", "disk_kib", "disk_ms", "file_wait_ms", "file_wait_reads", "file_wait_ft_ms", "file_stalled_ms"]],
  [/floor queue: (\d+) frames, (\d+) tiles queued.*?waited for the worker ([\d.]+) ms a frame(?:; drawn again (\d+), differed (\d+))?/,
    ["floor_frames", "floor_tiles", "floor_wait_ms", "floor_again", "floor_differed"]],
  [/screen: \d+ Hz, refresh ([\d.]+) Hz measured/, ["screen_hz"]],
  [/held back a refresh (\d+)/, ["held_back"]],
  [/drawn (\d+) frames in ([\d.]+) ms each/, ["drawn_frames", "drawn_ms"]],
];

const num = (s: string | undefined): number | null => (s === undefined ? null : Number(s));

function clip(s: string, n = 300): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/** The parts of a build id: `3fba7444c48b-aot495cd2` is the source, then the compiled game. */
export function splitBuildId(build: string | null): { source_id: string | null; aot_id: string | null } {
  if (!build) return { source_id: null, aot_id: null };
  const m = /^(.*?)-aot([0-9a-f]+)$/i.exec(build);
  return m ? { source_id: m[1], aot_id: m[2] } : { source_id: build, aot_id: null };
}

// An event line. `null` from `data` means the line is not this kind after all.
type EventRule = [kind: string, re: RegExp, data: (m: RegExpExecArray) => Record<string, unknown> | null];
const EVENT_RULES: EventRule[] = [
  ["home", /^home: seen .*?restore after ([\d.]+) s(?:, reopen (\d+) ms)?/, (m) => ({ away_s: Number(m[1]), reopen_ms: num(m[2]) })],
  ["cache-limit", /sprite cache limit (\d+) KiB(?: \(pool free (\d+) KiB(, spare taken[^,]*)?, working set (\d+))?/,
    (m) => ({ limit_kib: Number(m[1]), pool_free_kib: num(m[2]), spare: !!m[3], working_set_kib: num(m[4]), floor: /the floor/.test(m.input) })],
  ["heap-rescue", /heap rescue: (\d+) KiB wanted; the cache let go of (\d+)/, (m) => ({ wanted_kib: Number(m[1]), let_go: Number(m[2]) })],
  ["pool-return", /sprite frames: (\d+) bytes to the pool system/, (m) => ({ bytes: Number(m[1]) })],
  ["frames-room", /sprite frames: (\d+) KiB had no block; (\d+) sprites/, (m) => ({ wanted_kib: Number(m[1]), let_go: Number(m[2]), got: !/still has none/.test(m.input) })],
  ["fatal", /fatal exit\((-?\d+)\)(?:, called from ([0-9a-f]+))?/, (m) => ({ code: Number(m[1]), from: m[2] ?? null })],
  ["fatal", /^FATAL: /, () => ({})],
  ["oom", /ran out of memory \((\d+) requests refused/, (m) => ({ refused: Number(m[1]) })],
  ["autoplay", /autoplay: (.*)/, () => ({})],
  ["autoplay", /^autoplay\.txt loaded/, () => ({})],
  ["lab", /^\[lab\]/, () => ({})],
  ["bot", /\bbot: /, () => ({})],
  ["session", /^session: closed/, () => ({})],
];

/**
 * Reads a log's text. `fileName` only helps to tell a lane's err.txt, which has no session line.
 */
export function parseLog(text: string, fileName = "game.log"): ParsedSession {
  const s: ParsedSession = {
    source: "unknown", build_id: null, source_id: null, aot_id: null, version: null, cpu: null,
    environment: null, started_at: null, duration_s: 0, outcome: null, layout: null,
    heap_kib: null, linear_kib: null, app_memory_kib: null, beyond_arena_kib: null, arena_address: null,
    sprite_cache_kib: null, sound_memory_kib: null, settings: {}, windows: [], events: [],
  };
  let cur: Window | null = null;
  let crash: LogEvent | null = null;
  let m: RegExpExecArray | null;

  for (const raw of text.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line) continue;

    // A block's first line. Its fields are read one by one, so an older log that lacks some, or a
    // newer one that adds some, still gives a window.
    if ((m = /^\[rt\] t=(\d+)s /.exec(line))) {
      cur = { t: Number(m[1]) } as Window;
      s.windows.push(cur);
      const f = /\bframes=(\d+)/.exec(line);
      if (f) cur.frames_total = Number(f[1]);
      const h = /\bheap=(\d+)\/(\d+)KiB/.exec(line);
      if (h) { cur.heap_used = Number(h[1]); cur.heap_size = Number(h[2]); }
      const v = /\bva=(\d+)\/(\d+)KiB/.exec(line);
      if (v) { cur.pool_used = Number(v[1]); cur.pool_size = Number(v[2]); }
      const fr = /\bfree=(\d+)KiB/.exec(line);
      if (fr) cur.pool_free = Number(fr[1]);
      const ho = /\bhost=(\d+)KiB/.exec(line);
      if (ho) cur.host_kib = Number(ho[1]);
      continue;
    }

    if (cur) {
      let took = false;
      for (const [re, cols] of RULES) {
        if (!(m = re.exec(line))) continue;
        for (let i = 0; i < cols.length; i++) {
          const c = cols[i];
          if (c && m[i + 1] !== undefined) cur[c] = Number(m[i + 1]);
        }
        took = true;
        // (No break: the screen's line and the sound's carry two rules' worth each.)
      }
      if (took) continue;
    } else {
      startLine(s, line);
    }

    // Events carry no time of their own: they get the time of the block before them, which is at
    // most ten seconds early.
    const t = cur ? cur.t : 0;
    if (line.startsWith("crash: ")) {
      // A crash is a dozen lines: one event, the first line its text, the rest kept beside it.
      if (!crash) {
        crash = { t, kind: "crash", text: clip(line), data: { lines: [] } };
        s.events.push(crash);
        s.outcome = "crash";
      } else {
        const lines = (crash.data as { lines: string[] }).lines;
        if (lines.length < 16) lines.push(clip(line));
        if (/data abort|prefetch abort|undefined instruction/.test(line)) crash.text = clip(line);
      }
      continue;
    }
    for (const [kind, re, data] of EVENT_RULES) {
      if (!(m = re.exec(line))) continue;
      const d = data(m);
      if (!d) continue;
      s.events.push({ t, kind, text: clip(line.replace(/^\[rt\] /, "")), data: Object.keys(d).length ? d : null });
      if (kind === "heap-rescue" && cur) cur.rescue_kib = (cur.rescue_kib ?? 0) + Number(d.let_go ?? 0);
      if (kind === "fatal" || kind === "oom") { if (s.outcome !== "crash") s.outcome = kind === "oom" ? "out of memory" : s.outcome ?? "fatal exit"; }
      if (kind === "session" && !s.outcome) s.outcome = "closed";
      break;
    }
  }

  const ids = splitBuildId(s.build_id);
  s.source_id = ids.source_id;
  s.aot_id = ids.aot_id;
  s.duration_s = s.windows.length ? s.windows[s.windows.length - 1].t : 0;
  if (s.source === "unknown") {
    const env = (s.environment ?? "").toLowerCase();
    if (env.startsWith("console")) s.source = "console";
    else if (/azahar|citra|emulator/.test(env)) s.source = "azahar";
    else if (!s.environment && /err\.txt$/.test(fileName)) s.source = "lane";
  }
  return s;
}

// A line before the first block: the session's facts, and the settings the game says it runs with.
function startLine(s: ParsedSession, line: string): void {
  let m: RegExpExecArray | null;
  if ((m = /^session: start (\d+) build (\S+)(?: version (\S+))?/.exec(line))) {
    s.started_at = Number(m[1]); s.build_id = m[2]; s.version = m[3] ?? null;
    return;
  }
  if ((m = /^environment: (.+)$/.exec(line))) { s.environment ??= m[1].trim().replace(/\.$/, ""); return; }
  if ((m = /^heap (\d+) KiB at [0-9a-f]+, linear (\d+) KiB, app memory (\d+) KiB/.exec(line))) {
    s.heap_kib = Number(m[1]); s.linear_kib = Number(m[2]); s.app_memory_kib = Number(m[3]);
    return;
  }
  // The arena's address ("arena: <layout>, <N> KiB at <hex>"): kept so that two sessions of one
  // build can be told apart by it - the 64 KiB boundary of issue #219 means it must not drift.
  if ((m = /^arena: .*, \d+ KiB at ([0-9a-f]+)/.exec(line))) { s.arena_address = m[1]; return; }
  if ((m = /^memory beyond the arena: (\d+) KiB/.exec(line))) { s.beyond_arena_kib = Number(m[1]); return; }
  if ((m = /^\[rt\] cpu: (\w+)/.exec(line))) s.cpu ??= m[1];
  if ((m = /^\[rt\] layout (\S+):/.exec(line))) s.layout ??= m[1];
  if ((m = /^\[rt\] sprite cache: (\d+) KiB/.exec(line))) s.sprite_cache_kib = Number(m[1]);
  if ((m = /^\[rt\] sound memory: (\d+) KiB/.exec(line))) s.sound_memory_kib = Number(m[1]);

  // The rest of what the game says at its start, as `name: value`: its settings, as it states
  // them. The natives' list and the compiled functions' are long and say nothing of a setting.
  const body = line.replace(/^\[rt\] /, "");
  if (/^(native |aot: \d+ of |Game\.exe|slow file call|crash)/.test(body)) return;
  if (!(m = /^([A-Za-z\[][A-Za-z0-9 '.\[\]\/-]{1,40}?): (.+)$/.exec(body))) return;
  const key = m[1], value = clip(m[2], 200);
  const had = s.settings[key];
  if (had === undefined) {
    if (Object.keys(s.settings).length < 120) s.settings[key] = value;
  } else if (Array.isArray(had)) {
    if (had.length < 8) had.push(value);
  } else {
    s.settings[key] = [had, value];
  }
}

/**
 * A bot's annotations: one JSON object a line, `{"t": <game ms>, "kind": "...", "text": "...", ...}`.
 * What an object carries beyond those three goes to the event's data. A line that is not such an
 * object is skipped.
 */
export function parseEventLines(text: string): LogEvent[] {
  const out: LogEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (!o || typeof o !== "object" || typeof o.t !== "number") continue;
      const { t, kind, text: txt, ...rest } = o;
      out.push({
        t: t / 1000, kind: typeof kind === "string" && kind ? kind : "bot",
        text: clip(typeof txt === "string" ? txt : ""), data: Object.keys(rest).length ? rest : null,
      });
    } catch {
      // not JSON: not an event
    }
  }
  return out;
}
