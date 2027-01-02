// The broker: the controller's main thread. It owns the bot port, starts a thread for each script
// kolbot loads, and lets one of them run at a time. The game is held while a script runs and moves
// on only when every script is in a delay, by the shortest of them: so scripts see the game as
// D2BS's do inside its loop, and a run is the same each time on the lane's virtual clock.
import { Worker } from "node:worker_threads";
import { Port, Op, type Info } from "../port.ts";
import { packetEvents, PACKET_EVENTS } from "./events.ts";
import { CTRL_WORDS, DATA_AT, DATA_SIZE, Kind, WORLD_WORDS, type ScriptEvent, type ScriptInit } from "./rpc.ts";

interface Script {
  id: number;
  file: string;
  worker: Worker;
  ctrl: Int32Array;
  data: Uint8Array;
  state: "sleeping" | "running" | "done";
  until: number;           // the game's clock at which its delay ends
  order: number;           // among those due at once: the longest waiting first
  events: ScriptEvent[];
  listens: Set<string>;
  gone: Promise<void>;
  exitCode: number | null;
  errorLine?: string;        // the first line of the error it ended on, when it said one (sent with its exit)
  endedOnPurpose?: boolean;  // the broker ended its thread (a stop, or the run's cleanup): its exit code is not a failure
  reader: number;          // its number among the readers of the game's memory (the port's op 17)
  plan?: { P: number; runs: [number, number][] } | null;   // what it will read on waking (runs of pieces), said at its sleep
}

export interface LabOptions {
  /** The address of the game's pointer to the player's unit: a run ends when the game is left. */
  playerAt?: number;
  /** The address of the game's pointer to a menu's first control: at a menu, the game is left. */
  controlsAt?: number;
  /** The port's free way (bot_port.h): the game is not held for a script's reads. */
  free?: boolean;
  /** The game is far away (a round trip of several ms: a console over Wi-Fi). */
  far?: boolean;
  /** false: each script reads for itself (the port keeps what each was sent); else what they read is shared here. */
  shareReads?: boolean;
  roots: string[];
  d2bsDir: string;
  profile: string;
  log?: (line: string) => void;
  /** After each of the game's steps, with the port free for the lab's own askings (a run's pictures). */
  afterStep?: (now: number) => Promise<void>;
  /** Called with the game's clock each time the game has run. False ends the run. */
  tick?: (now: number) => boolean | void;
}

