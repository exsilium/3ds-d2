// D2BS's interface, the map side: rooms, areas and their exits, preset units, the collision map
// and the path search (getRoom, getArea, getPresetUnit(s), getCollision, getPath, revealLevel).
//
// After D2BS (third_party/d2bs, credit to its authors): JSRoom.cpp, Room.cpp, JSArea.cpp,
// JSExits.cpp, JSPresetUnit.cpp, JSGame.cpp (my_getPath, my_getCollision, my_revealLevel),
// D2Helpers.cpp (GetLevel, WaitForLevel, GameWait, LoadRoomData, InitAutomapLayer) and its Map/
// folder: Diablo_II/ActMap.cpp (the map a search reads, the exits), Path/AStarPath.h and
// Path/Reduction/*.h (walk, teleport, none, and a script's own). This is that behaviour written
// again over the bot port, not its text.
//
// What is kept between calls (D2BS's map lives for one call; here a read is a round trip):
//   - the act's level list and each level's room list, looked at again cheaply on every call;
//   - a room's collision words as they were when this file loaded the room itself (a room the
//     game does not hold has no units in it, so they are its tiles and do not change in a game);
//     a room the game holds is read again on every call;
//   - a level's exits, once found; that a room has no preset units, once a load showed none.
// All of it belongs to one game: `__d2.clearMaps()` drops it and must be called when the game changes.
declare const __d2: any;

