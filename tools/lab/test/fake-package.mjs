#!/usr/bin/env node
// A stand-in for tools/lab/scripts/package-at.sh, for the agents' test: the same two arguments (a
// commit, the session's folder), the same two files left there, at once. A commit beginning "bad"
// is one whose build fails.
import fs from "node:fs";
import path from "node:path";
const [commit, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "package.txt"), `fake-package: commit ${commit}\n`);
if (commit.startsWith("bad")) {
  fs.appendFileSync(path.join(out, "package.txt"), "fake-package: the build failed\n");
  process.exit(4);
}
const cia = path.join(out, `3ds-d2-aot-fake-${commit}.cia`);
fs.writeFileSync(cia, "not a package");
fs.writeFileSync(path.join(out, "package-cia.txt"), cia + "\n");
