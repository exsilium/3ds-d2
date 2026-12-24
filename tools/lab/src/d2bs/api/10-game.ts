// The game as the interface's own files reach it: its structures and addresses by the names D2BS
// gives them (third_party/d2bs, D2Structs.h and D2Ptrs.h, read where they stand), so that what
// D2BS's C++ does to the game reads the same here.
//
//   d2.fn("D2COMMON_GetUnitStat", unit, stat, 0)     the game's function, by its convention
//   d2.va("D2CLIENT_PlayerUnit")                     a variable's address;  d2.var32(name): its 32 bits
//   d2.view("UnitAny", ptr).dwMode                   a structure's field;   .$("pPath"): the field's address
//   d2.off("Level", "dwLevelNo")                     a field's offset
//   d2.tmp(n)                                        n bytes of the game's memory to hand to a function
declare const __d2: any;

(function () {
  const d2 = __d2;
  const H = JSON.parse(d2.headers);
  const base: number = d2.exeBase;
  d2.S = H.structs;
  d2.P = H.ptrs;

  const ptr = function (name: string) {
    const p = H.ptrs[name];
    if (!p) throw new Error("D2BS has no pointer named " + name);
    return p;
  };
  d2.va = function (name: string): number { return (base + ptr(name).off) >>> 0; };
  d2.var32 = function (name: string): number { return d2.u32(d2.va(name)); };
  d2.setVar32 = function (name: string, v: number) { d2.w32(d2.va(name), v); };
  /** The game's function at an address: registers ({ecx, edx, eax, ebx, esi, edi}) and stack arguments. eax. */
  // The game's functions that only look: they change none of the game's memory, so what a script
  // has read stays true across them (every other call drops it: ten pages read again for each call
  // of a town's first minute, before this). By D2BS's names; the ones that fill a buffer of the
  // game's or build something are not among them.
  const notPure: Record<string, boolean> = { GetItemName: true, GetUnitName_I: true, GetLevel: true, GetQuestInfo: true, GetMercUnit: true, GetGlobalMessage: true };
  const pureAt: Record<number, boolean> = {};
  const uiVarAt = H.ptrs.D2CLIENT_GetUiVar_I ? (base + H.ptrs.D2CLIENT_GetUiVar_I.off) >>> 0 : 0;
  const unitNameAt = H.ptrs.D2CLIENT_GetUnitName_I ? (base + H.ptrs.D2CLIENT_GetUnitName_I.off) >>> 0 : 0;
  for (const name of Object.keys(H.ptrs)) {
    const m = /^D2[A-Z]+_((?:Get|Check|Test|Find)\w*)$/.exec(name);
    if (m && !notPure[m[1]] && H.ptrs[name].kind !== "var") pureAt[(base + H.ptrs[name].off) >>> 0] = true;
  }
  d2.callAt = function (va: number, regs: any, args: number[]): number {
    const r = regs || {};
    const n = (x: any) => (x === undefined || x === null ? null : x >>> 0);
    va >>>= 0;
    // D2CLIENT_GetUiVar_I (0x4538d0): a word of the client's table of what is open, for a number under 0x26.
    if (va === uiVarAt && r.ecx !== undefined && r.ecx !== null && (r.ecx >>> 0) < 0x26) return d2.u32(0x7a27c0 + 4 * (r.ecx >>> 0));
    if (va === unitNameAt) {
      // A unit's name comes in a buffer of the game's own that each call fills again: only that
      // buffer's pages are read anew.
      const at = d2.call(va, n(r.eax), n(r.ecx), n(r.edx), n(r.ebx), n(r.esi), n(r.edi), "[]", true);
      if (at) d2.forget(at, 512);
      return at;
    }
    return d2.call(va, n(r.eax), n(r.ecx), n(r.edx), n(r.ebx), n(r.esi), n(r.edi), JSON.stringify((args || []).map((a) => a >>> 0)), pureAt[va] === true);
  };
  // D2CLIENT_GetUnitX/Y, the most called of all, are a look at the unit's path: done here as reads.
  const unitXY = function (unit: number, y: boolean): number {
    const u = d2.view("UnitAny", unit);
    if (!u || !u.pPath) return 0;
    if (u.dwType === 0 || u.dwType === 1 || u.dwType === 3) return d2.u16(u.pPath + (y ? 6 : 2));
    return d2.u32(u.pPath + (y ? 0x10 : 0x0c));
  };
  /** A function D2BS names, called by the convention its declaration has. */
  const itemText = new Map<number, number>();
  let statChecks = 0, statFast = true;
  const unitStat = function (unit: number, stat: number, layer: number): number {
    if (!unit) return 0;
    const list = d2.u32(unit + 0x5c);
    if (!list) return 0;
    const tables = d2.u32(0x744304);
    if (stat < 0 || stat >= d2.i32(tables + 0xbd4)) return 0;
    const cost = (d2.u32(tables + 0xbcc) + stat * 0x144) >>> 0;
    if (!cost) return 0;
    const whole = (d2.u32(list + 0x10) & 0x80000000) !== 0;
    const vec = list + (whole ? 0x48 : 0x24);
    const at = d2.u32(vec), count = d2.i16(vec + 4);
    const key = ((stat << 16) | (layer & 0xffff)) >>> 0;
    let lo = 0, hi = count - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, k = d2.u32(at + 8 * mid);
      if (k === key) { found = mid; break; }
      if (k < key) lo = mid + 1; else hi = mid - 1;
    }
    if (found < 0) return 0;
    let value = d2.i32(at + 8 * found + 4);
    // A stat with a least value (a player's or a monster's): what is under it reads as the least.
    if ((d2.u8(cost + 5) & d2.u8(0x6ce270)) && whole) {
      const owner = d2.u32(list + 0x44);
      if (owner && (d2.u32(owner) === 0 || d2.u32(owner) === 1)) {
        const least = d2.i32(cost + 0x2c);
        if (value < least) value = least << (d2.u8(cost + 0x18) & 31);
      }
    }
    return value >>> 0;
  };
  // The game's functions that only look something up, done here on what is read: each was a round
  // trip to the game, and a SoloPlay run asked 545,000 of them in 28 minutes (242,000 stat lists,
  // 116,000 copies of one, 36,000 times the difficulty, 25,000 quest flags), which is why the lane's
  // clock ran at half the wall's under it. As 1.14d has them:
  //   D2CLIENT_GetDifficulty (0x44dcd0): the byte at 0x7a060c.
  //   D2CLIENT_GetQuestInfo (0x4b32d0): the word at 0x7c0d43.
  //   D2COMMON_GetQuestFlag (0x65c310): bit act * 16 + quest of the info's buffer (0x410b30, by its table of masks).
  //   D2COMMON_GetStatList (0x6257d0): the unit's lists (those of a state at +0x40, the others at +0x3c)
  //   walked by +0x2c for the one of that state whose flags have what is asked.
  const statList = function (unit: number, state: number, flags: number): number {
    if (!unit) return 0;
    const list = d2.u32(unit + 0x5c);
    if (!list || !(d2.u32(list + 0x10) & 0x80000000)) return 0;
    let at = d2.u32(list + 0x3c);
    if (flags & 0x2000) {
      at = d2.u32(list + 0x40);
      flags &= 0xffffdfff;
    }
    for (let n = 0; at && n < 4096; n++) {
      if (d2.u32(at + 0x14) === (state >>> 0) && (!flags || (d2.u32(at + 0x10) & flags))) return at;
      at = d2.u32(at + 0x2c);
    }
    return 0;
  };
  let listChecks = 0, listFast = true;
  d2.fn = function (name: string, ...args: any[]): number {
    if (name === "D2CLIENT_GetDifficulty") return d2.u8(0x7a060c);
    if (name === "D2COMMON_GetItemFromInventory") {   // (0x63b2c0: an inventory's first item, if it is one: its mark is 0x01020304)
      const inv = Number(args[0]) >>> 0;
      return inv && d2.u32(inv) === 0x01020304 ? d2.u32(inv + 0x0c) : 0;
    }
    if (name === "D2CLIENT_GetQuestInfo") return d2.u32(0x7c0d43);
    if (name === "D2COMMON_GetQuestFlag") {
      const info = Number(args[0]) >>> 0, bit = ((Number(args[1]) | 0) * 16 + (Number(args[2]) | 0)) | 0;
      if (info && bit >= 0) return d2.u8(d2.u32(info) + (bit >> 3)) & d2.u32(0x6ce268 + 4 * (bit & 7)) ? 1 : 0;
      // (no info: the game's own word on it, which is its end)
    }
    if (name === "D2COMMON_GetStatList" && listFast) {
      const unit = Number(args[0]) >>> 0, state = Number(args[1]) >>> 0, flags = Number(args[2]) >>> 0;
      if (listChecks < (d2.far ? 10 : 100)) {   // the first few against the game's own, both of one moment
        listChecks++;
        d2.hold();
        let mine = 0, game = 0;
        try {
          d2.fresh();
          mine = statList(unit, state, flags);
          game = d2.callAt((base + ptr(name).off) >>> 0, null, [unit, state, flags]) >>> 0;
        } finally {
          d2.unhold();
        }
        if (game !== mine) {
          listFast = false;
          d2.log("[lab] the stat list found differs from the game's function's (unit " + unit.toString(16) + ": " + mine.toString(16) + " against " + game.toString(16) + "): the game is asked from here on");
        }
        return game;
      }
      return statList(unit, state, flags);
    }
    if (name === "D2CLIENT_GetUnitX") return unitXY(Number(args[0]) || 0, false);
    if (name === "D2CLIENT_GetUnitY") return unitXY(Number(args[0]) || 0, true);
    if (name === "D2COMMON_GetItemText") {   // a row of the game's item table: where it is does not change
      const no = Number(args[0]) || 0;
      let row = itemText.get(no);
      if (row === undefined) itemText.set(no, (row = d2.callAt((base + ptr(name).off) >>> 0, null, [no])));
      return row;
    }
    if (name === "D2COMMON_GetUnitStat") {
      // The most called of the game's functions (a script asks a unit's life at every turn): what
      // it does (0x625480 and 0x624f60 of 1.14d) is a search of the unit's list of stats, done
      // here on what is read. The first few hundred answers are checked against the game's own.
      const unit = Number(args[0]) || 0, stat = Number(args[1]) | 0, layer = Number(args[2]) || 0;
      // (Each check is three round trips: forty of them where the game is far, in place of four hundred
      // in every script's thread: the lab's own record spent its first ten looks on them.)
      if (statChecks < (d2.far ? 40 : 400)) {
        statChecks++;
        // (Both looks with the game waiting: beside a running game the two would see different moments.)
        // (... and both of this moment: read from what was kept from before the game was asked to
        // wait, a mana that had grown by one since made the two differ, and every stat was then
        // asked of the game for the rest of the run, 3,000 round trips of a far game.)
        d2.hold();
        let mine = 0, game = 0;
        try {
          d2.fresh();
          mine = unitStat(unit, stat, layer);
          game = d2.callAt((base + ptr(name).off) >>> 0, null, [unit, stat, layer]);
        } finally {
          d2.unhold();
        }
        if (game !== mine) {
          statChecks = 1e9;
          statFast = false;
          d2.log("[lab] the stat read differs from the game's function (unit " + unit.toString(16) + " stat " + stat + ": " + mine + " against " + game + "): the game is asked from here on");
        }
        return game;
      }
      return statFast ? unitStat(unit, stat, layer) : d2.callAt((base + ptr(name).off) >>> 0, null, [unit, stat, layer]);
    }
    if (name === "D2CLIENT_GetMonsterOwner" || name === "D2CLIENT_GetUnitHPPercent") {
      // 0x479150 and 0x479080: the client's list of the party's pets and hirelings, looked through
      // for a unit's id: its owner's id (or -1), its life in a hundred (or 0).
      const id = (Number(args[0]) || 0) >>> 0;
      for (let node = d2.u32(0x7bb5bc), i = 0; node && i < 4096; node = d2.u32(node + 0x30), i++) {
        if (d2.u32(node + 8) === id) return d2.u32(node + (name === "D2CLIENT_GetMonsterOwner" ? 0x0c : 0x1c));
      }
      return name === "D2CLIENT_GetMonsterOwner" ? 0xffffffff : 0;
    }
    if (name === "D2COMMON_GetUnitState") {
      // 0x639df0 and 0x625b70: a bit of the unit's states, for a player, a monster or a missile.
      const unit = Number(args[0]) || 0, state = Number(args[1]) | 0;
      if (!unit) return 0;
      const type = d2.i32(unit);
      if (type < 0 || (type > 1 && type !== 3)) return 0;
      if (state < 0 || state >= d2.i32(d2.u32(0x744304) + 0xc4)) return 0;
      const list = d2.u32(unit + 0x5c);
      if (!list || !(d2.u32(list + 0x10) & 0x80000000)) return 0;
      return (d2.u32(d2.u32(list + 0x58) + 4 * (state >> 5)) & d2.u32(0x6ce268 + 4 * (state & 31))) >>> 0;
    }
    if (name === "D2COMMON_GetNextItemFromInventory") {   // the next of an inventory's items: the item's own link
      const item = d2.view("UnitAny", Number(args[0]) || 0);
      const data = item && item.dwType === 4 ? d2.view("ItemData", item.pItemData) : null;
      return data ? data.pNextInvItem : 0;
    }
    const p = ptr(name);
    const a = args.map((x) => (typeof x === "boolean" ? (x ? 1 : 0) : (Number(x) || 0)));
    const va = (base + p.off) >>> 0;
    if (p.conv === "fastcall") return d2.callAt(va, { ecx: a[0] || 0, edx: a[1] || 0 }, a.slice(2));
    if (p.conv === "thiscall") return d2.callAt(va, { ecx: a[0] || 0 }, a.slice(1));
    return d2.callAt(va, null, a);
  };
  d2.fnSigned = function (name: string, ...args: any[]): number { return d2.fn(name, ...args) | 0; };

  d2.off = function (struct: string, field: string): number {
    const s = H.structs[struct];
    if (!s || !s.fields[field]) throw new Error("D2BS has no " + struct + "." + field);
    return s.fields[field].off;
  };
  d2.sizeOf = function (struct: string): number { return H.structs[struct].size; };

  const SIGNED: Record<string, boolean> = { int: true, long: true, short: true, char: true, LONG: true, int32_t: true, int16_t: true, int8_t: true };
  const classes: Record<string, any> = {};
  const viewClass = function (struct: string) {
    if (classes[struct]) return classes[struct];
    const s = H.structs[struct];
    if (!s) throw new Error("D2BS has no structure named " + struct);
    const View: any = function (this: any, va: number) { this.$va = va >>> 0; };
    View.prototype.$ = function (field: string) { return (this.$va + s.fields[field].off) >>> 0; };
    View.prototype.$struct = struct;
    for (const name of Object.keys(s.fields)) {
      if (name.indexOf(".") >= 0) continue;
      const f = s.fields[name];
      const bits = /^bits:(\d+):(\d+)$/.exec(f.type);
      const base1 = f.type.replace(/\b(unsigned|signed|const|struct)\b/g, "").trim();
      const signed = SIGNED[base1] && !/unsigned/.test(f.type);
      let get: (this: any) => any;
      if (bits) {
        const shift = Number(bits[1]), mask = (1 << Number(bits[2])) - 1;
        get = function () { return ((f.size === 1 ? d2.u8(this.$va + f.off) : f.size === 2 ? d2.u16(this.$va + f.off) : d2.u32(this.$va + f.off)) >>> shift) & mask; };
      } else if (f.count > 1 && f.type !== "ptr" && (base1 === "char" || base1 === "CHAR")) {
        get = function () { return d2.cstr(this.$va + f.off, f.count); };
      } else if (f.count > 1 && f.type !== "ptr" && (base1 === "wchar_t" || base1 === "WCHAR")) {
        get = function () { return d2.wstr(this.$va + f.off, f.count); };
      } else if (f.count > 1 || f.type === "union" || f.type === "struct" || H.structs[base1]) {
        get = function () { return (this.$va + f.off) >>> 0; };   // an array or a structure inside: its address
      } else if (f.size === 1) {
        get = signed ? function () { return d2.i8(this.$va + f.off); } : function () { return d2.u8(this.$va + f.off); };
      } else if (f.size === 2) {
        get = signed ? function () { return d2.i16(this.$va + f.off); } : function () { return d2.u16(this.$va + f.off); };
      } else {
        get = signed ? function () { return d2.i32(this.$va + f.off); } : function () { return d2.u32(this.$va + f.off); };
      }
      Object.defineProperty(View.prototype, name, { get, enumerable: true, configurable: true });
    }
    return (classes[struct] = View);
  };
  /** A structure of the game's at `va`, its fields read as they are asked for. Null for a null pointer. */
  d2.view = function (struct: string, va: number): any {
    if (!va) return null;
    const C = viewClass(struct);
    return new C(va);
  };

  /** What belongs together, done with the game waiting (the port's free way; otherwise it waits anyway). */
  d2.atomic = function (fn: Function): Function {
    return function (this: any) {
      d2.hold();
      try {
        return fn.apply(this, arguments);
      } finally {
        d2.unhold();
      }
    };
  };

  // --- D2Helpers.cpp's first few: the player, the client's state, where a unit is
  // (D2CLIENT_GetPlayerUnit returns this variable; read, it costs no call and keeps what was read)
  d2.playerUnit = function (): number { return d2.var32("D2CLIENT_PlayerUnit"); };
  // --- packets to the game's server, as D2BS sends them
  const packetAt = function (bytes: number[]): number {
    const va = d2.tmp(bytes.length);
    d2.writeHex(va, bytes.map((b) => (b & 0xff).toString(16).padStart(2, "0")).join(""));
    return va;
  };
  d2.sendNetPacket = function (bytes: number[]): number { return d2.fn("D2NET_SendPacket", bytes.length, 1, packetAt(bytes)); };
  /** D2CLIENT_SendGamePacket_ASM: the length in edi, the packet on the stack. */
  d2.sendGamePacket = function (bytes: number[]): number { return d2.callAt(d2.va("D2CLIENT_SendGamePacket_I"), { edi: bytes.length }, [packetAt(bytes)]); };
  d2.clientState = function (): string {
    const player = d2.view("UnitAny", d2.playerUnit());
    const firstControl = d2.var32("D2WIN_FirstControl");
    if (player && !firstControl) {
      if (player.pUpdateUnit) return "busy";
      const act = d2.view("Act", d2.var32("D2CLIENT_CurrentAct"));
      if (!act || player.pAct !== act.$va || !act.pMisc) return "busy";   // (ActLoadedFor)
      const path = d2.view("Path", player.pPath);
      const room1 = path && d2.view("Room1", path.pRoom1);
      const room2 = room1 && d2.view("Room2", room1.pRoom2);
      const level = room2 && d2.view("Level", room2.pLevel);
      return player.pInventory && level && level.dwLevelNo ? "ingame" : "busy";
    }
    if (!player && firstControl) return "menu";
    return "null";
  };
  d2.gameReady = function (): boolean { return d2.clientState() === "ingame"; };
  d2.unitX = function (unit: number): number { return unit ? d2.fn("D2CLIENT_GetUnitX", unit) | 0 : 0; };
  d2.unitY = function (unit: number): number { return unit ? d2.fn("D2CLIENT_GetUnitY", unit) | 0 : 0; };
  d2.unitArea = function (unit: number): number {
    const u = d2.view("UnitAny", unit);
    if (!u) return 0;
    // players, monsters and missiles have a Path; objects, items and tiles an ObjectPath/ItemPath
    const room1 = u.dwType === 0 || u.dwType === 1 || u.dwType === 3 ? (u.pPath ? d2.view("Path", u.pPath).pRoom1 : 0) : (u.pPath ? d2.u32(u.pPath + d2.off("ObjectPath", "pRoom1")) : 0);
    const r1 = d2.view("Room1", room1);
    const r2 = r1 && d2.view("Room2", r1.pRoom2);
    const lv = r2 && d2.view("Level", r2.pLevel);
    return lv ? lv.dwLevelNo : 0;
  };

  // The game's memory that is the lab's own (the port's scratch): handed out round and round.
  let tmpAt = 0;
  d2.tmp = function (n: number): number {
    n = (n + 3) & ~3;
    if (n > d2.scratchSize) throw new Error("no scratch for " + n + " bytes");
    if (tmpAt + n > d2.scratchSize) tmpAt = 0;
    const va = d2.scratch + tmpAt;
    tmpAt += n;
    return va >>> 0;
  };
  d2.tmpCstr = function (s: string): number { const va = d2.tmp(String(s).length + 1); d2.writeCstr(va, String(s)); return va; };
  d2.tmpWstr = function (s: string): number { const va = d2.tmp(2 * String(s).length + 2); d2.writeWstr(va, String(s)); return va; };
})();
