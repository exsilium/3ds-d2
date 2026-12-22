// D2BS's own account of the game, read from its source where it stands (third_party/d2bs): the
// layout of the game's structures (D2Structs.h) and the addresses and conventions of its functions
// and variables (D2Ptrs.h, 1.14d's: offsets from Game.exe's base). Read at run time and not copied
// here, so that D2BS stays the one place they are written down.
import fs from "node:fs";
import path from "node:path";

export interface Field { off: number; size: number; type: string; count: number }
export type Struct = { size: number; fields: Record<string, Field> };
export interface Ptr { kind: "func" | "var" | "asm"; off: number; conv?: "stdcall" | "fastcall" | "cdecl" | "thiscall"; argc?: number; type?: string }

const PRIM: Record<string, number> = {
  BYTE: 1, char: 1, bool: 1, CHAR: 1, UCHAR: 1, uint8_t: 1, int8_t: 1,
  WORD: 2, short: 2, wchar_t: 2, WCHAR: 2, USHORT: 2, uint16_t: 2, int16_t: 2,
  DWORD: 4, int: 4, long: 4, float: 4, BOOL: 4, UINT: 4, LONG: 4, ULONG: 4, unsigned: 4, uint32_t: 4, int32_t: 4, HANDLE: 4, HWND: 4, LPVOID: 4, LPSTR: 4, LPWSTR: 4, size_t: 4,
  double: 8, __int64: 8, INT64: 8, UINT64: 8, ULONGLONG: 8, LONGLONG: 8,
};

function strip(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "");
}

