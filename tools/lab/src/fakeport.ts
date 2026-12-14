// A stand-in for the game's bot port, for the engine's own tests: a clock that moves on a wait,
// memory of zeros and functions that return 0 (no player: the game at no menu and in no game).
import net from "node:net";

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
          body.writeUInt32LE(0x400000, 21);
        } else if (op === 5) {
          now += Math.max(20, words.readUInt32LE(0));
          body = Buffer.alloc(9);
          body.writeBigUInt64LE(BigInt(now), 1);
        } else if (op === 2) {
          body = Buffer.alloc(1 + words.readUInt32LE(4));   // memory with nothing in it: no player, no game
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