(function (global: any) {
  const d2 = __d2;
  const u32: (va: number) => number = d2.u32;
  // (a global asked for by name in a script's world is slow: the ones the search uses are held here)
  const mAbs = Math.abs, mSqrt = Math.sqrt, mTrunc = Math.trunc, mImul = Math.imul, mMin = Math.min, mMax = Math.max, mPow = Math.pow;

  const AVOID = 0xffff;
  const INT_MAX = 2147483647, INT_MIN = -2147483648;
  const NOWHERE = 0xffffffff;          // a level the game has not placed yet
  const GAME_TIMEOUT = 5000;           // D2BS's GameReadyTimeout, as it ships (5 s)
  const S_NULL = 0, S_MENU = 1, S_INGAME = 2, S_BUSY = 3;

  // --- the structures' fields (D2Structs.h)
  const R2 = {
    near: d2.off("Room2", "pRoom2Near"), type2: d2.off("Room2", "pType2Info"), next: d2.off("Room2", "pRoom2Next"),
    roomsNear: d2.off("Room2", "dwRoomsNear"), room1: d2.off("Room2", "pRoom1"), x: d2.off("Room2", "dwPosX"), y: d2.off("Room2", "dwPosY"),
    sx: d2.off("Room2", "dwSizeX"), sy: d2.off("Room2", "dwSizeY"), presetType: d2.off("Room2", "dwPresetType"),
    tiles: d2.off("Room2", "pRoomTiles"), level: d2.off("Room2", "pLevel"), preset: d2.off("Room2", "pPreset"),
  };
  const R1 = {
    room2: d2.off("Room1", "pRoom2"), coll: d2.off("Room1", "Coll"), xStart: d2.off("Room1", "dwXStart"), yStart: d2.off("Room1", "dwYStart"),
    xSize: d2.off("Room1", "dwXSize"), ySize: d2.off("Room1", "dwYSize"), next: d2.off("Room1", "pRoomNext"),
  };
  const CM = {
    gx: d2.off("CollMap", "dwPosGameX"), gy: d2.off("CollMap", "dwPosGameY"), gw: d2.off("CollMap", "dwSizeGameX"), gh: d2.off("CollMap", "dwSizeGameY"),
    rx: d2.off("CollMap", "dwPosRoomX"), ry: d2.off("CollMap", "dwPosRoomY"), rw: d2.off("CollMap", "dwSizeRoomX"), rh: d2.off("CollMap", "dwSizeRoomY"),
    start: d2.off("CollMap", "pMapStart"),
  };
  const L = {
    first: d2.off("Level", "pRoom2First"), x: d2.off("Level", "dwPosX"), y: d2.off("Level", "dwPosY"), sx: d2.off("Level", "dwSizeX"),
    sy: d2.off("Level", "dwSizeY"), next: d2.off("Level", "pNextLevel"), misc: d2.off("Level", "pMisc"), no: d2.off("Level", "dwLevelNo"),
  };
  const PU = {
    one: d2.off("PresetUnit", "_1"), id: d2.off("PresetUnit", "dwTxtFileNo"), x: d2.off("PresetUnit", "dwPosX"), next: d2.off("PresetUnit", "pPresetNext"),
    type: d2.off("PresetUnit", "dwType"), y: d2.off("PresetUnit", "dwPosY"),
  };
  const RT = { room2: d2.off("RoomTile", "pRoom2"), next: d2.off("RoomTile", "pNext"), num: d2.off("RoomTile", "nNum") };
  const M = { tomb: d2.off("ActMisc", "dwStaffTombLevel"), act: d2.off("ActMisc", "pAct"), pool: d2.off("ActMisc", "pMemPool"), first: d2.off("ActMisc", "pLevelFirst") };
  const A = { seed: d2.off("Act", "dwMapSeed"), room1: d2.off("Act", "pRoom1"), act: d2.off("Act", "dwAct"), misc: d2.off("Act", "pMisc") };
  const U = { act: d2.off("UnitAny", "pAct"), path: d2.off("UnitAny", "pPath"), inventory: d2.off("UnitAny", "pInventory"), update: d2.off("UnitAny", "pUpdateUnit") };
  const PA = { room1: d2.off("Path", "pRoom1") };

  // --- the player and the client's state (D2Helpers.cpp: ClientState, PlayerActLoaded,
  // GetPlayerAreaLocked), in numbers: the path search asks for them often.
  const pu = function (): number { return d2.playerUnit(); };
  const currentAct = function (): number { return d2.var32("D2CLIENT_CurrentAct"); };
  const actLoadedFor = function (unit: number): boolean {
    const a = currentAct();
    return !!(unit && a && u32(unit + U.act) === a && u32(a + A.misc));
  };
  const playerActLoaded = function (): boolean { return actLoadedFor(pu()); };
  const room1Of = function (player: number): number {
    const path = player ? u32(player + U.path) : 0;
    return path ? u32(path + PA.room1) : 0;
  };
  const levelOfPlayer = function (player: number): number {
    const r1 = room1Of(player);
    const r2 = r1 ? u32(r1 + R1.room2) : 0;
    return r2 ? u32(r2 + R2.level) : 0;
  };
  const state = function (): number {   // ClientState
    const player = pu();
    const firstControl = d2.var32("D2WIN_FirstControl");
    if (player && !firstControl) {
      if (u32(player + U.update)) return S_BUSY;
      if (!actLoadedFor(player)) return S_BUSY;
      const lv = levelOfPlayer(player);
      return u32(player + U.inventory) && lv && u32(lv + L.no) ? S_INGAME : S_BUSY;
    }
    if (!player && firstControl) return S_MENU;
    return S_NULL;
  };
  const gameReady = function (): boolean { return state() === S_INGAME; };
  const playerArea = function (): number {   // GetPlayerAreaLocked
    if (state() !== S_INGAME) return 0;
    const player = pu();
    if (!actLoadedFor(player)) return 0;
    const lv = levelOfPlayer(player);
    return lv ? u32(lv + L.no) : 0;
  };

  // --- GameWait: the wait of one call. The game moves only in delay(), so a busy game is waited
  // out there (which also runs the script's listeners; D2BS's wait sleeps without them).
  interface Wait { ready: boolean; retry: boolean; start: number }
  const clock = function (): number { return typeof global.getTickCount === "function" ? global.getTickCount() : 0; };
  const pause = function () { if (typeof global.delay === "function") global.delay(10); };
  const timedOut = function (start: number): boolean { return GAME_TIMEOUT > 0 && clock() - start >= GAME_TIMEOUT; };
  const waitSince = function (start: number): boolean {
    let spins = 0;
    do {
      const s = state();
      if (s === S_NULL || s === S_MENU) return false;
      if (s === S_INGAME) return true;
      if (typeof global.delay !== "function" || ++spins > 100000) return false;
      pause();
    } while (!timedOut(start));
    return false;
  };
  const newWait = function (): Wait { return { ready: false, retry: false, start: clock() }; };
  const waitReady = function (w: Wait): boolean {
    if (w.retry) {
      w.retry = false;
      w.ready = false;
      if (timedOut(w.start)) return false;
      pause();
      if (timedOut(w.start)) return false;
    } else if (w.ready) {
      return true;
    }
    w.ready = waitSince(w.start);
    return w.ready;
  };
  const retryIfBusy = function (w: Wait): boolean {
    w.retry = state() === S_BUSY;
    return w.retry;
  };
  const warning = function (msg: string): false {   // THROW_WARNING: said, and false returned
    d2.log("[" + d2.file + "] warning: " + msg);
    return false;
  };

  // --- reading in bulk
  const HEXV = new Uint8Array(128);
  for (let i = 0; i < 10; i++) HEXV[48 + i] = i;
  for (let i = 0; i < 6; i++) { HEXV[97 + i] = 10 + i; HEXV[65 + i] = 10 + i; }
  /** `n` 16-bit words at `va`, in one read. */
  const words = function (va: number, n: number): Uint16Array {
    const out = new Uint16Array(n);
    if (!n) return out;
    const h: string = d2.hex(va, 2 * n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      out[i] = (HEXV[h.charCodeAt(j)] << 4) | HEXV[h.charCodeAt(j + 1)] | (HEXV[h.charCodeAt(j + 2)] << 12) | (HEXV[h.charCodeAt(j + 3)] << 8);
    }
    return out;
  };
  interface Coll { x: number; y: number; w: number; h: number; d: Uint16Array }
  /** A Room1's collision map (CollMap) copied out, or null when it has none. */
  const snapshotColl = function (r1: number): Coll | null {
    const c = r1 ? u32(r1 + R1.coll) : 0;
    if (!c) return null;
    const start = u32(c + CM.start);
    if (!start) return null;
    const w = u32(c + CM.gw), h = u32(c + CM.gh);
    if (w * h > 1 << 22) return null;
    return { x: u32(c + CM.gx), y: u32(c + CM.gy), w, h, d: words(start, w * h) };
  };
  interface Preset { ptr: number; one: number; id: number; x: number; y: number; type: number; next: number }
  const presetsFrom = function (head: number): Preset[] {
    const list: Preset[] = [];
    for (let p = head; p && list.length < 8192; ) {
      const next = u32(p + PU.next);
      list.push({ ptr: p, one: u32(p + PU.one), id: u32(p + PU.id), x: u32(p + PU.x), y: u32(p + PU.y), type: u32(p + PU.type), next });
      p = next;
    }
    return list;
  };

  // --- what is kept for the game
  interface LevelInfo { ptr: number; no: number; px: number; py: number; sx: number; sy: number; x0: number; y0: number; x1: number; y1: number; placed: boolean }
  interface RoomRec {
    lv: LevelRec; key: number; ptr: number;                 // ptr: its Room2 now, 0 while the level's rooms are not built
    x: number; y: number; sx: number; sy: number;           // in tiles (Room2's)
    rx0: number; ry0: number; rx1: number; ry1: number;     // in the game's points
    gen: number;                                            // the look in which it was last read (the map's roomCache)
    cur: Coll | null;                                       // what that look read
    stat: Coll | null;                                      // as it was when this file loaded it itself
    r1: number;                                             // its Room1 while this file holds it loaded
    avoid: Set<number> | null | undefined;                  // ActMap's avoid layer (undefined: not looked for yet)
    noPreset: boolean;                                      // a load showed it has no preset units
  }
  interface ExitRec { x: number; y: number; target: number; type: number; tileid: number }
  interface LevelRec {
    no: number; info: LevelInfo | null; ptr: number; first: number; gen: number;
    x0: number; y0: number; x1: number; y1: number; px: number; py: number;
    rooms: RoomRec[]; all: Map<number, RoomRec>; grid: Int32Array | null; gw: number; gh: number;
    exits: ExitRec[] | null;
  }
  let session = 1;                         // the game these belong to (Vars.dwGameSession)
  let gen = 1;                             // one look at the game: moves on at every call here, and after a script's callback
  let act = 0, misc = 0, actGen = 0, actOk = false;
  let lvList: LevelInfo[] = [], lvGen = 0, lvFullGen = 0;
  let recs = new Map<number, LevelRec>();
  let live = new Map<number, number>(), liveGen = 0;
  let seeds: Record<number, number> = {};
  const names = new Map<number, string | undefined>();
  const tick = function () { gen++; };

  const clearMaps = function () {
    session++;
    gen++;
    act = 0; misc = 0; actGen = 0; actOk = false;
    lvList = []; lvGen = 0; lvFullGen = 0;
    recs = new Map();
    live = new Map(); liveGen = 0;
    seeds = {};
  };
  /** Drops everything kept about the game's map: call it when the game changes. */
  d2.clearMaps = clearMaps;

  /** The loaded act as of this look; true while it is the player's own (PlayerActLoaded). */
  const syncAct = function (): boolean {
    if (actGen === gen) return actOk;
    const player = pu(), a = currentAct();
    const m = a ? u32(a + A.misc) : 0;
    if (a !== act || m !== misc) {
      if (a && m) {   // the same act with another seed is another game, whoever forgot to say so
        const n = u32(a + A.act), seed = u32(a + A.seed);
        if (seeds[n] !== undefined && seeds[n] !== seed) clearMaps();
        seeds[n] = seed;
      }
      act = a; misc = m;
      lvList = []; lvGen = 0; lvFullGen = 0;
      recs.forEach(function (lv) {
        lv.ptr = 0; lv.first = 0; lv.gen = 0; lv.info = null; lv.rooms = []; lv.grid = null;
        lv.all.forEach(function (r) { r.ptr = 0; });
      });
    }
    actOk = !!(player && a && m && u32(player + U.act) === a);
    actGen = gen;
    return actOk;
  };

  const readInfo = function (ptr: number): LevelInfo {
    const px = u32(ptr + L.x), py = u32(ptr + L.y), sx = u32(ptr + L.sx), sy = u32(ptr + L.sy);
    const x0 = mImul(px, 5) >>> 0, y0 = mImul(py, 5) >>> 0;
    return {
      ptr, no: u32(ptr + L.no), px, py, sx, sy, x0, y0, x1: (x0 + mImul(sx, 5)) >>> 0, y1: (y0 + mImul(sy, 5)) >>> 0,
      placed: px !== NOWHERE && py !== NOWHERE,
    };
  };
  const walkLevels = function (from: number, stop: number, into: LevelInfo[]): number {
    let p = from;
    while (p && p !== stop && into.length < 4096) {
      into.push(readInfo(p));
      p = u32(p + L.next);
    }
    return p;
  };
  /** The loaded act's levels in the game's order (pMisc->pLevelFirst). The list is kept, and looked
   *  at again at its two ends on every look: the game adds a level, it does not move one. */
  const levels = function (): LevelInfo[] {
    if (lvGen === gen) return lvList;
    syncAct();
    lvGen = gen;
    if (!act || !misc) return (lvList = []);
    const head = u32(misc + M.first);
    if (!lvList.length || lvList[0].ptr !== head) {
      const fresh: LevelInfo[] = [];
      const stop = lvList.length ? lvList[0].ptr : 0;
      const at = walkLevels(head, stop, fresh);
      if (at && at === stop) lvList = fresh.concat(lvList);
      else { lvList = fresh; lvFullGen = gen; }
    }
    if (lvList.length && lvFullGen !== gen) walkLevels(u32(lvList[lvList.length - 1].ptr + L.next), 0, lvList);
    for (const info of lvList) if (!info.placed) Object.assign(info, readInfo(info.ptr));
    return lvList;
  };
  const relistLevels = function (): LevelInfo[] {
    lvList = []; lvGen = 0;
    return levels();
  };
  const findInfo = function (no: number): LevelInfo | null {
    for (let pass = 0; pass < 2; pass++) {
      for (const info of levels()) {
        if (info.no !== no) continue;
        if (u32(info.ptr + L.no) === no && u32(info.ptr + L.misc) === misc) return info;
        break;   // not that level any more: the list is stale
      }
      if (lvFullGen === gen) return null;
      relistLevels();
    }
    return null;
  };
  const initLevel = function (info: LevelInfo) {
    d2.fn("D2COMMON_InitLevel", info.ptr);
    Object.assign(info, readInfo(info.ptr));
    const lv = recs.get(info.no);
    if (lv) lv.gen = 0;
  };
  /** D2BS's GetLevel: the Level* of the loaded act with that number, its rooms built; 0 when it is
   *  not in that act, the game is not ready, or its rooms could not be built. */
  const getLevel = function (levelNo: number): number {
    const no = levelNo >>> 0;
    if (!syncAct()) return 0;
    if (!gameReady()) return 0;
    const info = findInfo(no);
    if (!info) return 0;
    if (!u32(info.ptr + L.first)) {
      initLevel(info);
      if (!u32(info.ptr + L.first)) return 0;
    }
    return info.ptr;
  };
  d2.getLevel = function (levelNo: number): number {
    tick();
    return getLevel(Number(levelNo) || 0);
  };
  /** WaitForLevel: GetLevel once the game is ready, again after each miss while the game is busy. */
  const waitForLevel = function (levelNo: number, wait: Wait): number {
    while (waitReady(wait)) {
      tick();
      const ptr = getLevel(levelNo);
      if (ptr) return ptr;
      if (!retryIfBusy(wait)) break;
    }
    return 0;
  };

  const roomKey = function (x: number, y: number): number { return x * 4294967296 + y; };
  const buildRooms = function (lv: LevelRec, info: LevelInfo, first: number) {
    lv.all.forEach(function (r) { r.ptr = 0; });
    lv.rooms = [];
    lv.ptr = info.ptr; lv.first = first;
    lv.x0 = info.x0; lv.y0 = info.y0; lv.x1 = info.x1; lv.y1 = info.y1; lv.px = info.px; lv.py = info.py;
    for (let p = first; p && lv.rooms.length < 16384; p = u32(p + R2.next)) {
      const x = u32(p + R2.x), y = u32(p + R2.y), sx = u32(p + R2.sx), sy = u32(p + R2.sy);
      const key = roomKey(x, y);
      let r = lv.all.get(key);
      if (!r || r.ptr) {
        const fresh: RoomRec = { lv, key, ptr: 0, x, y, sx, sy, rx0: 0, ry0: 0, rx1: 0, ry1: 0, gen: 0, cur: null, stat: null, r1: 0, avoid: undefined, noPreset: false };
        if (!r) lv.all.set(key, fresh);
        r = fresh;
      }
      r.ptr = p; r.x = x; r.y = y; r.sx = sx; r.sy = sy;
      r.rx0 = mImul(x, 5) >>> 0; r.ry0 = mImul(y, 5) >>> 0;
      r.rx1 = (r.rx0 + mImul(sx, 5)) >>> 0; r.ry1 = (r.ry0 + mImul(sy, 5)) >>> 0;
      lv.rooms.push(r);
    }
    // which room holds a tile of the level (the first in the game's order, as ActMap finds it)
    lv.gw = info.sx; lv.gh = info.sy; lv.grid = null;
    if (info.placed && info.sx > 0 && info.sy > 0 && info.sx * info.sy <= 1 << 22) {
      const g = new Int32Array(info.sx * info.sy).fill(-1);
      for (let i = 0; i < lv.rooms.length; i++) {
        const r = lv.rooms[i];
        const tx0 = mMax(0, r.x - info.px), ty0 = mMax(0, r.y - info.py);
        const tx1 = mMin(info.sx, r.x + r.sx - info.px), ty1 = mMin(info.sy, r.y + r.sy - info.py);
        for (let ty = ty0; ty < ty1; ty++) for (let tx = tx0; tx < tx1; tx++) if (g[ty * info.sx + tx] < 0) g[ty * info.sx + tx] = i;
      }
      lv.grid = g;
    }
  };
  /** What is kept of a level, its room list brought up to this look. */
  const levelRec = function (info: LevelInfo): LevelRec {
    let lv = recs.get(info.no);
    if (!lv) {
      lv = { no: info.no, info: null, ptr: 0, first: 0, gen: 0, x0: 0, y0: 0, x1: 0, y1: 0, px: 0, py: 0, rooms: [], all: new Map(), grid: null, gw: 0, gh: 0, exits: null };
      recs.set(info.no, lv);
    }
    if (lv.gen === gen && lv.info === info) return lv;
    const first = u32(info.ptr + L.first);
    if (lv.ptr !== info.ptr || lv.first !== first || lv.x0 !== info.x0 || lv.y0 !== info.y0 || lv.x1 !== info.x1 || lv.y1 !== info.y1 || lv.gw !== info.sx || lv.gh !== info.sy) {
      buildRooms(lv, info, first);
    }
    lv.gen = gen; lv.info = info;
    return lv;
  };
  const rebuildLevel = function (lv: LevelRec): boolean {
    const info = lv.info;
    if (!info) return false;
    buildRooms(lv, info, u32(info.ptr + L.first));
    return true;
  };
  /** That the record's Room2 is still that room (the game frees an idle level's rooms). */
  const isRoom = function (r: RoomRec): boolean {
    return !!r.ptr && u32(r.ptr + R2.x) === r.x && u32(r.ptr + R2.y) === r.y && u32(r.ptr + R2.level) === r.lv.ptr;
  };
  const validRoom = function (r: RoomRec): boolean {
    if (isRoom(r)) return true;
    return rebuildLevel(r.lv) && isRoom(r);
  };
  /** A level's rooms in the game's order, every one checked against the game. */
  const checkedRooms = function (info: LevelInfo): LevelRec {
    const lv = levelRec(info);
    for (const r of lv.rooms) {
      if (!isRoom(r)) { rebuildLevel(lv); break; }
    }
    return lv;
  };
  const findRoom = function (lv: LevelRec, ux: number, uy: number): RoomRec | null {
    const g = lv.grid;
    if (g !== null) {
      const i = g[(((uy - lv.y0) / 5) | 0) * lv.gw + (((ux - lv.x0) / 5) | 0)];
      return i >= 0 ? lv.rooms[i] : null;
    }
    for (const r of lv.rooms) if (ux >= r.rx0 && uy >= r.ry0 && ux < r.rx1 && uy < r.ry1) return r;
    return null;
  };
  /** The rooms the game holds loaded in the act (Room2 -> Room1), as of this look. */
  const liveRooms = function (): Map<number, number> {
    if (liveGen === gen) return live;
    liveGen = gen;
    live = new Map();
    syncAct();
    if (!act) return live;
    for (let p = u32(act + A.room1), n = 0; p && n < 8192; p = u32(p + R1.next), n++) live.set(u32(p + R1.room2), p);
    return live;
  };
  const actOfLevel = function (levelPtr: number): number {   // level->pMisc->pAct
    const m = levelPtr ? u32(levelPtr + L.misc) : 0;
    return m ? u32(m + M.act) : 0;
  };

  /** D2BS's LoadRoomData: D2COMMON_AddRoomData, then the preset units the room's build added again
   *  to a list that outlived its last unload are taken out (each new one cancels one old equal). */
  const dedupePresets = function (r2: number, survivor: number, pool: number) {
    const head = u32(r2 + R2.preset);
    if (!survivor || head === survivor) return;
    const all = presetsFrom(head);
    const at = all.findIndex(function (p) { return p.ptr === survivor; });
    if (at < 0) return;
    const fresh = all.slice(0, at), survivors = all.slice(at);
    const matched: boolean[] = survivors.map(function () { return false; });
    const drop: boolean[] = fresh.map(function (n) {
      for (let i = 0; i < survivors.length; i++) {
        const s = survivors[i];
        if (!matched[i] && n.type === s.type && n.id === s.id && n.x === s.x && n.y === s.y && n.one === s.one) { matched[i] = true; return true; }
      }
      return false;
    });
    let link = r2 + R2.preset;
    for (let i = 0; i < fresh.length; i++) {
      if (!drop[i]) { link = fresh[i].ptr + PU.next; continue; }
      d2.w32(link, fresh[i].next);
      d2.fn("D2COMMON_FreePresetUnit", pool, fresh[i].ptr);
    }
  };
  const loadRoomData = function (actPtr: number, r2: number, levelNo: number, x: number, y: number, near: number) {
    const survivor = u32(r2 + R2.preset);
    const lvPtr = u32(r2 + R2.level);
    const m = lvPtr ? u32(lvPtr + L.misc) : 0;
    const pool = m && survivor ? u32(m + M.pool) : 0;
    d2.fn("D2COMMON_AddRoomData", actPtr, levelNo, x, y, near);
    if (survivor) dedupePresets(r2, survivor, pool);
  };

  // --- ActMap: the map one call reads. A point's collision comes from the room that holds it, in
  // whatever level of the act; a room the game does not hold is loaded for the look and unloaded
  // again when the map is cleaned up.
  interface Scope {
    no: number; info: LevelInfo; lv: LevelRec;
    posX: number; posY: number; width: number; height: number;
    added: RoomRec[];           // RoomsAdded: loaded here, to unload
    lcache: LevelRec[];         // levelCache (roomCache is every room whose `gen` is this look's)
    last: RoomRec | null;
    pathing: Set<number>;       // PathingPointList
    guardGen: number; guardOk: boolean;
  }
  let saidNotLoaded = false;
  const AVOID_LEVELS: Record<number, boolean> = { 111: true, 112: true, 117: true, 74: true };
  const ptKey = function (x: number, y: number): number { return x * 4294967296 + (y >>> 0); };

  /** ScopedActMap: the level looked up (waiting out a load when `wait` is given) and its map made. */
  const openMap = function (levelNo: number, wait: Wait | null): Scope | null {
    const no = levelNo >>> 0;
    let ptr = 0;
    if (wait) ptr = waitForLevel(no, wait);
    else { tick(); ptr = getLevel(no); }
    if (!ptr) return null;
    const info = findInfo(no);
    if (!info) return null;
    return {
      no, info, lv: levelRec(info),
      posX: info.px === NOWHERE ? 0 : mImul(info.px, 5), posY: info.py === NOWHERE ? 0 : mImul(info.py, 5),
      height: mImul(info.sx, 5), width: mImul(info.sy, 5),
      added: [], lcache: [], last: null, pathing: new Set(), guardGen: 0, guardOk: false,
    };
  };
  /** ActMap::CleanUp: the rooms it loaded are unloaded, what it read is forgotten. */
  const cleanUp = function (sc: Scope) {
    if (sc.added.length) {
      const acts = new Map<LevelRec, number>();
      for (const r of sc.added) if (!acts.has(r.lv)) acts.set(r.lv, actOfLevel(r.lv.ptr));
      for (const r of sc.added) {
        d2.fn("D2COMMON_RemoveRoomData", acts.get(r.lv), r.lv.no, r.x, r.y, r.r1);
        r.r1 = 0;
      }
    }
    sc.added = []; sc.lcache = []; sc.last = null;
  };
  /** After the game may have run under an open map (a script's callback): everything is looked at again. */
  const reopen = function (sc: Scope): boolean {
    tick();
    sc.lcache = []; sc.last = null;
    const info = findInfo(sc.no);
    if (!info) return false;
    sc.info = info;
    sc.lv = levelRec(info);
    return true;
  };
  const avoidLayer = function (r: RoomRec) {   // getAvoidLayerPoint's set: the barricade towers
    if (r.avoid !== undefined) return;
    r.avoid = null;
    if (!AVOID_LEVELS[r.lv.no] || !r.ptr) return;
    const set = new Set<number>();
    for (const p of presetsFrom(u32(r.ptr + R2.preset))) {
      if (p.id === 435) set.add(ptKey((mImul(r.x, 5) + p.x) | 0, (mImul(r.y, 5) + p.y) | 0));
    }
    if (set.size) r.avoid = set;
  };
  /** A room enters the look (roomCache): read where the game holds it, else loaded as getCollFromRoom
   *  does, unless what an earlier load of ours read is still kept. */
  const touch = function (sc: Scope, r: RoomRec) {
    r.gen = gen;
    r.cur = null;
    const r1 = r.ptr ? liveRooms().get(r.ptr) : 0;
    if (r1) {
      r.cur = snapshotColl(r1);
      avoidLayer(r);
      return;
    }
    if (r.stat) { r.cur = r.stat; return; }
    if (!validRoom(r)) return;
    const had = u32(r.ptr + R2.room1);
    if (!had) loadRoomData(actOfLevel(r.lv.ptr), r.ptr, r.lv.no, r.x, r.y, 0);   // AddRoomData(room)
    const got = u32(r.ptr + R2.room1);
    if (!got) return;
    if (!had) {
      r.r1 = got;
      sc.added.push(r);
      r.stat = r.cur = snapshotColl(got);
      if (!u32(r.ptr + R2.preset)) r.noPreset = true;
    } else {
      r.cur = snapshotColl(got);
    }
    avoidLayer(r);
  };
  const collAt = function (r: RoomRec, ux: number, uy: number): number {   // getCollFromRoom
    const c = r.cur;
    if (c === null) return AVOID;
    let v = c.d[(uy - c.y) * c.w + (ux - c.x)] | 0;
    const av = r.avoid;
    if (av !== null && av !== undefined && av.has(ptKey(ux | 0, uy | 0))) v |= AVOID;
    return v;
  };
  const locate = function (sc: Scope, ux: number, uy: number): RoomRec | null {
    const m = sc.lv;
    let lv: LevelRec | null = null;
    // a room already read in this look, of this level or of another the look has reached
    if (ux >= m.x0 && uy >= m.y0 && ux < m.x1 && uy < m.y1) {
      lv = m;
      const r = findRoom(m, ux, uy);
      if (r !== null && r.gen === gen) return r;
    } else {
      for (const c of sc.lcache) {
        if (!(ux >= c.x0 && uy >= c.y0 && ux < c.x1 && uy < c.y1)) continue;
        lv = c;
        const r = findRoom(c, ux, uy);
        if (r !== null && r.gen === gen) return r;
      }
    }
    if (sc.guardGen !== gen) {
      sc.guardGen = gen;
      const a = actOfLevel(sc.info.ptr);
      sc.guardOk = !!(a && u32(a + A.misc) && u32(a + A.room1));
    }
    if (!sc.guardOk) {
      if (!saidNotLoaded) { saidNotLoaded = true; d2.log("[" + d2.file + "] ActMap Level Not Loaded"); }
      return null;
    }
    if (lv === null) {
      for (const info of levels()) {
        if (!(ux >= info.x0 && uy >= info.y0 && ux < info.x1 && uy < info.y1)) continue;
        if (!u32(info.ptr + L.first)) initLevel(info);
        lv = levelRec(info);
        sc.lcache.unshift(lv);
      }
    }
    if (lv === null) return null;
    const r = findRoom(lv, ux, uy);
    if (r === null) return null;
    if (r.gen !== gen) touch(sc, r);
    return r;
  };
  /** ActMap::GetMapData for a point of the game (abs). */
  const mapData = function (sc: Scope, x: number, y: number): number {
    const ux = x >>> 0, uy = y >>> 0;
    let r = sc.last;
    if (r !== null && ux >= r.rx0 && uy >= r.ry0 && ux < r.rx1 && uy < r.ry1) return collAt(r, ux, uy);
    r = locate(sc, ux, uy);
    if (r === null) return AVOID;
    sc.last = r;
    return collAt(r, ux, uy);
  };
  const spaceData = function (sc: Scope, x: number, y: number): number {   // SpaceGetData
    return mapData(sc, x, y) | mapData(sc, x - 1, y) | mapData(sc, x + 1, y) | mapData(sc, x, y - 1) | mapData(sc, x, y + 1);
  };
  const spaceDataWide = function (sc: Scope, x: number, y: number): number {   // SpaceGetDataWide
    return mapData(sc, x, y) | mapData(sc, x - 2, y) | mapData(sc, x + 2, y) | mapData(sc, x, y - 2) | mapData(sc, x, y + 2);
  };
  const walkableForExit = function (sc: Scope, x: number, y: number): boolean {   // SpaceIsWalkableForExit
    const v = spaceData(sc, x, y);
    return !((v & AVOID) === AVOID || (v & 0x0001) === 0x0001 || (v & 0x0008) === 0x0008);
  };
  const validPoint = function (sc: Scope, x: number, y: number): boolean {   // IsValidPoint (abs)
    const rx = (x - sc.posX) | 0, ry = (y - sc.posY) | 0;
    return rx >= 0 && ry >= 0 && rx < sc.height && ry < sc.width;
  };
  const inActLevels = function (sc: Scope, x: number, y: number): boolean {   // InActLevels (abs)
    const ux = x >>> 0, uy = y >>> 0;
    const m = sc.info;
    if (m.placed && ux >= m.x0 && uy >= m.y0 && ux < m.x1 && uy < m.y1) return true;
    for (const info of levels()) {
      if (info.placed && ux >= info.x0 && uy >= info.y0 && ux < info.x1 && uy < info.y1) return true;
    }
    return false;
  };

  // --- the exits of a level (ActMap::GetExits)
  const tileLevelNo = function (r2: number, tileNo: number): number {   // GetTileLevelNo
    for (let t = u32(r2 + R2.tiles), n = 0; t && n < 4096; t = u32(t + RT.next), n++) {
      if (u32(u32(t + RT.num)) === tileNo) return u32(u32(u32(t + RT.room2) + R2.level) + L.no);
    }
    return 0;
  };
  const edgeIsWalkable = function (sc: Scope, ex: number, ey: number, ox: number, oy: number): boolean {
    let k = -1;
    for (; k <= 2; k++) {
      // three points of the local room (the edge, then inwards), then three of the room beyond
      const step = k <= 0 ? -1 - k : k;
      if (!walkableForExit(sc, ex + ox * step, ey + oy * step)) break;
    }
    return k > 2;
  };
  const edgeCenterPoint = function (sc: Scope, cx: number, cy: number, dx: number, dy: number): number[] {
    let px = cx, py = cy, lx = cx, ly = cy, rx = cx, ry = cy;
    for (let i = -1; validPoint(sc, px, py); i--) {
      if (walkableForExit(sc, px, py)) { lx = px; ly = py; }
      px = cx + dx * i; py = cy + dy * i;
    }
    px = cx; py = cy;
    for (let i = 1; validPoint(sc, px, py); i++) {
      if (walkableForExit(sc, px, py)) { rx = px; ry = py; }
      px = cx + dx * i; py = cy + dy * i;
    }
    return [mTrunc((lx + rx) / 2), mTrunc((ly + ry) / 2)];
  };
  const getExits = function (sc: Scope): ExitRec[] {
    const lv = checkedRooms(sc.info);
    sc.lv = lv;
    if (lv.exits) return lv.exits;   // kept for the game: a level's exits do not move
    const exits: ExitRec[] = [];
    const actPtr = actOfLevel(lv.ptr);
    const pool = u32(u32(lv.ptr + L.misc) + M.pool);

    // Every room the game does not hold is loaded, as D2BS does: first what is there (reads), then
    // the loads (calls), then what the loads left (reads again).
    const need: RoomRec[] = [], survivors: number[] = [];
    for (const r of lv.rooms) {
      if (!u32(r.ptr + R2.room1)) { need.push(r); survivors.push(u32(r.ptr + R2.preset)); }
    }
    for (const r of need) d2.fn("D2COMMON_AddRoomData", actPtr, lv.no, r.x, r.y, 0);
    for (let i = 0; i < need.length; i++) if (survivors[i]) dedupePresets(need[i].ptr, survivors[i], pool);
    const added: RoomRec[] = [];
    for (const r of need) {   // (a room the game holds is read when a point of it is asked for)
      const r1 = u32(r.ptr + R2.room1);
      r.gen = gen;
      r.cur = null;
      if (!r1) continue;
      r.r1 = r1;
      r.stat = r.cur = snapshotColl(r1);
      if (!u32(r.ptr + R2.preset)) r.noPreset = true;
      added.push(r);
      avoidLayer(r);
    }

    // FindRoomTileExits: the tiles that lead to another level
    for (const r of lv.rooms) {
      for (const p of presetsFrom(u32(r.ptr + R2.preset))) {
        if (p.type !== 5) continue;
        const target = tileLevelNo(r.ptr, p.id);
        if (!target) continue;
        const x = (mImul(r.x, 5) + p.x) | 0, y = (mImul(r.y, 5) + p.y) | 0;
        if (!exits.some(function (e) { return e.x === x && e.y === y; })) exits.push({ x, y, target, type: 2, tileid: p.id });
      }
    }

    // FindRoomLinkageExits: where a room of this level touches a room of another. What is to be
    // looked at is read first; looking at it may load rooms of the other level.
    interface Link { target: number; ax: number; ay: number; bx: number; by: number; xx: number; xy: number; yx: number; yy: number }
    const links: Link[] = [];
    for (const r of lv.rooms) {
      const near = u32(r.ptr + R2.near), count = u32(r.ptr + R2.roomsNear);
      for (let i = 0; near && i < count && i < 1024; i++) {
        const o = u32(near + 4 * i);
        if (!o) continue;
        const target = u32(u32(o + R2.level) + L.no);
        if (target === lv.no) continue;
        if (exits.some(function (e) { return e.target === target; })) continue;   // that link is a tile's already
        const ox = mImul(u32(o + R2.x), 5), oy = mImul(u32(o + R2.y), 5);
        links.push({
          target, ax: mImul(r.x, 5), ay: mImul(r.y, 5), bx: mImul(r.x, 5) + mImul(r.sx, 5), by: mImul(r.y, 5) + mImul(r.sy, 5),
          xx: ox, xy: oy, yx: ox + mImul(u32(o + R2.sx), 5), yy: oy + mImul(u32(o + R2.sy), 5),
        });
      }
    }
    interface Found { level: number; cx: number; cy: number; x: number; y: number }
    const found: Found[] = [];
    for (const k of links) {
      const overlapX = mMin(k.bx, k.yx) - mMax(k.ax, k.xx);
      const overlapY = mMin(k.by, k.yy) - mMax(k.ay, k.xy);
      let sx = 0, sy = 0, startLeft = false, startRight = false, startTop = false;
      if (overlapX > 0) {            // the top or the bottom edge
        if (k.ay < k.xy) { sx = mMax(k.ax, k.xx); sy = k.by - 1; }
        else { sx = mMax(k.ax, k.xx); sy = k.ay; startTop = true; }
      } else if (overlapY > 0) {     // the left or the right edge
        if (k.ax < k.xx) { sx = k.bx - 1; sy = mMax(k.ay, k.xy); startRight = true; }
        else { sx = k.ax; sy = mMax(k.ay, k.xy); startLeft = true; }
      }
      if (overlapX < 0 || overlapY < 0) continue;     // not touching
      if (overlapX > 0 && overlapY > 0) continue;     // overlapping
      if (overlapX < 3 && overlapY < 3) continue;     // too short an edge for an exit
      let edgeSize: number, dx: number, dy: number, ox: number, oy: number;
      if (startLeft || startRight) { edgeSize = overlapY; dx = 0; dy = 1; ox = startLeft ? -1 : 1; oy = 0; }
      else { edgeSize = overlapX; dx = 1; dy = 0; ox = 0; oy = startTop ? -1 : 1; }
      let spaces = 0, lastX = 0, lastY = 0;
      for (let j = 0; j < edgeSize; j++) {
        const cx = sx + j * dx, cy = sy + j * dy;
        const walkable = edgeIsWalkable(sc, cx, cy, ox, oy);
        if (walkable) { lastX = cx; lastY = cy; spaces++; }
        if (!walkable || j + 1 === edgeSize) {
          if (spaces > 0) {
            const c = edgeCenterPoint(sc, cx, cy, dx, dy);
            found.push({ level: target32(k.target), cx: c[0], cy: c[1], x: lastX - mTrunc((dx * spaces) / 2), y: lastY - mTrunc((dy * spaces) / 2) });
          }
          spaces = 0;
        }
      }
    }
    // of each level's candidates, the one nearest the centre of its edge (the first of equals)
    found.sort(function (a, b) { return a.level - b.level; });
    for (let i = 0; i < found.length; ) {
      let best = found[i], min = -1, j = i;
      for (; j < found.length && found[j].level === found[i].level; j++) {
        const f = found[j];
        const d = mSqrt(mPow(f.x - f.cx, 2) + mPow(f.y - f.cy, 2));
        if (min === -1 || min > d) { best = f; min = d; }
      }
      exits.push({ x: best.x, y: best.y, target: best.level >>> 0, type: 1, tileid: 0 });
      i = j;
    }

    for (const r of added) {
      d2.fn("D2COMMON_RemoveRoomData", actPtr, lv.no, r.x, r.y, r.r1);   // RemoveRoomData(room)
      r.r1 = 0;
    }
    lv.exits = exits;
    return exits;
  };
  const target32 = function (n: number): number { return n | 0; };   // the multimap's key is an int

  // --- the path search (Map/Path/AStarPath.h) and its reducers (Map/Path/Reduction/*.h).
  // Points travel as flat lists: x0, y0, x1, y1, ...
  interface Reducer {
    reduce(inp: number[], out: number[]): void;
    open(cx: number, cy: number, out: number[], ex: number, ey: number): void;
    reject(x: number, y: number): boolean;
    penalty(x: number, y: number): number;
    mutate(pt: number[]): void;
    failed(): boolean;
    stopped(): boolean;
    error?: any;
  }
  const diagonalShortcut = function (ax: number, ay: number, bx: number, by: number): number {
    const xd = mAbs(ax - bx), yd = mAbs(ay - by);
    return xd > yd ? 14 * yd + 10 * (xd - yd) : 14 * xd + 10 * (yd - xd);
  };
  const euclidean = function (ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax, dy = by - ay;
    const d = mSqrt(dx * dx + dy * dy) * 10;
    return d < INT_MAX ? mTrunc(d) : INT_MAX;
  };
  const slope = function (ax: number, ay: number, bx: number, by: number): number {
    const q = ((by - ay) | 0) / ((bx - ax) | 0);
    // a quotient with no int (x/0, 0/0, too large) is what the x86 conversion makes of it
    return q > -2147483649 && q < 2147483648 ? mTrunc(q) : INT_MIN;
  };
  const checkFlag = function (flag: number): boolean { return ((0x0001 | 0x0008) & flag) > 0; };   // BlockWalk | BlockPlayer
  const no = function (): boolean { return false; };
  /** A byte for each point asked about, in blocks of 64 x 64: a search asks about points near each other. */
  interface PointBytes { get(x: number, y: number): number; set(x: number, y: number, v: number): void }
  const pointBytes = function (): PointBytes {
    const blocks = new Map<number, Uint8Array>();
    let lastKey = NaN, last: Uint8Array = new Uint8Array(0);
    return {
      get(x, y) {
        const key = (x >> 6) * 67108864 + (y >> 6);
        if (key !== lastKey) {
          const b = blocks.get(key);
          if (b === undefined) return 0;
          lastKey = key; last = b;
        }
        return last[((y & 63) << 6) | (x & 63)];
      },
      set(x, y, v) {
        const key = (x >> 6) * 67108864 + (y >> 6);
        if (key !== lastKey) {
          let b = blocks.get(key);
          if (b === undefined) { b = new Uint8Array(4096); blocks.set(key, b); }
          lastKey = key; last = b;
        }
        last[((y & 63) << 6) | (x & 63)] = v;
      },
    };
  };
  /** A reducer's Reject for the walk, teleport and none reducers: checkFlag(SpaceGetData). The map does
   *  not change under a search (the game is held), so a point's answer is worked out once. */
  const rejecter = function (sc: Scope): (x: number, y: number) => boolean {
    const known = pointBytes();
    return function (x: number, y: number): boolean {
      let v = known.get(x, y);
      if (v === 0) {
        v = checkFlag(spaceData(sc, x, y)) ? 2 : 1;
        known.set(x, y, v);
      }
      return v === 2;
    };
  };

  /** MutatePoint of the walk and teleport reducers: the nearest space around a blocked point. */
  const mutateNear = function (sc: Scope, pt: number[]) {
    const area = new Int32Array(49);
    for (let i = -3; i <= 3; i++) {
      for (let j = -3; j <= 3; j++) {
        if ((i === 0 && j === 0) || mAbs(i) + mAbs(j) === 6) continue;
        area[(3 + i) * 7 + (3 + j)] = mapData(sc, pt[0] + i, pt[1] + j);
      }
    }
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        if ((i === 0 && j === 0) || mAbs(i + j) === 1) continue;
        const a = (3 + i) * 7 + (3 + j);
        if (!checkFlag(area[a] | area[a + 7] | area[a - 7] | area[a + 1] | area[a - 1])) {
          pt[0] += i;
          pt[1] += j;
          return;
        } else {
          j++;
        }
      }
    }
  };

  const walkReducer = function (sc: Scope, radius: number): Reducer {
    const range = mImul(radius | 0, 10);
    const reject = rejecter(sc);
    const penalties = pointBytes();   // 0: not asked yet; else the penalty's place in PENALTY
    const PENALTY = [0, 0, 50, 60, 80];
    return {
      reduce(inp, out) {
        const n = inp.length >> 1;
        if (n < 2) {
          out.length = 0;
          for (let i = 0; i < inp.length; i++) out.push(inp[i]);
          return;
        }
        const bx = inp[2 * n - 2], by = inp[2 * n - 1];
        let init = true, sl = 0, lx = 0, ly = 0, fx = inp[0], fy = inp[1];
        for (let i = 0; i < n && !(inp[2 * i] === bx && inp[2 * i + 1] === by); i++) {
          const x = inp[2 * i], y = inp[2 * i + 1];
          const next = slope(fx, fy, x, y);
          if (init || next !== sl) {
            init = false;
            out.push(fx, fy);
            lx = fx; ly = fy;
            sl = next;
          } else if (euclidean(lx, ly, x, y) >= range) {
            out.push(fx, fy);
            lx = fx; ly = fy;
          }
          fx = x; fy = y;
        }
        out.push(bx, by);
      },
      open(cx, cy, out) {
        out.push(cx + 1, cy, cx - 1, cy, cx, cy + 1, cx, cy - 1, cx + 1, cy + 1, cx - 1, cy - 1, cx + 1, cy - 1, cx - 1, cy + 1);
      },
      reject,
      penalty(x, y) {
        let v = penalties.get(x, y);
        if (v === 0) {
          if (checkFlag(spaceDataWide(sc, x, y))) v = 2;
          else {
            const data = spaceData(sc, x, y);
            v = (data & 0x0400) === 0x0400 ? 3 : (data & 0x0800) === 0x0800 ? 4 : 1;   // Object, ClosedDoor
          }
          penalties.set(x, y, v);
        }
        return PENALTY[v];
      },
      mutate(pt) { mutateNear(sc, pt); },
      failed: no, stopped: no,
    };
  };

  const TELEPORT_MAX_RADIUS = 100;
  const teleportReducer = function (sc: Scope, radius: number): Reducer {
    const range = mImul(radius | 0, 10);
    const ring: number[] = [];   // the jumps of nearly a full range
    const r = mTrunc(range / 10);
    for (let x = -r; x <= r; x++) {
      for (let y = -r; y <= r; y++) {
        const e = euclidean(x, y, 0, 0);
        if (e < range && e > range - 5) ring.push(x, y);
      }
    }
    let bestX = 0, bestY = 0;   // bestPtSoFar
    const reject = rejecter(sc);
    return {
      reduce(inp, out) {
        const n = inp.length >> 1;
        if (!n) return;
        out.push(inp[0], inp[1]);
        if (n === 1) { out.push(inp[0], inp[1]); return; }
        let last = 0;
        while (last + 1 < n) {
          let next = last + 1;
          while (next < n && euclidean(inp[2 * next], inp[2 * next + 1], inp[2 * last], inp[2 * last + 1]) < range) next++;
          last = next - 1 > last ? next - 1 : last + 1;
          out.push(inp[2 * last], inp[2 * last + 1]);
        }
      },
      open(cx, cy, out, ex, ey) {
        // within a jump of the end: take it
        if (euclidean(ex, ey, cx, cy) < range - 20) { out.push(ex, ey); return; }
        if (bestX === 0) { bestX = cx; bestY = cy; }
        let val = 1000000, bx = 0, by = 0;
        if (euclidean(bestX, bestY, cx, cy) < 500) {
          for (let j = 0; j < ring.length; j += 2) {
            const x = ring[j] + cx, y = ring[j + 1] + cy;
            if (!reject(x, y)) {
              const e = euclidean(x, y, ex, ey);
              if (val > e) { val = e; bx = x; by = y; out.push(bx, by); }
            }
          }
          if (bx !== 0 && !sc.pathing.has(ptKey(bx, by)) && euclidean(bx, by, ex, ey) < euclidean(cx, cy, ex, ey)) {
            sc.pathing.add(ptKey(bx, by));
            out.push(bx, by);
            if (euclidean(bx, by, ex, ey) < euclidean(bestX, bestY, ex, ey)) { bestX = bx; bestY = by; }
            return;
          }
        }
        // no jump found: the points around
        for (let i = 1; i >= -1; i--) {
          for (let j = 1; j >= -1; j--) {
            if ((i === 0 && j === 0) || reject(cx + i, cy + j)) continue;
            out.push(cx + i, cy + j);
            sc.pathing.add(ptKey(cx + i, cy + j));
          }
        }
      },
      reject,
      penalty() { return 0; },
      mutate(pt) { mutateNear(sc, pt); },
      failed: no, stopped: no,
    };
  };

  const noReducer = function (sc: Scope): Reducer {
    const reject = rejecter(sc);
    return {
      reduce(inp, out) {
        out.length = 0;
        for (let i = 0; i < inp.length; i++) out.push(inp[i]);
      },
      open(cx, cy, out) {
        for (let i = 1; i >= -1; i--) for (let j = 1; j >= -1; j--) if (!(i === 0 && j === 0)) out.push(cx + i, cy + j);
      },
      reject,
      penalty() { return 0; },
      mutate(pt) {
        if (!reject(pt[0], pt[1])) return;
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) {
            if (i === 0 && j === 0) continue;
            if (!reject(pt[0] + i, pt[1] + j)) { pt[0] += i; pt[1] += j; return; }
          }
        }
      },
      failed: no, stopped: no,
    };
  };

  // Where a search started: a script's callback may let the game run, and the search stops when
  // the player is no longer there.
  interface Origin { session: number; levelNo: number; act: number }
  const captureOrigin = function (): Origin | null {
    if (!pu()) return null;   // (OpenGameSession)
    const o = { session, act: currentAct(), levelNo: playerArea() };
    return o.levelNo ? o : null;
  };
  const originHolds = function (o: Origin): boolean {
    return currentAct() === o.act && (session === o.session ? playerArea() : 0) === o.levelNo;
  };

  /** JSPathReducer: reject, reduce and mutate are the script's. */
  const scriptReducer = function (sc: Scope, self: any, rejectFn: Function, reduceFn: Function, mutateFn: Function): Reducer {
    let failed = false, stopped = false;
    const origin = captureOrigin();
    if (!origin) stopped = true;
    // the act's levels: the search never leaves them
    const rects: number[] = [];
    for (const info of levels()) if (info.placed) rects.push(info.x0, info.y0, info.x1, info.y1);
    const inLevels = function (x: number, y: number): boolean {
      const ux = x >>> 0, uy = y >>> 0;
      for (let i = 0; i < rects.length; i += 4) if (ux >= rects[i] && uy >= rects[i + 1] && ux < rects[i + 2] && uy < rects[i + 3]) return true;
      return false;
    };
    const verdicts = new Map<number, boolean>();
    const release = function () { cleanUp(sc); };
    const retake = function () {
      const there = reopen(sc);
      if (!stopped && (!origin || !originHolds(origin) || !there)) stopped = true;
    };
    const red: Reducer = {
      reduce(inp, out) {
        release();
        if (failed || stopped) return;
        const n = inp.length >> 1;
        const arr: any[] = [];
        for (let i = 0; i < n; i++) arr.push({ x: inp[2 * i], y: inp[2 * i + 1] });
        const pts = arr.slice();   // a callback may empty the array it is passed
        for (let i = 0; i < n; i++) {
          let keep: any;
          try { keep = reduceFn.call(self, pts[i], i, arr); } catch (e) { failed = true; red.error = e; return; }
          if (keep) out.push(inp[2 * i], inp[2 * i + 1]);
        }
      },
      open(cx, cy, out) {
        for (let i = 1; i >= -1; i--) for (let j = 1; j >= -1; j--) if (!(i === 0 && j === 0)) out.push(cx + i, cy + j);
      },
      reject(x, y) {
        if (failed || stopped || !inLevels(x, y)) return true;
        const key = ptKey(x, y);
        const known = verdicts.get(key);
        if (known !== undefined) return known;
        release();
        let rval: any, ok = true;
        try { rval = rejectFn.call(self, x, y); } catch (e) { ok = false; red.error = e; }
        retake();
        if (!ok) { failed = true; return true; }
        if (stopped) return true;
        const blocked = !!rval;
        verdicts.set(key, blocked);
        return blocked;
      },
      penalty() { return 0; },
      mutate(pt) {
        if (failed || stopped) return;
        let x = pt[0], y = pt[1];
        release();
        let ok = true;
        try {
          const res = mutateFn.call(self, x, y);
          if (res !== null && (typeof res === "object" || typeof res === "function")) {   // anything else keeps the point
            const d = [0, 0];
            for (let i = 0; i < 2; i++) {
              d[i] = Number(res[i]);
              if (!(d[i] > -2147483649.0 && d[i] < 2147483648.0)) throw new TypeError("getPath mutate must return [x, y] with two numbers in the 32-bit integer range");
            }
            x = mTrunc(d[0]);
            y = mTrunc(d[1]);
          }
        } catch (e) { ok = false; red.error = e; }
        retake();
        if (!ok) { failed = true; return; }
        if (stopped) return;
        if (!inLevels(x, y)) { stopped = true; return; }   // no path to or from a point outside the act's levels
        pt[0] = x;
        pt[1] = y;
      },
      failed() { return failed; },
      stopped() { return stopped; },
    };
    return red;
  };

  /** AStarPath::FindPath: the nodes back from the goal to the start, or null. */
  const findPath = function (reducer: Reducer, sx: number, sy: number, ex: number, ey: number, origin: Origin): number[] | null {
    // the nodes (x, y, g, parent), and std::priority_queue's heap of them: the least g + h on top,
    // equals in the order the library's push_heap and pop_heap leave them
    let cap = 4096, count = 0;
    let nx = new Int32Array(cap), ny = new Int32Array(cap), ng = new Int32Array(cap), np = new Int32Array(cap);
    let hcap = 4096, hn = 0;
    let hf = new Int32Array(hcap), hid = new Int32Array(hcap);
    const closed = pointBytes();
    const fresh: number[] = [];
    const grown = function (a: Int32Array, n: number): Int32Array { const b = new Int32Array(n); b.set(a); return b; };
    const push = function (x: number, y: number, parent: number, g: number) {
      if (count === cap) { cap *= 2; nx = grown(nx, cap); ny = grown(ny, cap); ng = grown(ng, cap); np = grown(np, cap); }
      const id = count++;
      nx[id] = x; ny[id] = y; ng[id] = g; np[id] = parent;
      const f = (g + diagonalShortcut(x, y, ex, ey)) | 0;
      // push_heap: up from the end while the parent is the greater
      if (hn === hcap) { hcap *= 2; hf = grown(hf, hcap); hid = grown(hid, hcap); }
      let hole = hn++;
      while (hole > 0) {
        const up = (hole - 1) >> 1;
        if (!(hf[up] > f)) break;
        hf[hole] = hf[up]; hid[hole] = hid[up];
        hole = up;
      }
      hf[hole] = f; hid[hole] = id;
    };
    const pop = function (): number {
      const top = hid[0];
      const bottom = --hn;
      if (bottom >= 1) {
        // pop_heap: the hole goes down to the bottom by the lesser child (the right one of equals),
        // then the last element goes up from there
        const f = hf[bottom], id = hid[bottom];
        let hole = 0, idx = 0;
        const maxNonLeaf = (bottom - 1) >> 1;
        while (idx < maxNonLeaf) {
          idx = 2 * idx + 2;
          if (hf[idx] > hf[idx - 1]) --idx;
          hf[hole] = hf[idx]; hid[hole] = hid[idx];
          hole = idx;
        }
        if (idx === maxNonLeaf && bottom % 2 === 0) {
          hf[hole] = hf[bottom - 1]; hid[hole] = hid[bottom - 1];
          hole = bottom - 1;
        }
        while (hole > 0) {
          const up = (hole - 1) >> 1;
          if (!(hf[up] > f)) break;
          hf[hole] = hf[up]; hid[hole] = hid[up];
          hole = up;
        }
        hf[hole] = f; hid[hole] = id;
      }
      return top;
    };

    if (!originHolds(origin)) return null;
    push(sx, sy, -1, 0);
    while (hn > 0) {
      const cur = pop();
      const cx = nx[cur], cy = ny[cur];
      if (closed.get(cx, cy) !== 0) continue;
      // (D2BS lets the game run here every half second of search and stops if the player has left
      // the level; the game is held while a script runs, so only a callback can change that.)
      if (reducer.failed() || reducer.stopped()) return null;
      if (cx === ex && cy === ey) {
        const back: number[] = [];
        for (let n = cur; n >= 0; n = np[n]) back.push(nx[n], ny[n]);
        return back;
      }
      closed.set(cx, cy, 1);
      reducer.open(cx, cy, fresh, ex, ey);
      const g = ng[cur];
      while (fresh.length) {
        const py = fresh.pop() as number, px = fresh.pop() as number;
        if (!(px === ex && py === ey) && reducer.reject(px, py)) {
          if (reducer.failed() || reducer.stopped()) return null;
          closed.set(px, py, 1);
          continue;
        }
        const penalty = reducer.penalty(px, py);
        push(px, py, cur, g + diagonalShortcut(cx, cy, px, py) + penalty);
      }
    }
    return null;
  };
  /** AStarPath::GetPath: the reduced path as a flat list of points (empty when there is none). */
  const pathOf = function (sc: Scope, reducer: Reducer, sx: number, sy: number, ex: number, ey: number): number[] {
    const origin = captureOrigin();
    if (!origin) return [];
    const start = [sx, sy], end = [ex, ey];
    if (reducer.reject(start[0], start[1])) reducer.mutate(start);
    if (reducer.reject(end[0], end[1])) reducer.mutate(end);
    if (reducer.failed() || reducer.stopped()) return [];
    if (!inActLevels(sc, start[0], start[1]) || !inActLevels(sc, end[0], end[1])) return [];
    const back = findPath(reducer, start[0], start[1], end[0], end[1], origin);
    if (!back) return [];
    const inp: number[] = [];
    for (let i = back.length - 2; i >= 0; i -= 2) inp.push(back[i], back[i + 1]);
    const out: number[] = [];
    reducer.reduce(inp, out);
    return out;
  };

  // --- getPath, getCollision (JSGame.cpp)
  global.getPath = function (this: any, ...args: any[]) {
    const wait = newWait();
    if (!waitReady(wait)) return warning("Game not ready");
    const argc = args.length;
    if (argc < 5) throw new Error("Not enough parameters were passed to getPath!");
    const lvl = args[0] >>> 0;
    const x = args[1] >>> 0;
    const y = args[2] >>> 0;
    const dx = args[3] >>> 0;
    const dy = args[4] >>> 0;
    const reductionType = argc > 5 ? args[5] >>> 0 : 0;
    const radius = argc > 6 ? args[6] >>> 0 : 20;
    let self: any = null;
    if (reductionType === 3) {
      if (argc < 10 || typeof args[7] !== "function" || typeof args[8] !== "function" || typeof args[9] !== "function") {
        throw new Error("getPath reduction type 3 needs reject, reduce and mutate functions");
      }
      self = this === undefined || this === null ? global : this;
    }
    if (lvl === 0) throw new Error("Invalid level passed to getPath");
    if (reductionType > 3) throw new Error("Invalid path reducer value!");
    if (reductionType === 1 && (radius === 0 || radius > TELEPORT_MAX_RADIUS)) throw new Error("Invalid radius passed to getPath");

    const map = openMap(lvl, wait);
    if (!map) throw new Error("Level Not loaded");
    let reducer: Reducer;
    let list: number[];
    try {
      reducer = reductionType === 0 ? walkReducer(map, radius) : reductionType === 1 ? teleportReducer(map, radius)
        : reductionType === 2 ? noReducer(map) : scriptReducer(map, self, args[7], args[8], args[9]);
      list = pathOf(map, reducer, x | 0, y | 0, dx | 0, dy | 0);
    } finally {
      cleanUp(map);
    }
    if (reducer.failed()) throw reducer.error;
    const points: any[] = [];
    for (let i = 0; i < list.length; i += 2) points.push({ x: list[i], y: list[i + 1] });
    return points;
  };

  global.getCollision = function (...args: any[]) {
    const wait = newWait();
    if (!waitReady(wait)) return warning("Game not ready");
    if (args.length < 3) throw new Error("getCollision: not enough arguments (area, x, y)");
    const levelId = args[0] >>> 0;
    const x = args[1] >>> 0;
    const y = args[2] >>> 0;
    const map = openMap(levelId, wait);
    if (!map) throw new Error("Level Not loaded");
    try {
      return mapData(map, x | 0, y | 0);
    } finally {
      cleanUp(map);
    }
  };

  // --- classes: none can be made by a script (EMPTY_CTOR)
  const klass = function (name: string): any {
    const C: any = function () { throw new Error("Invalid Operation"); };
    Object.defineProperty(C, "name", { value: name, configurable: true });
    global[name] = C;
    return C;
  };
  const fixed = function (o: any, props: Record<string, number>): any {   // read-only own properties
    for (const k of Object.keys(props)) Object.defineProperty(o, k, { value: props[k], writable: false, enumerable: true, configurable: false });
    return o;
  };

  // --- PresetUnit (JSPresetUnit.cpp)
  const PresetUnitClass = klass("PresetUnit");
  const makePreset = function (p: Preset, roomX: number, roomY: number, level: number): any {
    return fixed(Object.create(PresetUnitClass.prototype), { type: p.type | 0, roomx: roomX | 0, roomy: roomY | 0, x: p.x | 0, y: p.y | 0, id: p.id | 0, level: level | 0 });
  };
  const presetArg = function (v: any): number {
    if (v === undefined || v === null) return 0;
    const d = Number(v);
    return d !== d ? 0xffffffff : d >>> 0;
  };
  /** The preset units of a level that fit, room by room in the game's order. A room with neither a
   *  preset list nor its data is loaded for the look, as D2BS does (unless a load showed it has none). */
  const levelPresets = function (levelPtr: number, levelId: number, nType: number, nClass: number, firstOnly: boolean): any[] {
    const out: any[] = [];
    const no = u32(levelPtr + L.no);
    const info = findInfo(no);
    if (!info) return out;
    const lv = checkedRooms(info);
    const player = pu();
    const pAct = u32(player + U.act), near = room1Of(player);
    // what is there (reads), then the rooms that must be loaded, one at a time (calls)
    const lists: (Preset[] | null)[] = [];
    for (const r of lv.rooms) {
      const head = u32(r.ptr + R2.preset);
      lists.push(head ? presetsFrom(head) : u32(r.ptr + R2.room1) || r.noPreset ? [] : null);
    }
    for (let i = 0; i < lv.rooms.length; i++) {
      const r = lv.rooms[i];
      let list = lists[i], added = false;
      if (list === null) {
        d2.fn("D2COMMON_AddRoomData", pAct, no, r.x, r.y, near);
        added = u32(r.ptr + R2.room1) !== 0;
        list = presetsFrom(u32(r.ptr + R2.preset));
        if (added && !list.length) r.noPreset = true;
      }
      for (const p of list) {
        if ((nType === 0 || p.type === nType) && (nClass === 0 || p.id === nClass)) {
          out.push(makePreset(p, r.x, r.y, levelId));
          if (firstOnly) break;
        }
      }
      if (added) d2.fn("D2COMMON_RemoveRoomData", pAct, no, r.x, r.y, near);
      if (firstOnly && out.length) break;
    }
    return out;
  };
  global.getPresetUnits = function (...args: any[]) {
    const wait = newWait();
    if (!waitReady(wait)) return warning("Game not ready");
    if (args.length < 1) return false;
    const levelId = presetArg(args[0]);
    const nType = args.length >= 2 ? presetArg(args[1]) : 0;
    const nClass = args.length >= 3 ? presetArg(args[2]) : 0;
    const level = waitForLevel(levelId, wait);
    if (!level) throw new Error("getPresetUnits failed, couldn't access the level!");
    return levelPresets(level, levelId, nType, nClass, false);
  };
  global.getPresetUnit = function (...args: any[]) {
    const wait = newWait();
    if (!waitReady(wait)) return warning("Game not ready");
    if (args.length < 1) return false;
    const levelId = presetArg(args[0]);
    const nType = args.length >= 2 ? presetArg(args[1]) : 0;
    const nClass = args.length >= 3 ? presetArg(args[2]) : 0;
    const level = waitForLevel(levelId, wait);
    if (!level) throw new Error("getPresetUnit failed, couldn't access the level!");
    const found = levelPresets(level, levelId, nType, nClass, true);
    return found.length ? found[0] : false;
  };

  // --- Exit (JSExits.cpp) and Area (JSArea.cpp)
  const ExitClass = klass("Exit");
  const AreaClass = klass("Area");
  interface AreaPriv { id: number; exits: any[] | undefined }
  const areas = new WeakMap<object, AreaPriv>();
  const areaLevel = function (self: any): { a: AreaPriv; info: LevelInfo } {
    const a = self !== null && typeof self === "object" ? areas.get(self) : undefined;
    if (!a) throw new Error("Area not loaded");
    const ptr = waitForLevel(a.id, newWait());
    const info = ptr ? findInfo(a.id >>> 0) : null;
    if (!info) throw new Error("Area not loaded");
    return { a, info };
  };
  const areaProps: Record<string, PropertyDescriptor> = {
    exits: {
      get(this: any) {
        const { a } = areaLevel(this);
        if (a.exits === undefined) {
          const map = openMap(a.id, null);
          if (!map) throw new Error("Area not loaded");
          let found: ExitRec[];
          try { found = getExits(map); } finally { cleanUp(map); }
          a.exits = found.map(function (e) {
            return fixed(Object.create(ExitClass.prototype), { x: e.x | 0, y: e.y | 0, target: e.target | 0, type: e.type, tileid: e.tileid | 0, level: a.id | 0 });
          });
        }
        return a.exits;
      },
    },
    name: {
      get(this: any) {
        const { a } = areaLevel(this);
        if (!names.has(a.id)) {
          const txt = d2.fn("D2COMMON_GetLevelText", a.id);
          names.set(a.id, txt ? d2.cstr(txt + d2.off("LevelTxt", "szName"), 40) : undefined);
        }
        return names.get(a.id);
      },
    },
    x: { get(this: any) { return areaLevel(this).info.px | 0; } },
    xsize: { get(this: any) { return areaLevel(this).info.sx | 0; } },
    y: { get(this: any) { return areaLevel(this).info.py | 0; } },
    ysize: { get(this: any) { return areaLevel(this).info.sy | 0; } },
    id: { get(this: any) { return areaLevel(this).info.no | 0; } },
  };
  for (const k of Object.keys(areaProps)) { areaProps[k].enumerable = true; areaProps[k].configurable = true; }
  Object.defineProperties(AreaClass.prototype, areaProps);
  global.getArea = function (...args: any[]) {
    const wait = newWait();
    if (!waitReady(wait)) throw new Error("Get Area: Game not ready");
    let nArea = 0;
    if (args.length === 1) {
      const v = args[0];
      if (typeof v !== "number" || (v | 0) !== v) throw new Error("Invalid parameter passed to getArea!");
      nArea = v;
      if (nArea < 0) throw new Error("Invalid parameter passed to getArea!");
    }
    let found = false;
    while (!found && waitReady(wait)) {
      tick();
      if (args.length !== 1) nArea = playerArea();
      if (getLevel(nArea)) found = true;
      else if (!retryIfBusy(wait)) break;
    }
    if (!found) return false;
    const area = Object.create(AreaClass.prototype);
    areas.set(area, { id: nArea, exits: undefined });
    Object.defineProperties(area, areaProps);
    return area;
  };

  // --- Room (JSRoom.cpp). A Room keeps a copy of where its room is, not the game's pointer: the
  // game frees a level's rooms when it pleases, and the live room is found again by level and place.
  const RoomClass = klass("Room");
  interface RoomSnap { session: number; levelNo: number; x: number; y: number; sx: number; sy: number; hasNumber: boolean; number: number; tomb: number }
  const snaps = new WeakMap<object, RoomSnap>();
  const snapOf = function (self: any): RoomSnap | undefined {
    return self !== null && (typeof self === "object" || typeof self === "function") ? snaps.get(self) : undefined;
  };
  const fillSnapshot = function (s: RoomSnap, r2: number) {
    const lv = u32(r2 + R2.level);
    const m = lv ? u32(lv + L.misc) : 0;
    const presetType = u32(r2 + R2.presetType), type2 = u32(r2 + R2.type2);
    s.levelNo = lv ? u32(lv + L.no) : 0;
    s.x = u32(r2 + R2.x); s.y = u32(r2 + R2.y); s.sx = u32(r2 + R2.sx); s.sy = u32(r2 + R2.sy);
    s.hasNumber = presetType !== 2 || !!type2;
    s.number = presetType !== 2 ? 0xffffffff : type2 ? u32(type2) : 0;   // (pType2Info->dwRoomNumber is its first field)
    s.tomb = m ? u32(m + M.tomb) : 0;
  };
  const roomProps: Record<string, PropertyDescriptor> = {
    number: { get(this: any) { const s = snapOf(this); return s && s.hasNumber ? s.number | 0 : undefined; } },
    x: { get(this: any) { const s = snapOf(this); return s ? s.x | 0 : undefined; } },
    y: { get(this: any) { const s = snapOf(this); return s ? s.y | 0 : undefined; } },
    xsize: { get(this: any) { const s = snapOf(this); return s ? mImul(s.sx, 5) : undefined; } },
    ysize: { get(this: any) { const s = snapOf(this); return s ? mImul(s.sy, 5) : undefined; } },
    subnumber: { get(this: any) { return undefined; } },
    area: { get(this: any) { const s = snapOf(this); return s && s.levelNo ? s.levelNo | 0 : undefined; } },
    level: { get(this: any) { const s = snapOf(this); return s && s.levelNo ? s.levelNo | 0 : undefined; } },
    correcttomb: { get(this: any) { const s = snapOf(this); return s && s.tomb ? s.tomb | 0 : undefined; } },
  };
  for (const k of Object.keys(roomProps)) { roomProps[k].enumerable = true; roomProps[k].configurable = true; }
  Object.defineProperties(RoomClass.prototype, roomProps);
  const buildRoom = function (r2: number): any {   // BuildRoomObject
    if (!r2 || !pu()) return undefined;
    const s: RoomSnap = { session, levelNo: 0, x: 0, y: 0, sx: 0, sy: 0, hasNumber: false, number: 0, tomb: 0 };
    fillSnapshot(s, r2);
    const room = Object.create(RoomClass.prototype);
    snaps.set(room, s);
    Object.defineProperties(room, roomProps);
    return room;
  };
  const findRoomLevel = function (s: RoomSnap | undefined): LevelInfo | null {
    if (!s || !s.levelNo || s.session !== session) return null;
    if (!syncAct()) return null;
    const info = findInfo(s.levelNo);
    if (!info) return null;
    if (!u32(info.ptr + L.first) && gameReady()) initLevel(info);
    return u32(info.ptr + L.first) ? info : null;
  };
  /** The record of the room a Room object stands for, its Room2 live, or null. */
  const findLiveRoom = function (s: RoomSnap | undefined): RoomRec | null {
    const info = findRoomLevel(s);
    if (!info || !s) return null;
    const lv = levelRec(info);
    const r = lv.all.get(roomKey(s.x, s.y));
    return r && validRoom(r) ? r : null;
  };
  /** A room's collision map for the script: read where the room is loaded; else loaded with
   *  LoadRoomData(player's act, room, player's room) and unloaded again, as JSRoom.cpp does, unless
   *  what an earlier load of ours read is kept. Null when the room has none. */
  const roomColl = function (r: RoomRec): Coll | null {
    let r1 = u32(r.ptr + R2.room1);
    if (r1) return snapshotColl(r1);
    if (r.stat) return r.stat;
    const player = pu();
    const pAct = u32(player + U.act), near = room1Of(player);
    loadRoomData(pAct, r.ptr, r.lv.no, r.x, r.y, near);
    r1 = u32(r.ptr + R2.room1);
    if (!r1) return null;
    const c = snapshotColl(r1);
    r.stat = c;
    if (!u32(r.ptr + R2.preset)) r.noPreset = true;
    d2.fn("D2COMMON_RemoveRoomData", pAct, r.lv.no, r.x, r.y, near);
    return c;
  };

  const roomMethods: Record<string, Function> = {
    getNext(this: any) {
      const s = snapOf(this);
      if (!s) return false;
      tick();
      const r = findLiveRoom(s);
      const next = r ? u32(r.ptr + R2.next) : 0;
      if (!next) return false;
      fillSnapshot(s, next);
      return true;
    },
    reveal(this: any, ...args: any[]) {
      const s = snapOf(this);
      const drawPresets = args.length === 1 && typeof args[0] === "boolean" ? args[0] : false;
      tick();
      const r = gameReady() ? findLiveRoom(s) : null;
      if (!r) return undefined;
      return revealRoom(r.ptr, drawPresets);
    },
    getPresetUnits(this: any, ...args: any[]) {
      const s = snapOf(this);
      if (!s) return undefined;
      const nType = args.length < 1 ? 0 : args[0] >>> 0;
      const nClass = args.length < 2 ? 0 : args[1] >>> 0;
      tick();
      const r = gameReady() ? findLiveRoom(s) : null;
      if (!r) return undefined;
      const out: any[] = [];
      const player = pu();
      const pAct = u32(player + U.act), near = room1Of(player);
      let added = false;
      // loaded only when it has neither a preset list nor its data (a reload adds presets again)
      if (!u32(r.ptr + R2.preset) && !u32(r.ptr + R2.room1) && !r.noPreset) {
        d2.fn("D2COMMON_AddRoomData", pAct, r.lv.no, r.x, r.y, near);
        added = u32(r.ptr + R2.room1) !== 0;
        if (added && !u32(r.ptr + R2.preset)) r.noPreset = true;
      }
      for (const p of presetsFrom(u32(r.ptr + R2.preset))) {
        if ((p.type === nType || nType === 0) && (p.id === nClass || nClass === 0)) out.push(makePreset(p, r.x, r.y, r.lv.no));
      }
      if (added) d2.fn("D2COMMON_RemoveRoomData", pAct, r.lv.no, r.x, r.y, near);
      return out;
    },
    getCollision(this: any) {
      const s = snapOf(this);
      tick();
      const r = gameReady() ? findLiveRoom(s) : null;
      if (!r) return undefined;
      const c = roomColl(r);
      if (!c) return undefined;
      const rows: number[][] = [];
      for (let j = 0, p = 0; j < c.h; j++) {
        const row: number[] = [];
        for (let i = 0; i < c.w; i++) row.push(c.d[p++]);
        rows.push(row);
      }
      return rows;
    },
    getCollisionA(this: any) {
      const s = snapOf(this);
      tick();
      const r = gameReady() ? findLiveRoom(s) : null;
      if (!r) return undefined;
      const c = roomColl(r);
      if (!c) return undefined;
      const out = new Uint16Array(mImul(r.sx, 5) * mImul(r.sy, 5));
      out.set(c.d.length > out.length ? c.d.subarray(0, out.length) : c.d);
      return out;
    },
    getNearby(this: any) {
      const s = snapOf(this);
      const out: any[] = [];
      tick();
      const r = findLiveRoom(s);
      if (!r) return out;
      const near = u32(r.ptr + R2.near), count = u32(r.ptr + R2.roomsNear);
      for (let i = 0; near && i < count && i < 1024; i++) {
        const o = u32(near + 4 * i);
        if (!o) continue;
        const room = buildRoom(o);
        if (room) out.push(room);
      }
      return out;
    },
    getStat(this: any, ...args: any[]) {
      const s = snapOf(this);
      if (!s || args.length < 1 || args[0] === undefined || args[0] === null) return null;
      const d = Number(args[0]);
      if (d !== d) return null;
      const nStat = d | 0;
      tick();
      const r = gameReady() ? findLiveRoom(s) : null;
      if (!r) return null;
      const player = pu();
      const pAct = u32(player + U.act), near = room1Of(player);
      let r1 = u32(r.ptr + R2.room1), added = false;
      if (!r1) {
        loadRoomData(pAct, r.ptr, r.lv.no, r.x, r.y, near);
        r1 = u32(r.ptr + R2.room1);
        added = r1 !== 0;
      }
      let out: number | null = null;
      if (r1) {   // a stat the room has no data for stays null
        const cm = u32(r1 + R1.coll);
        if (nStat === 0) out = u32(r1 + R1.xStart) | 0;
        else if (nStat === 1) out = u32(r1 + R1.yStart) | 0;
        else if (nStat === 2) out = u32(r1 + R1.xSize) | 0;
        else if (nStat === 3) out = u32(r1 + R1.ySize) | 0;
        else if (nStat === 4) out = r.x | 0;
        else if (nStat === 5) out = r.y | 0;
        else if (nStat === 6) out = r.sx | 0;
        else if (nStat === 7) out = r.sy | 0;
        else if (cm) {
          if (nStat === 9) out = u32(cm + CM.gx) | 0;
          else if (nStat === 10) out = u32(cm + CM.gy) | 0;
          else if (nStat === 11) out = u32(cm + CM.gw) | 0;
          else if (nStat === 12) out = u32(cm + CM.gh) | 0;
          else if (nStat === 13) out = u32(cm + CM.rx) | 0;
          else if (nStat === 14) out = u32(cm + CM.ry) | 0;
          else if (nStat === 15) out = u32(cm + CM.rw) | 0;
          else if (nStat === 16) out = u32(cm + CM.rh) | 0;
        }
      }
      if (added) d2.fn("D2COMMON_RemoveRoomData", pAct, r.lv.no, r.x, r.y, near);
      return out;
    },
    getFirst(this: any) {
      const s = snapOf(this);
      if (!s) return undefined;
      tick();
      const info = findRoomLevel(s);
      if (!info) return undefined;
      return buildRoom(u32(info.ptr + L.first));
    },
    unitInRoom(this: any, ...args: any[]) {
      const s = snapOf(this);
      const arg = args[0];
      if (!s || args.length < 1 || arg === null || (typeof arg !== "object" && typeof arg !== "function")) return undefined;
      let unit = 0;
      try { unit = d2.unitPtr(arg) >>> 0; } catch (e) { unit = 0; }   // (not a Unit)
      if (!unit) return undefined;
      tick();
      if (!playerActLoaded()) return undefined;
      const r1 = d2.fn("D2COMMON_GetRoomFromUnit", unit);
      const r2 = r1 ? u32(r1 + R1.room2) : 0;
      const lv = r2 ? u32(r2 + R2.level) : 0;
      if (!lv) return undefined;
      return s.session === session && u32(lv + L.no) === s.levelNo && u32(r2 + R2.x) === s.x && u32(r2 + R2.y) === s.y;
    },
  };
  for (const k of Object.keys(roomMethods)) Object.defineProperty(RoomClass.prototype, k, { value: roomMethods[k], writable: true, enumerable: false, configurable: true });

  global.getRoom = function (...args: any[]) {
    const wait = newWait();
    if (!waitReady(wait)) throw new Error("Get Room Game not ready");
    const argc = args.length;
    const byArea = argc === 1, byPoint = argc === 2 || argc === 3;
    let levelId = 0, nX = 0, nY = 0;
    if (byArea) levelId = args[0] >>> 0;
    else if (argc === 2) { nX = args[0] >>> 0; nY = args[1] >>> 0; }
    else if (argc === 3) { levelId = args[0] >>> 0; nX = args[1] >>> 0; nY = args[2] >>> 0; }
    const playerRoom = byArea && levelId === 0;
    const noPoint = byPoint && (!nX || !nY);   // a point with a zero coordinate names no room
    let held = false, pPlayerRoom = 0, pLevel = 0;
    const was = session;
    while (waitReady(wait)) {
      tick();
      if (session !== was || !pu()) return undefined;
      pPlayerRoom = 0; pLevel = 0;
      if ((byArea && !playerRoom) || argc === 3) {
        pLevel = getLevel(levelId);
      } else {
        const r1 = playerActLoaded() ? room1Of(pu()) : 0;
        const r2 = r1 ? u32(r1 + R1.room2) : 0;
        if (playerRoom) pPlayerRoom = r2;
        else pLevel = r2 ? u32(r2 + R2.level) : 0;
      }
      if (noPoint || pPlayerRoom || (pLevel && u32(pLevel + L.first))) { held = true; break; }
      if (!retryIfBusy(wait)) break;
    }
    if (!held || noPoint) return undefined;

    let found = playerRoom ? pPlayerRoom : u32(pLevel + L.first);
    if (byPoint) {
      // the room whose collision map holds the point; none leaves the level's first room
      const info = findInfo(u32(pLevel + L.no));
      const lv = info ? checkedRooms(info) : null;
      const rooms = lv ? lv.rooms : [];
      const loaded = liveRooms();
      for (const r of rooms) {
        let c: Coll | null;
        const r1 = loaded.get(r.ptr) || 0;
        if (r1) {
          const cm = u32(r1 + R1.coll);
          c = cm ? { x: u32(cm + CM.gx), y: u32(cm + CM.gy), w: u32(cm + CM.gw), h: u32(cm + CM.gh), d: r.stat ? r.stat.d : new Uint16Array(0) } : null;
        } else if (r.stat) {
          c = r.stat;
        } else {
          c = roomColl(r);
        }
        if (c && nX >= c.x && nY >= c.y && nX < ((c.x + c.w) >>> 0) && nY < ((c.y + c.h) >>> 0)) { found = r.ptr; break; }
      }
    }
    return buildRoom(found);
  };

  // --- revealing the automap (Room.cpp, my_revealLevel)
  const initAutomapLayer = function (levelNo: number): number {   // InitAutomapLayer, and its stub: the layer number in edi
    const layer = d2.fn("D2COMMON_GetLayer", levelNo);
    if (!layer) return 0;
    const n = u32(layer + d2.off("AutomapLayer2", "nLayerNo"));
    return d2.callAt(d2.va("D2CLIENT_InitAutomapLayer_I"), { ecx: n, edi: n }, []);
  };
  const drawPresets = function (r2: number) {   // DrawPresets: the shrines and the special automap icons
    const lv = u32(r2 + R2.level);
    const levelNo = lv ? u32(lv + L.no) : 0;
    const roomX = u32(r2 + R2.x), roomY = u32(r2 + R2.y);
    const presets = presetsFrom(u32(r2 + R2.preset));
    const autoMap = d2.off("ObjectTxt", "nAutoMap");
    const cellAt = d2.off("AutomapCell", "nCellNo");
    const objects = d2.off("AutomapLayer", "pObjects");
    for (const p of presets) {
      let cell = -1;
      if (p.type === 1) {
        if (p.id === 256) cell = 300;
        if (p.id === 745) cell = 745;
      } else if (p.type === 2) {
        if (p.id === 580 && levelNo === 79) cell = 318;
        if (p.id === 371) cell = 301;
        if (p.id === 152) cell = 300;
        if (p.id === 460) cell = 1468;
        if (p.id === 402 && levelNo === 46) cell = 0;
        if (p.id === 267 && levelNo !== 75 && levelNo !== 103) cell = 0;
        if (p.id === 376 && levelNo === 107) cell = 376;
        if (p.id > 574) cell = 0;
        if (cell === -1) {
          const obj = d2.fn("D2COMMON_GetObjectText", p.id);
          if (!obj) continue;
          cell = u32(obj + autoMap) | 0;
        }
      }
      if (cell > 0 && cell < 1258) {
        const pCell = d2.fn("D2CLIENT_NewAutomapCell");
        if (!pCell) continue;
        const pX = (p.x + mImul(roomX, 5)) | 0, pY = (p.y + mImul(roomY, 5)) | 0;
        const xPixel = (mTrunc(((pX - pY) * 16) / 10) + 1) & 0xffff;
        const yPixel = (mTrunc(((pY + pX) * 8) / 10) - 3) & 0xffff;
        const le = function (v: number): string { return (v & 0xff).toString(16).padStart(2, "0") + ((v >> 8) & 0xff).toString(16).padStart(2, "0"); };
        d2.writeHex(pCell + cellAt, le(cell) + le(xPixel) + le(yPixel));   // nCellNo, xPixel, yPixel
        d2.fn("D2CLIENT_AddAutomapCell", pCell, d2.var32("D2CLIENT_AutomapLayer") + objects);
      }
    }
  };
  const revealRoom = function (r2: number, revealPresets: boolean): boolean {   // RevealRoom
    if (!r2) return false;
    const player = pu();
    const playerLevel = levelOfPlayer(player);
    if (!player || !playerLevel) return false;
    const dwLevelNo = u32(playerLevel + L.no);
    const lv = u32(r2 + R2.level);
    const m = lv ? u32(lv + L.misc) : 0;
    if (!lv || !m) return false;
    const levelNo = u32(lv + L.no), x = u32(r2 + R2.x), y = u32(r2 + R2.y);
    const actPtr = u32(m + M.act);
    let added = false, init = false;
    if (!u32(r2 + R2.room1)) {
      loadRoomData(actPtr, r2, levelNo, x, y, 0);
      added = true;
    }
    const r1 = u32(r2 + R2.room1);
    if (!r1) return false;
    // somewhere other than the player's area: the automap layer to draw on is that area's
    if (!(levelNo && dwLevelNo === levelNo)) {
      initAutomapLayer(levelNo);
      init = true;
    }
    d2.fn("D2CLIENT_RevealAutomapRoom", r1, 1, d2.var32("D2CLIENT_AutomapLayer"));
    if (revealPresets) drawPresets(r2);
    if (added) d2.fn("D2COMMON_RemoveRoomData", actPtr, levelNo, x, y, 0);
    if (init) initAutomapLayer(dwLevelNo);
    return true;
  };
  global.revealLevel = function (...args: any[]) {
    const drawThem = args.length === 1 && typeof args[0] === "boolean" ? args[0] : false;
    tick();
    if (!playerActLoaded() || !gameReady()) return false;
    const level = levelOfPlayer(pu());
    if (!level) return false;
    const rooms: number[] = [];
    for (let p = u32(level + L.first); p && rooms.length < 16384; p = u32(p + R2.next)) rooms.push(p);
    for (const r2 of rooms) revealRoom(r2, drawThem);
    return true;
  };
})(this);
