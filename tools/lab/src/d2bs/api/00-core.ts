// D2BS's interface, the part that is not the game's: the script's own world (include, load,
// delay, events, timers, the console, files). After third_party/d2bs (JSCore.cpp, JSFile.cpp,
// JSFileTools.cpp, JSDirectory.cpp, JSScript.cpp, Events.cpp).
declare const __d2: any;

(function (global: any) {
  const d2 = __d2;
  global.global = global;

  // --- errors as SpiderMonkey shows them: kolbot's require reads a stack's lines for the file it
  // was called from ("name@C:\d2bs\kolbot\libs\x.js:12:3"), and its reports read fileName and lineNumber.
  (Error as any).stackTraceLimit = 40;
  (Error as any).prepareStackTrace = function (_e: Error, sites: any[]) {
    return sites.map(function (c) {
      return (c.getFunctionName() || "") + "@" + (c.getFileName() || "") + ":" + c.getLineNumber() + ":" + c.getColumnNumber();
    }).join("\n");
  };
  const frame = function (e: any, n: number): string[] | null {
    const line = String(e.stack || "").split("\n")[n];
    const m = line ? /@(.*):(\d+):(\d+)$/.exec(line) : null;
    return m ? [m[1], m[2], m[3]] : null;
  };
  Object.defineProperties(Error.prototype, {
    fileName: { get() { const f = frame(this, 0); return f ? f[0] : ""; }, set(v) { Object.defineProperty(this, "fileName", { value: v, writable: true, configurable: true }); }, configurable: true },
    lineNumber: { get() { const f = frame(this, 0); return f ? Number(f[1]) : 0; }, set(v) { Object.defineProperty(this, "lineNumber", { value: v, writable: true, configurable: true }); }, configurable: true },
    columnNumber: { get() { const f = frame(this, 0); return f ? Number(f[2]) : 0; }, configurable: true },
  });
  Object.defineProperty(Object.prototype, "toSource", {
    value: function () { try { return JSON.stringify(this); } catch (e) { return String(this); } },
    writable: true, configurable: true, enumerable: false,
  });

  // --- the console
  const text = function (v: any): string {
    if (typeof v === "string") return v;
    if (v instanceof Error) return v.name + ": " + v.message;
    if (v && typeof v === "object") { try { return JSON.stringify(v); } catch (e) { return String(v); } }
    return String(v);
  };
  const out = function (args: any[]) { d2.log("[" + d2.file + "] " + args.map(text).join(" ")); };
  global.print = function (...args: any[]) { out(args); return true; };
  global.debugLog = function (...args: any[]) { out(["(debug)"].concat(args)); };
  const times: Record<string, number> = {};
  global.console = {
    log: (...a: any[]) => out(a), info: (...a: any[]) => out(a), debug: (...a: any[]) => out(a),
    warn: (...a: any[]) => out(["warning:"].concat(a)), error: (...a: any[]) => out(["error:"].concat(a)),
    trace: (...a: any[]) => out(a.concat([String(new Error().stack).split("\n").slice(1, 6).join(" < ")])),
    time: (n: string) => { times[n] = global.getTickCount(); },
    timeEnd: (n: string) => { out([n + ": " + (global.getTickCount() - (times[n] || 0)) + " ms"]); delete times[n]; },
    errorReport: (e: any) => out(["error:", e, e && e.stack ? String(e.stack).split("\n").slice(0, 6).join(" < ") : ""]),
  };
  global.showConsole = function () { return true; };
  global.hideConsole = function () { return true; };
  global.js_strict = function () { return true; };
  global.version = function (n?: number) { return n ? "1.8.0" : "D2BS 1.8.0 (3ds-d2 lab)"; };
  global.stacktrace = function () { out([String(new Error().stack)]); return true; };
  global.beep = function () { return true; };
  global.playSound = function () { return true; };
  global.takeScreenshot = function () { return true; };
  global.getThreadPriority = function () { return 0; };
  global.keystate = function () { return false; };
  global.copy = function () { return true; };
  global.paste = function () { return ""; };
  global.sendDDE = function () { return true; };
  global.loadMpq = function () { return true; };
  global.getIP = function () { return "127.0.0.1"; };
  global.handler = function () { return 0; };
  global.stringToEUC = function (s: string) { return s; };
  global.utf8ToEuc = function (s: string) { return s; };
  global.rand = function (lo: number, hi: number) {
    lo = lo | 0; hi = hi | 0;
    if (hi < lo) return lo;
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  };
  for (const algo of ["md5", "sha1", "sha256", "sha384", "sha512"]) {
    global[algo] = function (s: string) { return d2.hash(algo, String(s), false); };
    global[algo + "_file"] = function (f: string) { return d2.hash(algo, String(f), true); };
  }

  // --- the clock, delays, events and timers
  let now = 0;
  const listeners: Record<string, Function[]> = {};
  let timers: { id: number; at: number; every: number; fn: Function }[] = [];
  let nextTimer = 1;
  let dispatching = false;
  const dispatch = function (events: { name: string; args: any[] }[]) {
    if (dispatching) return;
    dispatching = true;
    try {
      for (const ev of events) {
        const fns = (listeners[ev.name] || []).slice();
        for (const fn of fns) {
          try { fn.apply(global, ev.args); } catch (e: any) { out(["error in a " + ev.name + " listener:", e, e && e.stack]); }
        }
      }
      const due = timers.filter((t) => t.at <= now);
      for (const t of due) {
        if (t.every) t.at = now + t.every; else timers = timers.filter((x) => x !== t);
        try { t.fn.call(global); } catch (e: any) { out(["error in a timer:", e, e && e.stack]); }
      }
    } finally {
      dispatching = false;
    }
  };
  const sleep = function (ms: number) {
    const r = JSON.parse(d2.delay(ms));
    now = r.now;
    if (r.events.length || timers.length) dispatch(r.events);
  };
  now = JSON.parse(d2.delay(0)).now;
  // GetTickCount is Windows' time since it started, never small: kolbot compares it against times
  // it holds as 0 until first set ("more than a minute since the last chores?", which skipped the
  // town's chores of a run begun in the game's first minute). An hour is added to the game's clock.
  const BOOT = 3600000;
  global.getTickCount = function () { return now + BOOT; };
  global.delay = function (ms: number) {
    ms = Number(ms) || 0;
    if (ms < 1) ms = 1;
    sleep(ms);
    return true;
  };
  global.addEventListener = function (name: string, fn: Function) {
    if (typeof fn !== "function") return false;
    if (!listeners[name] || !listeners[name].length) d2.listen(String(name));
    (listeners[name] = listeners[name] || []).push(fn);
    return true;
  };
  global.removeEventListener = function (name: string, fn: Function) {
    listeners[name] = (listeners[name] || []).filter((f) => f !== fn);
    return true;
  };
  global.clearEvent = function (name: string) { delete listeners[name]; return true; };
  global.clearAllEvents = function () { for (const k of Object.keys(listeners)) delete listeners[k]; return true; };
  global.setTimeout = function (fn: Function, ms: number) { const id = nextTimer++; timers.push({ id, at: now + (Number(ms) || 0), every: 0, fn }); return id; };
  global.setInterval = function (fn: Function, ms: number) { const id = nextTimer++; timers.push({ id, at: now + (Number(ms) || 1), every: Number(ms) || 1, fn }); return id; };
  global.clearTimeout = global.clearInterval = function (id: number) { timers = timers.filter((t) => t.id !== id); return true; };
  global.clearAllTimers = function () { timers = []; return true; };
  // (for the interface's own files)
  d2.fire = function (name: string, args: any[]) { dispatch([{ name, args }]); };
  d2.listening = function (name: string) { return !!(listeners[name] && listeners[name].length); };

  // --- scripts: include, load, the other threads
  const included: Record<string, boolean> = {};
  const key = (f: string) => String(f).replace(/\\/g, "/").toLowerCase();
  global.isIncluded = function (file: string) { return !!included[key(file)]; };
  global.include = function (file: string) {
    const k = key(file);
    if (included[k]) return true;
    if (!d2.isFile("libs/" + file)) return false;
    included[k] = true;
    d2.runFile("libs/" + file);
    return true;
  };
  global.load = function (file: string, ...args: any[]) {
    if (!d2.isFile(file)) { out(["load: no such script: " + file]); return false; }
    d2.load(String(file).replace(/\\/g, "/"), JSON.stringify(args));
    return true;
  };
  const scriptObject = function (list: any[], i: number): any {
    const s = list[i];
    const o: any = {
      name: String(s.file).replace(/\//g, "\\"), type: 0, running: true, threadid: s.id, memory: 0,
      getNext() {
        if (i + 1 >= list.length) return false;
        const n = list[++i];
        o.name = String(n.file).replace(/\//g, "\\"); o.threadid = n.id;
        return true;
      },
      pause() { return true; }, resume() { return true; }, join() { return true; },
      stop() { if (o.threadid === d2.id) d2.exit(); d2.stop(o.threadid); o.running = false; return true; },
      send(...args: any[]) { d2.post(JSON.stringify(o.threadid), JSON.stringify({ name: "scriptmsg", args }), true); return true; },
    };
    return o;
  };
  global.getScript = function (which?: any) {
    const list = JSON.parse(d2.scripts());
    if (which === true) return scriptObject(list, list.findIndex((s: any) => s.id === d2.id));
    if (typeof which === "number") { const i = list.findIndex((s: any) => s.id === which); return i < 0 ? null : scriptObject(list, i); }
    if (typeof which === "string") {
      const want = key(which);
      const i = list.findIndex((s: any) => key(s.file) === want);
      return i < 0 ? null : scriptObject(list, i);
    }
    return list.length ? scriptObject(list, 0) : null;
  };
  global.getScripts = function () {
    const list = JSON.parse(d2.scripts());
    return list.map((_s: any, i: number) => scriptObject(list, i));
  };
  global.scriptBroadcast = function (...args: any[]) {
    d2.post(JSON.stringify("all"), JSON.stringify({ name: "scriptmsg", args }), false);
    return true;
  };
  global.stop = function (all?: any) {
    if (all === true || all === 1) d2.stop("all");
    d2.exit();
  };
  // D2Bot#, the manager kolbot reports to, is not here: its messages go to the log's reader (the lab).
  global.sendCopyData = function (_cls: any, wnd: any, mode: number, data: string) {
    d2.post(JSON.stringify(-1), JSON.stringify({ name: "copydata", args: [String(wnd), mode, String(data)] }), false);
    return 0;
  };

  // --- files: paths from the script folder (kolbot/)
  const FILE_READ = 0, FILE_WRITE = 1, FILE_APPEND = 2;
  const openFile = function (path: string, mode: number): any {
    let content: string = "";
    if (mode === FILE_READ) {
      const t = d2.readText(path);
      if (t === null) throw new Error("Couldn't open file: " + path);
      content = t;
    } else if (mode === FILE_APPEND) {
      content = "";
    } else {
      d2.writeText(path, "", false);
    }
    let pos = 0, pending = "", open = true;
    const f: any = {
      path, mode, readable: mode === FILE_READ, writable: mode !== FILE_READ, seekable: true, autoflush: true, binaryMode: false,
      get length() { return content.length; },
      get position() { return pos; },
      get eof() { return pos >= content.length; },
      get accessed() { const s = d2.stat(path); return s ? JSON.parse(s).mtime : 0; },
      get created() { const s = d2.stat(path); return s ? JSON.parse(s).ctime : 0; },
      get modified() { const s = d2.stat(path); return s ? JSON.parse(s).mtime : 0; },
      close() { f.flush(); open = false; return f; },
      reopen() { open = true; return f; },
      read(n: number) { const s = content.substr(pos, n); pos += s.length; return s; },
      readLine() {
        if (pos >= content.length) return "";
        let end = content.indexOf("\n", pos);
        if (end < 0) end = content.length;
        const s = content.substring(pos, end).replace(/\r$/, "");
        pos = end + 1;
        return s;
      },
      readAllLines() { const rest = content.substr(pos); pos = content.length; return rest.split(/\r?\n/); },
      readAll() { const rest = content.substr(pos); pos = content.length; return rest; },
      write(...args: any[]) { pending += args.map((a) => typeof a === "string" ? a : text(a)).join(""); f.flush(); return f; },
      seek(n: number, _line?: boolean, fromStart?: boolean) { pos = fromStart ? n : pos + n; return f; },
      flush() { if (pending) { d2.writeText(path, pending, true); pending = ""; } return f; },
      reset() { pos = 0; return f; },
      end() { pos = content.length; return f; },
    };
    return f;
  };
  global.File = { open(path: string, mode: number) { return openFile(String(path), mode | 0); } };
  global.FileTools = {
    exists: (p: string) => d2.exists(String(p)),
    remove: (p: string) => { d2.remove(String(p)); return true; },
    readText: (p: string) => { const t = d2.readText(String(p)); if (t === null) throw new Error("Couldn't read file: " + p); return t; },
    writeText: (p: string, ...args: any[]) => { d2.writeText(String(p), args.map((a) => typeof a === "string" ? a : text(a)).join(""), false); return true; },
    appendText: (p: string, ...args: any[]) => { d2.writeText(String(p), args.map((a) => typeof a === "string" ? a : text(a)).join(""), true); return true; },
    copy: (a: string, b: string) => { const t = d2.readText(String(a)); if (t === null) return false; d2.writeText(String(b), t, false); return true; },
    rename: (a: string, b: string) => { const t = d2.readText(String(a)); if (t === null) return false; d2.writeText(String(b), t, false); d2.remove(String(a)); return true; },
  };
  global.dopen = function (path?: string) {
    const p = String(path || "");
    if (p && !d2.exists(p)) return false;
    return {
      name: p,
      create(name: string) { d2.mkdir(p + "/" + name); return true; },
      remove() { d2.remove(p); return true; },
      getFiles() { return JSON.parse(d2.list(p, "files")); },
      getFolders() { return JSON.parse(d2.list(p, "folders")); },
    };
  };

  // --- what kolbot draws on the game's screen: kept as objects, drawn nowhere
  const hook = function (this: any, ...args: any[]) { this.args = args; this.visible = true; };
  hook.prototype.remove = function () { return true; };
  for (const n of ["Line", "Text", "Box", "Frame", "Image"]) {
    global[n] = function (this: any, ...args: any[]) { hook.apply(this, args); };
    global[n].prototype = Object.create(hook.prototype);
  }
  global.getTextSize = function (s: string, _font?: number, asObject?: boolean) {
    const w = String(s).length * 8, h = 16;
    return asObject ? { width: w, height: h } : [w, h];
  };
  global.screenToAutomap = function (x: any, y?: any) { return typeof x === "object" ? { x: x.x, y: x.y } : { x, y }; };
  global.automapToScreen = global.screenToAutomap;
  global.getMouseCoords = function (_n?: any, asObject?: boolean) { return asObject ? { x: 400, y: 300 } : [400, 300]; };
})(this);
