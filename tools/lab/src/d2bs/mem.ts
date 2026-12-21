// The game's memory and functions as a script's thread sees them: synchronous, through the broker.
// Reads come a page at a time and are kept until the world's epoch moves (the game ran, or
// somebody called or wrote): the game is held while scripts run, so what was read stays true.
import { CTRL_WORDS, DATA_AT, Kind } from "./rpc.ts";
import { Op, encodeCall, type Regs } from "../port.ts";

/** How the memory is read over a line: a slow one (a console over Wi-Fi) is read in small pieces. */
export interface Link {
  page: number;     // bytes of a piece (a power of two)
  most: number;     // the most pieces read again at once
  targetMs: number; // how long reading again may take
  miss: number;     // pieces read at a miss (the stretch of so many that the one wanted lies in)
  defer: boolean;   // a write, a hold or an input waits for the next asking and goes with it
  minAgeMs: number; // what was read is kept at least this long (beside a running game)
  sums: boolean;    // pieces read before are asked for with their sums: one that has not changed comes back as a byte
  runs: boolean;    // ... or asked for by runs under this script's reader number, the port remembering what it sent (no sums go up)
  reader: number;
  keepMs: number;   // 0: what is read again is what the last two stretches used; else: whatever was used in this long
}
export const NEAR: Link = { page: 4096, most: 160, targetMs: 40, miss: 1, defer: false, minAgeMs: 0, sums: false, runs: false, reader: 0, keepMs: 0 };
// A round trip of 10 ms and a megabyte a second: 4 KiB pieces are 3 ms each and 160 of them half a
// second; 256-byte ones are what a script reads (a unit, a stat list, a path's node), 600 of them
// 150 KiB.
// What costs there is the round trip: a script that asks for each thing as it goes has ten
// millisecond steps, and the first run against a console stood in town for five minutes. So much
// is read again at once (about an eighth of a second of the line), and it is kept a good while:
// the bot sees the game three or four times a second, as kolbot does on a slow line (its ping's
// delay, 250 ms in the profile made for this).
// And what a script looked at in the last twelve seconds is read again with the rest (a piece that has
// not changed costs thirteen bytes): a look over every monster takes many stretches of 150 ms
// there, and remembered for two of them only, each such look began with a hundred round trips for
// what the one before had read.
export const FAR: Link = { page: 256, most: 1000, targetMs: 150, miss: 16, defer: true, minAgeMs: 150, sums: true, runs: false, reader: 0, keepMs: 12000 };

export class GameError extends Error {}

/** A piece's sum as the port makes it (bot_port.cpp, sum_of): FNV-1a over its bytes. */
export function sumOf(b: Uint8Array): number {
  let h = 2166136261;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 16777619);
  return h >>> 0;
}

export class Rpc {
  ctrl: Int32Array;
  data: Uint8Array;
  world: Int32Array;
  constructor(sab: SharedArrayBuffer, world: SharedArrayBuffer) {
    this.ctrl = new Int32Array(sab, 0, CTRL_WORDS);
    this.data = new Uint8Array(sab, DATA_AT);
    this.world = new Int32Array(world);
  }
  /** Asks the broker and blocks for its answer: the status and the answer's bytes (a view: copy to keep). */
  ask(kind: number, body: Uint8Array | null): { status: number; bytes: Uint8Array } {
    const n = body ? body.length : 0;
    if (n) this.data.set(body!, 0);
    this.ctrl[1] = kind;
    this.ctrl[2] = n;
    Atomics.store(this.ctrl, 0, 1);
    Atomics.notify(this.ctrl, 0);
    while (Atomics.load(this.ctrl, 0) !== 2) Atomics.wait(this.ctrl, 0, 1);
    const status = this.ctrl[3], len = this.ctrl[2];
    Atomics.store(this.ctrl, 0, 0);
    return { status, bytes: this.data.subarray(0, len) };
  }
  askJson(kind: number, value: unknown): any {
    const { status, bytes } = this.ask(kind, Buffer.from(JSON.stringify(value)));
    const text = Buffer.from(bytes).toString();
    if (status !== 0) throw new GameError(text || `the broker refused (${status})`);
    return text ? JSON.parse(text) : undefined;
  }
}

