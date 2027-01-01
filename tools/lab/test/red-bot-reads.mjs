// Run during the bot-reads leg of ctr-run.sh --fixture GAME_DIR bot-reads.
// The full API checks its first stat reads with game calls, refused on this build.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Port, Op, PortError } from "../src/port.ts";

const world = readFileSync(new URL("../../redivivus/scripts/world.txt", import.meta.url), "utf8");
const expectedName = world.match(/^\d+ type (\w+)/m)[1];
const words = (...values) => Buffer.from(Uint32Array.from(values).buffer);
const port = await Port.connect("127.0.0.1", 4777, 120, 500);
const word = async (address) => (await port.read(address, 4)).readUInt32LE();
try {
  const info = await port.info();
  assert.equal(info.scratchSize, 256 << 10);
  await port.write(info.scratch, words(123));
  assert.equal(await word(info.scratch), 123);
  await assert.rejects(port.call(0x625480), PortError); // GetUnitStat is still refused.
  await assert.rejects(port.write(info.scratch + info.scratchSize - 1, words(0)), PortError);
  const root = info.exeBase + 0x3a6a70;
  for (let i = 0; i < 100 && !(await word(root)); i++) await port.wait(1000);
  await port.wait(2000);
  const player = await word(root);
  assert(player, "no player in game");
  const data = await word(player + 0x14);
  const name = (await port.read(data, 16)).toString().split("\0")[0];
  const list = await word(player + 0x5c);
  const vector = list + ((await word(list + 0x10)) >>> 31 ? 0x48 : 0x24);
  const count = (await word(vector + 4)) & 0xffff;
  const bytes = await port.read(await word(vector), count * 8);
  const stats = {};
  for (let i = 0; i < bytes.length; i += 8) {
    if (!bytes.readUInt16LE(i)) stats[bytes.readUInt16LE(i + 2)] = bytes.readInt32LE(i + 4);
  }
  let area = player;
  for (const offset of [0x2c, 0x1c, 0x10, 0x58, 0x1d0]) area = await word(area + offset);
  // A new Barbarian in camp. Stat ids 0–3 are strength, energy, dexterity and vitality.
  assert.deepEqual([name, stats[12], area, stats[0], stats[1], stats[2], stats[3]],
                   [expectedName, 1, 1, 30, 10, 20, 25]);

  // A page starting before the root, followed by another piece in the same response.
  const page = root & ~4095;
  for (const op of [Op.readMany, Op.readChanged, Op.readRuns, Op.readParts]) {
    const many = op === Op.readMany || op === Op.readChanged;
    const sum = op === Op.readChanged ? [0] : [];
    const req = many ? words(2, page, 4096, ...sum, data, 16, ...sum)
                     : words(4096, 1, 1, page, 1).subarray(0, 18); // final count is u16
    const reply = await port.request(op, req);
    assert.equal(reply[0], 0);
    assert.equal(reply.readUInt32LE(1 + root - page), player);
    if (many) {
      assert.equal(reply[4097], 0);
      assert.equal(reply.subarray(4098, 4098 + name.length).toString(), name);
    } else {
      assert.equal((await port.request(op, req))[0], 2); // unchanged
    }
  }
  for (const [op, payload] of [
    [Op.write, words(0, 1)], [Op.call, words(0, 0, 0)],
    [Op.read, words(0x7c0c68, 4)], [Op.read, words(0xfffffffe, 4)],
  ]) await assert.rejects(port.request(op, payload), PortError);
  const batch = await port.request(Op.batch, Buffer.concat([words(1, 9), Buffer.of(Op.write), words(0, 1)]));
  assert.equal(batch[8], 1);
  console.log("PASS held player", name, "level", stats[12], "area", area, "attributes", stats[0], stats[1], stats[2], stats[3]);
} finally {
  port.close();
}
