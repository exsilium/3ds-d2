// The package (#224): what an agent that registers with the lab is given before any work. The
// context, the standing rules, the memory and what is expected of a worker, as one text for
// every agent (the common one) and, where a machine needs it, one of its own beside it.
//
// A text is never changed: a change is a new version, and the lab keeps them all. It says which
// versions each agent was last given, and an agent that polls is told the versions in force, so
// that it asks for the texts again when they have changed.
//
// The texts are the lab's alone: they are in its database and not in the repository. A lab with
// none takes its first common version from build/lab/package/common.md, if its machine has that
// file (written there by hand, and like all of build/ never committed); else it has none until
// one is written on the Package page.
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Refused } from "./refused.ts";

/** The most a text is: a few dozen pages. */
export const PACKAGE_MOST = 256 * 1024;
/** The common text's scope; an agent's own text has the agent's name. */
export const COMMON = "";
const SCOPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

export interface PackageText { scope: string; version: number; text: string; note: string; created: number }
export interface PackageMark { version: number; note: string; created: number; chars: number }
/** The versions an agent is to have, or has: 0 where there is no text of its own. */
export interface PackageHeld { common: number; own: number }
export interface PackageShown {
  common: PackageText | null;
  versions: PackageMark[];
  /** Each registered agent: its own text if it has one, the versions it was last given and when. */
  agents: { name: string; own: PackageText | null; own_versions: PackageMark[]; given: (PackageHeld & { at: number }) | null; current: boolean }[];
}

export interface Packages {
  current(scope: string): PackageText | null;
  version(scope: string, version: number): PackageText;
  /** A new version of a scope's text (the same text as the one in force: none is made). */
  put(b: Record<string, unknown>): PackageText;
  /** The versions in force for an agent. */
  held(name: string): PackageHeld;
  /** The texts for an agent, which is noted as given them. */
  give(name: string): { common: PackageText | null; own: PackageText | null };
  shown(): PackageShown;
}

export function startPackages(db: DatabaseSync, o: { now: () => number; seedFile?: string; secrets?: () => string[] }): Packages {
  const row = (scope: string, version?: number): PackageText | null =>
    ((version == null
      ? db.prepare("SELECT * FROM packages WHERE scope = ? ORDER BY version DESC LIMIT 1").get(scope)
      : db.prepare("SELECT * FROM packages WHERE scope = ? AND version = ?").get(scope, version)) as unknown as PackageText | undefined) ?? null;
  const marks = (scope: string): PackageMark[] =>
    db.prepare("SELECT version, note, created, length(text) AS chars FROM packages WHERE scope = ? ORDER BY version DESC").all(scope) as unknown as PackageMark[];
  const add = (scope: string, text: string, note: string): PackageText => {
    const at = row(scope);
    if (at && at.text === text) return at;
    db.prepare("INSERT INTO packages (scope, version, text, note, created) VALUES (?, ?, ?, ?, ?)").run(scope, (at?.version ?? 0) + 1, text, note, o.now());
    return row(scope)!;
  };
  // The lab's first: the repository's text.
  if (!row(COMMON) && o.seedFile) {
    try { add(COMMON, fs.readFileSync(o.seedFile, "utf8"), `this machine's first (${path.basename(path.dirname(o.seedFile))}/${path.basename(o.seedFile)})`); } catch { /* a lab with none until one is written */ }
  }
  const held = (name: string): PackageHeld => ({ common: row(COMMON)?.version ?? 0, own: row(name)?.version ?? 0 });

  return {
    current: row,
    version(scope, version) {
      const p = Number.isInteger(version) ? row(scope, version) : null;
      if (!p) throw new Refused(404, `no version ${version} of ${scope === COMMON ? "the common package" : `${scope}'s package`}`);
      return p;
    },
    put(b) {
      const scope = b.scope == null || b.scope === "" ? COMMON : b.scope;
      if (typeof scope !== "string" || (scope !== COMMON && !SCOPE.test(scope))) throw new Refused(400, "scope: nothing for the common package, or an agent's name");
      if (scope !== COMMON && !db.prepare("SELECT 1 FROM agents WHERE name = ? AND local = 0").get(scope)) throw new Refused(404, `no agent ${scope} has registered`);
      if (typeof b.text !== "string") throw new Refused(400, "text: the package's text");
      const text = b.text.replace(/\r\n/g, "\n");
      if (text.length > PACKAGE_MOST) throw new Refused(413, `text: more than a package holds (${PACKAGE_MOST} characters)`);
      if (scope === COMMON && !text.trim()) throw new Refused(400, "text: the common package cannot be empty (an agent's own can: it then has none)");
      // What a package must never carry: checked for what the lab itself holds.
      for (const s of o.secrets?.() ?? []) if (s.length >= 16 && text.includes(s)) throw new Refused(400, "text: it holds the lab's token, which a package never carries");
      const note = typeof b.note === "string" ? b.note.trim().slice(0, 200) : "";
      return add(scope, text, note);
    },
    held,
    give(name) {
      const h = held(name);
      db.prepare("UPDATE agents SET package = ? WHERE name = ?").run(JSON.stringify({ ...h, at: o.now() }), name);
      const own = row(name);
      return { common: row(COMMON), own: own && own.text.trim() ? own : null };
    },
    shown() {
      const agents = db.prepare("SELECT name, package FROM agents WHERE local = 0 ORDER BY name").all() as { name: string; package: string | null }[];
      return {
        common: row(COMMON),
        versions: marks(COMMON),
        agents: agents.map((a) => {
          let given: (PackageHeld & { at: number }) | null = null;
          try { given = a.package ? JSON.parse(a.package) : null; } catch { /* not given */ }
          const h = held(a.name);
          return { name: a.name, own: row(a.name), own_versions: marks(a.name), given, current: !!given && given.common === h.common && given.own === h.own };
        }),
      };
    },
  };
}