export class Mem {
  private PAGE = NEAR.page;
  link: Link = NEAR;
  setLink(l: Link) {
    this.link = l;
    this.PAGE = l.page;
    this.budget = l.most;
    this.pages.clear();
    this.used.clear();
    this.usedBefore.clear();
    this.usedAt.clear();
    this.known.clear();
  }
  private pages = new Map<number, Buffer | null>();
  private epoch = -1;
  // The pages read since what was read last went stale: a script reads much the same ones after
  // each of the game's steps (the player, the units near, their stats), so when the pages go stale
  // these are all read again in one asking and not one by one (a round trip to the lane's game is
  // half a millisecond; a run's 400,000 page reads were most of its time).
  private used = new Set<number>();
  // ... and the ones of the stretch before that: a call that changes the game comes between two
  // looks at the same units, and the pages of before it are wanted after it.
  private usedBefore = new Set<number>();
  // ... or, over a far line, each piece's last use (Link.keepMs).
  private usedAt = new Map<number, number>();
  prefetches = 0;
  reads = 0;
  calls = 0;
  private rpc: Rpc;
  constructor(rpc: Rpc) {
    this.rpc = rpc;
  }

  /** With the game running beside the script (the port's free way), what was read is kept this long, ms; 0: until the epoch moves. */
  maxAgeMs = 0;
  private readAt = 0;
  // How much is read again at once is fitted to the line. To a game on this machine a round trip
  // costs the same whatever it carries, and 160 pages come in two milliseconds; a console over
  // Wi-Fi sends about a megabyte a second, so 160 pages are half a second, by which time they are
  // stale again: a script then read nothing but the same pages over and over and never went on
  // (the first run against a console). So: as many pages as come in about 40 ms at the rate last
  // seen, the newest used first; and what was read is kept for at least twice as long as reading
  // it took.
  /**
   * The script has slept (beside a running game): what it reads next is read anew, however short
   * a while ago the last reading was. A script sleeps to let the game go on and then looks at what
   * came of it (kolbot clicks, then looks every 40 ms for half a second whether the character
   * walks): over a far line, where what was read is kept for a good while, it looked at the same
   * old reading until its patience was over and said the move had failed.
   */
  slept() {
    if (this.maxAgeMs > 0) this.wasAsleep = true;
  }
  private wasAsleep = false;
  private budget = 160;
  private rtt = 1e9;
  private age = 0;
  private fresh() {
    const e = Atomics.load(this.rpc.world, 0);
    const since0 = performance.now() - this.readAt;
    // (A floor of 40 ms on this, one frame of the game's, was tried: the walk's retries came back
    // and the game was held twice as long. A script that has slept reads anew, whenever.)
    const old = this.maxAgeMs > 0 && (since0 > Math.max(this.maxAgeMs, this.age) || this.wasAsleep);
    if (e !== this.epoch || old) {
      const since = performance.now();
      this.pages.clear();
      this.epoch = e;
      let again: number[];
      if (this.link.keepMs > 0) {
        for (const no of this.used) this.usedAt.set(no, since);
        const fresh: [number, number][] = [];
        for (const [no, t] of this.usedAt) {
          if (since - t > this.link.keepMs) this.usedAt.delete(no);
          else fresh.push([no, t]);
        }
        fresh.sort((a, b) => b[1] - a[1]);   // the latest used first, should the budget not hold them all
        again = fresh.slice(0, this.budget).map((x) => x[0]);
      } else {
        again = [...new Set([...this.used, ...this.usedBefore])].slice(0, this.budget);
      }
      this.usedBefore = this.used;
      this.used = new Set<number>();
      if (again.length > 1) {
        this.prefetch(again);
        const ms = Math.max(0.2, performance.now() - since);
        // (By what the line carries, the round trip itself taken out: over a far line a small
        // asking costs as much as a large one, and counted in, it shrank the budget to a few
        // pieces and left the rest to be asked for one by one.)
        const carry = Math.max(0.2, ms - (this.rtt < 1e9 ? this.rtt : 0));
        this.budget = Math.max(32, Math.min(this.link.most, Math.round((again.length / carry) * this.link.targetMs)));
        this.age = Math.min(400, Math.max(this.link.minAgeMs, 2 * ms));
      }
      this.readAt = performance.now();   // (from when it was read, not from when it was asked for)
      this.wasAsleep = false;
    }
  }
  // Over a slow line a write, a hold, its letting go and an input do not go at once: they wait
  // for the next asking and go with it in one message (the port's batch, done at one pump of the
  // game's), or go alone when the script sleeps. A target written and the game's click called
  // are then one round trip, and the game waits for one.
  private waiting: Buffer[] = [];
  private later(op: number, words: Buffer) {
    const req = Buffer.alloc(1 + words.length);
    req[0] = op;
    words.copy(req, 1);
    this.waiting.push(req);
  }
  /** What waits goes now (before a script sleeps, or with `last` as the batch's last request: its answer is returned). */
  flush(last?: Buffer): { status: number; bytes: Buffer } | null {
    if (!this.waiting.length && !last) return null;
    const parts = last ? [...this.waiting, last] : this.waiting;
    this.waiting = [];
    const size = parts.reduce((n, b) => n + 4 + b.length, 0);
    const req = Buffer.alloc(1 + 4 + size);
    req[0] = Op.batch;
    req.writeUInt32LE(parts.length, 1);
    let at = 5;
    for (const b of parts) {
      req.writeUInt32LE(b.length, at);
      b.copy(req, at + 4);
      at += 4 + b.length;
    }
    const { status, bytes } = this.rpc.ask(Kind.port, req);
    if (status !== 0) throw new GameError(`bot port: a batch failed (${status})`);
    const b = Buffer.from(bytes);
    // count, then for each: its length, its status, its words: the last one's is the answer.
    let p = 4, st = 0, words = Buffer.alloc(0);
    for (let i = 0, n = b.readUInt32LE(0); i < n && p + 4 <= b.length; i++) {
      const len = b.readUInt32LE(p);
      st = b[p + 4];
      words = b.subarray(p + 5, p + 4 + len);
      p += 4 + len;
    }
    return { status: st, bytes: words };
  }
  private port(op: number, words: Buffer): Buffer {
    const req = Buffer.alloc(1 + words.length);
    req[0] = op;
    words.copy(req, 1);
    if (this.waiting.length) {
      if (op === Op.call || op === Op.write || op === Op.input || op === Op.hold || op === Op.unhold) {
        const r = this.flush(req)!;
        if (r.status !== 0) throw new GameError(`bot port: op ${op} failed (${r.status})`);
        return r.bytes;
      }
      this.flush();   // (a read is the port's own thread's to answer: what waits goes first, by the pump)
    }
    const t0 = performance.now();
    const { status, bytes } = this.rpc.ask(Kind.port, req);
    if (bytes.length < 600) this.rtt = Math.min(this.rtt, performance.now() - t0);   // the least a small asking took: the line's round trip
    if (status !== 0) throw new GameError(`bot port: op ${op} failed (${status})`);
    return Buffer.from(bytes);   // a copy: the next ask overwrites the view
  }
  // What was read of each piece last, with its sum, kept when the pieces go stale: over a far line
  // a piece is asked for again with that sum, and the port answers "the same" in a byte if its
  // bytes still have it. Most of what a script reads again has not changed.
  private known = new Map<number, { sum: number; bytes: Buffer }>();
  same = 0;
  /** What this script will read when it next looks (runs of pieces: what it used of late), for its sleep to bring with it. */
  plan(): { P: number; runs: [number, number][] } | null {
    if (!this.link.runs || this.link.keepMs <= 0) return null;
    // (the same pieces the next looking will ask for: the latest used first, as many as the budget holds)
    const now = performance.now(), at = new Map<number, number>();
    for (const [no, t] of this.usedAt) if (now - t <= this.link.keepMs) at.set(no, t);
    for (const no of this.used) at.set(no, now);
    const sorted = [...at.entries()].sort((x, y) => y[1] - x[1]).slice(0, this.budget).map((x) => x[0]).sort((x, y) => x - y);
    const runs: [number, number][] = [];
    for (const no of sorted) {
      const last = runs[runs.length - 1];
      if (last && last[0] + last[1] === no && last[1] < 1024) last[1]++;
      else runs.push([no, 1]);
    }
    return runs.length ? { P: this.PAGE, runs } : null;
  }
  private readerReset = false;
  /**
   * Pieces asked for by runs (the port's op 17): the port remembers what this reader was sent and
   * answers what has not changed in a byte, so what goes up is six bytes for a run of pieces
   * where a sum for each was twelve a piece: half of what crossed a slow line was going up.
   */
  private prefetchRuns(nos: number[]) {
    const P = this.PAGE;
    const sorted = [...new Set(nos)].sort((a, b) => a - b);
    const runs: [number, number][] = [];
    for (const no of sorted) {
      const last = runs[runs.length - 1];
      if (last && last[0] + last[1] === no && last[1] < 1024) last[1]++;
      else runs.push([no, 1]);
    }
    const ask = (list: [number, number][]): Buffer => {
      const w = Buffer.alloc(12 + 6 * list.length);
      w.writeUInt32LE(P, 0);
      w.writeUInt32LE(this.link.reader, 4);
      w.writeUInt32LE(list.length, 8);
      list.forEach(([no, n], i) => {
        w.writeUInt32LE((no * P) >>> 0, 12 + 6 * i);
        w.writeUInt16LE(n, 16 + 6 * i);
      });
      return this.port(Op.readRuns, w);
    };
    let b: Buffer;
    try {
      if (!this.readerReset) {
        // (the number may have been another script's before: what the port kept under it is not this one's)
        this.readerReset = true;
        this.known.clear();
        ask([]);
      }
      b = ask(runs);
    } catch {
      return;   // read one by one, then
    }
    this.prefetches++;
    if (this.known.size > 16000) {   // (begun again here and there alike)
      this.known.clear();
      this.readerReset = false;
    }
    let at = 0;
    const lost: number[] = [];
    for (const no of sorted) {
      const status = b[at++];
      if (status === 2) {
        const k = this.known.get(no);
        if (k) {
          this.same++;
          this.pages.set(no, k.bytes);
        } else lost.push(no);   // the port says it sent it, and it is not here: asked for plainly below
        continue;
      }
      const bytes = status === 0 ? b.subarray(at, at + P) : null;
      this.pages.set(no, bytes);
      if (bytes) {
        at += P;
        this.known.set(no, { sum: 0, bytes });
      } else this.known.delete(no);
    }
    for (const no of lost) {
      const w = Buffer.alloc(8);
      w.writeUInt32LE((no * P) >>> 0, 0);
      w.writeUInt32LE(P, 4);
      let got: Buffer | null = null;
      try { got = this.port(Op.read, w); } catch { /* not the game's memory */ }
      this.pages.set(no, got);
      if (got) this.known.set(no, { sum: 0, bytes: got });
    }
  }
  /** Several pages in one asking (the port's read of many). */
  private prefetch(nos: number[]) {
    if (this.link.runs) return this.prefetchRuns(nos);
    const sums = this.link.sums;
    const each = sums ? 12 : 8;
    const w = Buffer.alloc(4 + each * nos.length);
    w.writeUInt32LE(nos.length, 0);
    nos.forEach((no, i) => {
      const k = sums ? this.known.get(no) : undefined;
      w.writeUInt32LE((no * this.PAGE) >>> 0, 4 + each * i);
      w.writeUInt32LE((this.PAGE | (k ? 0x80000000 : 0)) >>> 0, 8 + each * i);
      if (sums) w.writeUInt32LE(k ? k.sum : 0, 12 + each * i);
    });
    let b: Buffer;
    try {
      b = this.port(sums ? Op.readChanged : Op.readMany, w);
    } catch {
      return;   // read one by one, then
    }
    this.prefetches++;
    if (sums && this.known.size > 16000) this.known.clear();   // (4 MiB of pieces: begun again)
    let at = 0;
    for (const no of nos) {
      const status = b[at++];
      if (status === 2) {
        this.same++;
        this.pages.set(no, this.known.get(no)?.bytes ?? null);
        continue;
      }
      const ok = status === 0;
      const bytes = ok ? b.subarray(at, at + this.PAGE) : null;
      this.pages.set(no, bytes);
      if (ok) at += this.PAGE;
      if (sums) {
        if (bytes) this.known.set(no, { sum: sumOf(bytes), bytes });
        else this.known.delete(no);
      }
    }
  }
  private page(no: number): Buffer | null {
    this.fresh();
    this.used.add(no);
    let p = this.pages.get(no);
    if (p === undefined) {
      this.reads++;
      if (this.link.miss > 1) {
        // (the piece wanted and the ones after it that are not here: a script reads on from where it read)
        // (the stretch of `miss` pieces it lies in, less what is here: at a miss a script is at
        // something new, a unit or a list, and reads around it next; a kilobyte more costs a
        // tenth of what another round trip does)
        const nos = [no], from = no - (no % this.link.miss);
        for (let k = from; k < from + this.link.miss; k++) if (k !== no && !this.pages.has(k)) nos.push(k);
        this.prefetch(nos);
        p = this.pages.get(no);
      }
      if (p === undefined) {
        const w = Buffer.alloc(8);
        w.writeUInt32LE((no * this.PAGE) >>> 0, 0);
        w.writeUInt32LE(this.PAGE, 4);
        try {
          p = this.port(Op.read, w);
        } catch {
          p = null;   // not the game's memory
        }
        this.pages.set(no, p);
      }
    }
    return p ?? null;
  }

