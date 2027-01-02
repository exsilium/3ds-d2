// Start during the bot-reads leg of ctr-run.sh --fixture GAME_DIR bot-reads.
// Pass a directory under build/ for the indexed screenshots.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { Port } from "../src/port.ts";

const port = await Port.connect("127.0.0.1", 4777, 180, 500);
const word = async at => (await port.read(at, 4)).readUInt32LE();
const put = (at, value) => port.write(at, Buffer.from(Uint32Array.of(value).buffer));
const ui = index => word(0x7a27c0 + index * 4);
async function shot(name) {
  const {width, height, rgb} = await port.pictureHold(2);
  assert(width && height);
  const pixels = Buffer.alloc(width * height);
  for (let i = 0; i < pixels.length; i += 65536)
    (await port.picturePart(i, Math.min(65536, pixels.length-i))).copy(pixels, i);
  await port.picturePart(0, 0);
  const data = Buffer.alloc(pixels.length * 3);
  pixels.forEach((v, i) => rgb.copy(data, i * 3, v * 3, v * 3 + 3));
  writeFileSync(process.argv[2] + "/" + name + ".ppm",
    Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), data]));
  return pixels;
}
async function position(unit) {
  const path = await word(unit + 0x2c);
  const bytes = await port.read(path, 8);
  return [bytes.readUInt16LE(2), bytes.readUInt16LE(6)];
}
async function findWarriv() {
  const buckets = await port.read(0x7a5e70 + 512, 512);
  for (let i = 0; i < 512; i += 4) {
    for (let u = buckets.readUInt32LE(i); u; u = await word(u + 0xe4))
      if (await word(u + 4) === 155) return u;
  }
  throw Error("Warriv absent");
}
try {
  const {scratch} = await port.info();
  await put(scratch, 123);
  assert.equal(await word(scratch), 123);
  const root = 0x7a6a70;
  for (let i = 0; i < 100 && !(await word(root)); i++) await port.wait(1000);
  await port.wait(3000);
  const player = await word(root);
  assert(player);
  for (const open of [true, false]) {
    await port.input(0, 0x49);
    await port.wait(100);
    await port.input(1, 0x49);
    await port.wait(400);
    assert.equal(Boolean(await ui(1)), open);
  }
  console.log("PASS scratch and inventory key");
  // Discard initial synchronization. The quest refresh should elicit a fresh log.
  await port.packets();
  await port.write(scratch, Buffer.of(0x40));
  const sent = await port.call(0x52ae50, {}, [1, 1, scratch]);
  await port.wait(1000);
  const packets = await port.packets();
  console.log("send", sent.eax, "received", packets.map(p => [p[0],p.length]));
  assert(packets.some(p => p[0] === 0x52 && p.length === 42));
  const npc = await findWarriv();
  const start = await position(player), target = await position(npc);
  console.log("start", start, "Warriv", target);
  await shot("start");
  const click = async ([x,y], type) => {
    const sx = (x-y)*16 - (await word(0x7a520c) | 0);
    const sy = (x+y)*8 - (await word(0x7a5208) | 0);
    console.log("click", type, sx, sy);
    await port.call(0x462d00, {ecx:type, edx:sx}, [sy, 0]);
  };
  const near = target.map((v,i) => v + Math.sign(start[i]-v));
  await click(near, 0);
  await port.wait(80);
  await click(near, 2);
  await port.wait(2500);
  const end = await position(player);
  console.log("walk", end);
  assert.notDeepEqual(end, start);
  const distance = p => Math.hypot(p[0]-target[0], p[1]-target[1]);
  assert(distance(end) < distance(start));
  await shot("walk");
  for (let i = 0; i < 3 && !(await ui(8)); i++) {
    if (i === 1) {
      // The first conversation can start with a scrolling introduction.
      await port.input(0, 27);
      await port.wait(100);
      await port.input(1, 27);
      await port.wait(500);
      if (await ui(8)) break;
    }
    await put(root+8, await word(npc+12));
    await put(root+28, 1);
    await put(root+36, 1);
    await click(await position(npc), 0);
    await port.call(0x466de0, {eax:0, ecx:0});
    await port.wait(2500);
  }
  assert(await ui(8), "NPC menu closed");
  const menu = await shot("menu");
  const rows = await word(0x725a74);
  let token;
  for (let i = 0; i < rows; i++) {
    const row = await port.read(0x726c48 + 39*i, 39);
    if (row.readUInt32LE() === 155 && row.readUInt16LE(8) === 0xd35)
      token = row.readUInt32LE(18);
  }
  assert(token);
  const result = await port.call(token);
  await port.wait(500);
  assert.equal(result.eax, 1);
  const talk = await shot("talk");
  assert(!menu.equals(talk));
  console.log("Talk", result.eax, "position", await position(player));
} finally {
  port.close();
}
