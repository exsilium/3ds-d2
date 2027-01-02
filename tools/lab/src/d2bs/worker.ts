// A script's thread: a JavaScript world of its own with D2BS's interface in it, as kolbot expects
// (third_party/d2bs is what the interface does; api/*.ts builds it here out of the game's memory
// and functions). The interface is written inside the script's world, so that what it hands the
// script (arrays, objects, errors) is that world's own and has kolbot's additions to them.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { stripTypeScriptTypes } from "node:module";
import { workerData } from "node:worker_threads";
import { Kind, type ScriptInit } from "./rpc.ts";
import { FAR, Mem, Rpc } from "./mem.ts";
import { Vfs } from "./vfs.ts";
import { loadHeaders } from "./headers.ts";

const init = workerData as ScriptInit;
const rpc = new Rpc(init.sab, init.world);
const mem = new Mem(rpc);
mem.scratch = { at: init.info.scratch, size: init.info.scratchSize };
mem.maxAgeMs = init.free ? 25 : 0;
if (init.far) mem.setLink({ ...FAR, defer: init.batches, sums: init.sums, runs: init.runs && init.reader < 15, reader: init.reader, miss: Number(process.env.LAB_MISS) || FAR.miss });
const vfs = new Vfs(init.roots);
const started = Date.now();

function readText(file: string): string {
  const b = fs.readFileSync(file);
  const s = b.toString("utf8");
  return s.includes("�") ? b.toString("latin1") : s.replace(/^﻿/, "");
}

const sandbox: Record<string, unknown> = {};
const ctx = vm.createContext(sandbox, { name: init.file });

function runFile(rel: string): boolean {
  const file = vfs.resolve(rel);
  if (!file || !fs.statSync(file).isFile()) return false;
  new vm.Script(readText(file), { filename: Vfs.win(rel) }).runInContext(ctx);
  return true;
}

