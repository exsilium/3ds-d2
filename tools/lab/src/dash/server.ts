// The dashboard's server: a JSON API over the database, and the files of web/.
//   node src/dash/server.ts [--port 4780] [--db file]
// It listens on 127.0.0.1 only: it reads any log path it is given and has no notion of a user.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import type { AddressInfo } from "node:net";
import { DEFAULT_DB, SCHEMA_VERSION, editSession, getEvents, getSession, getWindows, listSessions, openDb, parseArgs } from "./db.ts";
import type { SessionRow } from "./db.ts";
import { WINDOW_COLUMNS } from "./parse.ts";
import type { Window } from "./parse.ts";
import { METRICS, histogram, judge, played, publicMetrics, stats, summarize } from "./metrics.ts";
import type { Summary } from "./metrics.ts";
import { describe, ingestPath } from "./ingest.ts";

const WEB = path.resolve(import.meta.dirname, "../../web");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** A series cut down to at most `n` points (each the mean of its share), for a sparkline. */
function thin(values: number[], n: number): number[] {
  if (values.length <= n) return values;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * values.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * values.length) / n));
    let sum = 0;
    for (let j = a; j < b; j++) sum += values[j];
    out.push(Math.round(sum / (b - a)));
  }
  return out;
}

export interface Dash {
  server: http.Server;
  port: number;
  close: () => Promise<void>;
}

