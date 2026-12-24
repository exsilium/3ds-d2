// The script tree as D2BS sees it (a folder with kolbot in it, on a Windows disk), over layers on
// this machine: the first is written to and wins, the last is kolbot's submodule, untouched.
// Names are matched without regard to case, as Windows does.
import fs from "node:fs";
import path from "node:path";

export const WIN_ROOT = "C:\\d2bs\\kolbot\\";

export class Vfs {
  roots: string[];
  constructor(roots: string[]) {
    this.roots = roots;
  }

  private static norm(rel: string): string[] {
    const out: string[] = [];
    for (const seg of rel.replace(/\\/g, "/").split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") out.pop();
      else out.push(seg);
    }
    return out;
  }

  private static find(root: string, segs: string[]): string | null {
    let cur = root;
    for (const seg of segs) {
      let names: string[];
      try {
        names = fs.readdirSync(cur);
      } catch {
        return null;
      }
      const lower = seg.toLowerCase();
      const hit = names.find((n) => n === seg) ?? names.find((n) => n.toLowerCase() === lower);
      if (!hit) return null;
      cur = path.join(cur, hit);
    }
    return cur;
  }

  /** The file or folder on this machine, or null. `rel` is from the script folder (kolbot/). */
  resolve(rel: string): string | null {
    const segs = Vfs.norm(rel);
    for (const r of this.roots) {
      const hit = Vfs.find(r, segs);
      if (hit) return hit;
    }
    return null;
  }

  /** Where a write of `rel` goes: the first layer, its folders made, an existing name's case kept. */
  forWrite(rel: string): string {
    const segs = Vfs.norm(rel);
    const there = Vfs.find(this.roots[0], segs);
    if (there) return there;
    let cur = this.roots[0];
    for (let i = 0; i < segs.length; i++) {
      const hit = Vfs.find(cur, [segs[i]]);
      cur = hit ?? path.join(cur, segs[i]);
      if (i < segs.length - 1) fs.mkdirSync(cur, { recursive: true });
    }
    return cur;
  }

  exists(rel: string): boolean {
    return this.resolve(rel) !== null;
  }

  /** The names in a folder over every layer. */
  list(rel: string, want: "files" | "folders"): string[] {
    const segs = Vfs.norm(rel);
    const seen = new Map<string, string>();
    for (const r of this.roots) {
      const dir = Vfs.find(r, segs);
      if (!dir) continue;
      let ents: fs.Dirent[];
      try {
        ents = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of ents) {
        const isDir = e.isDirectory() || (e.isSymbolicLink() && fs.statSync(path.join(dir, e.name)).isDirectory());
        if ((want === "folders") !== isDir) continue;
        if (!seen.has(e.name.toLowerCase())) seen.set(e.name.toLowerCase(), e.name);
      }
    }
    return [...seen.values()].sort();
  }

  /** The Windows name a script's source goes by (kolbot's require reads its own stack for it). */
  static win(rel: string): string {
    return WIN_ROOT + Vfs.norm(rel).join("\\");
  }
}
