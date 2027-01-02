// D2BS's headers as the lab reads them: every offset its comments state is the one laid out.
//   node test/headers.ts
import fs from "node:fs";
import path from "node:path";
import { loadHeaders } from "../src/d2bs/headers.ts";

const here = path.dirname(new URL(import.meta.url).pathname);
const d2bsDir = path.join(here, "../../../third_party/d2bs");
// The test reads D2BS's headers where they stand (third_party/d2bs), which an ordinary clone
// leaves out (update = none in .gitmodules) and a task clone has only where a source gave them.
// Where they are not here, say in one line what is missing where it is, and stop, as
// test/engine.ts does: every check below would drown in it.
const headersMissing = ["D2Structs.h", "D2Ptrs.h"].filter((f) => !fs.existsSync(path.join(d2bsDir, f)));
if (headersMissing.length) {
  console.log(`FAIL: third_party/d2bs is not checked out in this clone (${headersMissing.join(" and ")} not there): bring the submodule in at its pinned commit (git submodule update --init third_party/d2bs, or work.sh's leg where a source gives it)`);
  process.exit(1);
}
const h = loadHeaders(d2bsDir);
const n = Object.keys(h.structs).length, p = Object.values(h.ptrs);
console.log(`${n} structures, ${p.filter((x) => x.kind === "func").length} functions, ${p.filter((x) => x.kind === "var").length} variables, ${p.filter((x) => x.kind === "asm").length} code addresses`);
for (const note of h.notes) console.log("  " + note);
const u = h.structs.UnitAny;
console.log("UnitAny", u.size.toString(16), "pPath", u.fields.pPath?.off.toString(16), "pInventory", u.fields.pInventory?.off.toString(16), "GetPlayerUnit", JSON.stringify(h.ptrs.D2CLIENT_GetPlayerUnit), "ClickMap", JSON.stringify(h.ptrs.D2CLIENT_ClickMap));
// The comments that are stale in D2BS's header (the compiler's layout, which D2BS runs on, is what
// is laid out here), and a type of Windows' the lab has no use for.
const stale = ["SpriteCache.Lock", "LevelTxt.nObjGroup", "LevelTxt.nObjPrb", "Control.wText2", "CollMap.pMapEnd", "Level._5", "Room2._1", "ItemTxt._2a",
  "ItemTxt.xSize", "ItemTxt.ySize", "ItemTxt._2b", "ItemTxt.fQuest", "MonsterTxt._3", "ObjectTxt.nAutoMap", "TransactionDialogsLine_t.bMaybeSelectable",
  "TransactionDialogsInfo_t.something"];
const fresh = h.notes.filter((n) => !stale.some((s) => n.startsWith(s + ":")));
// Offsets known from the game itself (src/game, docs): the layout has to give these.
const anchors: [string, string, number][] = [["UnitAny", "pPath", 0x2c], ["UnitAny", "pInventory", 0x60], ["UnitAny", "pStats", 0x5c], ["Level", "dwLevelNo", 0x1d0],
  ["Room2", "pRoom2Next", 0x24], ["Room2", "pLevel", 0x58], ["Room1", "pRoom2", 0x10], ["Path", "xPos", 0x02], ["Path", "yPos", 0x06]];
const off = anchors.filter(([s, f, at]) => h.structs[s]?.fields[f]?.off !== at).map(([s, f, at]) => `${s}.${f} is at 0x${h.structs[s]?.fields[f]?.off.toString(16)}, not 0x${at.toString(16)}`);
const bad = fresh.concat(off);
for (const b of bad) console.log("  unexpected: " + b);
console.log(bad.length ? `FAIL: ${bad.length}` : "PASS");
process.exit(bad.length ? 1 : 0);
