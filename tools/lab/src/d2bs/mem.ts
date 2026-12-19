// The game's memory and functions as a script's thread sees them: synchronous, through the broker.
// Reads come a page at a time and are kept until the world's epoch moves (the game ran, or
// somebody called or wrote): the game is held while scripts run, so what was read stays true.
import { CTRL_WORDS, DATA_AT, Kind } from "./rpc.ts";
import { Op, encodeCall, type Regs } from "../port.ts";

const PAGE = 4096;

export class GameError extends Error {}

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
  private budget = 160;
  private age = 0;
  private fresh() {
    const e = Atomics.load(this.rpc.world, 0);
    const old = this.maxAgeMs > 0 && performance.now() - this.readAt > Math.max(this.maxAgeMs, this.age);
    if (e !== this.epoch || old) {
      const since = performance.now();
      this.pages.clear();
      this.epoch = e;
      const again = [...new Set([...this.used, ...this.usedBefore])].slice(0, this.budget);
      this.usedBefore = this.used;
      this.used = new Set<number>();
      if (again.length > 1) {
        this.prefetch(again);
        const ms = Math.max(0.2, performance.now() - since);
        this.budget = Math.max(8, Math.min(160, Math.round((again.length / ms) * 40)));
        this.age = Math.min(400, 2 * ms);
      }
      this.readAt = performance.now();   // (from when it was read, not from when it was asked for)
    }
  }
  private port(op: number, words: Buffer): Buffer {
    const req = Buffer.alloc(1 + words.length);
    req[0] = op;
    words.copy(req, 1);
    const { status, bytes } = this.rpc.ask(Kind.port, req);
    if (status !== 0) throw new GameError(`bot port: op ${op} failed (${status})`);
    return Buffer.from(bytes);   // a copy: the next ask overwrites the view
  }
  /** Several pages in one asking (the port's read of many). */
  private prefetch(nos: number[]) {
    const w = Buffer.alloc(4 + 8 * nos.length);
    w.writeUInt32LE(nos.length, 0);
    nos.forEach((no, i) => {
      w.writeUInt32LE((no * PAGE) >>> 0, 4 + 8 * i);
      w.writeUInt32LE(PAGE, 8 + 8 * i);
    });
    let b: Buffer;
    try {
      b = this.port(Op.readMany, w);
    } catch {
      return;   // read one by one, then
    }
    this.prefetches++;
    let at = 0;
    for (const no of nos) {
      const ok = b[at++] === 0;
      this.pages.set(no, ok ? b.subarray(at, at + PAGE) : null);
      if (ok) at += PAGE;
    }
  }
  private page(no: number): Buffer | null {
    this.fresh();
    this.used.add(no);
    let p = this.pages.get(no);
    if (p === undefined) {
      const w = Buffer.alloc(8);
      w.writeUInt32LE((no * PAGE) >>> 0, 0);
      w.writeUInt32LE(PAGE, 4);
      this.reads++;
      try {
        p = this.port(Op.read, w);
      } catch {
        p = null;   // not the game's memory
      }
      this.pages.set(no, p);
    }
    return p;
  }

  bytes(va: number, n: number): Buffer {
    va >>>= 0;
    const out = Buffer.alloc(n);
    let done = 0;
    while (done < n) {
      const at = va + done, no = Math.floor(at / PAGE), off = at % PAGE;
      const p = this.page(no);
      if (!p) throw new GameError(`read of ${at.toString(16)}: not the game's memory`);
      const k = Math.min(n - done, PAGE - off);
      p.copy(out, done, off, off + k);
      done += k;
    }
    return out;
  }
  /** Whether `va` can be read (a pointer the game left dangling reads as not). */
  ok(va: number): boolean {
    return va >>> 0 >= 0x10000 && this.page(Math.floor((va >>> 0) / PAGE)) !== null;
  }
  u8(va: number): number {
    va >>>= 0;
    const p = this.page(Math.floor(va / PAGE));
    if (!p) throw new GameError(`read of ${va.toString(16)}: not the game's memory`);
    return p[va % PAGE];
  }
  u16(va: number): number {
    const off = (va >>> 0) % PAGE;
    if (off <= PAGE - 2) {
      const p = this.page(Math.floor((va >>> 0) / PAGE));
      if (!p) throw new GameError(`read of ${(va >>> 0).toString(16)}: not the game's memory`);
      return p.readUInt16LE(off);
    }
    return this.bytes(va, 2).readUInt16LE(0);
  }
  u32(va: number): number {
    const off = (va >>> 0) % PAGE;
    if (off <= PAGE - 4) {
      const p = this.page(Math.floor((va >>> 0) / PAGE));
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
    for (let no = Math.floor((va >>> 0) / PAGE); no <= Math.floor(((va >>> 0) + n - 1) / PAGE); no++) this.pages.delete(no);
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
    this.port(Op.write, w);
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
    this.port(Op.hold, w);
  }
  unhold() {
    if (this.maxAgeMs <= 0 || --this.holds > 0) return;
    this.holds = 0;
    this.port(Op.unhold, Buffer.alloc(0));
  }
  input(kind: number, a: number, b = 0) {
    const w = Buffer.alloc(12);
    w.writeUInt32LE(kind, 0);
    w.writeUInt32LE(a >>> 0, 4);
    w.writeUInt32LE(b >>> 0, 8);
    this.port(Op.input, w);
  }
}
