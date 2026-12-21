// The game's picture as files: a PNG of its 8-bit picture with its palette (no conversion, a few
// tens of KiB), and several of them as one animated PNG, which a browser plays (a run's clips).
// With what Node has: zlib and a CRC.
import zlib from "node:zlib";

export interface Picture {
  width: number;
  height: number;
  rgb: Buffer;      // 256 x (r, g, b)
  pixels: Buffer;   // width x height, the top row first
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** A picture's rows, each with PNG's filter byte (none), deflated. */
function rows(p: Picture): Buffer {
  const raw = Buffer.alloc((p.width + 1) * p.height);
  for (let y = 0; y < p.height; y++) p.pixels.copy(raw, y * (p.width + 1) + 1, y * p.width, (y + 1) * p.width);
  return zlib.deflateSync(raw, { level: 6 });
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function header(p: Picture): Buffer {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(p.width, 0);
  b.writeUInt32BE(p.height, 4);
  b[8] = 8;    // bits
  b[9] = 3;    // a palette's
  return chunk("IHDR", b);
}

/** As png(), with the palette's first colour see-through (a sprite on nothing). */
export function pngClear(p: Picture): Buffer {
  return Buffer.concat([SIGNATURE, header(p), chunk("PLTE", p.rgb.subarray(0, 768)), chunk("tRNS", Buffer.from([0])), chunk("IDAT", rows(p)), chunk("IEND", Buffer.alloc(0))]);
}

export function png(p: Picture): Buffer {
  return Buffer.concat([SIGNATURE, header(p), chunk("PLTE", p.rgb.subarray(0, 768)), chunk("IDAT", rows(p)), chunk("IEND", Buffer.alloc(0))]);
}

/** The frames as one animated PNG, each shown `ms`; the first frame's palette for all (a game's palette holds within a scene). */
export function apng(frames: Picture[], ms: number): Buffer {
  const first = frames[0];
  const parts: Buffer[] = [SIGNATURE, header(first), chunk("PLTE", first.rgb.subarray(0, 768))];
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(frames.length, 0);
  actl.writeUInt32BE(0, 4);   // for ever
  parts.push(chunk("acTL", actl));
  let seq = 0;
  frames.forEach((f, i) => {
    const fc = Buffer.alloc(26);
    fc.writeUInt32BE(seq++, 0);
    fc.writeUInt32BE(first.width, 4);
    fc.writeUInt32BE(first.height, 8);
    fc.writeUInt16BE(ms, 20);
    fc.writeUInt16BE(1000, 22);
    parts.push(chunk("fcTL", fc));
    const data = rows(f.width === first.width && f.height === first.height ? f : first);
    if (i === 0) parts.push(chunk("IDAT", data));
    else {
      const n = Buffer.alloc(4);
      n.writeUInt32BE(seq++, 0);
      parts.push(chunk("fdAT", Buffer.concat([n, data])));
    }
  });
  parts.push(chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}