export class Broker {
  info!: Info;
  now = 0;
  scripts: Script[] = [];
  /** Scripts that ended nonzero without being asked to: a run with any of them is a failure (run.ts exits nonzero on them). */
  failures: { file: string; code: number; error: string }[] = [];
  private nextId = 1;
  private order = 0;
  private world = new SharedArrayBuffer(WORLD_WORDS * 4);
  private worldWords = new Int32Array(this.world);
  private stopping = false;
  private packetsOk = true;
  private life = { life: -1, mana: -1 };
  private first: Script | null = null;
  private firstGoneAt = 0;
  private lookedAt = 0;
  private wasThere = false;
  private goneSince = 0;
  // What the scripts read over a far line is one reader's to the port, and kept here for all of
  // them: a piece that changed is brought down once, whichever script asks first, and the others
  // have it from here when the port says it has not changed since. (Each script a reader of its
  // own, the player's unit and the monsters near, which the main script, kolbot's tools thread and
  // the lab's record all watch, came down once for each of them.)
  private pieces = new Map<number, Buffer>();
  shared = { asked: 0, fromHere: 0, down: 0, parts: 0, withSleep: 0, noSleep: 0, late: 0, other: 0, missing: 0 };
  // A script's sleep and its look after it as one asking (the port's op 21, version 6): the script
  // says at its sleep what it will read when it wakes, the wait for the game's clock brings those
  // pieces with it, and the script's reading on waking is answered from here. Each waking was two
  // round trips, the wait and the reading.
  private woke: { at: number; P: number; status: Map<number, number> } | null = null;
  private async sharedRuns(words: Buffer): Promise<Buffer> {
    const P = words.readUInt32LE(0), runs = words.readUInt32LE(8);
    const ok = Buffer.from([0]);
    // (a port of version 5 sends of a changed piece only the quarters that changed)
    const byParts = this.info.version >= 5 && process.env.LAB_PARTS !== "off", Q = P >> 2;
    if (!runs) return ok;   // (a script's "forget what you kept of me": there is one reader here, and it is not forgotten for a script)
    if (this.pieces.size > 20000) {   // begun again, here and there
      this.pieces.clear();
      const reset = Buffer.alloc(12);
      reset.writeUInt32LE(P, 0);
      await this.port.raw(byParts ? Op.readParts : Op.readRuns, reset);
    }
    const asked = Buffer.from(words);
    asked.writeUInt32LE(0, 4);   // the one reader
    const vas: number[] = [];
    for (let i = 0; i < runs; i++) {
      const va = words.readUInt32LE(12 + 6 * i), n = words.readUInt16LE(16 + 6 * i);
      for (let k = 0; k < n; k++) vas.push((va + k * P) >>> 0);
    }
    // (LAB_VERIFY=1: with the game held, what comes of this is compared with the same pieces read
    // plainly; what differs is said. For finding a fault in what is kept here.)
    const verify = process.env.LAB_VERIFY === "1";
    if (verify) {
      const ms = Buffer.alloc(4);
      ms.writeUInt32LE(250, 0);
      await this.port.raw(Op.hold, ms);
    }
    // What the script's sleep brought with it (op 21, below) is what it asks for now: from here, no asking of the game.
    const w0 = this.woke;
    if (w0 && !verify && w0.P === P && performance.now() - w0.at < 30 && vas.every((va) => w0.status.has(va))) {
      const out0 = Buffer.alloc(1 + vas.length * (1 + P));
      let to0 = 1;
      for (const va of vas) {
        const st = w0.status.get(va)!;
        out0[to0++] = st;
        if (st === 0) {
          this.pieces.get(va)!.copy(out0, to0);
          to0 += P;
        }
      }
      this.shared.withSleep++;
      return out0.subarray(0, to0);
    }
    if (!verify) {   // why a looking did not come with its sleep (the lab's log counts them)
      if (!w0) this.shared.noSleep++;
      else if (performance.now() - w0.at >= 30) this.shared.late++;
      else {
        this.shared.other++;
        this.shared.missing += vas.filter((va) => !w0.status.has(va)).length;
      }
    }
    const b = await this.port.raw(byParts ? Op.readParts : Op.readRuns, asked);
    if (b[0] !== 0) return b;
    const out = this.takePieces(vas, b, 1, P, null);
    if (verify) {
      const w = Buffer.alloc(4 + 8 * vas.length);
      w.writeUInt32LE(vas.length, 0);
      vas.forEach((va, i) => { w.writeUInt32LE(va, 4 + 8 * i); w.writeUInt32LE(P, 8 + 8 * i); });
      const plain = await this.port.raw(Op.readMany, w);
      await this.port.raw(Op.unhold, Buffer.alloc(0));
      let pa = 1, oa = 1, bad = 0;
      for (const va of vas) {
        const ps = plain[pa++], os = out[oa++];
        const pb = ps === 0 ? plain.subarray(pa, pa + P) : null, ob = os === 0 ? out.subarray(oa, oa + P) : null;
        if (ps === 0) pa += P;
        if (os === 0) oa += P;
        this.verified.pieces++;
        if (pb && ob && !pb.equals(ob)) {
          bad++;
          if (this.verified.said < 12) {
            this.verified.said++;
            let first = 0;
            while (first < P && pb[first] === ob[first]) first++;
            this.log(`[lab] VERIFY: the piece at ${va.toString(16)} differs from the game's at byte ${first} (kept ${ob[first]}, the game's ${pb[first]})`);
          }
        }
      }
      this.verified.bad += bad;
    }
    return out;
  }
  /** The port's answer for these pieces (op 17's, 20's) put into what is kept here; what a script is answered with for them. */
  private takePieces(vas: number[], b: Buffer, from: number, P: number, statusOf: Map<number, number> | null): Buffer {
    const Q = P >> 2;
    const out = Buffer.alloc(1 + vas.length * (1 + P));
    let at = from, to = 1;
    for (const va of vas) {
      const status = b[at++];
      this.shared.asked++;
      if (status === 0) {
        const bytes = Buffer.from(b.subarray(at, at + P));
        at += P;
        this.pieces.set(va, bytes);
        this.shared.down++;
        out[to++] = 0;
        bytes.copy(out, to);
        to += P;
        statusOf?.set(va, 0);
      } else if (status === 3) {
        // some of its quarters: put into what is kept here (not kept: they are read past, and the script asks plainly)
        const mask = b[at++], kept = this.pieces.get(va);
        this.shared.parts++;
        for (let q = 0; q < 4; q++) {
          if (!(mask & (1 << q))) continue;
          if (kept) b.copy(kept, q * Q, at, at + Q);
          at += Q;
        }
        if (kept) {
          out[to++] = 0;
          kept.copy(out, to);
          to += P;
          statusOf?.set(va, 0);
        } else out[to++] = 2;
      } else if (status === 2 && this.pieces.has(va)) {
        this.shared.fromHere++;
        out[to++] = 0;
        this.pieces.get(va)!.copy(out, to);
        to += P;
        statusOf?.set(va, 0);
      } else {
        // not readable; or said to be the same and not kept here (begun again meanwhile): the script asks for it plainly
        if (status !== 2) {
          this.pieces.delete(va);
          statusOf?.set(va, 1);
        }
        out[to++] = status === 2 ? 2 : 1;
      }
    }
    return out.subarray(0, to);
  }
  verified = { pieces: 0, bad: 0, said: 0 };
  /** Each script's turns: how many, their time in all, what they asked of the game, the longest. */
  share = new Map<string, { turns: number; ms: number; asks: number; longest: number }>();
  stats = { asks: 0, portAsks: 0, waits: 0, scriptMs: 0, reads: 0, calls: 0, writes: 0, batches: 0, messages: 0 };
  /** How often each of the game's functions was called (by address), for finding what costs. */
  callsBy = new Map<number, number>();