// What the interface's own code (api/*.ts) is given: primitives and JSON text only, so nothing of
// this thread's world leaks into the script's.
const bridge = {
  id: init.id,
  file: init.file,
  profile: init.profile,
  free: init.free,
  args: JSON.stringify(init.args ?? []),
  scratch: init.info.scratch,
  scratchSize: init.info.scratchSize,
  exeBase: init.info.exeBase,
  u8: (va: number) => mem.u8(va),
  u16: (va: number) => mem.u16(va),
  u32: (va: number) => mem.u32(va),
  i8: (va: number) => mem.i8(va),
  i16: (va: number) => mem.i16(va),
  i32: (va: number) => mem.i32(va),
  ok: (va: number) => mem.ok(va),
  forget: (va: number, n?: number) => mem.forget(va, n ?? 1),
  hold: () => mem.hold(),
  /** The game is far away (a console over Wi-Fi): what costs a round trip is done less. */
  far: init.far === true,
  /** What all the scripts' threads have in common, as D2BS's settings are its process's: word `i` of the world (1: the longest a game may last, ms). */
  shared: (i: number, set?: number): number => {
    const w = new Int32Array(init.world);
    if (i < 1 || i >= w.length) return 0;
    if (set !== undefined) Atomics.store(w, i, set | 0);
    return Atomics.load(w, i);
  },
  /** What is read next is read anew (a look that has to be of this moment). */
  fresh: () => mem.slept(),
  unhold: () => mem.unhold(),
  cstr: (va: number, most?: number) => mem.cstr(va, most),
  wstr: (va: number, most?: number) => mem.wstr(va, most),
  hex: (va: number, n: number) => mem.bytes(va, n).toString("hex"),
  writeHex: (va: number, hex: string) => mem.write(va, Buffer.from(hex, "hex")),
  w32: (va: number, v: number) => mem.w32(va, v),
  w16: (va: number, v: number) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v & 0xffff, 0);
    mem.write(va, b);
  },
  w8: (va: number, v: number) => mem.write(va, Buffer.from([v & 0xff])),
  writeCstr: (va: number, s: string) => mem.write(va, Buffer.concat([Buffer.from(s, "latin1"), Buffer.from([0])])),
  writeWstr: (va: number, s: string) => mem.write(va, Buffer.concat([Buffer.from(s, "utf16le"), Buffer.from([0, 0])])),
  // call(va, "eax=..,ecx=.." as six numbers or null, args): eax; edx in lastEdx
  lastEdx: 0,
  call(va: number, eax: number | null, ecx: number | null, edx: number | null, ebx: number | null, esi: number | null, edi: number | null, argsJson: string, pure?: boolean): number {
    const regs: Record<string, number> = {};
    if (eax !== null) regs.eax = eax;
    if (ecx !== null) regs.ecx = ecx;
    if (edx !== null) regs.edx = edx;
    if (ebx !== null) regs.ebx = ebx;
    if (esi !== null) regs.esi = esi;
    if (edi !== null) regs.edi = edi;
    const r = mem.call(va, regs, JSON.parse(argsJson), pure === true);
    bridge.lastEdx = r.edx;
    return r.eax;
  },
  input: (kind: number, a: number, b?: number) => mem.input(kind, a, b ?? 0),
  /** Sleeps `ms` of the game's clock; the answer's JSON: { now, events }. */
  delay: (ms: number): string => {
    mem.flush();   // what waited for the next asking goes before the sleep
    const plan = mem.plan();
    const { bytes } = rpc.ask(Kind.delay, Buffer.from(JSON.stringify(plan ? { ms, P: plan.P, runs: plan.runs } : { ms })));
    const answer = Buffer.from(bytes).toString();
    mem.slept();
    return answer;
  },
  log: (line: string) => void rpc.askJson(Kind.log, { line }),
  load: (file: string, argsJson: string): number => rpc.askJson(Kind.load, { file, args: JSON.parse(argsJson) }).id,
  scripts: (): string => JSON.stringify(rpc.askJson(Kind.scripts, {})),
  post: (toJson: string, eventJson: string, self: boolean): number => rpc.askJson(Kind.post, { to: JSON.parse(toJson), event: JSON.parse(eventJson), self }).n,
  /** The script listens for an event of the game's from here on (the broker sends only what is listened for). */
  listen: (name: string) => void rpc.askJson(Kind.listen, { name }),
  stop: (id: number | "all") => void rpc.askJson(Kind.stop, { id }),
  exit: (): never => {
    rpc.ask(Kind.exit, null);
    process.exit(0);
  },
  hostMs: () => Date.now() - started,
  runFile,
  exists: (rel: string) => vfs.exists(rel),
  isFile: (rel: string) => {
    const f = vfs.resolve(rel);
    return !!f && fs.statSync(f).isFile();
  },
  list: (rel: string, want: "files" | "folders") => JSON.stringify(vfs.list(rel, want)),
  readText: (rel: string): string | null => {
    const f = vfs.resolve(rel);
    return f && fs.statSync(f).isFile() ? readText(f) : null;
  },
  writeText: (rel: string, text: string, append: boolean) => {
    const f = vfs.forWrite(rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (append) fs.appendFileSync(f, text);
    else {
      // Whole or not at all: another script's thread reads these files as they are written
      // (SoloPlay's tracker read its own file between its being emptied and filled).
      const tmp = `${f}.${process.pid}.${init.id}.tmp`;
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, f);
    }
  },
  remove: (rel: string) => {
    const f = vfs.resolve(rel);
    if (f && f.startsWith(init.roots[0])) fs.rmSync(f, { recursive: true, force: true });
  },
  mkdir: (rel: string) => void fs.mkdirSync(vfs.forWrite(rel), { recursive: true }),
  stat: (rel: string): string | null => {
    const f = vfs.resolve(rel);
    if (!f) return null;
    const s = fs.statSync(f);
    return JSON.stringify({ size: s.size, mtime: Math.floor(s.mtimeMs / 1000), ctime: Math.floor(s.ctimeMs / 1000), dir: s.isDirectory() });
  },
  hash: (algo: string, text: string, file: boolean): string => {
    const data = file ? fs.readFileSync(vfs.resolve(text) ?? "") : Buffer.from(text, "latin1");
    return crypto.createHash(algo).update(data).digest("hex");
  },
  headers: (() => {
    const h = loadHeaders(init.d2bsDir);
    return JSON.stringify({ structs: h.structs, ptrs: h.ptrs });
  })(),
  /** A file of D2BS's source (its tables of skills and of the game's text tables are read where they stand). */
  d2bsSource: (name: string): string | null => {
    const f = path.join(init.d2bsDir, path.basename(name));
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
  },
  memStats: () => JSON.stringify({ reads: mem.reads, calls: mem.calls }),
};
sandbox.__d2 = bridge;

function fail(where: string, e: unknown): string {
  const text = e instanceof Error || (e && typeof e === "object" && "stack" in (e as object))
    ? `${(e as Error).name}: ${(e as Error).message}\n${String((e as Error).stack)}` : String(e);
  try {
    bridge.log(`[${init.file}] ${where}: ${text}`);
  } catch {
    /* the broker is gone */
  }
  return text;
}

// The first asking: the script's turn to start.
rpc.ask(Kind.delay, Buffer.from(JSON.stringify({ ms: 0 })));
let code = 0, errorLine = "";
try {
  const apiDir = new URL("./api/", import.meta.url);
  for (const name of fs.readdirSync(apiDir).filter((n) => /\.ts$/.test(n) && !/\.d\.ts$/.test(n)).sort()) {
    const src = fs.readFileSync(new URL(name, apiDir), "utf8");
    new vm.Script(stripTypeScriptTypes(src, { mode: "strip" }), { filename: `lab:api/${name}` }).runInContext(ctx);
  }
  if (!runFile(init.file)) throw new Error(`no such script: ${init.file}`);
  const main = vm.runInContext("typeof main === 'function' ? main : null", ctx) as null | (() => unknown);
  if (main) vm.runInContext("main.apply(this, JSON.parse(__d2.args))", ctx);
} catch (e) {
  errorLine = fail("ended on an error", e).split("\n")[0];
  code = 1;
}
try {
  // The error's first line goes with the exit, so the broker can say what failed (broker.ts).
  rpc.ask(Kind.exit, code ? Buffer.from(JSON.stringify({ error: errorLine })) : null);
} catch {
  /* nothing to tell */
}
process.exit(code);
