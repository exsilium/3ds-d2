// The game's events as D2BS raises them for scripts, made from the packets the game's client
// receives (the port's op 13; third_party/d2bs, D2NetHandlers.cpp and Events.cpp, is what each one
// carries). A listener's answer cannot hold a packet back here, as it can in D2BS: the game has had
// the packet by the time a script hears of it.
import type { ScriptEvent } from "./rpc.ts";

/** The events that come of packets: the port is asked for packets only while one is listened for. */
export const PACKET_EVENTS = ["gamepacket", "chatmsg", "gameevent", "itemaction", "melife", "memana"];

function cstr(b: Buffer, at: number, most: number): string {
  let end = at;
  while (end < b.length && end - at < most && b[end] !== 0) end++;
  return b.toString("latin1", at, end);
}

/** The events of one packet, in D2BS's order: the packet itself, then what its kind means. */
export function packetEvents(p: Buffer, kept: { life: number; mana: number }): ScriptEvent[] {
  const out: ScriptEvent[] = [{ name: "gamepacket", args: [Array.from(p)] }];
  const n = p.length;
  switch (p[0]) {
    case 0x26: {   // ChatEventHandler: the name from byte 10, the words after it
      if (n < 12) break;
      const nameEnd = p.indexOf(0, 10);
      if (nameEnd < 0) break;
      const msgEnd = p.indexOf(0, nameEnd + 1);
      if (msgEnd < 0) break;
      out.push({ name: "chatmsg", args: [p.toString("latin1", 10, nameEnd), p.toString("latin1", nameEnd + 1, msgEnd)] });
      break;
    }
    case 0x2a: {   // NPCTransactionHandler: an item bought or sold (100 + the result)
      if (n < 11) break;
      out.push({ name: "itemaction", args: [p.readUInt32LE(7), 100 + p[2], "", false] });
      break;
    }
    case 0x5a: {   // EventMessagesHandler: a player joined, left, was slain...
      if (n < 40) break;
      const mode = p[1], param1 = p.readUInt32LE(3), param2 = p[7];
      let name1 = cstr(p, 8, 15);
      const name2 = cstr(p, 24, 15);
      if (mode === 0x0a && !name1) name1 = "You";
      out.push({ name: "gameevent", args: [mode, param1, param2, name1, name2] });
      break;
    }
    case 0x18:
    case 0x95: {   // HPMPUpdateHandler: the player's life and mana, when they change
      if (n < 5) break;
      let life = p.readUInt16LE(1), mana = p.readUInt16LE(3);
      if (life & 0x8000) life ^= 0x8000;
      if (mana & 0x8000) mana ^= 0x8000;
      if (mana & 0x4000) mana ^= 0x4000;
      mana = (mana * 2) & 0xffff;
      if (life !== kept.life) {
        kept.life = life;
        out.push({ name: "melife", args: [life] });
      }
      if (mana !== kept.mana) {
        kept.mana = mana;
        out.push({ name: "memana", args: [mana] });
      }
      break;
    }
    case 0x9c:
    case 0x9d: {   // ItemActionHandler: an item appeared, was dropped, picked up, put on... with its code
      if (n < 14) break;
      const mode = p[1], gid = p.readUInt32LE(4), dest = (p[13] & 0x1c) >> 2;
      let off = 0, shift = 0, codeEnd = 0;
      if (dest === 0 || dest === 2) [off, shift, codeEnd] = [15, 4, 20];
      else if (dest === 3 || dest === 4 || dest === 6) {
        if (!((mode === 0 || mode === 2) && dest === 3)) [off, shift, codeEnd] = mode !== 0x0f && mode !== 1 && mode !== 12 ? [17, 0x1c, 25] : [15, 4, 20];
        else [off, shift, codeEnd] = [17, 5, 22];
      }
      let code = "";
      if (codeEnd !== 0 && n >= codeEnd) {
        let v = 0n;
        for (let i = Math.min(8, n - off) - 1; i >= 0; i--) v = (v << 8n) | BigInt(p[off + i]);
        v >>= BigInt(shift);
        for (let i = 0; i < 4; i++) {
          const c = Number((v >> BigInt(8 * i)) & 0xffn);
          if (c === 0 || (i === 3 && c === 0x20)) break;
          code += String.fromCharCode(c);
        }
      }
      out.push({ name: "itemaction", args: [gid, mode, code, p[0] === 0x9d] });
      break;
    }
  }
  return out;
}