export function startServer(opts: { port?: number; db?: string; host?: string } = {}): Promise<Dash> {
  const open = !!opts.host && !["127.0.0.1", "localhost", "::1"].includes(opts.host);   // listening beyond this machine
  const dbFile = opts.db ?? DEFAULT_DB;
  const db: DatabaseSync = openDb(dbFile);

  // A session's windows do not change once it is in: its summary is worked out once, and again
  // only if the session is ingested again.
  const cache = new Map<string, { summary: Summary; spark: number[] }>();
  const digest = (s: SessionRow) => {
    const key = `${s.id}:${s.file_hash}`;
    let d = cache.get(key);
    if (!d) {
      const w = getWindows(db, s.id);
      d = { summary: summarize(w), spark: thin(played(w).map((x) => x.frames as number), 80) };
      cache.set(key, d);
    }
    return d;
  };
  const withSummary = (s: SessionRow) => {
    const { settings: _settings, ...rest } = s;
    return { ...rest, ...digest(s) };
  };
  const need = (id: number): SessionRow => {
    const s = Number.isInteger(id) ? getSession(db, id) : null;
    if (!s) throw new HttpError(404, `no session ${id}`);
    return s;
  };

  // Windows go out as columns: a quarter of the bytes of an object a window, and what a chart wants.
  const columns = (w: Window[]) => {
    const out: Record<string, (number | null)[]> = { t: w.map((x) => x.t) };
    for (const [n] of WINDOW_COLUMNS) {
      const v = w.map((x) => x[n] ?? null);
      if (v.some((x) => x != null)) out[n] = v;
    }
    return out;
  };

  function compare(ids: number[]) {
    if (ids.length < 2) throw new HttpError(400, "a comparison wants two sessions or more: ?ids=1,2");
    if (ids.length > 8) throw new HttpError(400, "eight sessions at most in one comparison");
    const sessions = ids.map(need);
    const wins = sessions.map((s) => played(getWindows(db, s.id)));
    const metrics = METRICS.map((m) => {
      const values = wins.map((w) => w.map(m.get).filter((v): v is number => v != null));
      const per = values.map((v) => stats(v));
      const { get: _get, ...pub } = m;
      return {
        ...pub,
        per: per.map(({ sum: _sum, ...p }) => p),
        // Each against the first; the first's own entry is null.
        diff: per.map((p, i) => (i === 0 ? null : judge(m, per[0][m.agg], p[m.agg]))),
        hist: m.main ? histogram(values) : null,
      };
    }).filter((m) => m.per.some((p) => p.n > 0));
    return { sessions: sessions.map(withSummary), metrics };
  }

  function builds() {
    const rows = db.prepare("SELECT * FROM builds ORDER BY last_started DESC").all() as Record<string, unknown>[];
    const all = listSessions(db);
    return rows.map((b) => {
      const mine = all.filter((s) => (s.build_id ?? "") === b.build_id);
      // The build's own figures: over every window of its sessions, as if they were one.
      const pooled = mine.flatMap((s) => getWindows(db, s.id));
      return { ...b, summary: summarize(pooled), sessions: mine.map(withSummary) };
    });
  }

  async function body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    // A page of another site, open in the same browser, can post here: only our own page may,
    // and only as JSON, which such a page cannot send without asking first.
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, "not from this page");
    if (!/^application\/json/.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "send JSON");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 1 << 20) throw new HttpError(413, "too much");
      chunks.push(c);
    }
    try {
      const o = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("not an object");
      return o;
    } catch (e) {
      throw new HttpError(400, `the body is not a JSON object: ${(e as Error).message}`);
    }
  }

  async function api(req: http.IncomingMessage, url: URL): Promise<unknown> {
    const p = url.pathname.replace(/\/+$/, "");
    const get = req.method === "GET", post = req.method === "POST";
    let m: RegExpExecArray | null;

    if (p === "/api/meta" && get)
      return { schema: SCHEMA_VERSION, db: dbFile, metrics: publicMetrics(), sources: ["console", "azahar", "lane", "unknown"] };
    if (p === "/api/sessions" && get) return listSessions(db).map(withSummary);
    if ((m = /^\/api\/sessions\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      if (post) {
        const b = await body(req);
        need(id);
        editSession(db, id, b as { label?: string; notes?: string; tags?: string[] });
      } else if (!get) throw new HttpError(405, "GET or POST");
      const s = need(id);
      const w = getWindows(db, id);
      return { session: s, summary: summarize(w), windows: columns(w), events: getEvents(db, id) };
    }
    if (p === "/api/compare" && get) {
      const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean).map(Number);
      return compare(ids);
    }
    if (p === "/api/builds" && get) return builds();
    // (Reading a path of this machine's is for this machine alone: not for a network's visitors.)
    if (p === "/api/ingest" && post && open) throw new HttpError(403, "ingest from the machine itself");
    if (p === "/api/ingest" && post) {
      const b = await body(req);
      if (typeof b.path !== "string" || !b.path) throw new HttpError(400, "path: a log file or a directory");
      if (!path.isAbsolute(b.path)) throw new HttpError(400, "path: an absolute one");
      if (!fs.existsSync(b.path)) throw new HttpError(404, `no such file or directory: ${b.path}`);
      try {
        const got = ingestPath(db, b.path, { label: typeof b.label === "string" && b.label ? b.label : undefined, source: typeof b.source === "string" && b.source ? b.source : undefined });
        return { ingested: got.map((r) => ({ id: r.id, label: r.label, status: r.status, file: r.file, line: describe(r) })) };
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
    }
    throw new HttpError(404, `no such route: ${req.method} ${p}`);
  }

  // web/'s TypeScript goes to the browser as JavaScript, its types taken out here: no build step,
  // and a file's lines stay where they were (the types become blanks), so an error's line is true.
  const stripped = new Map<string, { mtime: number; js: string }>();
  function file(res: http.ServerResponse, urlPath: string): void {
    const rel = decodeURIComponent(urlPath === "/" ? "/index.html" : urlPath);
    const f = path.join(WEB, rel);
    if (f !== WEB && !f.startsWith(WEB + path.sep)) throw new HttpError(403, "outside web/");
    let st: fs.Stats;
    try { st = fs.statSync(f); } catch { throw new HttpError(404, `no such file: ${rel}`); }
    if (!st.isFile()) throw new HttpError(404, `no such file: ${rel}`);
    const ext = path.extname(f);
    let out: Buffer | string;
    if (ext === ".ts") {
      let c = stripped.get(f);
      if (!c || c.mtime !== st.mtimeMs) {
        c = { mtime: st.mtimeMs, js: stripTypeScriptTypes(fs.readFileSync(f, "utf8"), { mode: "strip" }) };
        stripped.set(f, c);
      }
      out = c.js;
    } else out = fs.readFileSync(f);
    res.writeHead(200, { "content-type": TYPES[ext] ?? "application/octet-stream", "cache-control": "no-cache" });
    res.end(out);
  }

  const server = http.createServer(async (req, res) => {
    try {
      // (A name that resolves to 127.0.0.1 is not us: a page under such a name must not read the API.)
      const host = (req.headers.host ?? "").replace(/:\d+$/, "");
      if (!open && !["127.0.0.1", "localhost", "[::1]"].includes(host)) throw new HttpError(403, "ask for 127.0.0.1");
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname.startsWith("/api/")) {
        const out = await api(req, url);
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(out));
      } else if (req.method === "GET" || req.method === "HEAD") file(res, url.pathname);
      else throw new HttpError(405, "GET");
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: (e as Error).message }));
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 4780, opts.host ?? "127.0.0.1", () => {
      resolve({
        server,
        port: (server.address() as AddressInfo).port,
        close: () => new Promise<void>((done) => {
          server.close(() => { db.close(); done(); });
          server.closeAllConnections();
        }),
      });
    });
  });
}

if (import.meta.main) {
  const { opts } = parseArgs(process.argv.slice(2));
  const port = opts.port ? Number(opts.port) : 4780;
  // --host 0.0.0.0: for the networks this machine is on (nobody is asked who they are: sessions can be
  // read, and their labels, notes and tags changed, by whoever reaches the port).
  startServer({ port, db: opts.db, host: opts.host }).then(
    (d) => console.log(`lab dashboard: http://${opts.host ?? "127.0.0.1"}:${d.port}/  (database ${opts.db ?? DEFAULT_DB})`),
    (e) => { console.error(`lab dashboard: ${e.message}`); process.exit(1); },
  );
}