  bytes(va: number, n: number): Buffer {
    va >>>= 0;
    const out = Buffer.alloc(n);
    let done = 0;
    if (this.link.miss > 1 && n > this.PAGE) {   // a long read: its pieces that are not here, in one asking
      this.fresh();
      const want: number[] = [];
      for (let no = Math.floor(va / this.PAGE); no <= Math.floor((va + n - 1) / this.PAGE) && want.length < 1000; no++) if (!this.pages.has(no)) want.push(no);
      if (want.length > 1) this.prefetch(want);
    }
    while (done < n) {
      const at = va + done, no = Math.floor(at / this.PAGE), off = at % this.PAGE;
      const p = this.page(no);
      if (!p) throw new GameError(`read of ${at.toString(16)}: not the game's memory`);
      const k = Math.min(n - done, this.PAGE - off);
      p.copy(out, done, off, off + k);
      done += k;
    }
    return out;
  }
  /** Whether `va` can be read (a pointer the game left dangling reads as not). */
  ok(va: number): boolean {
    return va >>> 0 >= 0x10000 && this.page(Math.floor((va >>> 0) / this.PAGE)) !== null;
  }
  u8(va: number): number {
    va >>>= 0;
    const p = this.page(Math.floor(va / this.PAGE));
    if (!p) throw new GameError(`read of ${va.toString(16)}: not the game's memory`);
    return p[va % this.PAGE];
  }
  u16(va: number): number {
    const off = (va >>> 0) % this.PAGE;
    if (off <= this.PAGE - 2) {
      const p = this.page(Math.floor((va >>> 0) / this.PAGE));
      if (!p) throw new GameError(`read of ${(va >>> 0).toString(16)}: not the game's memory`);
      return p.readUInt16LE(off);
    }
    return this.bytes(va, 2).readUInt16LE(0);
  }
  u32(va: number): number {
    const off = (va >>> 0) % this.PAGE;
    if (off <= this.PAGE - 4) {
      const p = this.page(Math.floor((va >>> 0) / this.PAGE));
      if (!p) throw new GameError(`read of ${(va >>> 0).toString(16)}: not the game's memory`);
      return p.readUInt32LE(off);
    }
    return this.bytes(va, 4).readUInt32LE(0);
  }
  i32(va: number): number {
    return this.u32(va) | 0;
  }
  i16(va: number): number {
    return (this.u16(va) << 16) >> 16;
  }
  i8(va: number): number {
    return (this.u8(va) << 24) >> 24;
  }
  /** A NUL-ended string of bytes (the game's code page as Latin-1). */
  cstr(va: number, most = 256): string {
    if (!va) return "";
    let s = "";
    for (let i = 0; i < most; i++) {
      const c = this.u8(va + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  }
  /** A NUL-ended string of 16-bit characters. */
  wstr(va: number, most = 512): string {
    if (!va) return "";
    let s = "";
    for (let i = 0; i < most; i++) {
      const c = this.u16(va + 2 * i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  /** Forgets what was read around `va` (a buffer of the game's that a function just filled). */
  forget(va: number, n = 1) {
    for (let no = Math.floor((va >>> 0) / this.PAGE); no <= Math.floor(((va >>> 0) + n - 1) / this.PAGE); no++) this.pages.delete(no);
  }
  private changed() {
    Atomics.add(this.rpc.world, 0, 1);   // every script's pages are stale
  }
  /** The port's scratch: memory that is the lab's own, where a write changes nothing of the game's. */
  scratch = { at: 0, size: 0 };
  write(va: number, bytes: Buffer) {
    const w = Buffer.alloc(4 + bytes.length);
    w.writeUInt32LE(va >>> 0, 0);
    bytes.copy(w, 4);
    if (this.link.defer && this.maxAgeMs > 0) this.later(Op.write, w);
    else this.port(Op.write, w);
    va >>>= 0;
    if (va >= this.scratch.at && va + bytes.length <= this.scratch.at + this.scratch.size) this.forget(va, bytes.length);   // (an argument written for a call: every other page stays true)
    else this.changed();
  }
  w32(va: number, v: number) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0, 0);
    this.write(va, b);
  }
  /** The game's function at `va`: registers as given, `args` on the stack; eax and edx afterwards. */
  call(va: number, regs: Regs = {}, args: number[] = [], pure = false): { eax: number; edx: number } {
    this.calls++;
    const b = this.port(Op.call, encodeCall(va >>> 0, regs, args.map((a) => a >>> 0)));
    if (!pure) this.changed();   // (a function that only looks leaves what was read true)
    return { eax: b.readUInt32LE(0), edx: b.readUInt32LE(4) };
  }
  stdcall(va: number, ...args: number[]): number {
    return this.call(va, {}, args).eax;
  }
  /** __fastcall: the first two arguments in ecx and edx, the rest on the stack. */
  fastcall(va: number, ...args: number[]): number {
    return this.call(va, { ecx: args[0] ?? 0, edx: args[1] ?? 0 }, args.slice(2)).eax;
  }
  // In the port's free way: the game waits while a script does what belongs together (a target
  // written, then the game's click called). Nested: the outermost holds and lets go.
  private holds = 0;
  hold() {
    if (this.maxAgeMs <= 0 || this.holds++ > 0) return;
    const w = Buffer.alloc(4);
    w.writeUInt32LE(200, 0);
    if (this.link.defer) this.later(Op.hold, w);
    else this.port(Op.hold, w);
  }
  unhold() {
    if (this.maxAgeMs <= 0 || --this.holds > 0) return;
    this.holds = 0;
    // (Not left waiting: the game stands until it is let go.)
    this.port(Op.unhold, Buffer.alloc(0));
  }
  input(kind: number, a: number, b = 0) {
    const w = Buffer.alloc(12);
    w.writeUInt32LE(kind, 0);
    w.writeUInt32LE(a >>> 0, 4);
    w.writeUInt32LE(b >>> 0, 8);
    if (this.link.defer && this.maxAgeMs > 0) this.later(Op.input, w);
    else this.port(Op.input, w);
  }
}
