// A token for a machine of the lab's (#224), made on the lab's own machine by its owner:
//   node src/dash/agent-token.ts <name> [--root <the lab's checkout>]
// It is written to build/lab/agent-tokens/<name> (the owner's alone) and is not printed: the file
// is copied to the machine by hand, once, as its build/lab/agent-token. Made again for a name, the
// old one is out at once; the file removed, the machine is. A lab that runs sees it by itself.
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mintToken } from "./agents.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--root");
const root = path.resolve(at >= 0 ? args.splice(at, 2)[1] ?? "" : path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../.."));
const name = args[0];
if (!name || args.length !== 1) {
  console.error("node src/dash/agent-token.ts <the machine's name> [--root <the lab's checkout>]");
  process.exit(2);
}
try {
  const { file, token } = mintToken(root, name);
  const rel = path.relative(root, file);
  console.log(`a token for ${name}: ${rel} (fingerprint ${createHash("sha256").update(token).digest("hex").slice(0, 12)})`);
  if (name.startsWith(`${os.hostname().split(".")[0]}`)) console.log(`an agent started on this machine as --name ${name} reads it where it is.`);
  else console.log(`to its machine, once:  scp ${rel} ${name}:<its checkout>/build/lab/agent-token   (the file itself, not its text)`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
