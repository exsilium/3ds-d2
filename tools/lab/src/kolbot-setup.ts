// kolbot's +setup files and where its setup script (setup.ps1) puts them in the script tree: the
// mapping in one place, which src/run.ts's setup layer and test/kolbot-load.ts both call (each
// carried a copy of it until proposal 182).
import fs from "node:fs";
import path from "node:path";

/**
 * Where a file of kolbot's +setup goes, by the directory it stands in: config and starter go to
 * libs/<dir>, automule to libs/systems/automule/config (its config module is included from
 * there), any other code directory to libs/systems/<dir>; data and logs are not code and go
 * nowhere (null). Files directly in +setup (setup.ps1 itself, d2bs.ini) are not code either and
 * stay out, as setup.ps1 leaves them.
 */
export function setupPlace(dir: string, file: string): string | null {
  if (dir === "config" || dir === "starter") return `libs/${dir}/${file}`;
  if (dir === "automule") return `libs/systems/automule/config/${file}`;
  if (dir === "data" || dir === "logs") return null;
  return `libs/systems/${dir}/${file}`;
}

/** kolbot's +setup files copied where setup.ps1 puts them, under `to`. The caller makes `to`
 * fresh (a run's copy is made again each run); what is already there is left as it is. */
export function copySetup(from: string, to: string): void {
  for (const dir of fs.readdirSync(from, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(from, dir.name))) {
      const dst = setupPlace(dir.name, f);
      const s = path.join(from, dir.name, f);
      if (dst === null || !fs.existsSync(s)) continue;
      fs.mkdirSync(path.dirname(path.join(to, dst)), { recursive: true });
      fs.copyFileSync(s, path.join(to, dst));
    }
  }
}
