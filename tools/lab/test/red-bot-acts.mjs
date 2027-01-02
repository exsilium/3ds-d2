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
async function findNpc(id) {
  const buckets = await port.read(0x7a5e70 + 512, 512);
  for (let i = 0; i < 512; i += 4) {
    for (let u = buckets.readUInt32LE(i); u; u = await word(u + 0xe4))
      if (await word(u + 4) === id) return u;
  }
  return 0;
}
const call = async (va, ...args) => (await port.call(va, {}, args)).eax;
const fast = async (va, ecx, edx = 0, ...args) => (await port.call(va, {ecx, edx}, args)).eax;
async function tokenFor(id, slot, label) {
  const rows = await word(0x725a74);
  for (let i = 0; i < rows; i++) {
    const row = await port.read(0x726c48 + 39*i, 39);
    if (row.readUInt32LE() === id && row.readUInt16LE(8+2*slot) === label)
      return row.readUInt32LE(18+4*slot);
  }
  throw Error("missing menu option " + id);
}
async function checkStats(player, scratch) {
  assert.equal(await call(0x463dd0), player);
  assert.deepEqual([await fast(0x45adf0, player), await fast(0x45ae20, player)], await position(player));
  assert(await call(0x620bb0, player));
  assert(await call(0x61aaf0, 1));
  assert(await call(0x61db70, 1));
  const stats = await word(player + 0x5c);
  const vector = stats + ((await word(stats + 16)) & 0x80000000 ? 0x48 : 0x24);
  const at = await word(vector), count = (await word(vector+4)) & 0xffff;
  const entries = await port.read(at, count * 8);
  const values = new Map();
  for (let i = 0; i < count; i++) {
    const key = entries.readUInt32LE(8*i);
    if (!(key & 0xffff)) values.set(key >>> 16, entries.readUInt32LE(8*i + 4));
  }
  for (const id of [0, 1, 2, 3, 12]) {
    assert(values.get(id) > 0);
    assert.equal(await call(0x625480, player, id, 0), values.get(id));
  }
  assert.equal(await call(0x625480, scratch, 0, 0), 0);
  assert.equal(await call(0x63b2c0, scratch), 0);
  assert.equal(await call(0x6442a0, player, scratch, 1), 0);
  console.log("PASS five stats match held reads, invalid pointers refused");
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
    assert.equal(await fast(0x4538d0, 1), await ui(1));
  }
  console.log("PASS scratch and inventory key");
  await checkStats(player, scratch);
  // Discard initial synchronization. The quest refresh should elicit a fresh log.
  await port.packets();
  await port.write(scratch, Buffer.of(0x40));
  const sent = await port.call(0x52ae50, {}, [1, 1, scratch]);
  await port.wait(1000);
  const packets = await port.packets();
  console.log("send", sent.eax, "received", packets.map(p => [p[0],p.length]));
  assert(packets.some(p => p[0] === 0x52 && p.length === 42));
  const npc = await findNpc(155);
  assert(npc, "Warriv absent");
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
  async function interact(npc) {
    for (let i = 0; i < 3 && !(await ui(8)); i++) {
      await put(root+8, await word(npc+12));
      await put(root+28, 1);
      await put(root+36, 1);
      assert.equal(await call(0x467a10), npc, "NPC selection");
      await click(await position(npc), 0);
      await port.call(0x466de0, {eax:0, ecx:0});
      await port.wait(2500);
      // A greeting and quest speech may precede the menu. Dismiss
      // each text box without sending Escape to the game menu.
      for (let j = 0; j < 5 && !(await ui(8)); ++j) {
        const closed = await call(0x4a17d0, 0);
        console.log("dismiss speech", closed);
        await port.wait(500);
        if (!closed) break;
      }
    }
    assert(await ui(8), "NPC menu closed");
  }
  await interact(npc);
  const menu = await shot("menu");
  const trade = await tokenFor(148, 1, 0xd44);
  assert(trade);
  assert.equal(await call(trade), 0, "Trade must fail with Warriv");
  const token = await tokenFor(155, 0, 0xd35);
  assert(token);
  const result = await port.call(token);
  await port.wait(500);
  assert.equal(result.eax, 1);
  const talk = await shot("talk");
  assert(!menu.equals(talk));
  console.log("Talk", result.eax, "position", await position(player));
  await call(0x4b3f10);
  await port.wait(600);
  assert.equal(await ui(8), 0);
  // The eastern rooms can still be unloaded at Warriv. Head across
  // camp until Akara enters the unit table, then follow her live path.
  let akara;
  const east = [target[0] + 60, target[1] - 30];
  // A selected unit outside the viewport fails the client's hit test.
  // Keep each walk on screen and recompute from the actual landing point.
  let stuck = 0;
  for (let i = 0; i < 16; ++i) {
    akara = await findNpc(148);
    const here = await position(player), goal = akara ? await position(akara) : east;
    console.log("approach", here, "Akara", goal);
    const dx = goal[0] - here[0], dy = goal[1] - here[1];
    if (akara && Math.abs(dx) + Math.abs(dy) <= 12) break;
    assert(dx || dy, "Akara absent in east camp");
    const scale = 16 / (Math.abs(dx) + Math.abs(dy));
    const step = [here[0] + Math.round(dx*scale), here[1] + Math.round(dy*scale)];
    if (stuck) step[stuck % 2] += stuck > 2 ? -6 : 6;
    await port.call(0x466de0, {eax:0, ecx:0});
    await click(step, 0);
    await port.wait(80);
    await click(step, 2);
    await port.wait(2200);
    const next = await position(player);
    stuck = next.every((v, j) => v === here[j]) ? stuck + 1 : 0;
    assert(stuck < 5, "walk to Akara stalled");
  }
  assert(akara, "Akara absent");
  await interact(akara);
  assert.equal(await call(token), 0, "Talk must fail with Akara");
  assert.equal(await call(trade), 1);
  const inv = await word(akara + 0x60);
  assert(inv);
  let item;
  for (let i = 0; i < 12 && !item; ++i) {
    await port.wait(300);
    item = await call(0x63b2c0, inv);
  }
  assert(await ui(12), "shop closed");
  assert(item, "empty merchant inventory");
  assert.equal(item, await word(inv + 12));
  assert.equal(await word(item), 4);
  assert.equal(await word((await word(item + 0x14)) + 0x84), akara);
  assert(await call(0x63dfa0, item));
  assert(await call(0x6335f0, await word(item + 4)));
  await port.write(scratch, Buffer.alloc(512));
  await fast(0x48c060, item, scratch, 256);
  const name = (await port.read(scratch, 512)).toString("utf16le").split("\0")[0];
  assert(name.length > 0 && name.length < 256);
  const quest = await word(0x7c0d43);
  const difficulty = await call(0x44dcd0);
  const price = await call(0x62fdc0, player, item, difficulty, quest, 148, 0);
  assert((price | 0) > 0);
  console.log("PASS Trade, stock owner, item name and positive buy price");
  await shot("trade");
  await call(0x4b3f10);
  await port.wait(600);
  await call(0x4b4620);
  await port.wait(400);
  for (const index of [1, 8, 12]) assert.equal(await ui(index), 0);
  assert.equal(await call(0x4680a0), 0);
  await shot("clear");
  console.log("PASS shop, NPC menu and inventory closed, cursor empty");
} finally {
  port.close();
}
