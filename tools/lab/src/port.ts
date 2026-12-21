// The game's bot port (src/game/bot_port.h), from the controller's side: reads and writes of the
// game's memory, calls of its functions, and waits on its clock, over TCP.
import net from "node:net";

export const Op = { info: 1, read: 2, write: 3, call: 4, wait: 5, release: 6, batch: 7, input: 8, readMany: 9, mode: 10, hold: 11, unhold: 12, packets: 13, frame: 14, log: 15, readChanged: 16, readRuns: 17, pictureHold: 18, picturePart: 19, readParts: 20, waitRead: 21 } as const;

// A slow line, made up (LAB_LAG_MS, and LAB_LAG_KBS for its kilobytes a second): each answer comes
// that much later, so that a console over Wi-Fi (a round trip of 10 ms, about 1200 kB/s) can be
// had with the emulator on this machine. Nothing unless asked for.
const LAG_MS = Number(process.env.LAB_LAG_MS ?? 0) || 0, LAG_KBS = Number(process.env.LAB_LAG_KBS ?? 0) || 0;
const lagged = (b: Buffer): Buffer | Promise<Buffer> => {
  if (!LAG_MS && !LAG_KBS) return b;
  const ms = LAG_MS + (LAG_KBS ? b.length / LAG_KBS : 0);
  return new Promise<Buffer>((done) => setTimeout(() => done(b), ms));
};

export interface Info {
  version: number;
  now: number;      // the game's clock, ms
  scratch: number;  // guest address of memory that is the controller's to use
  scratchSize: number;
  exeBase: number;
}

export interface Regs {
  eax?: number; ecx?: number; edx?: number; ebx?: number; esi?: number; edi?: number;
}

export class PortError extends Error {}

function u32(...v: number[]): Buffer {
  const b = Buffer.alloc(4 * v.length);
  v.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i));
  return b;
}

export function encodeCall(va: number, regs: Regs, args: number[]): Buffer {
  const order = [regs.eax, regs.ecx, regs.edx, regs.ebx, regs.esi, regs.edi];
  let mask = 0;
  const words: number[] = [];
  order.forEach((r, i) => {
    if (r !== undefined) {
      mask |= 1 << i;
      words.push(r);
    }
  });
  return u32(va, mask, ...words, args.length, ...args);
}

export class Port {
  private sock!: net.Socket;
  private pending: Buffer[] = [];
  private have = 0;
  private waiters: { resolve: (b: Buffer) => void; reject: (e: Error) => void }[] = [];
  private closed: Error | null = null;
  requests = 0;
  /** What has crossed the line, in bytes, in all and by the request's kind (the answers' bytes under the kind asked). */
  up = 0;
  down = 0;
  downBy = new Map<number, number>();
  private asked: number[] = [];

  static async connect(host: string, port: number, tries = 1, everyMs = 500): Promise<Port> {
    let last: Error = new Error("no try");
    for (let i = 0; i < tries; i++) {
      try {
        const p = new Port();
        await p.open(host, port);
        // (A published port of a container answers before the game listens, and then closes: the
        // game is there once it has answered.)
        await p.info();
        return p;
      } catch (e) {
        last = e as Error;
        await new Promise((r) => setTimeout(r, everyMs));
      }
    }
    throw last;
  }

