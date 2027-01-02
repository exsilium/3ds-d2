// A stand-in for the game's bot port, for the engine's own tests: a clock that moves on a wait,
// memory of zeros and functions that return 0 (no player: the game at no menu and in no game).
// The one thing the zeros are not: the launcher's data, answered as the real ports answer it for
// a single-player game (src/game/bot_port.cpp and src/red/red_bot.cpp serve the game's own
// memory, where the launcher has filled it in) — D2LAUNCH_BnData holds a pointer to the BnetData
// record, and the record's realm fields are empty strings: an empty realm name, not a missing
// one (kolbot's NTItemParser.js reads me.realm.toLowerCase() while default.dbj loads, and a real
// single-player session gives it "").
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadHeaders } from "./d2bs/headers.ts";

// The stand-in's own memory map: the exe base its info answers, and where its BnetData record
// stands (any address reads as zeros here; this one is the launcher record's, beyond the image
// and the scratch).
const EXE_BASE = 0x400000;
const BN_DATA_AT = 0x0e000000;
// The address of the D2LAUNCH_BnData pointer variable: its offset from D2Ptrs.h, read where it
// stands (third_party/d2bs), on the stand-in's own exe base. 0 where the headers are not in this
// clone: the stand-in then answers zeros, as before.
let bnDataPtrAt = 0;
try {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const ptr = loadHeaders(path.resolve(here, "../../../third_party/d2bs")).ptrs.D2LAUNCH_BnData;
  if (ptr) bnDataPtrAt = (EXE_BASE + ptr.off) >>> 0;
} catch {
  /* no D2BS's headers here: zeros, as before */
}

export function fakePort(port: number): Promise<net.Server> {
  let now = 1000;
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 4) return;
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) return;
        const op = buf[4], words = buf.subarray(5, 4 + len);
        buf = buf.subarray(4 + len);
        let body: Buffer;
        if (op === 1) {
          body = Buffer.alloc(1 + 24);
          body.writeUInt32LE(1, 1);
          body.writeBigUInt64LE(BigInt(now), 5);
          body.writeUInt32LE(0x06000000, 13);
          body.writeUInt32LE(256 << 10, 17);
          body.writeUInt32LE(EXE_BASE, 21);
        } else if (op === 5) {
          now += Math.max(20, words.readUInt32LE(0));
          body = Buffer.alloc(9);
          body.writeBigUInt64LE(BigInt(now), 1);
        } else if (op === 2) {
          const va = words.readUInt32LE(0), n = words.readUInt32LE(4);
          body = Buffer.alloc(1 + n);   // memory with nothing in it: no player, no game
          // (The launcher's pointer, patched into whatever read covers its four bytes — a page
          // read as often as the word itself. The record it points at reads as zeros, which is
          // what a single-player game's realm fields are: empty strings.)
          if (bnDataPtrAt) {
            for (let at = Math.max(va, bnDataPtrAt); at < Math.min(va + n, bnDataPtrAt + 4); at++) {
              body[1 + at - va] = (BN_DATA_AT >>> (8 * (at - bnDataPtrAt))) & 0xff;
            }
          }
        } else if (op === 4) {
          body = Buffer.alloc(9);
        } else if (op === 6 || op === 3 || op === 8) {
          body = Buffer.from([0]);
        } else {
          body = Buffer.from([1]);
        }
        const head = Buffer.alloc(4);
        head.writeUInt32LE(body.length, 0);
        sock.write(Buffer.concat([head, body]));
      }
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
