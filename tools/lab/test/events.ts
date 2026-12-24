// The game's events made from packets, as D2BS makes them.
//   node test/events.ts
import { packetEvents } from "../src/d2bs/events.ts";

let bad = 0;
const eq = (what: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)} for ${JSON.stringify(want)}`}`);
};
const kept = { life: -1, mana: -1 };
const names = (p: Buffer) => packetEvents(p, kept).map((e) => e.name);

// chat: 0x26, ten bytes of head, the name, the words
const chat = Buffer.concat([Buffer.from([0x26, 1, 0, 2, 0, 0, 0, 0, 0, 0]), Buffer.from("Exile\0hello there\0", "latin1")]);
eq("chat", packetEvents(chat, kept)[1], { name: "chatmsg", args: ["Exile", "hello there"] });
eq("a chat cut short is the packet alone", names(chat.subarray(0, 14)), ["gamepacket"]);
// a game event: 0x5a, mode, a word, param1, param2, two names
const ev = Buffer.alloc(40);
ev[0] = 0x5a; ev[1] = 2; ev.writeUInt32LE(7, 3); ev[7] = 1; ev.write("Exile", 8, "latin1"); ev.write("acct", 24, "latin1");
eq("game event", packetEvents(ev, kept)[1], { name: "gameevent", args: [2, 7, 1, "Exile", "acct"] });
// life and mana: said when they change
const hp = Buffer.from([0x95, 0x2c, 0x81, 0x32, 0x80, 0, 0, 0, 0, 0, 0, 0, 0]);
eq("life and mana", packetEvents(hp, kept).slice(1), [{ name: "melife", args: [0x12c] }, { name: "memana", args: [0x64] }]);
eq("the same again says nothing", names(hp), ["gamepacket"]);
// an item on the ground: 0x9c, action 0, its id, and its code four bits into byte 15
const item = Buffer.alloc(24);
item[0] = 0x9c; item[1] = 0; item.writeUInt32LE(0x1234, 4); item[13] = 0;   // dest 0
const code = Buffer.from("rvl ", "latin1").readUInt32LE(0);
item.writeBigUInt64LE(BigInt(code) << 4n, 15);
eq("item action", packetEvents(item, kept)[1], { name: "itemaction", args: [0x1234, 0, "rvl", false] });
eq("the packet comes first, as bytes", packetEvents(Buffer.from([0x01, 2, 3]), kept), [{ name: "gamepacket", args: [[1, 2, 3]] }]);
console.log(bad ? `FAIL: ${bad}` : "PASS");
process.exit(bad ? 1 : 0);