/** The structures of a header, laid out as the 32-bit compiler lays them out. */
export function parseStructs(src: string): { structs: Record<string, Struct>; notes: string[] } {
  const structs: Record<string, Struct> = {};
  const notes: string[] = [];
  // The comments' own offsets ("// 0x1F"), to check the layout against.
  const stated = new Map<string, number>();
  {
    let cur = "";
    for (const line of src.split("\n")) {
      const s = /^\s*struct\s+(\w+)\s*\{/.exec(line);
      if (s) cur = s[1];
      const f = /^\s*[\w\s\*]+?[\s\*](\w+)\s*(?:\[[^\]]*\]\s*)*;\s*\/\/\s*0x([0-9A-Fa-f]+)\b/.exec(line);
      if (f && cur) stated.set(cur + "." + f[1], parseInt(f[2], 16));
    }
  }
  const text = strip(src);
  // pack(1) regions by position
  const packs: { at: number; pack: number }[] = [{ at: 0, pack: 8 }];
  const stack: number[] = [];
  for (const m of text.matchAll(/#pragma\s+pack\s*\(([^)]*)\)/g)) {
    const a = m[1].replace(/\s/g, "");
    let cur = packs[packs.length - 1].pack;
    if (a.startsWith("push")) {
      stack.push(cur);
      const n = /,(\d+)/.exec(a);
      if (n) cur = Number(n[1]);
    } else if (a === "pop") cur = stack.pop() ?? 8;
    else if (/^\d+$/.test(a)) cur = Number(a);
    packs.push({ at: m.index!, pack: cur });
  }
  const packAt = (i: number) => packs.filter((p) => p.at <= i).pop()!.pack;

  const sizeAlign = (type: string, ptr: boolean): { size: number; align: number } | null => {
    if (ptr) return { size: 4, align: 4 };
    const t = type.replace(/\b(unsigned|signed|const|struct|volatile)\b/g, "").trim() || "int";
    if (PRIM[t]) return { size: PRIM[t], align: Math.min(PRIM[t], 8) };
    if (structs[t]) return { size: structs[t].size, align: (structs[t] as any).align ?? 4 };
    return null;
  };

  // A body's members laid out from `base`; returns the size (unpadded) and the largest alignment.
  const layout = (body: string, pack: number, fields: Record<string, Field>, base: number, union: boolean, owner: string): { size: number; align: number } => {
    let off = 0, most = 1, end = 0;
    let i = 0;
    let bits: { type: string; at: number; used: number; size: number } | null = null;   // the bit-field unit being filled
    const place = (size: number, align: number) => {
      const a = Math.min(align, pack);
      most = Math.max(most, a);
      const at = union ? 0 : Math.ceil(off / a) * a;
      if (!union) off = at + size;
      end = Math.max(end, at + size);
      return at;
    };
    while (i < body.length) {
      const rest = body.slice(i);
      const lead = /^\s+/.exec(rest);
      if (lead) { i += lead[0].length; continue; }
      const nested = /^(union|struct)\s*(\w*)\s*\{/.exec(rest);
      if (nested) {
        let depth = 0, j = i + nested[0].length - 1;
        for (; j < body.length; j++) {
          if (body[j] === "{") depth++;
          else if (body[j] === "}" && --depth === 0) break;
        }
        const inner = body.slice(i + nested[0].length, j);
        const tail = /^\s*(\**)\s*(\w*)\s*(\[[^\]]*\])?\s*;/.exec(body.slice(j + 1)) ?? ["", "", ""] as any;
        bits = null;
        if (tail[1]) {   // "struct { ... } * name": a pointer to a structure with no name of its own
          const sub: Record<string, Field> = {};
          const r = layout(inner, pack, sub, 0, nested[1] === "union", owner);
          structs[`${owner}_${tail[2]}`] = { size: Math.ceil(r.size / r.align) * r.align, fields: sub };
          fields[tail[2]] = { off: place(4, 4) + base, size: 4, type: "ptr", count: 1 };
          i = j + 1 + tail[0].length;
          continue;
        }
        tail[1] = tail[2];
        const sub: Record<string, Field> = {};
        const r = layout(inner, pack, sub, 0, nested[1] === "union", owner);
        const padded = Math.ceil(r.size / r.align) * r.align;
        const at = place(padded, r.align);
        for (const [k, f] of Object.entries(sub)) fields[tail[1] ? tail[1] + "." + k : k] = { ...f, off: f.off + at + base };
        if (tail[1]) fields[tail[1]] = { off: at + base, size: padded, type: nested[1], count: 1 };
        i = j + 1 + tail[0].length;
        continue;
      }
      const semi = rest.indexOf(";");
      if (semi < 0) break;
      const decl = rest.slice(0, semi).trim();
      i += semi + 1;
      if (!decl || /^(public|private|protected)\s*:/.test(decl)) continue;
      const fp = /\(\s*[\w\s]*\*\s*(\w+)\s*\)\s*\(/.exec(decl);   // a pointer to a function
      if (fp) { bits = null; fields[fp[1]] = { off: place(4, 4) + base, size: 4, type: "ptr", count: 1 }; continue; }
      if (decl.includes("(")) continue;   // a member function's declaration
      // "TYPE a, *b, c[4]"
      const m = /^(.*?)((?:\*\s*)*\b\w+\s*(?:\[[^\]]*\]\s*)*(?::\s*\d+)?\s*(?:,[\s\S]*)?)$/.exec(decl);
      if (!m) { notes.push(`${owner}: not understood: ${decl}`); continue; }
      const type = m[1].trim();
      for (const part of m[2].split(",")) {
        const d = /^\s*(\**)\s*(\w+)\s*((?:\[[^\]]*\]\s*)*)(?::\s*(\d+))?\s*$/.exec(part);
        if (!d) { notes.push(`${owner}: not understood: ${decl}`); continue; }
        const ptr = d[1].length > 0 || /\*\s*$/.test(type);
        const sa = sizeAlign(type.replace(/\*/g, ""), ptr);
        if (!sa) { notes.push(`${owner}.${d[2]}: unknown type ${type}`); continue; }
        if (d[4] !== undefined) {   // a bit-field: the same type's fields share a unit while they fit
          const width = Number(d[4]);
          if (!bits || bits.type !== type || bits.used + width > 8 * sa.size) bits = { type, at: place(sa.size, sa.align), used: 0, size: sa.size };
          fields[d[2]] = { off: bits.at + base, size: bits.size, type: `bits:${bits.used}:${width}`, count: 1 };
          bits.used += width;
          continue;
        }
        bits = null;
        let count = 1;
        for (const dim of d[3].matchAll(/\[([^\]]*)\]/g)) count *= Number(Function(`"use strict"; return (${dim[1] || 0});`)());
        const at = place(sa.size * count, sa.align);
        fields[d[2]] = { off: at + base, size: sa.size, type: ptr ? "ptr" : type, count };
      }
    }
    return { size: end, align: most };
  };

  for (const m of text.matchAll(/\bstruct\s+(\w+)\s*\{/g)) {
    let depth = 0, j = m.index! + m[0].length - 1;
    for (; j < text.length; j++) {
      if (text[j] === "{") depth++;
      else if (text[j] === "}" && --depth === 0) break;
    }
    const body = text.slice(m.index! + m[0].length, j);
    const fields: Record<string, Field> = {};
    const pack = packAt(m.index!);
    const r = layout(body, pack, fields, 0, false, m[1]);
    const s: Struct = { size: Math.ceil(r.size / r.align) * r.align, fields };
    (s as any).align = r.align;
    structs[m[1]] = s;
  }
  for (const [k, want] of stated) {
    const [s, f] = k.split(".");
    const got = structs[s]?.fields[f];
    if (got && got.off !== want) notes.push(`${k}: laid out at 0x${got.off.toString(16)}, the header's comment says 0x${want.toString(16)}`);
  }
  return { structs, notes };
}