  private open(host: string, port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.sock = net.connect({ host, port, noDelay: true });
      this.sock.once("connect", () => resolve());
      this.sock.once("error", (e) => {
        this.fail(e);
        reject(e);
      });
      this.sock.on("close", () => this.fail(new PortError("the game closed the bot port")));
      this.sock.on("data", (d: Buffer) => {
        this.down += d.length;
        if (this.asked.length) this.downBy.set(this.asked[0], (this.downBy.get(this.asked[0]) ?? 0) + d.length);
        this.pending.push(d);
        this.have += d.length;
        this.drain();
      });
    });
  }

  private fail(e: Error) {
    if (this.closed) return;
    this.closed = e;
    for (const w of this.waiters.splice(0)) w.reject(e);
  }

  private drain() {
    for (;;) {
      if (this.have < 4) return;
      const all = this.pending.length === 1 ? this.pending[0] : Buffer.concat(this.pending);
      this.pending = [all];
      const len = all.readUInt32LE(0);
      if (all.length < 4 + len) return;
      const body = all.subarray(4, 4 + len);
      this.pending = [all.subarray(4 + len)];
      this.have = all.length - 4 - len;
      this.asked.shift();
      this.waiters.shift()?.resolve(body);
    }
  }

  /** One request; the answer's words after its status. Requests are answered in order. */
  request(op: number, words: Buffer = Buffer.alloc(0)): Promise<Buffer> {
    if (this.closed) return Promise.reject(this.closed);
    this.requests++;
    const head = Buffer.alloc(5);
    head.writeUInt32LE(1 + words.length, 0);
    head[4] = op;
    this.up += 5 + words.length;
    this.asked.push(op);
    this.sock.write(words.length ? Buffer.concat([head, words]) : head);
    return new Promise<Buffer>((resolve, reject) => this.waiters.push({ resolve, reject })).then(lagged).then((b) => {
      if (b[0] !== 0) throw new PortError(`bot port: op ${op} refused (status ${b[0]})`);
      return b.subarray(1);
    });
  }

  /** One request as a script's thread sends it: the answer with its status, nothing thrown for a refusal. */
  raw(op: number, words: Uint8Array): Promise<Buffer> {
    if (this.closed) return Promise.reject(this.closed);
    this.requests++;
    const head = Buffer.alloc(5);
    head.writeUInt32LE(1 + words.length, 0);
    head[4] = op;
    this.up += 5 + words.length;
    this.asked.push(op);
    this.sock.write(words.length ? Buffer.concat([head, words]) : head);
    return new Promise<Buffer>((resolve, reject) => this.waiters.push({ resolve, reject })).then(lagged);
  }

  async info(): Promise<Info> {
    const b = await this.request(Op.info);
    return {
      version: b.readUInt32LE(0),
      now: Number(b.readBigUInt64LE(4)),
      scratch: b.readUInt32LE(12),
      scratchSize: b.readUInt32LE(16),
      exeBase: b.readUInt32LE(20),
    };
  }
  read(va: number, n: number): Promise<Buffer> {
    return this.request(Op.read, u32(va, n));
  }
  async write(va: number, bytes: Buffer): Promise<void> {
    await this.request(Op.write, Buffer.concat([u32(va), bytes]));
  }
  async call(va: number, regs: Regs = {}, args: number[] = []): Promise<{ eax: number; edx: number }> {
    const b = await this.request(Op.call, encodeCall(va, regs, args));
    return { eax: b.readUInt32LE(0), edx: b.readUInt32LE(4) };
  }
  /** Lets the game run for `ms` of its own clock; the clock afterwards. */
  async wait(ms: number): Promise<number> {
    const b = await this.request(Op.wait, u32(ms));
    return Number(b.readBigUInt64LE(0));
  }
  /** Free (true): the port's own thread answers reads beside the running game. Held: the game waits. */
  async mode(free: boolean): Promise<void> {
    await this.request(Op.mode, u32(free ? 1 : 0));
  }
  /** The packets the game's client has received since the last asking (the game keeps the last few hundred). */
  async packets(): Promise<Buffer[]> {
    const b = await this.request(Op.packets);
    const out: Buffer[] = [];
    let at = 4;
    for (let n = b.readUInt32LE(0); n > 0 && at + 2 <= b.length; n--) {
      const len = b.readUInt16LE(at);
      out.push(b.subarray(at + 2, at + 2 + len));
      at += 2 + len;
    }
    return out;
  }
  /** The picture the game last showed (null: none yet): its size, palette and 8-bit rows. */
  async frame(half = false): Promise<{ width: number; height: number; rgb: Buffer; pixels: Buffer } | null> {
    // (half: every second pixel of every second row, a quarter of the bytes; a port from before
    // its version 3 sends the whole picture all the same)
    const b = await this.request(Op.frame, half ? u32(2) : undefined);
    const width = b.readUInt32LE(0), height = b.readUInt32LE(4);
    if (!width || !height) return null;
    return { width, height, rgb: Buffer.from(b.subarray(8, 8 + 768)), pixels: Buffer.from(b.subarray(8 + 768, 8 + 768 + width * height)) };
  }
  /**
   * The game's log (a console's is on its card): its beginning (false), or the lines written since
   * the last asking (true). A build from before the port had this refuses it.
   */
  async gameLog(since: boolean): Promise<Buffer> {
    return Buffer.from(await this.request(Op.log, u32(since ? 1 : 0)));
  }
  /** A picture taken and held by the game, to be fetched in parts (the port's version 4): its size and palette. */
  async pictureHold(scale: 1 | 2 | 4): Promise<{ width: number; height: number; rgb: Buffer }> {
    const b = await this.request(Op.pictureHold, u32(scale));
    return { width: b.readUInt32LE(0), height: b.readUInt32LE(4), rgb: Buffer.from(b.subarray(8, 8 + 768)) };
  }
  /** `n` bytes of the picture held, from `from` (none: it is let go). */
  async picturePart(from: number, n: number): Promise<Buffer> {
    return Buffer.from(await this.request(Op.picturePart, u32(from, n)));
  }
  async release(): Promise<void> {
    await this.request(Op.release);
  }
  async input(kind: number, a: number, b = 0): Promise<void> {
    await this.request(Op.input, u32(kind, a, b));
  }
  close() {
    this.sock.destroy();
  }
}
