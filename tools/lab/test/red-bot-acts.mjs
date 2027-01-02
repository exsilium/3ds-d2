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
    for (let u = buckets.readUInt32LE(i); u;) {
      const unit = await port.read(u, 0xe8);
      if (unit.readUInt32LE(4) === id) return u;
      u = unit.readUInt32LE(0xe4);
    }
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
const root = 0x7a6a70;
let clock = 0;
async function until(label, probe, limit = 5000, interval = 100) {
  const started = clock;
  try {
    for (;;) {
      const result = await probe();
      if (result) return result;
      if (clock - started >= limit) throw Error("timeout waiting for " + label);
      clock = await port.wait(interval);
    }
  } finally {
    console.log("wait", label, clock - started, "game ms");
  }
}

const cell = ([x, y]) => y * 65536 + x;
const point = key => [key & 65535, key >>> 16];
const distance = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
const seen = new Set();
const failed = new Set();
const mapped = new Set();
const open = new Set();
const visited = [];

// Remember unloaded ground too, so backtracking won't make it look unexplored.
async function camp() {
  const act = await word(0x7a0634);
  for (let room = await word(act + 0x10); room; room = await word(room + 0x7c)) {
    const header = await port.read(room, 0x80);
    const ex = header.readUInt32LE(0x10);
    if (!ex) continue;
    const grid = header.readUInt32LE(0x20);
    const bounds = header.subarray(0x4c, 0x5c);
    const id = bounds.toString("hex");
    if (mapped.has(id)) continue;
    const level = await word(ex + 0x58);
    const town = level && await word(level + 0x1d0) === 1;

    const [x,y,w,h] = [0,4,8,12].map(i => bounds.readUInt32LE(i));
    assert(w && h && w*h <= 65536);
    let flags;
    if (town && grid) {
      const map = await word(grid + 0x20);
      flags = Buffer.alloc(w*h*2);
      for (let i = 0; i < flags.length; i += 4096)
        (await port.read(map+i, Math.min(4096, flags.length-i))).copy(flags, i);
    }
    for (let i = 0; i < w*h; i++) {
      const key = cell([x + i%w, y + Math.floor(i/w)]);
      seen.add(key);
      // Cache static obstacles only. NPCs move between held reads.
      if (flags && !(flags.readUInt16LE(i*2) & 0x0c21)) {
        open.add(key);
      }
    }
    if (flags) mapped.add(id);
  }
  for (const key of failed) open.delete(key);
}

// Breadth first to a reachable neighbour of the NPC, or the nearest
// walkable edge facing unseen ground. Only send the on-screen prefix.
async function waypoint(here, target) {
  await camp();
  visited.push(here);
  const start = cell(here), queue = [start], parent = new Map([[start, null]]);
  let best = start, score = Infinity;
  for (const key of queue) {
    const pos = point(key);
    const neighbours = [key+1, key-1, key+65536, key-65536];
    if (target) {
      const d = distance(pos, target);
      if (d < score) { best = key; score = d; }
      if (d <= 2) break;
    } else {
      if (key !== start && neighbours.some(k => !seen.has(k))) {
        best = key;
        break;
      }
      // Client terrain can be present before the server unit appears.
      // Cover the least visited ground if the entire boundary is known.
      const coverage = Math.min(...visited.map(p => distance(p, pos)));
      if (-coverage < score) { best = key; score = -coverage; }
    }
    for (const next of neighbours) {
      if (!open.has(next) || parent.has(next)) continue;
      parent.set(next, key);
      queue.push(next);
    }
  }
  assert(best !== start, "no reachable camp route from " + here + " toward " + (target || "unseen ground"));
  const path = [];
  for (let k = best; k !== start; k = parent.get(k)) path.push(k);
  return point(path[Math.max(0, path.length-16)]);
}

async function screen([x,y]) {
  return [(x-y)*16 - (await word(0x7a520c) | 0), (x+y)*8 - (await word(0x7a5208) | 0)];
}
const visible = ([x,y]) => x >= 8 && x < 792 && y >= 12 && y < 588;
async function click([x,y], type) {
  assert(visible([x,y]), "off screen " + [x,y]);
  await port.call(0x462d00, {ecx:type, edx:x}, [y, 0]);
}
const clearSelection = () => port.call(0x466de0, {eax:0, ecx:0});
async function walk(player, here, step) {
  const xy = await screen(step);
  await clearSelection();
  await click(xy, 0);
  await click(xy, 2);
  let moving = false;
  await until("walk to " + step + " or return to idle", async () => {
    const mode = await word(player+16);
    moving ||= [2,3,6].includes(mode);
    const at = await position(player);
    if (distance(at, step) <= 1 || ((moving || distance(at, here)) && [1,5].includes(mode))) return true;
    return false;
  }, 4500).catch(error => {
    if (!error.message.startsWith("timeout waiting for walk")) throw error;
    failed.add(cell(step));
    console.log("blocked", step);
  });
}