/** D2Ptrs.h: name ("D2CLIENT_GetPlayerUnit", "D2CLIENT_PlayerUnit") to where and how. */
export function parsePtrs(src: string): Record<string, Ptr> {
  const out: Record<string, Ptr> = {};
  const text = strip(src);
  const call = (name: string): { at: number; args: string }[] => {
    const hits: { at: number; args: string }[] = [];
    const re = new RegExp(`\\b${name}\\s*\\(`, "g");
    for (let m; (m = re.exec(text)); ) {
      let depth = 0, j = m.index + m[0].length - 1;
      for (; j < text.length; j++) {
        if (text[j] === "(") depth++;
        else if (text[j] === ")" && --depth === 0) break;
      }
      hits.push({ at: m.index, args: text.slice(m.index + m[0].length, j) });
    }
    return hits;
  };
  const split = (args: string): string[] => {
    const parts: string[] = [];
    let depth = 0, cur = "";
    for (const c of args) {
      if (c === "(") depth++;
      if (c === ")") depth--;
      if (c === "," && depth === 0) { parts.push(cur.trim()); cur = ""; } else cur += c;
    }
    parts.push(cur.trim());
    return parts;
  };
  for (const h of call("FUNCPTR")) {
    const a = split(h.args);
    if (a.length < 5 || !/^\w+$/.test(a[0]) || !/^0x/i.test(a[a.length - 1])) continue;   // (the macro's own definition)
    const params = a.slice(3, a.length - 1).join(",").replace(/^\(|\)$/g, "").trim();
    const argc = !params || /^(void|VOID)$/.test(params) ? 0 : split(params).length;
    const conv = /__fastcall/.test(a[2]) ? "fastcall" : /__stdcall/.test(a[2]) ? "stdcall" : /__thiscall/.test(a[2]) ? "thiscall" : "cdecl";
    out[`${a[0]}_${a[1]}`] = { kind: "func", off: parseInt(a[a.length - 1], 16), conv, argc };
  }
  for (const h of call("VARPTR")) {
    const a = split(h.args);
    if (a.length !== 4 || !/^0x/i.test(a[3])) continue;
    out[`${a[0]}_${a[1]}`] = { kind: "var", off: parseInt(a[3], 16), type: a[2] };
  }
  for (const h of call("ASMPTR")) {
    const a = split(h.args);
    if (a.length !== 3 || !/^0x/i.test(a[2])) continue;
    out[`${a[0]}_${a[1]}`] = { kind: "asm", off: parseInt(a[2], 16) };
  }
  return out;
}

export function loadHeaders(d2bsDir: string) {
  const s = parseStructs(fs.readFileSync(path.join(d2bsDir, "D2Structs.h"), "utf8"));
  const ptrs = parsePtrs(fs.readFileSync(path.join(d2bsDir, "D2Ptrs.h"), "utf8"));
  return { structs: s.structs, notes: s.notes, ptrs };
}
