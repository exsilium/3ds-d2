// D2BS's interface, the game's global functions: what a script does to the game that is neither a
// Unit nor the map (clicks, trade, party, packets, the game's tables, chat), and the menu's
// functions as they answer inside a game.
//
// This is a port of D2BS (third_party/d2bs, the d2bs project's C++): JSGame.cpp, JSParty.cpp,
// MPQStats.cpp, JSMenu.cpp, JSControl.cpp, the game-facing part of JSCore.cpp, and what they call in
// Core.cpp, Game.cpp and D2Helpers.cpp. Argument checks, throws and return values follow that
// source function by function; D2BS's two data tables (the columns of the game's tables in
// MPQStats.h, the skill names in D2Skills.h) are read from D2BS's headers where they stand.
declare const __d2: any;

(function (global: any) {
  const d2 = __d2;

  // --- small things every function here uses
  const sleep: (ms: number) => any = global.delay;            // (kolbot replaces neither, but a script may)
  const ticks: () => number = global.getTickCount;
  const missing = function (name: string) { if (typeof d2.missing === "function") d2.missing(name); };
  /** JS_ReportWarning: said, and the script goes on. */
  const warn = function (msg: string) { d2.log("[" + d2.file + "] warning: " + msg); };

  // SpiderMonkey's tests of a value, as D2BS's natives make them.
  const isInt = (v: any): boolean => typeof v === "number" && (v | 0) === v;                     // JSVAL_IS_INT
  const isNum = (v: any): boolean => typeof v === "number";                                      // JSVAL_IS_NUMBER
  const isBool = (v: any): boolean => typeof v === "boolean";                                    // JSVAL_IS_BOOLEAN
  const isStr = (v: any): boolean => typeof v === "string";                                      // JSVAL_IS_STRING
  const isObj = (v: any): boolean => v === null || typeof v === "object" || typeof v === "function";   // JSVAL_IS_OBJECT (null is one)
  const isPrimitive = (v: any): boolean => v === null || (typeof v !== "object" && typeof v !== "function");
  const u16 = (v: any): number => (Number(v) | 0) & 0xffff;
  const u32 = (v: any): number => Number(v) >>> 0;
  const i32 = (v: any): number => Number(v) | 0;

  // Constants.h
  const UNIT_PLAYER = 0, UNIT_MONSTER = 1, UNIT_ITEM = 4;
  const LOCATION_BELT = 2, LOCATION_INVENTORY = 3, LOCATION_TRADE = 5, LOCATION_CUBE = 6, LOCATION_STASH = 7;
  const CLICKTARGET_INVENTORY = 0, CLICKTARGET_TRADE = 2, CLICKTARGET_CUBE = 3, CLICKTARGET_STASH = 4;
  const PLAYER_TYPE_HARDCORE = 4, PLAYER_TYPE_EXPAC = 32;
  const MERCS = [0x010f, 0x0152, 0x0167, 0x0231];             // MERC_A1, MERC_A2, MERC_A3, MERC_A5
  const STAT_STATPOINTSLEFT = 4, STAT_SKILLPOINTSLEFT = 5;
  const UI_CUBE = 0x1a;
  const GAME_READY_TIMEOUT = 5000;                            // d2bs.ini's GameReadyTimeout, its default (5 s)
  /** d2bs.ini's EnableUnsupported, which kolbot needs set; the bridge may say otherwise. */
  const unsupported = function (): boolean { return d2.enableUnsupported !== false; };

  // --- D2Helpers.cpp: the waits and the player's act
  /** WaitForGameReady: false at the menu, true in a game, and while the game is busy the wait (the game moves in it). */
  const waitForGameReady = function (): boolean {
    const start = ticks();
    for (;;) {
      const s = d2.clientState();
      if (s === "ingame") return true;
      if (s !== "busy") return false;
      sleep(10);
      if (ticks() - start >= GAME_READY_TIMEOUT) return false;
    }
  };
  /** THROW_WARNING(cx, vp, "Game not ready"): a warning, and false. */
  const notReady = function (): false { warn("Game not ready"); return false; };
  const playerActLoaded = function (): boolean {
    const player = d2.view("UnitAny", d2.playerUnit());
    const act = d2.view("Act", d2.var32("D2CLIENT_CurrentAct"));
    return !!(player && act && player.pAct === act.$va && act.pMisc);
  };
  /** GetPlayerAreaLocked */
  const playerArea = function (): number {
    if (d2.clientState() !== "ingame" || !playerActLoaded()) return 0;
    return d2.unitArea(d2.playerUnit());
  };

  /** What GetUnitPrivate and D2CLIENT_FindUnit tell D2BS of a script's object: is it a Unit, and where it is now (0: gone). */
  const unitOf = function (o: any): { unit: boolean; ptr: number } {
    if (isPrimitive(o)) return { unit: false, ptr: 0 };
    const ptr = typeof d2.unitPtr === "function" ? d2.unitPtr(o) >>> 0 : 0;
    if (ptr) return { unit: true, ptr };
    let unit = false;
    try {
      unit = typeof d2.isUnit === "function" ? !!d2.isUnit(o) : typeof global.Unit === "function" && o instanceof global.Unit;
    } catch (e) { unit = false; }
    return { unit, ptr: 0 };
  };

  // --- the game's functions D2BS reaches through naked stubs (D2Helpers.cpp, D2Ptrs.h's macros)
  /** D2CLIENT_GetUIState: the number in eax (and ecx). */
  const getUIState = function (n: number): number { return d2.callAt(d2.va("D2CLIENT_GetUiVar_I"), { eax: n, ecx: n }, []); };
  const setUIState = function (n: number, on: boolean) { d2.fn("D2CLIENT_SetUIVar", n, on ? 1 : 0, 0); };
  const bytesHex = function (bytes: number[]): string {
    let s = "";
    for (const b of bytes) s += (b & 0xff).toString(16).padStart(2, "0");
    return s;
  };
  const le = function (v: number, n: number): number[] {
    const out: number[] = [];
    for (let b = 0; b < n; b++) out.push((v >>> (8 * b)) & 0xff);
    return out;
  };
  /** A packet in the game's memory, four zero bytes after it (D2BS's kPacketPad), and `more` bytes of room after those. */
  const packetAt = function (bytes: number[], more?: number): number {
    const va = d2.tmp(bytes.length + 4 + (more || 0));
    d2.writeHex(va, bytesHex(bytes) + "00000000");
    return va;
  };
  const netSend = function (bytes: number[]): number { return d2.fn("D2NET_SendPacket", bytes.length, 1, packetAt(bytes)); };
  /** D2CLIENT_SendGamePacket_ASM: the length in edi, the packet on the stack. */
  const sendGamePacket = function (bytes: number[]): number {
    return d2.callAt(d2.va("D2CLIENT_SendGamePacket_I"), { edi: bytes.length }, [packetAt(bytes)]);
  };
  /** A slot of D2CLIENT_BodyClickTable: void __fastcall(UnitAny* pPlayer, Inventory* pInventory, int loc), or 0. */
  const bodyClick = function (loc: number): number { return d2.u32((d2.va("D2CLIENT_BodyClickTable") + 4 * loc) >>> 0); };
  const callBodyClick = function (click: number, player: any, loc: number) {
    d2.callAt(click, { ecx: player.$va, edx: player.pInventory }, [loc]);
  };
  /** D2CLIENT_LeftClickItem: the location in eax, the rest on the stack. */
  const leftClickItem = function (location: number, player: any, x: number, y: number, clickType: number, layout: number) {
    d2.callAt(d2.va("D2CLIENT_LeftClickItem_I"), { eax: location }, [player.$va, player.pInventory, x, y, clickType, layout]);
  };
  /** D2CLIENT_RightClickItem (D2CLIENT_ClickItemRight_ASM): x in edx, y in ecx, the location in eax. */
  const rightClickItem = function (x: number, y: number, location: number, player: any) {
    d2.callAt(d2.va("D2CLIENT_ClickItemRight_I"), { ecx: y, edx: x, eax: location }, [player.$va, player.pInventory]);
  };
  /** D2CLIENT_ClickBelt: x in ecx, y in edx and eax, the inventory on the stack. */
  const clickBelt = function (x: number, y: number, inventory: number) {
    d2.callAt(d2.va("D2CLIENT_ClickBelt_I"), { ecx: x, edx: y, eax: y }, [inventory]);
  };
  /** D2CLIENT_ClickBeltRight_ASM(a, b, shift, pos): a in ecx, b in edx, shift in eax, pos on the stack. */
  const clickBeltRight = function (a: number, b: number, shift: boolean, pos: number) {
    d2.callAt(d2.va("D2CLIENT_ClickBeltRight_I"), { ecx: a, edx: b, eax: shift ? 1 : 0 }, [pos]);
  };
  const mercItemAction = function (packetType: number, slot: number) {
    d2.callAt(d2.va("D2CLIENT_MercItemAction_I"), { ecx: packetType, edx: slot }, []);
  };
  /** GetMercUnit: the player's hireling among the act's rooms, or 0. */
  const getMercUnit = function (player: any): number {
    const act = d2.view("Act", d2.var32("D2CLIENT_CurrentAct"));
    if (!player || !act || player.pAct !== act.$va || !act.pMisc) return 0;
    let rooms = 0;
    for (let room = d2.view("Room1", act.pRoom1); room && rooms < 0x10000; room = d2.view("Room1", room.pRoomNext), rooms++) {
      let units = 0;
      for (let u = d2.view("UnitAny", room.pUnitFirst); u && units < 0x10000; u = d2.view("UnitAny", u.pRoomNext), units++) {
        if (u.dwType === UNIT_MONSTER && MERCS.indexOf(u.dwTxtFileNo) >= 0 && d2.fn("D2CLIENT_GetMonsterOwner", u.dwUnitId) === player.dwUnitId) return u.$va;
      }
    }
    return 0;
  };

  // --- JSGame.cpp, my_clickMap and Core.cpp's ClickMap
  // D2BS patches the call of D2CLIENT_GetSelectedUnit inside D2CLIENT_ClickMap (Patch.h, 0x462D72) to answer with
  // the unit the script clicks. That patch is not in the lab's game, so the unit is written where the game keeps
  // its selection for that call to find: next to D2CLIENT_PlayerUnit (1.14d 0x7A6A70) the selected unit's id
  // (0x7A6A78), type (0x7A6A8C), the "there is one" flag (0x7A6A94) and the selection's hold (0x7A6A98).
  const SEL_ID = 0x08, SEL_TYPE = 0x1c, SEL_SET = 0x24, SEL_HELD = 0x28;
  const clickMapAt = function (clickType: number, x: number, y: number, shift: number) {
    d2.fn("D2CLIENT_ClickMap", clickType, x, y, shift ? 0x0c : (d2.var32("D2CLIENT_AlwaysRun") ? 0x08 : 0));
  };
  /** Core.cpp's ClickMap */
  const clickMap = function (clickType: number, wX: number, wY: number, shift: number, unit: number): boolean {
    if (d2.clientState() !== "ingame") return false;
    let x = wX, y = wY;
    if (unit) { x = d2.unitX(unit); y = d2.unitY(unit); }
    // (D2COMMON_MapToAbsScreen, 0x643260, is this sum and nothing of the game's state: two writes, a
    // call and two reads less for every click on the ground)
    {
      const mx = x | 0, my = y | 0;
      x = ((mx - my) << 4) | 0;
      y = ((mx + my) * 8) | 0;
    }
    x = (x - d2.i32(d2.va("D2CLIENT_ViewportX"))) | 0;
    y = (y - d2.i32(d2.va("D2CLIENT_ViewportY"))) | 0;

    const oldX = d2.var32("D2CLIENT_MouseX"), oldY = d2.var32("D2CLIENT_MouseY");
    d2.setVar32("D2CLIENT_MouseX", 0);
    d2.setVar32("D2CLIENT_MouseY", 0);
    if (unit && unit !== d2.playerUnit()) {
      const sel = d2.va("D2CLIENT_PlayerUnit");
      const u = d2.view("UnitAny", unit);
      const was = { id: d2.u32(sel + SEL_ID), type: d2.u32(sel + SEL_TYPE), set: d2.u32(sel + SEL_SET), held: d2.u32(sel + SEL_HELD) };
      d2.w32(sel + SEL_ID, u.dwUnitId);
      d2.w32(sel + SEL_TYPE, u.dwType);
      d2.w32(sel + SEL_SET, 1);
      clickMapAt(clickType, x, y, shift);
      d2.callAt(d2.va("D2CLIENT_SetSelectedUnit_I"), { eax: 0, ecx: 0 }, []);     // D2CLIENT_SetSelectedUnit(NULL)
      if (was.held) {       // the game left a held selection alone: give it back its own
        d2.w32(sel + SEL_ID, was.id); d2.w32(sel + SEL_TYPE, was.type); d2.w32(sel + SEL_SET, was.set);
      }
    } else {
      // A click on the ground is on the ground whatever the game's own cursor hovers over: D2BS's
      // patch answers "nothing selected" to the game's click while it runs. Here the game's
      // selection is taken away for the call. (Left set, a monster under the cursor made every
      // such click a click on that monster: with Charge on the hand and the monster dead or out of
      // reach the character stood where it was, and kolbot's walk failed.)
      const sel = d2.va("D2CLIENT_PlayerUnit");
      const was = d2.u32(sel + SEL_SET);
      if (was) d2.w32(sel + SEL_SET, 0);
      clickMapAt(clickType, x, y, shift);
      if (was && !d2.u32(sel + SEL_SET)) d2.w32(sel + SEL_SET, was);
    }
    d2.setVar32("D2CLIENT_MouseX", oldX);
    d2.setVar32("D2CLIENT_MouseY", oldY);
    return true;
  };
  global.clickMap = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    const argc = a.length;
    if (argc < 3) return false;
    let clickType = 0, shift = 0, x = 0, y = 0;
    if (isInt(a[0])) clickType = u16(a[0]);
    if (isInt(a[1]) || isBool(a[1])) shift = u16(a[1]);
    if (isInt(a[2])) x = u16(a[2]);
    if (argc > 3 && isInt(a[3])) y = u16(a[3]);
    if (argc === 3 && isInt(a[0]) && (isInt(a[1]) || isBool(a[1])) && isObj(a[2]) && a[2] !== null) {
      const u = unitOf(a[2]);
      if (!u.unit) return false;
      if (!d2.gameReady()) return false;
      if (!u.ptr) return false;
      return clickMap(clickType, x, y, shift, u.ptr);
    } else if (argc > 3 && isInt(a[0]) && (isInt(a[1]) || isBool(a[1])) && isInt(a[2]) && isInt(a[3])) {
      return clickMap(clickType, x, y, shift, 0);
    }
    return false;
  };

  // --- trade and the NPC dialogs
  global.acceptTrade = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    const mode = a.length > 0 ? i32(a[0]) : 0;
    if (mode === 1) return !!d2.var32("D2CLIENT_bTradeAccepted");
    if (mode === 2) return d2.var32("D2CLIENT_RecentTradeId") | 0;
    if (mode === 3) return !!d2.var32("D2CLIENT_bTradeBlock");
    const id = d2.var32("D2CLIENT_RecentTradeId");
    if (id === 3 || id === 5 || id === 7) {
      if (d2.var32("D2CLIENT_bTradeBlock")) return false;        // Don't operate if we can't trade anyway ...
      if (d2.var32("D2CLIENT_bTradeAccepted")) {
        d2.setVar32("D2CLIENT_bTradeAccepted", 0);
        d2.fn("D2CLIENT_CancelTrade");
        return true;
      }
      d2.setVar32("D2CLIENT_bTradeAccepted", 1);
      d2.fn("D2CLIENT_AcceptTrade");
      return true;
    }
    throw new Error("Invalid parameter passed to acceptTrade!");
  };

  // TransactionDialogsLine_t as the compiler lays it out: text[120], unk[6], the handler (0x108), bMaybeSelectable
  // (0x10C). The lab's reading of the header is used when it has the handler; until then these are the header's own.
  const lineStruct = function (): { size: number; handler: number; selectable: number } {
    const s = d2.S && d2.S.TransactionDialogsLine_t;
    if (s && s.fields.handler) return { size: s.size, handler: s.fields.handler.off, selectable: s.fields.bMaybeSelectable.off };
    return { size: 0x110, handler: 0x108, selectable: 0x10c };
  };
  /** The open dialog's lines: their addresses (at most the ten the structure has). */
  const dialogLines = function (): number[] {
    const tdi = d2.view("TransactionDialogsInfo_t", d2.var32("D2CLIENT_pTransactionDialogsInfo"));
    if (!tdi) return [];
    const L = lineStruct();
    const out: number[] = [];
    const n = Math.min(tdi.numLines, 10);
    for (let i = 0; i < n; i++) out.push((tdi.dialogLines + i * L.size) >>> 0);
    return out;
  };
  global.tradeOk = function () {
    if (!waitForGameReady()) return notReady();
    const L = lineStruct();
    const tradeOK = d2.va("D2CLIENT_TradeOK");
    for (const line of dialogLines()) {
      // (if TransactionDialogs is not 1, a crash is guaranteed: CrazyCasta)
      if (d2.u32(line + L.handler) === tradeOK && d2.var32("D2CLIENT_TransactionDialogs") === 1) {
        d2.fn("D2CLIENT_TradeOK");
        return undefined;
      }
    }
    throw new Error("Not in proper state to click ok to trade.");
  };
  /** my_clickDialog, a line's handler(): only a line of the dialog that is open now, and only a selectable one. */
  const clickDialog = function (line: number): boolean {
    const L = lineStruct();
    const current = dialogLines().indexOf(line) >= 0;
    if (d2.gameReady() && current && d2.u32(line + L.selectable)) {
      d2.callAt(d2.u32(line + L.handler), null, []);
      return true;
    }
    throw new Error("That dialog is not currently clickable.");
  };
  global.getDialogLines = function () {
    if (!d2.var32("D2CLIENT_pTransactionDialogsInfo")) return undefined;
    const L = lineStruct();
    const out: any[] = [];
    for (const line of dialogLines()) {
      out.push({
        text: d2.wstr(line, 120),
        selectable: !!d2.u32(line + L.selectable),
        handler: function () { return clickDialog(line); },
      });
    }
    return out;
  };

  // --- my_clickItem
  const BELT = [[0, 0], [1, 0], [2, 0], [3, 0], [0, 1], [1, 1], [2, 1], [3, 1], [0, 2], [1, 2], [2, 2], [3, 2], [0, 3], [1, 3], [2, 3], [3, 3]];
  const beltPixel = function (i: number): { x: number; y: number } {
    if (d2.fn("D2GFX_GetScreenSize") === 2) return { x: 440 + BELT[i][0] * 29, y: 580 - BELT[i][1] * 29 };
    return { x: 360 + BELT[i][0] * 29, y: 460 - BELT[i][1] * 29 };
  };
  /** (InventoryLayout*)p_D2CLIENT_xLayout: the layout is the variable itself. */
  const layoutOf = function (name: string): any { return d2.view("InventoryLayout", d2.va(name)); };
  // A layout the game has not filled in (its squares are 0 pixels: the stash's, the cube's or the
  // trade's before the game has had that panel) is not clicked through: the game's own code
  // divides the click's place by the square's width, and a division by zero there ended a run of
  // two hours a minute into it (0x0049002e, in D2CLIENT_LeftClickItem). Said once for each.
  const emptyLayouts = new Set<string>();
  const usable = function (layout: any, what: string): boolean {
    if (layout && layout.SlotPixelWidth && layout.SlotPixelHeight) return true;
    // The inventory's is filled in when its panel is first shown in a game (kolbot equips a
    // mercenary from the inventory without ever opening it): shown and put away once, then.
    if (what === "the inventory" && !emptyLayouts.has("opened")) {
      emptyLayouts.add("opened");
      try {
        setUIState(0x01, true);
        sleep(150);
        setUIState(0x01, false);
        sleep(80);
      } catch (e) { /* as it was */ }
      if (layout && layout.SlotPixelWidth && layout.SlotPixelHeight) return true;
    }
    if (!emptyLayouts.has(what)) {
      emptyLayouts.add(what);
      d2.log("[lab] a click on an item in " + what + " is left out: the game has no layout for it yet (its squares are 0 pixels wide)");
    }
    return false;
  };
  global.clickItem = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    const argc = a.length;
    if (d2.var32("D2CLIENT_TransactionDialog") !== 0 || d2.var32("D2CLIENT_TransactionDialogs") !== 0 || d2.var32("D2CLIENT_TransactionDialogs_2") !== 0) return false;
    const player = d2.view("UnitAny", d2.playerUnit());
    if (!player || !player.pInventory) return false;

    d2.setVar32("D2CLIENT_CursorHoverX", 0xffffffff);
    d2.setVar32("D2CLIENT_CursorHoverY", 0xffffffff);

    if (argc === 1 && isObj(a[0])) {
      const u = unitOf(a[0]);
      if (!u.unit || !u.ptr) return null;
      const data = d2.view("ItemData", d2.view("UnitAny", u.ptr).pItemData);
      if (!data) return null;
      const click = bodyClick(data.BodyLocation);
      if (!click) return null;
      callBodyClick(click, player, data.BodyLocation);
      return null;
    } else if (argc === 2 && isInt(a[0]) && isInt(a[1])) {
      const clickType: number = a[0], bodyLoc: number = a[1];
      let rval: any = null;
      if (clickType === 0) {
        const click = bodyClick(bodyLoc);
        if (!click) return null;
        callBodyClick(click, player, bodyLoc);
      } else if (clickType === 4) {       // Click Merc Gear
        if (bodyLoc === 1 || bodyLoc === 3 || bodyLoc === 4) {
          if (getMercUnit(player)) {
            mercItemAction(0x61, bodyLoc);
            rval = true;
          }
        }
      }
      return rval;
    } else if (argc === 2 && isInt(a[0]) && isObj(a[1])) {
      const u = unitOf(a[1]);
      if (!u.unit) return null;
      const clickType: number = a[0];
      const item = d2.view("UnitAny", u.ptr);
      const data = item && item.dwType === UNIT_ITEM ? d2.view("ItemData", item.pItemData) : null;
      if (!item || !data) throw new Error("Object is not an item!");

      const location: number = data.GameLocation;          // GetItemLocation
      const path = d2.view("ItemPath", item.pItemPath);
      let x: number = path ? path.dwPosX | 0 : 0, y: number = path ? path.dwPosY | 0 : 0;
      d2.setVar32("D2CLIENT_CursorHoverX", x);
      d2.setVar32("D2CLIENT_CursorHoverY", y);

      if (clickType === 4) {
        let rval: any = null;
        const merc = d2.view("UnitAny", getMercUnit(player));
        const owner = merc ? d2.view("UnitAny", data.pOwner) : null;
        if (merc && owner && owner.dwUnitId === merc.dwUnitId) {
          rval = true;
          mercItemAction(0x61, data.BodyLocation);
        }
        return rval;
      } else if (location === LOCATION_INVENTORY || location === LOCATION_STASH || location === LOCATION_CUBE) {
        const layout = layoutOf(location === LOCATION_INVENTORY ? "D2CLIENT_InventoryLayout" : location === LOCATION_STASH ? "D2CLIENT_StashLayout" : "D2CLIENT_CubeLayout");
        const target = location === LOCATION_INVENTORY ? CLICKTARGET_INVENTORY : location === LOCATION_STASH ? CLICKTARGET_STASH : CLICKTARGET_CUBE;
        if (!usable(layout, location === LOCATION_INVENTORY ? "the inventory" : location === LOCATION_STASH ? "the stash" : "the cube")) return null;
        x = (layout.Left + x * layout.SlotPixelWidth + 10) | 0;
        y = (layout.Top + y * layout.SlotPixelHeight + 10) | 0;
        if (clickType === 0) leftClickItem(target, player, x, y, clickType, layout.$va);
        else rightClickItem(x, y, target, player);
      } else if (location === LOCATION_BELT) {
        const i = x;
        if (i < 0 || i > 0x0f) return null;
        const p = beltPixel(i);
        if (clickType === 0) clickBelt(p.x, p.y, player.pInventory);
        else clickBeltRight(player.pInventory, player.$va, clickType !== 1, i);      // (the inventory first, as D2BS has it here)
      } else if (d2.fn("D2CLIENT_GetCursorItem") === item.$va) {
        if (clickType < 1 || clickType > 12) return null;
        const click = bodyClick(clickType);
        if (!click) return null;
        callBodyClick(click, player, clickType);
      }
    } else if (argc === 4) {
      if (isInt(a[0]) && isInt(a[1]) && isInt(a[2]) && isInt(a[3])) {
        const button: number = a[0], loc: number = a[3];
        let nX: number = a[1], nY: number = a[2];
        d2.setVar32("D2CLIENT_CursorHoverX", nX);
        d2.setVar32("D2CLIENT_CursorHoverY", nY);

        // Fixing the x/y click spot for items taking more than one inventory square- so Diablo can handle it!
        if (loc !== LOCATION_BELT) {
          const held = d2.view("UnitAny", d2.fn("D2CLIENT_GetCursorItem"));
          if (held) {
            const txt = d2.view("ItemTxt", d2.fn("D2COMMON_GetItemText", held.dwTxtFileNo));
            if (txt) {
              if (txt.ySize > 1) nY += 1;
              if (txt.xSize > 1) nX += 1;
            }
          }
        }
        if (loc === LOCATION_INVENTORY || loc === LOCATION_TRADE || loc === LOCATION_CUBE || loc === LOCATION_STASH) {
          const layout = layoutOf(loc === LOCATION_INVENTORY ? "D2CLIENT_InventoryLayout" : loc === LOCATION_TRADE ? "D2CLIENT_TradeLayout"
            : loc === LOCATION_CUBE ? "D2CLIENT_CubeLayout" : "D2CLIENT_StashLayout");
          const target = loc === LOCATION_INVENTORY ? CLICKTARGET_INVENTORY : loc === LOCATION_TRADE ? CLICKTARGET_TRADE
            : loc === LOCATION_CUBE ? CLICKTARGET_CUBE : CLICKTARGET_STASH;
          if (!usable(layout, loc === LOCATION_INVENTORY ? "the inventory" : loc === LOCATION_TRADE ? "the trade" : loc === LOCATION_CUBE ? "the cube" : "the stash")) return null;
          const x = (layout.Left + nX * layout.SlotPixelWidth + 10) | 0;
          const y = (layout.Top + nY * layout.SlotPixelHeight + 10) | 0;
          if (button === 0) leftClickItem(target, player, x, y, 1, layout.$va);            // Left Click
          else if (button === 1) rightClickItem(x, y, target, player);                     // Right Click
          else if (button === 2) leftClickItem(target, player, x, y, 5, layout.$va);       // Shift Left Click
          return true;
        } else if (loc === LOCATION_BELT) {
          let z = -1;
          for (let i = 0; i < BELT.length; i++) {
            if (BELT[i][0] === nX && BELT[i][1] === nY) { z = i; break; }
          }
          if (z === -1) return null;
          const p = beltPixel(z);
          if (button === 0) clickBelt(p.x, p.y, player.pInventory);
          else if (button === 1) clickBeltRight(player.$va, player.pInventory, false, z);  // (the player first, as D2BS has it here)
          else if (button === 2) clickBeltRight(player.$va, player.pInventory, true, z);
          return true;
        }
      }
    }
    return true;
  };

  // --- small readers
  global.getLocaleString = function (...a: any[]) {
    if (a.length < 1 || !isInt(a[0])) return undefined;
    return d2.wstr(d2.fn("D2LANG_GetLocaleText", u16(a[0])), 4096);
  };
  global.getCursorType = function (...a: any[]) {
    const type = a.length > 0 ? i32(a[0]) : 0;
    return (type === 1 ? d2.var32("D2CLIENT_ShopCursorType") : d2.var32("D2CLIENT_RegularCursorType")) | 0;
  };
  global.getTradeInfo = function (...a: any[]) {
    if (a.length < 1) return false;
    if (!waitForGameReady()) return notReady();
    if (!isInt(a[0])) return false;
    switch (a[0]) {
      case 0: return d2.var32("D2CLIENT_RecentTradeId") | 0;
      case 1: return null;        // (D2BS's FIXME: the other player's name is not given)
      case 2: return d2.var32("D2CLIENT_RecentTradeId") | 0;
      default: return false;
    }
  };
  global.getUIFlag = function (...a: any[]) {
    if (a.length < 1 || !isInt(a[0])) return undefined;
    if (!waitForGameReady()) return notReady();
    return !!getUIState(a[0]);
  };
  global.getWaypoint = function (...a: any[]) {
    if (a.length < 1 || !isInt(a[0])) return false;
    if (!waitForGameReady()) return notReady();
    let id: number = a[0];
    if (id > 40) id = 0;
    return !!d2.fn("D2COMMON_CheckWaypoint", d2.var32("D2CLIENT_WaypointTable"), id);
  };
  global.getPlayerFlag = function (...a: any[]) {
    if (a.length !== 3 || !isNum(a[0]) || !isNum(a[1]) || !isNum(a[2])) return false;
    if (!waitForGameReady()) return notReady();
    for (let tries = 0; tries < 3 && waitForGameReady(); tries++) {
      if (d2.gameReady()) return d2.fn("D2CLIENT_TestPvpFlag", u32(a[0]), u32(a[1]), u32(a[2])) !== 0;
    }
    return false;
  };
  global.getMouseCoords = function (...a: any[]) {
    let flag = false, asObject = false;
    // An int flag counts by its value, as the boolean form does; any other type leaves the flag off.
    if (a.length > 0 && (isInt(a[0]) || isBool(a[0]))) flag = !!a[0];
    if (a.length > 1 && (isInt(a[1]) || isBool(a[1]))) asObject = !!a[1];
    let x = d2.var32("D2CLIENT_MouseX") | 0, y = d2.var32("D2CLIENT_MouseY") | 0;
    if (flag) {
      const pt = d2.tmp(8);
      d2.w32(pt, (x + d2.i32(d2.va("D2CLIENT_ViewportX"))) >>> 0);
      d2.w32(pt + 4, (y + d2.i32(d2.va("D2CLIENT_ViewportY"))) >>> 0);
      d2.fn("D2COMMON_AbsScreenToMap", pt, pt + 4);
      x = d2.i32(pt); y = d2.i32(pt + 4);
    }
    return asObject ? { x, y } : [x, y];
  };

  // --- my_getDistance
  /** GetDistancePoint: a Unit's place now (null: it has left the game), any other object's x and y. */
  const distancePoint = function (o: any): { x: number; y: number } | null {
    const u = unitOf(o);
    if (u.unit) return u.ptr ? { x: d2.unitX(u.ptr), y: d2.unitY(u.ptr) } : null;
    if (o === null) return { x: 0, y: 0 };
    return { x: i32(o.x), y: i32(o.y) };
  };
  global.getDistance = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    const argc = a.length;
    let x1 = 0, y1 = 0, x2 = 0, y2 = 0;
    const fromPlayer = function () { const me = d2.playerUnit(); x1 = d2.unitX(me); y1 = d2.unitY(me); };
    if (argc === 1 && isObj(a[0])) {
      if (a[0] !== null) { fromPlayer(); x2 = i32(a[0].x); y2 = i32(a[0].y); }
    } else if (argc === 2) {
      if (isInt(a[0]) && isInt(a[1])) {
        fromPlayer(); x2 = a[0]; y2 = a[1];
      } else if (isObj(a[0]) && isObj(a[1]) && a[0] !== null && a[1] !== null) {
        x1 = i32(a[0].x); y1 = i32(a[0].y); x2 = i32(a[1].x); y2 = i32(a[1].y);
      }
    } else if (argc === 3) {
      if (isObj(a[0]) && isInt(a[1]) && isInt(a[2])) {
        const p = distancePoint(a[0]);
        if (!p) return undefined;
        x1 = p.x; y1 = p.y; x2 = a[1]; y2 = a[2];
      } else if (isInt(a[0]) && isInt(a[1]) && isObj(a[2])) {
        const p = distancePoint(a[2]);
        if (!p) return undefined;
        x1 = p.x; y1 = p.y; x2 = a[0]; y2 = a[1];
      }
    } else if (argc === 4) {
      if (isInt(a[0]) && isInt(a[1]) && isInt(a[2]) && isInt(a[3])) { x1 = a[0]; y1 = a[1]; x2 = a[2]; y2 = a[3]; }
    }
    const dx = (x2 - x1) | 0, dy = (y2 - y1) | 0;          // GetDistance, Euclidean
    return Math.sqrt(dx * dx + dy * dy);
  };

  // --- gold, collisions, leaving
  global.gold = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    let amount = 0, mode = 1;
    if (a.length > 0 && isInt(a[0])) amount = a[0];
    if (a.length > 1 && isInt(a[1])) mode = a[1];
    d2.setVar32("D2CLIENT_GoldDialogAmount", amount);       // SendGold
    d2.setVar32("D2CLIENT_GoldDialogAction", mode);
    d2.fn("D2CLIENT_PerformGoldDialogAction");
    return undefined;
  };
  const collided = new Map<string, { at: number; v: number }>();
  global.checkCollision = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    if (a.length === 3 && isObj(a[0]) && isObj(a[1]) && isInt(a[2])) {
      const ua = unitOf(a[0]), ub = unitOf(a[1]);
      const mask: number = a[2];
      if (!ua.unit || !ub.unit) return undefined;
      // A unit that left the game reads as blocked on every requested layer, so callers skip it.
      if (!ua.ptr || !ub.ptr) return mask;
      // The game walks the line between the two across its map of what blocks: a call of the game
      // each time, and kolbot asks of the same pair again and again while it sorts what to attack
      // (19,000 calls in a quarter hour of SoloPlay). An answer is kept for 300 ms of the game's
      // clock for the two units standing where they stood, and asked for again when either moved.
      const key = ua.ptr + ":" + ub.ptr + ":" + d2.unitX(ua.ptr) + "," + d2.unitY(ua.ptr) + ":" + d2.unitX(ub.ptr) + "," + d2.unitY(ub.ptr) + ":" + (mask & 0xffff);
      const nowMs = ticks(), had = collided.get(key);
      if (had && nowMs - had.at < 300 && nowMs >= had.at) return had.v;
      const v = d2.fn("D2COMMON_CheckUnitCollision", ua.ptr, ub.ptr, mask & 0xffff) | 0;
      if (collided.size > 4000) collided.clear();
      collided.set(key, { at: nowMs, v });
      return v;
    }
    return undefined;
  };
  global.quit = function () {
    d2.quitting = true;                                     // Vars.bQuitting, for whoever reads it
    const state = d2.clientState();
    d2.log("[lab] quit() from " + d2.file + ": the game is " + state);
    if (state !== "menu") d2.fn("D2CLIENT_ExitGame");
    return false;
  };
  global.quitGame = function () {
    if (d2.clientState() !== "menu") d2.fn("D2CLIENT_ExitGame");
    // D2BS shuts itself down and ends the game's process here. The process is not the lab's to end through the
    // bot port: what ends is every script, which is what the scripts see of it.
    missing("quitGame(): ending the game's process");
    d2.stop("all");
    d2.exit();
    return false;
  };

  // --- my_say and Core.cpp's Say
  // D2BS writes the line into the game's chat buffer and jumps into the game's chat key handler where it handles
  // Enter (D2CLIENT_Say_I, 1.14d 0x47CBDA), having built that handler's frame itself. A call cannot enter the
  // middle of a function, so the few things the handler does from there on are done here with the functions it
  // calls, found from Say_I: 0x47BA00 keeps the line in the chat's history (the line in edx), and 0x47C420 runs it
  // (__fastcall(wchar_t* line, char* ansi, char* ansi, int skipped): a "/" command, or the chat packet).
  const SAY_HISTORY = 0x7cbda - 0x7ba00, SAY_RUN = 0x7cbda - 0x7c420;
  const isSpace = (c: number): boolean => c === 0x20 || (c >= 9 && c <= 13);
  const say = function (text: string) {
    if (!d2.var32("D2CLIENT_PlayerUnit")) {
      // (out of a game D2BS writes D2MULTI_ChatBoxMsg and calls D2MULTI_DoChat: the channel's chat, which is not here)
      missing("say() outside a game");
      return;
    }
    const line = text.length > 255 ? text.substring(0, 255) : text;     // the game's buffer holds 256 characters
    const msg = d2.va("D2CLIENT_ChatMsg");
    d2.writeWstr(msg, line);
    let skip = 0;
    while (skip < line.length && line.charCodeAt(skip) < 0x100 && isSpace(line.charCodeAt(skip))) skip++;
    if (skip >= line.length) {       // nothing to say: the handler closes the chat box
      d2.fn("D2CLIENT_SetUIVar", 5, 1, 0);
      return;
    }
    const sayI = d2.va("D2CLIENT_Say_I");
    d2.callAt((sayI - SAY_HISTORY) >>> 0, { edx: (msg + 2 * skip) >>> 0 }, []);
    let ansi = "";
    for (let i = 0; i < line.length; i++) { const c = line.charCodeAt(i); ansi += c < 0x100 ? line[i] : "?"; }
    const buf = d2.tmp(0x100);
    d2.writeCstr(buf, ansi);
    d2.callAt((sayI - SAY_RUN) >>> 0, { ecx: msg, edx: buf }, [buf, skip]);
  };
  global.say = function (...a: any[]) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== null) say(String(a[i]));
    }
    return true;
  };

  // --- the party: JSParty.cpp
  // A Party is a player's place in the game's roster, by the player's id, and only in the game it was made in
  // (Vars.dwGameSession: odd while a game is open, moved on when one ends).
  let gameSession = 0, menuSession = 0;
  const snapshotMenuSession = function () {
    if (d2.clientState() !== "menu") return;
    if (gameSession & 1) gameSession += 1;                  // a game that ended is closed here
    menuSession = gameSession;
  };
  const openGameSession = function (): boolean {
    snapshotMenuSession();
    if (gameSession === menuSession && d2.playerUnit()) gameSession++;
    return (gameSession & 1) !== 0;
  };
  const parties = new WeakMap<object, { gid: number; session: number }>();
  const rosterFirst = function (): any { return d2.view("RosterUnit", d2.var32("D2CLIENT_PlayerUnitList")); };
  /** FindPartyUnit */
  const findPartyUnit = function (p: { gid: number; session: number } | undefined): any {
    snapshotMenuSession();
    if (!p || p.session !== gameSession) return null;
    let n = 0;
    for (let r = rosterFirst(); r && n < 0x1000; r = d2.view("RosterUnit", r.pNext), n++) {
      if (r.dwUnitId === p.gid) return r;
    }
    return null;
  };
  const PARTY_PROPS: Record<string, (r: any) => any> = {
    x: (r) => r.Xpos | 0,
    y: (r) => r.Ypos | 0,
    area: (r) => r.dwLevelId | 0,
    gid: (r) => r.dwUnitId,
    life: (r) => r.dwPartyLife | 0,
    partyflag: (r) => r.dwPartyFlags | 0,
    partyid: (r) => r.wPartyId,
    name: (r) => r.szName,
    classid: (r) => r.dwClassId | 0,
    level: (r) => r.wLevel,
  };
  const Party: any = function () { throw new Error("Invalid Operation"); };
  global.Party = Party;
  const partyGetNext = function (this: any) {
    if (!waitForGameReady()) return notReady();
    const p = isPrimitive(this) ? undefined : parties.get(this);
    // When this player has left there is no place in the list to go on from, so that pass ends.
    const r = p ? findPartyUnit(p) : null;
    const next = r ? d2.view("RosterUnit", r.pNext) : null;
    if (!p || !next) return false;
    p.gid = next.dwUnitId;
    return this;
  };
  const newParty = function (gid: number, session: number): any {
    const o = Object.create(Party.prototype);
    const priv = { gid, session };
    parties.set(o, priv);
    for (const name of Object.keys(PARTY_PROPS)) {
      const read = PARTY_PROPS[name];
      Object.defineProperty(o, name, {
        get() { const r = findPartyUnit(priv); return r ? read(r) : undefined; },
        set() { /* (read-only, silently) */ },
        enumerable: true, configurable: false,
      });
    }
    Object.defineProperty(o, "getNext", { value: partyGetNext, enumerable: true, writable: true, configurable: true });
    return o;
  };
  global.getParty = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    const argc = a.length;
    let name: string | null = null, playerId = 0, unit: { unit: boolean; ptr: number } | null = null;
    if (argc === 1) {
      const arg = a[0];
      if (isStr(arg)) {
        name = arg;
      } else if (isInt(arg)) {
        playerId = u32(arg);
        if (!playerId) return undefined;
      } else if (!isPrimitive(arg)) {
        // Only a player Unit can name a roster entry.
        unit = unitOf(arg);
        if (!unit.unit) return undefined;
        if (unit.ptr && d2.view("UnitAny", unit.ptr).dwType !== UNIT_PLAYER) return undefined;
      } else {
        return undefined;
      }
    }
    let found: any = null, unitGone = false;
    if (openGameSession()) {
      if (unit) {
        if (unit.ptr) playerId = d2.view("UnitAny", unit.ptr).dwUnitId;
        else unitGone = true;
      }
      const want = name !== null ? name.toLowerCase() : null;
      let n = 0;
      for (let r = unitGone ? null : rosterFirst(); r && n < 0x1000; r = d2.view("RosterUnit", r.pNext), n++) {
        if (argc !== 1 || (want !== null ? String(r.szName).toLowerCase() === want : r.dwUnitId === playerId)) { found = r; break; }
      }
    }
    if (unitGone) throw new Error("Unable to get Unit");
    if (!found) return undefined;
    return newParty(found.dwUnitId, gameSession);
  };
  global.clickParty = function (...a: any[]) {
    if (a.length < 2 || isPrimitive(a[0]) || !isInt(a[1])) return false;
    const p = parties.get(a[0]);
    if (!p) return false;
    if (!waitForGameReady()) return notReady();
    const mode: number = a[1];
    if (mode < 0 || mode > 5) return false;
    const bn = d2.view("BnetData", d2.var32("D2LAUNCH_BnData"));
    // Attempt to loot player, check first if it's hardcore
    if (mode === 0 && bn && !(bn.nCharFlags & PLAYER_TYPE_HARDCORE)) return false;

    for (let tries = 0; tries < 3 && waitForGameReady(); tries++) {
      if (!d2.gameReady()) continue;
      const me = d2.view("UnitAny", d2.playerUnit());
      if (!me) continue;
      const target = findPartyUnit(p);
      let mine: any = null;
      let n = 0;
      for (let r = target ? rosterFirst() : null; r && n < 0x1000; r = d2.view("RosterUnit", r.pNext), n++) {
        if (r.dwUnitId === me.dwUnitId) { mine = r; break; }
      }
      // Leaving the party and the hostile actions halt the game when the player's own entry is missing.
      if (!target || !mine) return false;
      if (mode === 2 && target.wPartyId !== 0xffff && mine.wPartyId === target.wPartyId) return false;
      // Leaving depends on the player's own party, whichever player still in the game was passed.
      if (mode === 3) {
        if (mine.wPartyId === 0xffff) return false;
        d2.fn("D2CLIENT_LeaveParty");
        return true;
      }
      if (target.dwUnitId === me.dwUnitId) return false;
      // The game ignores the mode here and acts on the target's party flags, halting on flag 1.
      if (mode === 2 && target.dwPartyFlags === 1) return false;

      const hostile = function (button: number) {           // D2CLIENT_HostilePartyUnit: the button in edx and eax
        d2.callAt(d2.va("D2CLIENT_ClickParty_II"), { ecx: target.$va, edx: button, eax: button }, []);
      };
      if (mode === 0) hostile(2);
      else if (mode === 1) hostile(1);
      else if (mode === 4) hostile(3);
      else if (mode === 5) hostile(4);
      else d2.callAt(d2.va("D2CLIENT_ClickParty_I"), { eax: target.$va, ecx: target.$va, edx: mode }, []);   // D2CLIENT_ClickParty
      return true;
    }
    return false;
  };

  // --- stat and skill points (Game.cpp)
  /** JS_ConvertArguments "c/u": a uint16, then an optional count. */
  const pointArgs = function (a: any[]): { what: number; count: number } {
    if (a.length < 1) throw new Error("Function requires at least 1 argument");
    return { what: u16(a[0]), count: a.length > 1 ? i32(u32(a[1])) : 1 };
  };
  const usePoints = function (packetId: number, leftStat: number, what: number, count: number) {
    // (an unsigned compare, as D2BS's: a negative count spends nothing)
    if (d2.fn("D2COMMON_GetUnitStat", d2.playerUnit(), leftStat, 0) >>> 0 < count >>> 0) return;
    for (let i = 0; i < count; i++) {
      sendGamePacket([packetId].concat(le(what, 2)));
      if (i !== count - 1) sleep(500);
    }
  };
  global.useStatPoint = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    const p = pointArgs(a);
    usePoints(0x3a, STAT_STATPOINTSLEFT, p.what, p.count);
    return undefined;
  };
  global.useSkillPoint = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    const p = pointArgs(a);
    usePoints(0x3b, STAT_SKILLPOINTSLEFT, p.what, p.count);
    return undefined;
  };

  // --- weapons, the cube, the cursor's item, NPCs
  global.weaponSwitch = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    const param = a.length > 0 ? i32(a[0]) : 0;
    if (param === 0) {
      // don't perform a weapon switch if current gametype is classic
      const bn = d2.view("BnetData", d2.var32("D2LAUNCH_BnData"));
      if (!bn) throw new Error("Could not acquire BnData");
      if (!(bn.nCharFlags & PLAYER_TYPE_EXPAC)) return false;
      netSend([0x60]);
      return true;
    }
    return d2.var32("D2CLIENT_bWeapSwitch") | 0;
  };
  global.transmute = function () {
    if (!waitForGameReady()) return notReady();
    if (!d2.gameReady()) return false;
    const cubeOn = !!getUIState(UI_CUBE);
    if (!cubeOn) setUIState(UI_CUBE, true);
    d2.fn("D2CLIENT_Transmute");
    if (!cubeOn) setUIState(UI_CUBE, false);
    return null;
  };
  global.submitItem = function () {
    if (!waitForGameReady()) return notReady();
    let kind = 0;       // 0 none, 1 the orifice, 2 a town's NPC
    let itemId = 0, playerId = 0, orificeId = 0;
    const player = d2.view("UnitAny", d2.playerUnit());
    const item = d2.view("UnitAny", d2.fn("D2CLIENT_GetCursorItem"));
    if (player && item && playerActLoaded()) {
      const area = playerArea();
      itemId = item.dwUnitId;
      playerId = player.dwUnitId;
      if (player.dwAct === 1) {       // dwAct is 0-4, not 1-5
        const misc = d2.view("ActMisc", d2.view("Act", player.pAct).pMisc);
        if (area && area === misc.dwStaffTombLevel) {
          kind = 1;
          orificeId = d2.var32("D2CLIENT_OrificeId");
        }
      } else if (player.dwAct === 0 || player.dwAct === 4) {
        if (d2.var32("D2CLIENT_RecentInteractId") && area && d2.fn("D2COMMON_IsTownByLevelNo", area)) kind = 2;
      }
    }
    if (kind === 1) {
      d2.setVar32("D2CLIENT_CursorItemMode", 3);
      netSend([0x44].concat(le(playerId, 4), le(orificeId, 4), le(itemId, 4), le(3, 4)));
    } else if (kind === 2) {
      d2.fn("D2CLIENT_SubmitItem", itemId);
    }
    return kind !== 0;
  };
  // MessageHandlerList as the compiler lays it out: message, unk_4, the handler (0x08), next (0x0C); the lab's
  // reading of the header when it has the handler.
  const handlerStruct = function (): { handler: number; next: number } {
    const s = d2.S && d2.S.MessageHandlerList;
    if (s && s.fields.handler) return { handler: s.fields.handler.off, next: s.fields.next.off };
    return { handler: 0x08, next: 0x0c };
  };
  /** IsScrollingText: is the game's handler that closes an NPC's talk among the window's handlers of a click. */
  const isScrollingText = function (): boolean {
    if (!waitForGameReady()) return false;
    const hwnd = d2.fn("D2GFX_GetHwnd");
    const windows = d2.view("WindowHandlerHashTable", d2.va("STORM_WindowHandlers"));
    if (!windows.table || !windows.length) return false;
    const H = handlerStruct();
    const closeTalk = d2.va("D2CLIENT_CloseNPCTalk");
    let whl = d2.view("WindowHandlerList", d2.u32(windows.table + 4 * (((0x534d5347 ^ hwnd) >>> 0) % windows.length)));
    for (let n = 0; whl && n < 0x1000; whl = d2.view("WindowHandlerList", whl.next), n++) {
      if (whl.unk_0 !== 0x534d5347 || whl.hWnd !== hwnd) continue;
      const mhht = d2.view("MessageHandlerHashTable", whl.msgHandlers);
      if (!mhht || !mhht.table || !mhht.length) continue;
      // 0x201 - WM_something click
      let mhl = d2.u32(mhht.table + 4 * (0x201 % mhht.length));
      for (let m = 0; mhl && m < 0x1000; mhl = d2.u32(mhl + H.next), m++) {
        if (d2.u32(mhl) && d2.u32(mhl + 4) < 0xffffffff && d2.u32(mhl + H.handler) === closeTalk) return true;
      }
    }
    return false;
  };
  global.getIsTalkingNPC = function () {
    if (!waitForGameReady()) return notReady();
    return isScrollingText();
  };
  global.getInteractedNPC = function () {
    if (!waitForGameReady()) return notReady();
    const npc = d2.fn("D2CLIENT_GetCurrentInteractingNPC");
    if (!npc) return false;
    return d2.wrapUnit(npc);
  };
  global.moveNPC = function (...a: any[]) {
    if (!waitForGameReady()) return notReady();
    if (!unsupported()) { warn("moveNPC requires EnableUnsupported = true in d2bs.ini"); return false; }
    if (a.length < 3) throw new Error("Not enough parameters were passed to moveNPC!");
    const u = unitOf(a[0]);
    const npc = d2.view("UnitAny", u.ptr);
    if (!u.unit || (npc && npc.dwType !== UNIT_MONSTER)) throw new Error("Invalid NPC passed to moveNPC!");
    const x = u32(a[1]), y = u32(a[2]);
    if (!waitForGameReady()) return notReady();
    if (!npc) return false;       // (it has left the game: D2BS sends the id it remembers, which is not kept here)
    netSend([0x59].concat(le(npc.dwType, 4), le(npc.dwUnitId, 4), le(x, 4), le(y, 4)));
    return true;
  };

  // --- packets: JSCore.cpp, my_sendPacket and my_getPacket
  const MAX_PACKET = 0x204;       // the largest packet the game takes in either direction
  /** ReadPacketArgs: the bytes, or why not ("invalid", warned of; "toolong"). */
  const readPacketArgs = function (a: any[], maxLen: number): number[] | "invalid" | "toolong" {
    const packet: number[] = [];
    if (a.length > 0 && !isPrimitive(a[0])) {
      const obj = a[0];
      if (!(obj instanceof ArrayBuffer) && Object.prototype.toString.call(obj) !== "[object ArrayBuffer]") { warn("invalid ArrayBuffer parameter"); return "invalid"; }
      if (a.length !== 1) { warn("invalid packet format"); return "invalid"; }
      if (obj.byteLength > maxLen) return "toolong";
      const bytes = new Uint8Array(obj);
      for (let i = 0; i < bytes.length; i++) packet.push(bytes[i]);
    } else {
      if (a.length === 0 || a.length % 2 !== 0) { warn("invalid packet format"); return "invalid"; }
      for (let i = 0; i < a.length; i += 2) {
        const width = Number(a[i]);
        if (width !== 1 && width !== 2 && width !== 3 && width !== 4) { warn("invalid packet format"); return "invalid"; }
        if (width > maxLen - packet.length) return "toolong";
        const value = u32(a[i + 1]);
        for (let b = 0; b < width; b++) packet.push((value >>> (8 * b)) & 0xff);
      }
    }
    return packet;
  };
  global.sendPacket = function (...a: any[]) {
    if (!unsupported()) { warn("sendPacket requires EnableUnsupported = true in d2bs.ini"); return false; }
    const packet = readPacketArgs(a, MAX_PACKET);
    if (packet === "invalid") return false;
    if (packet === "toolong" || packet.length < 1) {
      warn("sendPacket: a packet must be 1 to " + MAX_PACKET + " bytes");
      return false;
    }
    return netSend(packet) !== 0;
  };
  global.getPacket = function (...a: any[]) {
    if (!unsupported()) { warn("getPacket requires EnableUnsupported = true in d2bs.ini"); return false; }
    const packet = readPacketArgs(a, 0xffffffff);
    if (packet === "invalid" || packet === "toolong") return false;
    const len = packet.length;
    if (len === 0) { warn("getPacket: the packet is empty"); return false; }
    if (len + 16 > d2.scratchSize) { warn("getPacket: " + len + " bytes are more than the lab can hand the game at once"); return false; }
    const buf = packetAt(packet, 8);
    const sizeAt = (buf + ((len + 4 + 3) & ~3)) >>> 0;
    const sizeOf = function (at: number, n: number): number {       // D2NET_GetPacketSize, or -1
      d2.w32(sizeAt, 0);
      return d2.fn("D2NET_GetPacketSize", at, n, sizeAt) ? d2.u32(sizeAt) : -1;
    };
    // FindUnreadablePacket: the first packet the game can't take whole.
    let off = 0;
    while (off < len) {
      const size = sizeOf(buf + off, len - off);
      if (size < 1 || size > MAX_PACKET || size > len - off) break;
      if (size < len - off && sizeOf(buf + off, size) !== size) break;
      off += size;
    }
    if (off !== len) {
      warn("getPacket: packet 0x" + packet[off].toString(16).toUpperCase().padStart(2, "0") + " at byte " + off + " is incomplete or not one the game can read");
      return false;
    }
    // (the game is held while a script runs, so its queue's lock is not taken here)
    if (!d2.var32("D2NET_Session") || d2.clientState() === "menu") return false;
    d2.fn("D2NET_ReceivePacket", buf, len);
    return true;
  };

  // --- the mouse and the keyboard: JSCore.cpp, my_sendClick and my_sendKey
  global.sendClick = function (...a: any[]) {
    if (a.length < 2) throw new Error("Function requires at least 2 arguments");
    const x = u32(a[0]), y = u32(a[1]);
    sleep(100);
    d2.input(3, x, y);       // (D2BS's messages carry the place; here the mouse is moved to it first)
    d2.input(4, 0, 1);
    sleep(100);
    d2.input(3, x, y);
    d2.input(4, 0, 0);
    sleep(100);
    return null;
  };
  global.sendKey = function (...a: any[]) {
    if (a.length < 1) throw new Error("Function requires at least 1 argument");
    const key = u32(a[0]);
    sleep(100);
    d2.input(0, key, 0);
    sleep(100);
    d2.input(1, key, 0);
    sleep(100);
    return null;
  };

  // --- the game's tables: MPQStats.cpp over MPQStats.h, and the skill names of D2Skills.h
  /** A file of D2BS's source, read where it stands (the bridge's `d2bsSource`), or null. */
  const d2bsSource = function (name: string): string | null {
    if (typeof d2.d2bsSource !== "function") { missing("d2bsSource(\"" + name + "\"): D2BS's tables"); return null; }
    const text = d2.d2bsSource(name);
    if (typeof text !== "string") { missing("d2bsSource(\"" + name + "\"): D2BS's tables"); return null; }
    return text;
  };
  interface BinField { name: string; lower: string; type: string; length: number; offset: number }
  interface MpqTable { entry: number; maxEntries: number; fields: BinField[]; name: string; lower: string; byName: Record<string, number> }
  let tables: MpqTable[] | null | undefined;
  /** BaseStatTable (MPQStats.cpp) with each table's BinField list (MPQStats.h). */
  const baseStatTables = function (): MpqTable[] | null {
    if (tables !== undefined) return tables;
    tables = null;
    const header = d2bsSource("MPQStats.h"), source = d2bsSource("MPQStats.cpp");
    if (!header || !source) return null;
    const lists: Record<string, BinField[]> = {};
    const list = /BinField\s+(\w+)\s*\[\s*\]\s*=\s*\{([\s\S]*?)\n\};/g;
    for (let m; (m = list.exec(header)); ) {
      const fields: BinField[] = [];
      const field = /\{\s*"([^"]*)"\s*,\s*(\w+)\s*,\s*(0x[0-9a-fA-F]+|\d+)\s*,\s*(0x[0-9a-fA-F]+|\d+)\s*\}/g;
      for (let f; (f = field.exec(m[2])); ) fields.push({ name: f[1], lower: f[1].toLowerCase(), type: f[2], length: Number(f[3]), offset: Number(f[4]) });
      lists[m[1]] = fields;
    }
    const out: MpqTable[] = [];
    const row = /\{\s*(0x[0-9a-fA-F]+|\d+)\s*,\s*(0x[0-9a-fA-F]+|\d+)\s*,\s*(\w+)\s*,\s*"([^"]*)"\s*,\s*ARRAYSIZE/g;
    for (let m; (m = row.exec(source)); ) {
      const fields = lists[m[3]];
      if (!fields) { d2.log("[" + d2.file + "] getBaseStat: MPQStats.h has no " + m[3]); return null; }
      const byName: Record<string, number> = {};
      for (let i = 0; i < fields.length; i++) if (!(fields[i].lower in byName)) byName[fields[i].lower] = i;      // (the first of a name, as the C++ finds it)
      out.push({ entry: Number(m[1]), maxEntries: Number(m[2]), fields, name: m[4], lower: m[4].toLowerCase(), byName });
    }
    if (!out.length) return null;
    tables = out;
    return tables;
  };
  const tableByName = function (t: MpqTable[], name: string): number {
    const want = String(name).toLowerCase();
    for (let i = 0; i < t.length; i++) if (t[i].lower === want) return i;
    return -1;
  };
  // The "end" entry of a table is its row size, not a column.
  const isBaseStatColumn = function (t: MpqTable[], table: number, column: number): boolean {
    return table >= 0 && table < t.length && column >= 0 && column < t[table].fields.length - 1;
  };
  /** GetBaseTable: a row's address, or 0. */
  const getBaseTable = function (t: MpqTable[], table: number, row: number): number {
    if (table < 0 || table >= t.length) return 0;
    const T = t[table];
    let tableOffset = T.entry, dataTable = 0;
    if (tableOffset <= 0xffff) dataTable = d2.var32("D2COMMON_sgptDataTable");
    else tableOffset = (tableOffset - 0x400000 + d2.exeBase) >>> 0;       // not in the exported data: the game's own address
    let maxEntriesOffset = T.maxEntries;
    if (maxEntriesOffset > 0xffff) maxEntriesOffset = (maxEntriesOffset - 0x400000 + d2.exeBase) >>> 0;
    // A table with no known row count reads no rows, rather than guess a bound that could run past its records.
    let maxEntries = 0;
    if (maxEntriesOffset) {
      maxEntries = d2.u32((maxEntriesOffset + dataTable) >>> 0);
    } else if (T.lower === "experience") {
      // Experience.txt stores no record count: row 0 holds each class's max level, the last row read is max level + 1.
      const records = d2.u32((tableOffset + dataTable) >>> 0);
      if (records) {
        let maxLevel = 0;
        for (let i = 0; i < T.fields.length - 1; i++) maxLevel = Math.max(maxLevel, d2.u32(records + 4 * i));
        maxEntries = maxLevel + 2;
      }
    }
    if (row >>> 0 < maxEntries) {
      const stride = T.fields[T.fields.length - 1].offset;
      return (d2.u32((tableOffset + dataTable) >>> 0) + (row >>> 0) * stride) >>> 0;
    }
    return 0;
  };
  /**
   * FillBaseStat's JavaScript form: a column's value of a row (undefined when the row can't be read, or the
   * column is of a kind D2BS does not read).
   */
  const baseStat = function (t: MpqTable[], table: number, row: number, column: number): any {
    if (!isBaseStatColumn(t, table, column)) return undefined;
    const fields = t[table].fields;
    const f = fields[column];
    let helperSize = fields[column + 1].offset - f.offset;
    if (helperSize > 4) helperSize = 4;
    const at = function (): number { const r = getBaseTable(t, table, row); return r ? (r + f.offset) >>> 0 : 0; };
    let va: number;
    switch (f.type) {
      case "FIELDTYPE_DATA_ASCII":
        return (va = at()) ? d2.cstr(va, f.length) : undefined;
      case "FIELDTYPE_DATA_DWORD":       // unsigned on purpose: high-level experience totals exceed the signed range
        return (va = at()) ? d2.u32(va) : undefined;
      case "FIELDTYPE_CALC_TO_DWORD":
      case "FIELDTYPE_NAME_TO_DWORD":
      case "FIELDTYPE_DATA_DWORD_2":
      case "FIELDTYPE_UNKNOWN_11":
        return (va = at()) ? d2.i32(va) : undefined;
      case "FIELDTYPE_NAME_TO_INDEX_2":
      case "FIELDTYPE_NAME_TO_WORD_2":
      case "FIELDTYPE_NAME_TO_INDEX":
      case "FIELDTYPE_NAME_TO_WORD":
      case "FIELDTYPE_KEY_TO_WORD":
      case "FIELDTYPE_DATA_WORD":
      case "FIELDTYPE_CODE_TO_WORD":
        return (va = at()) ? d2.u16(va) : undefined;
      case "FIELDTYPE_CODE_TO_BYTE":
      case "FIELDTYPE_DATA_BYTE_2":
      case "FIELDTYPE_DATA_BYTE": {
        if (!(va = at())) return undefined;
        let v = 0;       // as many bytes as lie before the next column (four at most)
        for (let b = 0; b < helperSize; b++) v |= d2.u8(va + b) << (8 * b);
        return v;
      }
      case "FIELDTYPE_DATA_BIT":
        return (va = at()) ? ((d2.u32(va) & (1 << f.length)) ? 1 : 0) : undefined;
      case "FIELDTYPE_ASCII_TO_CODE":
      case "FIELDTYPE_DATA_RAW":
        return (va = at()) ? d2.cstr(va, 4) : undefined;
      default:       // FIELDTYPE_MONSTER_COMPS and the unknown kinds
        return undefined;
    }
  };
  global.getBaseStat = function (...a: any[]) {
    if (a.length <= 2) return undefined;
    let tableName: string | null = null, statName: string | null = null;
    let table = 0, column = -1;
    if (isStr(a[0])) tableName = a[0];
    else if (isNum(a[0])) table = i32(a[0]);
    else throw new Error("Invalid table value");
    const row = i32(a[1]);
    if (isStr(a[2])) statName = a[2];
    else if (isNum(a[2])) column = i32(a[2]);
    else throw new Error("Invalid column value");

    const t = baseStatTables();
    if (!t) return undefined;
    if (tableName !== null) {
      table = tableByName(t, tableName);
      if (table === -1) return undefined;
    }
    if (table < 0 || table >= t.length) return undefined;
    if (statName !== null) {
      const c = t[table].byName[statName.toLowerCase()];
      if (c === undefined) return undefined;
      column = c;
    }
    return baseStat(t, table, row, column);
  };

  let skills: { name: string; id: number }[] | null | undefined;
  /** Game_Skills (D2Skills.h): the English skill names, lower case. */
  const gameSkills = function (): { name: string; id: number }[] | null {
    if (skills !== undefined) return skills;
    skills = null;
    const header = d2bsSource("D2Skills.h");
    if (!header) return null;
    const body = /Game_Skills\s*\[\s*\]\s*=\s*\{([\s\S]*)\}\s*;/.exec(header);
    if (!body) return null;
    const out: { name: string; id: number }[] = [];
    const entry = /\{\s*"([^"]*)"\s*,\s*(\d+)\s*\}/g;
    for (let m; (m = entry.exec(body[1])); ) out.push({ name: m[1].toLowerCase(), id: Number(m[2]) });
    skills = out;
    return skills;
  };
  global.getSkillByName = function (...a: any[]) {
    if (a.length < 1 || !isStr(a[0])) return undefined;
    const list = gameSkills();
    if (!list) return undefined;
    const want = String(a[0]).toLowerCase();
    for (const s of list) if (s.name === want) return s.id;
    return undefined;
  };
  global.getSkillById = function (...a: any[]) {
    if (a.length < 1 || !isInt(a[0])) return undefined;
    const t = baseStatTables();
    if (!t) return "Unknown";
    const skillsTable = tableByName(t, "skills"), descTable = tableByName(t, "skilldesc");
    if (skillsTable < 0 || descTable < 0) return "Unknown";
    const desc = baseStat(t, skillsTable, a[0], t[skillsTable].byName["skilldesc"]);
    if (typeof desc !== "number") return "Unknown";
    const str = baseStat(t, descTable, desc, t[descTable].byName["str name"]);
    if (typeof str !== "number") return "Unknown";
    return d2.wstr(d2.fn("D2LANG_GetLocaleText", str & 0xffff), 4096);
  };

  // --- the menu's functions (JSMenu.cpp, JSControl.cpp). Scripts run here inside a game, where D2BS answers
  // them without doing anything; what they would do at the menu is not built.
  const atMenu = function (name: string): boolean {
    if (d2.clientState() !== "menu") return false;
    missing(name + " at the menu");
    return true;
  };
  global.getLocation = function () { atMenu("getLocation()"); return null; };
  global.getControl = function () { atMenu("getControl()"); return undefined; };
  global.getControls = function () { atMenu("getControls()"); return undefined; };
  global.login = function () { atMenu("login()"); return undefined; };
  global.createGame = function () { atMenu("createGame()"); return null; };
  global.joinGame = function () { atMenu("joinGame()"); return null; };
  global.createCharacter = function () { if (atMenu("createCharacter()")) return false; return undefined; };
  global.selectCharacter = function (...a: any[]) {
    if (a.length !== 1 || !isStr(a[0])) throw new Error("Invalid parameters specified to selectCharacter");
    // (a profile of d2bs.ini: the lab has none)
    throw new Error("Invalid profile specified");
  };
  global.getCharacterList = function () { atMenu("getCharacterList()"); return false; };
  global.focusCharacter = function (...a: any[]) {
    if (a.length < 1 || !isStr(a[0])) throw new Error("focusCharacter needs a character name");
    atMenu("focusCharacter()");
    return false;
  };
  global.addProfile = function (...a: any[]) {
    if (a.length < 6 || a.length > 7) throw new Error("Invalid arguments passed to addProfile");
    for (let i = 0; i < 6; i++) if (!isStr(a[i])) throw new Error("Invalid argument passed to addProfile");
    const difficulty = a.length === 7 ? i32(a[6]) : 3;
    if (difficulty > 3 || difficulty < 0) throw new Error("Invalid argument passed to addProfile");
    missing("addProfile(): d2bs.ini's profiles");
    return null;
  };
})(this);
