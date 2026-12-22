// A first look through the bot port: the game's clock, the player's unit and where it stands.
//   node src/smoke.ts [host] [port]
import { Port } from "./port.ts";

const host = process.argv[2] ?? "127.0.0.1";
const port = Number(process.argv[3] ?? 4777);
const p = await Port.connect(host, port, 600, 1000);
const info = await p.info();
console.log("info", info);
// D2CLIENT_GetPlayerUnit (third_party/d2bs D2Ptrs.h: 0x63DD0 from the exe's base)
for (let i = 0; i < 2000; i++) {
  const { eax: unit } = await p.call(info.exeBase + 0x63dd0);
  if (unit) {
    const u = await p.read(unit, 0x60);
    const path = u.readUInt32LE(0x2c);
    const pb = await p.read(path, 0x20);
    console.log(`player unit ${unit.toString(16)} type ${u.readUInt32LE(0)} class ${u.readUInt32LE(4)} id ${u.readUInt32LE(0xc)} mode ${u.readUInt32LE(0x10)} act ${u.readUInt32LE(0x18)} at ${pb.readUInt16LE(2)},${pb.readUInt16LE(6)}`);
    break;
  }
  const now = await p.wait(500);
  if (i % 10 === 0) console.log("no player yet at", now);
}
const t0 = Date.now();
for (let i = 0; i < 1000; i++) await p.read(info.exeBase, 64);
console.log(`1000 reads in ${Date.now() - t0} ms`);
const a = await p.wait(1000);
const b = await p.wait(1000);
console.log("clock", a, b);
await p.release();
p.close();
