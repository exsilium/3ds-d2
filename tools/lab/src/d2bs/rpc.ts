// A script's thread and the broker (the controller's main thread) talk through shared memory: the
// script asks and blocks (kolbot's scripts are synchronous, as D2BS's interface is), the broker
// answers from its event loop.
export const Kind = { port: 1, delay: 2, log: 3, load: 4, post: 5, exit: 6, scripts: 7, stop: 8, listen: 9 } as const;

export const CTRL_WORDS = 8;            // Int32: [0] state (0 idle, 1 asked, 2 answered), [1] kind, [2] length, [3] status
export const DATA_AT = CTRL_WORDS * 4;
export const DATA_SIZE = 4 << 20;

// The world, shared by every script: [0] epoch (moves whenever the game's memory may have changed
// under a script: the game ran, or another script called or wrote), [1] 1 when events wait for the
// script that reads it.
export const WORLD_WORDS = 8;

export interface ScriptInit {
  id: number;
  file: string;          // as the script names it: "default.dbj", "threads/ToolsThread.js"
  sab: SharedArrayBuffer;
  world: SharedArrayBuffer;
  roots: string[];       // the layers of the script tree, the first written to
  d2bsDir: string;       // third_party/d2bs: the game's structures and addresses as D2BS has them
  info: { scratch: number; scratchSize: number; exeBase: number; now: number };
  free: boolean;         // the game runs while scripts do: what was read is true only for a moment
  runs: boolean;         // the port remembers what each reader was sent (its version 4): pieces asked for by runs, no sums sent
  reader: number;        // this script's number among the readers (0..15), its own while it lives
  sums: boolean;         // the port answers a piece that has not changed in a byte (its version 3)
  batches: boolean;      // the port takes a batch in the free way (its version 2): what belongs together goes in one message
  far: boolean;          // the game is far away (a console over Wi-Fi): read in small pieces, asked in batches (mem.ts, FAR)
  profile: string;
  args: unknown[];
}

export interface ScriptEvent {
  name: string;          // "scriptmsg", "gamepacket", ...
  args: unknown[];
}