  port: Port;
  private opt: LabOptions;
  constructor(port: Port, opt: LabOptions) {
    this.port = port;
    this.opt = opt;
  }

  private log(line: string) {
    (this.opt.log ?? console.log)(line);
  }

  async init() {
    this.info = await this.port.info();
    this.now = this.info.now;
  }

  /** Starts a script as a thread of its own; it runs when its turn comes. */
  start(file: string, args: unknown[] = []): Script {
    const sab = new SharedArrayBuffer(DATA_AT + DATA_SIZE);
    const id = this.nextId++;
    // A reader's number of its own among the scripts that live (the port keeps what each was sent
    // under it): the lowest not taken. More than sixteen at once share the last, and ask with sums.
    const taken = new Set(this.scripts.filter((x) => x.state !== "done").map((x) => x.reader));
    let reader = 0;
    while (reader < 15 && taken.has(reader)) reader++;
    const init: ScriptInit = {
      id, file, sab, world: this.world, roots: this.opt.roots, d2bsDir: this.opt.d2bsDir, free: this.opt.free === true, far: this.opt.far === true, batches: this.info.version >= 2 && process.env.LAB_DEFER !== "off", sums: this.info.version >= 3 && process.env.LAB_SUMS !== "off", runs: this.info.version >= 4 && process.env.LAB_RUNS !== "off", reader, profile: this.opt.profile, args,
      info: { scratch: this.info.scratch, scratchSize: this.info.scratchSize, exeBase: this.info.exeBase, now: this.now },
    };
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: init, stdout: false, stderr: false });
    const s: Script = {
      id, file, worker, ctrl: new Int32Array(sab, 0, CTRL_WORDS), data: new Uint8Array(sab, DATA_AT),
      state: "sleeping", until: this.now, order: this.order++, events: [], listens: new Set<string>(), exitCode: null, reader,
      gone: new Promise<void>((resolve) => {
        worker.once("exit", (code) => {
          s.exitCode = code;
          s.state = "done";
          // Ended nonzero without being asked to (a stop or the run's cleanup marks its threads first): a failure kept for the run.
          if (code !== 0 && !s.endedOnPurpose) this.failures.push({ file: s.file, code, error: s.errorLine ?? "" });
          resolve();
        });
        worker.once("error", (e) => {
          const text = e instanceof Error ? e.stack : String(e);
          if (!s.errorLine) s.errorLine = String(text).split("\n")[0];
          this.log(`[lab] script ${file}: ${text}`);
        });
      }),
    };
    this.scripts.push(s);
    if (!this.first || this.first.state === "done") {
      if (!this.scripts.some((x) => x !== s && x.state !== "done")) {
        this.first = s;
        this.firstGoneAt = 0;
      }
    }
    return s;
  }

  stop() {
    this.stopping = true;
  }

  private answer(s: Script, status: number, bytes: Uint8Array | null) {
    const n = bytes ? bytes.length : 0;
    if (n) s.data.set(bytes!, 0);
    s.ctrl[2] = n;
    s.ctrl[3] = status;
    Atomics.store(s.ctrl, 0, 2);
    Atomics.notify(s.ctrl, 0);
  }
  private answerJson(s: Script, value: unknown, status = 0) {
    this.answer(s, status, value === undefined ? null : Buffer.from(JSON.stringify(value)));
  }

  /** The script's next asking, or false when its thread ended first. */
  private async asked(s: Script): Promise<boolean> {
    for (;;) {
      if (Atomics.load(s.ctrl, 0) === 1) return true;
      if (s.state === "done") return false;
      const w = Atomics.waitAsync(s.ctrl, 0, 0, 1000) as { async: boolean; value: Promise<string> | string };
      if (w.async) await Promise.race([w.value, s.gone]);
      else if (Atomics.load(s.ctrl, 0) === 2) await new Promise((r) => setImmediate(r));   // it has not taken its answer yet
    }
  }

  /** Lets `s` run until its next delay (or its end), answering what it asks meanwhile. */
  private async serve(s: Script) {
    s.state = "running";
    const events = s.events.splice(0);
    this.answerJson(s, { now: this.now, events });   // its delay's answer: it runs
    const since = performance.now();
    for (;;) {
      if (!(await this.asked(s))) break;
      this.stats.asks++;
      const kind = s.ctrl[1], body = s.data.subarray(0, s.ctrl[2]);
      if (kind === Kind.port) {
        this.stats.portAsks++;
        const op = body[0];
        if (op === Op.readMany || op === Op.readChanged || op === Op.readRuns) this.stats.batches++;
        if (op === Op.batch) {
          // (what a far game is asked in one message: each part counted as what it is)
          this.stats.messages++;
          const b = Buffer.from(body);
          for (let i = 0, n = b.readUInt32LE(1), at = 5; i < n && at + 5 <= b.length; i++) {
            const len = b.readUInt32LE(at), part = b[at + 4];
            if (part === Op.write) this.stats.writes++;
            else if (part === Op.call && len >= 5) {
              this.stats.calls++;
              const va = b.readUInt32LE(at + 5);
              this.callsBy.set(va, (this.callsBy.get(va) ?? 0) + 1);
            }
            at += 4 + len;
          }
        }
        if (op === Op.wait || op === Op.release) {
          this.answer(s, 2, null);
          continue;
        }
        if (op === Op.read) this.stats.reads++;
        else if (op === Op.write) this.stats.writes++;
        else if (op === Op.call) {
          this.stats.calls++;
          const va = Buffer.from(body.subarray(1, 5)).readUInt32LE(0);
          this.callsBy.set(va, (this.callsBy.get(va) ?? 0) + 1);
        }
        if (op === Op.call || op === Op.write || op === Op.batch || op === Op.input) this.woke = null;   // (the game was acted on: what the sleep brought is of before that)
        if (op === Op.readRuns && this.opt.shareReads !== false) {
          const b = await this.sharedRuns(Buffer.from(body.subarray(1)));
          this.answer(s, b[0], b.subarray(1));
          continue;
        }
        const b = await this.port.raw(op, Buffer.from(body.subarray(1)));
        this.answer(s, b[0], b.subarray(1));
        continue;
      }
      const req = body.length ? JSON.parse(Buffer.from(body).toString()) : undefined;
      if (kind === Kind.delay) {
        let ms = Math.max(0, Number(req?.ms) || 0);
        s.plan = Array.isArray(req?.runs) && req.runs.length <= 1024 ? { P: Number(req.P) || 256, runs: req.runs as [number, number][] } : null;
        s.until = this.now + ms;
        s.order = this.order++;
        s.state = "sleeping";
        break;   // answered when its turn comes again
      }
      if (kind === Kind.exit) {
        if (req && typeof req.error === "string" && !s.errorLine) s.errorLine = req.error;   // the first line of the error it ended on
        this.answerJson(s, undefined);
        await s.gone;
        break;
      }
      if (kind === Kind.log) {
        this.log(String(req.line));
        this.answerJson(s, undefined);
      } else if (kind === Kind.load) {
        const t = this.start(String(req.file), req.args ?? []);
        this.answerJson(s, { id: t.id });
      } else if (kind === Kind.listen) {
        s.listens.add(String(req.name));
        this.answerJson(s, undefined);
      } else if (kind === Kind.scripts) {
        this.answerJson(s, this.scripts.filter((x) => x.state !== "done").map((x) => ({ id: x.id, file: x.file, running: true })));
      } else if (kind === Kind.post) {
        // An event for other scripts (to: an id, a file's name, or all but the sender).
        let n = 0;
        for (const t of this.scripts) {
          if (t.state === "done") continue;
          const hit = req.to === "all" ? t !== s || req.self : typeof req.to === "number" ? t.id === req.to : t.file.toLowerCase() === String(req.to).toLowerCase();
          if (hit) {
            t.events.push(req.event as ScriptEvent);
            n++;
          }
        }
        this.answerJson(s, { n });
      } else if (kind === Kind.stop) {
        for (const t of this.scripts) {
          if (t.state !== "done" && t !== s && (req.id === "all" || t.id === req.id)) {
            t.endedOnPurpose = true;   // ended on purpose: its exit code is not a failure
            await t.worker.terminate();
            t.state = "done";
          }
        }
        this.answerJson(s, undefined);
      } else {
        this.answerJson(s, `no such asking: ${kind}`, 1);
      }
    }
    this.stats.scriptMs += performance.now() - since;
  }

  /** Runs the scripts until none is left (or stop()). */
  async run() {
    while (!this.stopping) {
      const alive = this.scripts.filter((s) => s.state !== "done");
      this.scripts = alive;
      // (The lab's own threads, threads/Lab*.js, watch for as long as there is something to watch.)
      if (!alive.some((s) => !/(^|\/)Lab[A-Za-z]*\.js$/.test(s.file))) break;
      // A run is its first script's (kolbot's default.dbj): five seconds of the game's clock after it
      // has ended, what is left (kolbot's heartbeat goes on for ever) is ended with it.
      if (this.first && this.first.state === "done") {
        this.firstGoneAt ||= this.now;
        if (this.now - this.firstGoneAt >= 5000) {
          this.log(`[lab] ${this.first.file} has ended: the run ends`);
          break;
        }
      }
      // Every script is in a delay here (a new one before its first line).
      let next: Script | null = null;
      const helper = (s: Script) => /^threads\//i.test(s.file);
      for (const s of alive) {
        if (!(await this.asked(s))) continue;
        if (s.until > this.now) continue;
        if (!this.opt.far) {
          if (!next || s.order < next.order) next = s;
          continue;
        }
        // Far away (see below): the main script before kolbot's threads beside it, unless one of
        // those has waited its turn long enough: a quarter of a second for kolbot's own (the one
        // that drinks the potions: put behind the main script without end, it came too late and
        // the character died), a second and a half for the lab's record.
        const rank = (x: Script) => {
          if (!helper(x)) return 1;
          const patience = /(^|\/)Lab[A-Za-z]*\.js$/.test(x.file) ? 1500 : 250;
          return this.now - x.until >= patience ? 0 : 2;
        };
        if (!next || rank(s) < rank(next) || (rank(s) === rank(next) && s.order < next.order)) next = s;
      }
      if (next) {
        const t0 = performance.now(), asks0 = this.stats.portAsks;
        await this.serve(next);
        {
          // Whose turns the time went to (the lab's log says it every half minute).
          const sh = this.share.get(next.file) ?? { turns: 0, ms: 0, asks: 0, longest: 0 };
          const dt = performance.now() - t0;
          sh.turns++;
          sh.ms += dt;
          sh.asks += this.stats.portAsks - asks0;
          sh.longest = Math.max(sh.longest, dt);
          this.share.set(next.file, sh);
        }
        if (this.opt.far && this.opt.free) {
          // A far game runs on while a script has its turn, and a turn there is long (every look a
          // round trip): the clock is moved on by what the turn took, so that the others' sleeps
          // are counted from now and not from before it. And kolbot's threads beside the main
          // script (life and potions, the lab's own record) sleep at least as long as their turn
          // took: each may have half the time and no more. (Held to a quarter, the one that drinks
          // the potions came too late and the character died.) Left to their own sleeps of
          // 20 ms they had every other turn, and the main script, sleeping 10 ms to see whether
          // its click made the character walk, woke 1.2 to 2.4 s later: "move retry", every time.
          const took = performance.now() - t0;
          this.now += took;
          if (helper(next) && next.state === "sleeping") next.until = Math.max(next.until, this.now + took);
        }
        continue;
      }
      const sleepers = this.scripts.filter((s) => s.state !== "done");
      if (!sleepers.length) break;
      const until = Math.min(...sleepers.map((s) => s.until));
      this.stats.waits++;
      this.woke = null;
      const first = sleepers.filter((x) => x.until === until).sort((a, b) => Number(/^threads\//i.test(a.file)) - Number(/^threads\//i.test(b.file)) || a.order - b.order)[0];
      const plan = this.opt.far && this.opt.free && this.opt.shareReads !== false && this.info.version >= 6 && process.env.LAB_SLEEPREAD !== "off" && process.env.LAB_VERIFY !== "1" ? first?.plan : null;
      if (plan && plan.runs.length) {
        const P = plan.P, vas: number[] = [];
        const w = Buffer.alloc(16 + 6 * plan.runs.length);
        w.writeUInt32LE(Math.max(1, Math.round(until - this.now)), 0);
        w.writeUInt32LE(P, 4);
        w.writeUInt32LE(0, 8);
        w.writeUInt32LE(plan.runs.length, 12);
        plan.runs.forEach(([no, n], i) => {
          w.writeUInt32LE((no * P) >>> 0, 16 + 6 * i);
          w.writeUInt16LE(n, 20 + 6 * i);
          for (let k = 0; k < n; k++) vas.push(((no + k) * P) >>> 0);
        });
        const b = await this.port.raw(Op.waitRead, w);
        if (b[0] === 0 && vas.length <= 1024) {
          this.now = Math.max(this.now, Number(b.readBigUInt64LE(1)));
          const status = new Map<number, number>();
          this.takePieces(vas, b, 9, P, status);
          this.woke = { at: performance.now(), P, status };
        } else this.now = Math.max(this.now, await this.port.wait(Math.max(1, until - this.now)));
      } else
      this.now = Math.max(this.now, await this.port.wait(Math.max(1, until - this.now)));   // (never back: a far game's clock is reckoned on between waits)
      Atomics.add(this.worldWords, 0, 1);
      // The game's events for the scripts that listen for them (D2BS raises them from the packets the
      // client receives): asked of the port only while somebody listens.
      if (this.packetsOk && this.scripts.some((x) => x.state !== "done" && PACKET_EVENTS.some((n) => x.listens.has(n)))) {
        let packets: Buffer[] = [];
        try {
          packets = await this.port.packets();
        } catch {
          this.packetsOk = false;   // a game without the packets' site: no events, said once
          this.log("[lab] the game does not say what packets it receives: scripts get no gamepacket, chatmsg, gameevent or itemaction");
        }
        for (const pk of packets) {
          for (const ev of packetEvents(pk, this.life)) {
            for (const t of this.scripts) if (t.state !== "done" && t.listens.has(ev.name)) t.events.push(ev);
          }
        }
      }
      // A game that was left (kolbot quits one when it cannot go on) is a run's end, whatever its
      // scripts still wait for: the player's unit gone for three seconds of the game's clock.
      if (this.opt.playerAt && this.now - this.lookedAt >= 1000) {
        this.lookedAt = this.now;
        const there = (await this.port.read(this.opt.playerAt, 4)).readUInt32LE(0) !== 0
          && !(this.opt.controlsAt && (await this.port.read(this.opt.controlsAt, 4)).readUInt32LE(0) !== 0);
        if (there) this.wasThere = true, this.goneSince = 0;
        else if (this.wasThere) {
          this.goneSince ||= this.now;
          if (this.now - this.goneSince >= 3000) {
            this.log("[lab] the game was left: the run ends");
            this.wasThere = false;
            this.goneSince = 0;
            break;
          }
        }
      }
      if (this.opt.afterStep) await this.opt.afterStep(this.now);
      if (this.opt.tick?.(this.now) === false) break;
    }
    for (const s of this.scripts) if (s.state !== "done") { s.endedOnPurpose = true; await s.worker.terminate(); }   // ended on purpose: not a failure
    this.scripts = [];
    this.first = null;
    this.firstGoneAt = 0;
    this.stopping = false;
  }
}
