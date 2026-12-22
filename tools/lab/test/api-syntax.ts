// Every file of the interface strips to JavaScript and compiles.
//   node test/api-syntax.ts
import fs from "node:fs";
import vm from "node:vm";
import { stripTypeScriptTypes } from "node:module";

const dir = new URL("../src/d2bs/api/", import.meta.url);
let bad = 0;
for (const name of fs.readdirSync(dir).filter((n) => n.endsWith(".ts")).sort()) {
  try {
    new vm.Script(stripTypeScriptTypes(fs.readFileSync(new URL(name, dir), "utf8"), { mode: "strip" }), { filename: name });
    console.log("ok   " + name);
  } catch (e) {
    bad++;
    console.log("FAIL " + name + ": " + (e as Error).message);
  }
}
process.exit(bad ? 1 : 0);