async function approach(player, id, name, requireWalk = false) {
  const start = await position(player);
  for (let i = 0; i < 32; i++) {
    const unit = await findNpc(id);
    const here = await position(player), target = unit && await position(unit);
    console.log("approach", here, name, target || "unloaded");
    if (target && distance(here, target) <= 8 && visible(await screen(target)) &&
        (!requireWalk || distance(here, target) < distance(start, target))) {
      console.log(name, target);
      return unit;
    }
    await walk(player, here, await waypoint(here, target));
  }
  throw Error("could not approach " + name);
}

async function interact(npc, name) {
  await put(root+8, await word(npc+12));
  await put(root+28, 1);
  await put(root+36, 1);
  assert.equal(await call(0x467a10), npc, "NPC selection");
  await click(await screen(await position(npc)), 0);
  await clearSelection();
  await until(name + " menu", async () => {
    if (await ui(8)) return true;
    if (await call(0x4a17d0, 0)) console.log("dismissed", name, "speech", clock);
    return false;
  }, 8000);
}

try {
  const {scratch, now} = await port.info();
  clock = now;
  await put(scratch, 123);
  assert.equal(await word(scratch), 123);
  const player = await until("player idle in camp with camera centred", async () => {
    const u = await word(root);
    if (!u || await word(u+16) !== 5 || !await word(u+0x2c)) return false;
    return visible(await screen(await position(u))) && u;
  }, 90000, 500);
  for (const open of [true, false]) {
    await port.input(0, 0x49);
    await until("inventory " + (open ? "open" : "closed"), async () => Boolean(await ui(1)) === open);
    await port.input(1, 0x49);
    assert.equal(await fast(0x4538d0, 1), await ui(1));
  }
  console.log("PASS scratch and inventory key");
  await checkStats(player, scratch);
  // Discard initial synchronization. The quest refresh should elicit a fresh log.
  await port.packets();
  await port.write(scratch, Buffer.of(0x40));
  const sent = await port.call(0x52ae50, {}, [1, 1, scratch]);
  await until("quest log after send " + sent.eax, async () =>
    (await port.packets()).some(p => p[0] === 0x52 && p.length === 42));
  const start = await position(player);
  await shot("start");
  const npc = await approach(player, 155, "Warriv", true);
  assert.notDeepEqual(await position(player), start);
  await shot("walk");
  await interact(npc, "Warriv");
  const menu = await shot("menu");
  const trade = await tokenFor(148, 1, 0xd44);
  assert(trade);
  assert.equal(await call(trade), 0, "Trade must fail with Warriv");
  const token = await tokenFor(155, 0, 0xd35);
  assert(token);
  const result = await port.call(token);
  assert.equal(result.eax, 1);
  await until("Talk submenu drawn", async () => {
    const pixels = await shot("talk");
    return !menu.equals(pixels) && pixels;
  });
  console.log("Talk", result.eax, "position", await position(player));
  await call(0x4b3f10);
  await until("Warriv menu closed", async () => !await ui(8));
  const akara = await approach(player, 148, "Akara");
  await interact(akara, "Akara");
  assert.equal(await call(token), 0, "Talk must fail with Akara");
  assert.equal(await call(trade), 1);
  const {inv, item} = await until("shop open with merchant stock", async () => {
    if (!await ui(12)) return false;
    const inv = await word(akara + 0x60);
    const item = inv && await call(0x63b2c0, inv);
    return item && {inv, item};
  });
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
  await until("shop and NPC menu closed", async () => !await ui(12) && !await ui(8));
  await call(0x4b4620);
  await until("inventory closed and cursor empty", async () => !await ui(1) && !await call(0x4680a0));
  await shot("clear");
  console.log("PASS shop, NPC menu and inventory closed, cursor empty");
} finally {
  console.log("controller closing after", port.requests, "requests");
  port.close();
}
