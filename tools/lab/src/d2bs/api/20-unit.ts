// D2BS's interface, the units: `me`, the `Unit` class, getUnit, copyUnit, getMercHP. A port of
// D2BS (third_party/d2bs: JSUnit.cpp, JSUnit.h, Unit.cpp, and what they call in D2Helpers.cpp,
// Core.cpp and JSGame.cpp's my_copyUnit), by the D2BS authors; function for function, so that what
// a script reads and gets back is what D2BS gives it.
//
// As in D2BS, a script's Unit holds no pointer: it holds a type and an id (and, for getNext, what
// was searched for) and finds the unit again each time. A unit that is gone reads as undefined.
// As in D2BS (BuildObject), every Unit object has the methods and properties as its own, over
// Unit.prototype, which has them too: what kolbot adds to Unit.prototype under a native's name
// (getItems) stays hidden by the native, and unit.hasOwnProperty("classid") is true.
declare const __d2: any;

(function (global: any) {
  const d2 = __d2;

  // --- D2BS's own settings (Vars.*), which the game knows nothing of
  const Vars: any = {
    nChickenHP: 0, nChickenMP: 0,
    bQuitOnHostile: false, bQuitOnError: false,
    dwMaxGameTime: 0,          // d2bs.ini's MaxGameTime
    dwGameTimeout: 5000,       // d2bs.ini's GameReadyTimeout (5 s)
    bBlockKeys: false, bBlockMouse: false,
    bEnableUnsupported: false,
    dwGameTime: 0,             // getTickCount() when the game was joined; 0 out of game
    dwProcessId: 1,            // (there is no Windows process here)
    szProfile: String(d2.profile === undefined || d2.profile === null ? "" : d2.profile),
    szWindowTitle: "Diablo II",
  };
  d2.vars = Vars;   // (for the interface's other files: the game's events set dwGameTime, read the chicken values)

  const NONE = 0xFFFFFFFF;                       // (DWORD)-1
  const PRIVATE_UNIT = 1, PRIVATE_ITEM = 3;
  const UNIT_PLAYER = 0, UNIT_MONSTER = 1, UNIT_OBJECT = 2, UNIT_MISSILE = 3, UNIT_ITEM = 4, UNIT_TILE = 5;
  const ITEM_MODE_ON_GROUND = 3, ITEM_MODE_BEING_DROPPED = 5, NPC_MODE_DEAD = 12;
  const LOCATION_BELT = 2, LOCATION_INVENTORY = 3, LOCATION_STASH = 7;
  const UI_GAME = 0x00, UI_NPCSHOP = 0x0C;
  const MERC_A1 = 0x010f, MERC_A2 = 0x0152, MERC_A3 = 0x0167, MERC_A5 = 0x0231;
  const PLAYER_TYPE_HARDCORE = 4;
  const STAT_HP = 6, STAT_MAXSTAMINA = 11, STAT_EXP = 13, STAT_LASTEXP = 29, STAT_NEXTEXP = 30, STAT_ITEMLEVELREQ = 92;

  const oType = d2.off("UnitAny", "dwType"), oTxt = d2.off("UnitAny", "dwTxtFileNo"), oId = d2.off("UnitAny", "dwUnitId"),
    oMode = d2.off("UnitAny", "dwMode"), oData = d2.off("UnitAny", "pItemData"), oListNext = d2.off("UnitAny", "pListNext");
  const TABLE = d2.sizeOf("UnitHashTable");
  const CHAIN = 0x10000;   // the longest chain walked (a chain the game is relinking might not end)

  // --- a script value as SpiderMonkey's natives see it
  const isInt = (v: any): boolean => typeof v === "number" && (v | 0) === v;   // JSVAL_IS_INT
  const isNum = (v: any): boolean => typeof v === "number";                    // JSVAL_IS_NUMBER
  const isObj = (v: any): boolean => v !== null && (typeof v === "object" || typeof v === "function");

  // --- what a Unit object holds (myUnit / invUnit)
  type Priv = { priv: number; id: number; classId: number; type: number; mode: number; name: string; ownerId: number; ownerType: number; me?: boolean };
  const privates = new WeakMap<object, Priv>();
  /** GetUnitPrivate: the private data of a Unit object; undefined for anything else. */
  const privOf = (o: any): Priv | undefined => (isObj(o) ? privates.get(o) : undefined);
  const isUnit = (rec: Priv | undefined): rec is Priv => !!rec && (rec.priv & PRIVATE_UNIT) === PRIVATE_UNIT;

  // --- D2Helpers.cpp: the unit tables
  /** UnitTablesFor: missiles in the client-side tables, every other type in the server-side ones. */
  const tablesFor = (type: number): number => d2.va(type === UNIT_MISSILE ? "D2CLIENT_ClientSideUnitHashTables" : "D2CLIENT_ServerSideUnitHashTables");
  const bucket = (type: number, j: number): number => d2.u32(tablesFor(type) + type * TABLE + j * 4);
  /** D2CLIENT_FindUnit (D2BS's own walk, FindUnitInTables): the unit of that id and type, or 0. */
  const findUnit = (id: number, type: number): number => {
    id = id >>> 0; type = type >>> 0;
    if (id === NONE) return 0;
    if (type > UNIT_TILE) return 0;
    let p = bucket(type, id & 0x7F);
    for (let n = 0; p && n < CHAIN; n++, p = d2.u32(p + oListNext)) {
      if (d2.u32(p + oId) === id) return d2.u32(p + oType) === type ? p : 0;
    }
    return 0;
  };
  /** The unit a Unit object stands for now, or 0. (`me` follows the player: Script::UpdatePlayerGid.) */
  const find = (rec: Priv): number => {
    if (rec.me) {
      const player = d2.playerUnit();
      rec.id = player ? d2.u32(player + oId) : 0;
    }
    const p = findUnit(rec.id, rec.type);
    // (For finding why a script meets a unit that is gone: said when one found earlier in the same
    // turn of the script, with the game held, is no longer found.)
    const turn = global.getTickCount();
    if (p) {
      (rec as any).seen = turn;
      (rec as any).cls = d2.u32(p + 4);
      // (its own name: `mode` is the search's, what getNext looks for. Written over with the unit's
      // own mode, as this once did, a walk of the game's units went on only to those in the mode
      // of the one before: the items on the ground were never met after one in the inventory, and
      // of a pack of monsters only those standing as the first one stood.)
      (rec as any).lastMode = d2.u32(p + 0x10);
    } else if ((rec as any).seen !== undefined && !(rec as any).said) {
      (rec as any).said = true;
      d2.log("[lab] a unit is gone: type " + rec.type + " id " + rec.id + " class " + (rec as any).cls + ", last mode " + (rec as any).lastMode + ", last found " + (turn - (rec as any).seen) + " ms of the game ago < "
        + String(new Error().stack).split("\n").slice(2, 7).map((l) => l.replace(/^.*kolbot\\\\?/, "")).join(" < "));
    }
    return p;
  };

  /** WaitForGameReady: true in game, false at the menu; while the game is busy (loading), waits for it. */
  const waitForGameReady = (): boolean => {
    for (let waited = 0; ; waited += 10) {
      const state = d2.clientState();
      if (state === "null" || state === "menu") return false;
      if (state === "ingame") return true;
      if (Vars.dwGameTimeout > 0 && waited >= Vars.dwGameTimeout) return false;
      global.delay(10);
    }
  };
  // (THROW_WARNING(cx, vp, "Game not ready"): a warning, and the native returns false)
  const NOT_READY = false;

  // --- D2Helpers.cpp: names
  const monsterNames = new Map<string, string>();
  /** GetUnitName. */
  const unitName = (p: number): string => {
    const u = d2.view("UnitAny", p);
    if (!u) return "Unknown";
    if (u.dwType === UNIT_MONSTER) {
      // D2CLIENT_GetUnitName_STUB: the unit in ecx, jmp D2CLIENT_GetUnitName_I
      // (A monster's name does not change while it is that monster: asked of the game once. kolbot
      // reads names at every turn, 15,000 calls in four minutes of a fight.)
      const key = p + ":" + u.dwUnitId + ":" + u.dwTxtFileNo;
      let name = monsterNames.get(key);
      if (name === undefined) {
        if (monsterNames.size > 4096) monsterNames.clear();
        const w = d2.callAt(d2.va("D2CLIENT_GetUnitName_I"), { ecx: p }, []);
        monsterNames.set(key, (name = d2.wstr(w, 127)));
      }
      return name;
    }
    if (u.dwType === UNIT_PLAYER && u.pPlayerData) return d2.view("PlayerData", u.pPlayerData).szName;
    if (u.dwType === UNIT_ITEM) {
      const buf = d2.tmp(512);
      d2.w16(buf, 0);
      d2.fn("D2CLIENT_GetItemName", p, buf, 256);
      const s: string = d2.wstr(buf, 256);
      const nl = s.indexOf("\n");
      return nl >= 0 ? s.substring(0, nl) : s;
    }
    if (u.dwType === UNIT_OBJECT || u.dwType === UNIT_TILE) {
      const data = d2.view("ObjectData", u.pObjectData);
      if (data && data.pTxt) return d2.view("ObjectTxt", data.pTxt).szName;
    }
    return "Unknown";
  };
  /** An item's three-letter code out of its ItemTxt; null where there is none. */
  const txtCode = (txtFileNo: number): string | null => {
    const txt = d2.fn("D2COMMON_GetItemText", txtFileNo);
    return txt ? d2.cstr(txt + d2.off("ItemTxt", "szCode"), 3) : null;
  };
  /** GetItemCode (into a buffer that starts empty). */
  const itemCode = (p: number): string => {
    if (d2.u32(p + oType) !== UNIT_ITEM) return "";
    const code = txtCode(d2.u32(p + oTxt));
    return code === null ? "" : code;
  };

  // --- Unit.cpp
  const hasBit = (value: number, bit: number): boolean => ((value >>> bit) & 1) === 1;
  /** CheckUnit: all of name (an item's code when items are searched), class, type, mode and id are DWORDs, -1 for any. */
  const checkUnit = (p: number, szName: string, dwClassId: number, dwType: number, dwMode: number, dwUnitId: number): boolean => {
    const uType = d2.u32(p + oType);
    if ((dwUnitId !== NONE && d2.u32(p + oId) !== dwUnitId) || (dwType !== NONE && uType !== dwType) || (dwClassId !== NONE && d2.u32(p + oTxt) !== dwClassId)) return false;
    if (dwMode !== NONE) {
      if (dwMode >= 100 && uType === UNIT_ITEM) {
        const data = d2.view("ItemData", d2.u32(p + oData));
        if (data && ((dwMode - 100) >>> 0) !== data.ItemLocation) return false;
      } else {
        const uMode = d2.u32(p + oMode);
        if (hasBit(dwMode, 29)) {
          let result = false;   // the mode is a mask
          for (let i = 0; i < 28; i++) if (hasBit(dwMode, i) && uMode === i) result = true;
          if (!result) return false;
        } else if (uMode !== dwMode) return false;
      }
    }
    if (szName) {
      const buf = dwType === UNIT_ITEM ? itemCode(p) : unitName(p);
      if (buf.toLowerCase() !== szName.toLowerCase()) return false;
    }
    return true;
  };
  const getUnitFromTables = (typeLow: number, typeHigh: number, szName: string, dwClassId: number, dwType: number, dwMode: number, dwUnitId: number): number => {
    let hashLow = 0, hashHigh = 127;
    if (dwUnitId !== NONE) hashLow = hashHigh = dwUnitId & 0x7F;
    for (let i = typeLow; i <= typeHigh; i++) {
      for (let j = hashLow; j <= hashHigh; j++) {
        let p = bucket(i, j);
        for (let n = 0; p && n < CHAIN; n++, p = d2.u32(p + oListNext)) {
          if (checkUnit(p, szName, dwClassId, dwType, dwMode, dwUnitId)) return p;
        }
      }
    }
    return 0;
  };
  /** GetUnit. */
  const getUnit = (szName: string, dwClassId: number, dwType: number, dwMode: number, dwUnitId: number): number => {
    if (d2.clientState() !== "ingame") return 0;
    // a valid type (0-5) is the only one searched; any other value searches them all
    if (dwType <= 5) return getUnitFromTables(dwType, dwType, szName, dwClassId, dwType, dwMode, dwUnitId);
    return getUnitFromTables(0, 5, szName, dwClassId, dwType, dwMode, dwUnitId);
  };
  const getNextUnitFromTables = (cur: number, typeLow: number, typeHigh: number, szName: string, dwClassId: number, dwType: number, dwMode: number): number => {
    const curType = d2.u32(cur + oType), curId = d2.u32(cur + oId);
    if (dwType === NONE || dwType === curType) {
      // the rest of the current chain
      let p = d2.u32(cur + oListNext);
      for (let n = 0; p && n < CHAIN; n++, p = d2.u32(p + oListNext)) {
        if (checkUnit(p, szName, dwClassId, dwType, dwMode, NONE)) return p;
      }
      // the rest of the current type's table
      for (let j = (curId & 0x7f) + 1; j <= 127; j++) {
        p = bucket(curType, j);
        for (let n = 0; p && n < CHAIN; n++, p = d2.u32(p + oListNext)) {
          if (checkUnit(p, szName, dwClassId, dwType, dwMode, NONE)) return p;
        }
      }
    }
    // the remaining types (as D2BS walks them: j < 127)
    for (let i = Math.max(typeLow, curType + 1); i <= typeHigh; i++) {
      for (let j = 0; j < 127; j++) {
        let p = bucket(i, j);
        for (let n = 0; p && n < CHAIN; n++, p = d2.u32(p + oListNext)) {
          if (checkUnit(p, szName, dwClassId, dwType, dwMode, NONE)) return p;
        }
      }
    }
    return 0;
  };
  /** GetNextUnit. */
  const getNextUnit = (p: number, szName: string, dwClassId: number, dwType: number, dwMode: number): number => {
    if (d2.clientState() !== "ingame") return 0;
    if (!p) return 0;
    if (dwType <= 5) return getNextUnitFromTables(p, dwType, dwType, szName, dwClassId, dwType, dwMode);
    return getNextUnitFromTables(p, 0, 5, szName, dwClassId, dwType, dwMode);
  };
  /** GetInvUnit. */
  const getInvUnit = (owner: number, szName: string, dwClassId: number, dwMode: number, dwUnitId: number): number => {
    const inv = d2.view("UnitAny", owner).pInventory;
    for (let item = d2.fn("D2COMMON_GetItemFromInventory", inv), n = 0; item && n < CHAIN; item = d2.fn("D2COMMON_GetNextItemFromInventory", item), n++) {
      if (checkUnit(item, szName, dwClassId, UNIT_ITEM, dwMode, dwUnitId)) return item;
    }
    return 0;
  };
  /** GetInvNextUnit. */
  const getInvNextUnit = (p: number, owner: number, szName: string, dwClassId: number, dwMode: number): number => {
    const u = d2.view("UnitAny", p);
    if (u.dwType === UNIT_ITEM) {
      const data = d2.view("ItemData", u.pItemData);
      // does it belong to the owner?
      if (data && data.pOwnerInventory && data.pOwnerInventory === d2.view("UnitAny", owner).pInventory) {
        for (let item = d2.fn("D2COMMON_GetNextItemFromInventory", p), n = 0; item && n < CHAIN; item = d2.fn("D2COMMON_GetNextItemFromInventory", item), n++) {
          if (checkUnit(item, szName, dwClassId, UNIT_ITEM, dwMode, NONE)) return item;
        }
      }
    }
    return 0;
  };

  // --- D2Helpers.cpp: the rest that the methods call
  /** ActLoadedFor: a unit's rooms are walked only while its act is the loaded act. */
  const actLoadedFor = (p: number): boolean => {
    const act = d2.view("Act", d2.var32("D2CLIENT_CurrentAct"));
    return !!p && !!act && d2.view("UnitAny", p).pAct === act.$va && !!act.pMisc;
  };
  /** GetMercUnit: the player's mercenary, out of the rooms of the player's act. */
  const getMercUnit = (p: number): number => {
    if (!actLoadedFor(p)) return 0;
    const u = d2.view("UnitAny", p);
    const id = u.dwUnitId;
    let rooms = 0;
    for (let room = d2.view("Room1", d2.view("Act", u.pAct).pRoom1); room && rooms < CHAIN; room = d2.view("Room1", room.pRoomNext), rooms++) {
      let units = 0;
      for (let m = d2.view("UnitAny", room.pUnitFirst); m && units < CHAIN; m = d2.view("UnitAny", m.pRoomNext), units++) {
        if (m.dwType !== UNIT_MONSTER) continue;
        const cls = m.dwTxtFileNo;
        if (cls !== MERC_A1 && cls !== MERC_A2 && cls !== MERC_A3 && cls !== MERC_A5) continue;
        if (d2.fn("D2CLIENT_GetMonsterOwner", m.dwUnitId) === id) return m.$va;
      }
    }
    return 0;
  };
  /** FindMissileOwner. */
  const findMissileOwner = (missile: number): number => {
    const u = d2.view("UnitAny", missile);
    if (!(u.dwFlags2 & 0x400)) return 0;   // set by the game with the owner
    return findUnit(u.dwOwnerId, u.dwOwnerType);
  };
  /** D2CLIENT_GetUIState: D2CLIENT_GetUIVar_STUB moves the number to eax and jumps to D2CLIENT_GetUiVar_I. */
  const uiState = (varNo: number): number => d2.callAt(d2.va("D2CLIENT_GetUiVar_I"), { eax: varNo, ecx: varNo }, []);
  /** IsScrollingText: is an NPC's speech scrolling (the window's click handler is D2CLIENT_CloseNPCTalk)? */
  const isScrollingText = (): boolean => {
    if (!waitForGameReady()) return false;
    const hwnd = d2.fn("D2GFX_GetHwnd");
    const handlers = d2.va("STORM_WindowHandlers");                 // a WindowHandlerHashTable
    const table = d2.u32(handlers), length = d2.u32(handlers + 4);
    if (!table || !length) return false;
    const closeTalk = d2.va("D2CLIENT_CloseNPCTalk");
    let whl = d2.u32(table + 4 * (((0x534D5347 ^ hwnd) >>> 0) % length));
    for (let n = 0; whl && n < CHAIN; n++) {
      // WindowHandlerList: unk_0, hWnd, unk_8, msgHandlers, next
      if (d2.u32(whl) === 0x534D5347 && d2.u32(whl + 4) === hwnd) {
        const mhht = d2.u32(whl + 12);
        if (mhht && d2.u32(mhht) && d2.u32(mhht + 4)) {
          // MessageHandlerList: message, unk_4, handler, next (by its offsets: the view has no function pointers)
          let mhl = d2.u32(d2.u32(mhht) + 4 * (0x201 % d2.u32(mhht + 4)));
          for (let k = 0; mhl && k < CHAIN; k++) {
            if (d2.u32(mhl) && d2.u32(mhl + 4) < 0xffffffff && d2.u32(mhl + 8) === closeTalk) return true;
            mhl = d2.u32(mhl + 12);
          }
        }
      }
      whl = d2.u32(whl + 16);
    }
    return false;
  };
  /** ClickNPCMenu: runs the entry's function out of the game's table of NPC menus. */
  const clickNPCMenu = (npcClassId: number, menuId: number): boolean => {
    let menu = d2.va("D2CLIENT_NPCMenu");   // the table itself stands at the variable
    const size = d2.sizeOf("NPCMenu"), amount = d2.var32("D2CLIENT_NPCMenuAmount");
    for (let i = 0; i < amount; i++, menu += size) {
      const m = d2.view("NPCMenu", menu);
      if (m.dwNPCClassId !== npcClassId) continue;
      let click = -1;
      if (m.wEntryId1 === menuId) click = m.dwEntryFunc1;
      else if (m.wEntryId2 === menuId) click = m.dwEntryFunc2;
      else if (m.wEntryId3 === menuId) click = m.dwEntryFunc3;
      else if (m.wEntryId4 === menuId) click = m.dwEntryFunc4;
      if (click === -1) continue;
      if (!click) return false;
      d2.callAt(click, null, []);
      return true;
    }
    return false;
  };
  /** The id of the skill in a unit's hand; -1 without skill info or with no skill in that hand (GetHandSkillId). */
  const handSkillId = (info: any, left: boolean): number => {
    const skill = !info ? null : d2.view("Skill", left ? info.pLeftSkill : info.pRightSkill);
    if (!skill || !skill.pSkillInfo) return -1;
    return d2.u16(skill.pSkillInfo);
  };
  /** GetSkill: the player's level of a skill, with its bonuses; 0 without it. */
  const playerSkillLevel = (skillId: number): number => {
    const player = d2.view("UnitAny", d2.playerUnit());
    const info = player && d2.view("Info", player.pInfo);
    if (!info) return 0;
    let n = 0;
    for (let skill = d2.view("Skill", info.pFirstSkill); skill && n < CHAIN; skill = d2.view("Skill", skill.pNextSkill), n++) {
      if (skill.pSkillInfo && d2.u16(skill.pSkillInfo) === skillId) return d2.fn("D2COMMON_GetSkillLevel", player.$va, skill.$va, 1) | 0;
    }
    return 0;
  };
  // D2Skills.h's Game_Skills, as far as GetSkillByName reads it (216 entries: ids 0-155 and 219-278)
  const SKILLS_0 = ("Attack|Kick|Throw|Unsummon|Left Hand Throw|Left Hand Swing|Magic Arrow|Fire Arrow|Inner Sight|Critical Strike|Jab|Cold Arrow|Multiple Shot|Dodge|Power Strike|" +
    "Poison Javelin|Exploding Arrow|Slow Missiles|Avoid|Impale|Lightning Bolt|Ice Arrow|Guided Arrow|Penetrate|Charged Strike|Plague Javelin|Strafe|Immolation Arrow|Decoy|Evade|" +
    "Fend|Freezing Arrow|Valkyrie|Pierce|Lightning Strike|Lightning Fury|Fire Bolt|Warmth|Charged Bolt|Ice Bolt|Frozen Armor|Inferno|Static Field|Telekinesis|Frost Nova|Ice Blast|" +
    "Blaze|Fire Ball|Nova|Lightning|Shiver Armor|Fire Wall|Enchant|Chain Lightning|Teleport|Glacial Spike|Meteor|Thunder Storm|Energy Shield|Blizzard|Chilling Armor|Fire Mastery|" +
    "Hydra|Lightning Mastery|Frozen Orb|Cold Mastery|Amplify Damage|Teeth|Bone Armor|Skeleton Mastery|Raise Skeleton|Dim Vision|Weaken|Poison Dagger|Corpse Explosion|Clay Golem|" +
    "Iron Maiden|Terror|Bone Wall|Golem Mastery|Raise Skeletal Mage|Confuse|Life Tap|Poison Explosion|Bone Spear|Blood Golem|Attract|Decrepify|Bone Prison|Summon Resist|Iron Golem|" +
    "Lower Resist|Poison Nova|Bone Spirit|Fire Golem|Revive|Sacrifice|Smite|Might|Prayer|Resist Fire|Holy Bolt|Holy Fire|Thorns|Defiance|Resist Cold|Zeal|Charge|Blessed Aim|" +
    "Cleansing|Resist Lightning|Vengeance|Blessed Hammer|Concentration|Holy Freeze|Vigor|Conversion|Holy Shield|Holy Shock|Sanctuary|Meditation|Fist of the Heavens|Fanaticism|" +
    "Conviction|Redemption|Salvation|Bash|Sword Mastery|Axe Mastery|Mace Mastery|Howl|Find Potion|Leap|Double Swing|Pole Arm Mastery|Throwing Mastery|Spear Mastery|Taunt|Shout|" +
    "Stun|Double Throw|Increased Stamina|Find Item|Leap Attack|Concentrate|Iron Skin|Battle Cry|Frenzy|Increased Speed|Battle Orders|Grim Ward|Whirlwind|Berserk|" +
    "Natural Resistance|War Cry|Battle Command").split("|");
  const SKILLS_219 = ("Scroll of Townportal|Book of Townportal|Raven|Poison Creeper|Werewolf|Shape Shifting|Firestorm|Oak Sage|Summon Spirit Wolf|Werebear|Molten Boulder|" +
    "Arctic Blast|Carrion Vine|Feral Rage|Maul|Fissure|Cyclone Armor|Heart of Wolverine|Summon Dire Wolf|Rabies|Fire Claws|Twister|Solar Creeper|Hunger|Shock Wave|Volcano|" +
    "Tornado|Spirit of barbs|Summon Grizzly|Fury|Armageddon|Hurricane|Fire Blast|Claw Mastery|Psychic Hammer|Tiger Strike|Dragon Talon|Shock Web|Blade Sentinel|Burst of Speed|" +
    "Fists of Fire|Dragon Claw|Charged Bolt Sentry|Wake of Fire|Weapon Block|Cloak of Shadows|Cobra Strike|Blade Fury|Fade|Shadow Warrior|Claws of Thunder|Dragon Tail|" +
    "Lightning Sentry|Wake of Inferno|Mind Blast|Blades of Ice|Dragon Flight|Death Sentry|Blade Shield|Venom").split("|");
  /** GetSkillByName: 0xFFFF for a name that is none. */
  const skillByName = (name: string): number => {
    const want = name.toLowerCase();
    for (let i = 0; i < SKILLS_0.length; i++) if (SKILLS_0[i].toLowerCase() === want) return i;
    for (let i = 0; i < SKILLS_219.length; i++) if (SKILLS_219[i].toLowerCase() === want) return 219 + i;
    return 0xFFFF;
  };

  // --- packets
  const put32 = (bytes: number[], at: number, v: number) => {
    bytes[at] = v & 0xff; bytes[at + 1] = (v >>> 8) & 0xff; bytes[at + 2] = (v >>> 16) & 0xff; bytes[at + 3] = (v >>> 24) & 0xff;
  };
  const zeros = (n: number): number[] => { const a: number[] = []; for (let i = 0; i < n; i++) a.push(0); return a; };
  /**
   * D2NET_SendPacket(len, 1, packet) and D2CLIENT_SendGamePacket(len, packet): a packet to the game's server.
   * MISSING: the bot port sends no packets yet. False: nothing was sent.
   */
  // (10-game.ts: D2NET_SendPacket, or D2CLIENT_SendGamePacket where D2BS uses that one)
  const sendPacket = (what: string, bytes: number[]): boolean => {
    if (what.indexOf("SendGamePacket") >= 0) d2.sendGamePacket(bytes);
    else d2.sendNetPacket(bytes);
    return true;
  };

  // --- unit_getStat's helpers
  type StatEntry = { sub: number; stat: number; value: number };
  const readStats = (va: number, count: number): StatEntry[] => {
    const out: StatEntry[] = [];
    if (!va) return out;
    for (let i = 0; i < count; i++) out.push({ sub: d2.u16(va + 8 * i), stat: d2.u16(va + 8 * i + 2), value: d2.u32(va + 8 * i + 4) });
    return out;
  };
  /** D2COMMON_CopyStatList into a buffer of 256, read back. */
  const copyStatList = (list: number): StatEntry[] => {
    // (D2COMMON_CopyStatList, 0x625c90, copies the list's own entries, at most as many as asked for:
    // read where they are, with no copy made in the game and no call of it)
    if (!list) return [];
    return readStats(d2.u32(list + 0x24), Math.max(0, Math.min(d2.i16(list + 0x28), 256)));
  };
  const statVector = (va: number): StatEntry[] => {
    const v = d2.view("StatVector", va);
    return readStats(v.pStats, v.wCount);
  };
  /** A subindex above 0x200 holds a skill id and level (IsSkillEntry). */
  const isSkillEntry = (s: StatEntry): boolean => s.sub > 0x200;
  /** MergeUnitStats: the unit's own list and its 0x40 list, entries and aggregates, merged by stat and subindex. */
  const mergeUnitStats = (p: number): StatEntry[] => {
    const list40 = d2.fn("D2COMMON_GetStatList", p, 0, 0x40);
    const u = d2.view("UnitAny", p);
    const merged: StatEntry[] = [];
    const at = new Map<number, number>();
    for (const va of [u.pStats, list40]) {
      const list = d2.view("StatList", va);
      if (!list) continue;
      const vectors: StatEntry[][] = [];
      if ((list.dwUnitId === u.dwUnitId && list.dwUnitType === u.dwType) || list.pUnit === p) vectors.push(statVector(list.StatVec));
      if ((list.dwFlags >>> 24) & 0x80) vectors.push(statVector(list.SetStatVec));
      for (const vec of vectors) {
        for (const s of vec) {
          const key = s.stat * 0x10000 + s.sub;
          const k = at.get(key);
          if (k === undefined) { at.set(key, merged.length); merged.push({ sub: s.sub, stat: s.stat, value: s.value }); }
          else merged[k].value = s.value;
        }
      }
    }
    return merged;
  };
  /** InsertStatsNow. */
  const insertStat = (s: StatEntry, arr: any[]) => {
    if (isSkillEntry(s)) {
      // the subindex is the skill's id and level
      const skill = s.sub >> 6, level = s.sub & 0x3F;
      let charges = 0, maxcharges = 0;
      if (s.value > 0x200) { charges = s.value & 0xFF; maxcharges = s.value >>> 8; }
      const val: any = { skill, level };
      if (maxcharges > 0) { val.charges = charges; val.maxcharges = maxcharges; }
      const index = arr[s.stat];
      if (index !== undefined) {
        if (!Array.isArray(index)) arr[s.stat] = [index, val];
        else index[index.length] = val;
      } else arr[s.stat] = val;
    } else {
      // life, mana and stamina are held in 256ths
      let value = s.value | 0;
      if (s.stat >= 6 && s.stat <= 11) value = value >> 8;
      if (arr[s.stat] === undefined) arr[s.stat] = [];
      arr[s.stat][s.sub] = value;
    }
  };

  // --- the properties (unit_getProperty, unit_setProperty)
  const bnData = (): any => d2.view("BnetData", d2.var32("D2LAUNCH_BnData"));
  const gameInfo = (): any => d2.view("GameStructInfo", d2.var32("D2CLIENT_GameInfo"));
  /** The item's data when the unit is an item that has some (`pUnit->dwType == UNIT_ITEM && pUnit->pItemData`). */
  const itemData = (u: any): any => (u.dwType === UNIT_ITEM && u.pItemData ? d2.view("ItemData", u.pItemData) : null);
  const affix = (va: number, i: number): number => d2.u16(va + 2 * i);
  const affixName = (no: number): string | undefined => {
    const s = d2.fn("D2COMMON_GetItemMagicalMods", no);
    return s ? d2.cstr(s) : undefined;
  };
  const getProperty = function (self: any, id: string): any {
    let vp: any = undefined;
    switch (id) {
      case "ME_PID": vp = Vars.dwProcessId; break;
      case "ME_PROFILE": vp = Vars.szProfile; break;
      case "ME_GAMEREADY": vp = d2.gameReady(); break;
      case "ME_ACCOUNT": { const b = bnData(); if (!b) return undefined; vp = b.szAccountName; break; }
      case "ME_CHARNAME": { const b = bnData(); if (!b) return undefined; vp = b.szPlayerName; break; }
      case "ME_CHICKENHP": vp = Vars.nChickenHP; break;
      case "ME_CHICKENMP": vp = Vars.nChickenMP; break;
      case "ME_DIFF": vp = d2.fn("D2CLIENT_GetDifficulty") & 0xFF; break;
      case "ME_MAXDIFF": { const b = bnData(); vp = b ? b.nMaxDiff : undefined; break; }
      case "ME_GAMENAME": { const g = gameInfo(); if (!g) return undefined; vp = g.szGameName; break; }
      case "ME_GAMEPASSWORD": { const g = gameInfo(); if (!g) return undefined; vp = g.szGamePassword; break; }
      case "ME_GAMESERVERIP": { const g = gameInfo(); if (!g) return undefined; vp = g.szGameServerIp; break; }
      case "ME_GAMESTARTTIME": {
        // Vars.dwGameTime: set when the game is joined, cleared when it is left. Nothing tells this file of either
        // yet, so it is kept here as the game is seen to come and go.
        const state = d2.clientState();
        if (state === "menu") Vars.dwGameTime = 0;
        else if (!Vars.dwGameTime && state !== "null") Vars.dwGameTime = global.getTickCount();
        vp = Vars.dwGameTime;
        break;
      }
      case "ME_GAMETYPE": vp = d2.var32("D2CLIENT_ExpCharFlag") | 0; break;
      case "ME_PLAYERTYPE": { const b = bnData(); if (b) vp = !!(b.nCharFlags & PLAYER_TYPE_HARDCORE); break; }
      case "ME_ITEMONCURSOR": vp = !!d2.fn("D2CLIENT_GetCursorItem"); break;
      case "ME_AUTOMAP": vp = !!d2.var32("D2CLIENT_AutomapOn"); break;
      case "ME_LADDER": { const b = bnData(); if (b) vp = b.ladderflag; break; }
      case "ME_QUITONHOSTILE": vp = Vars.bQuitOnHostile; break;
      case "ME_REALM": { const b = bnData(); vp = b ? b.szRealmName : undefined; break; }
      case "ME_REALMSHORT": { const b = bnData(); vp = b ? b.szRealmName2 : undefined; break; }
      case "OOG_SCREENSIZE": vp = d2.fn("D2GFX_GetScreenSize") | 0; break;
      case "OOG_WINDOWTITLE": vp = Vars.szWindowTitle; break;   // (GetWindowTextW: there is no window here)
      // (In the port's free way a script is as far from the game as over a slow line: a read is 2 ms
      // and an action waits for the game's next turn. kolbot allows for a line's delay by its ping.)
      case "ME_PING": vp = Math.max(d2.var32("D2CLIENT_Ping") | 0, d2.free ? 250 : 0); break;
      case "ME_FPS": vp = d2.var32("D2CLIENT_FPS") | 0; break;
      case "ME_LOCALE": vp = d2.var32("D2CLIENT_Lang") | 0; break;   // Vars.dwLocale, which D2BS reads here once
      case "OOG_INGAME": vp = d2.clientState() !== "menu"; break;
      case "OOG_QUITONERROR": vp = Vars.bQuitOnError; break;
      case "OOG_MAXGAMETIME": vp = d2.shared(1); break;   // (the process's in D2BS: one script sets it, another's thread reads it)
      case "ME_MERCREVIVECOST": vp = d2.var32("D2CLIENT_MercReviveCost") | 0; break;
      case "ME_BLOCKKEYS": vp = Vars.bBlockKeys; break;
      case "ME_BLOCKMOUSE": vp = Vars.bBlockMouse; break;
      case "ME_UNSUPPORTED": vp = Vars.bEnableUnsupported; break;
      case "ME_CHARFLAGS": { const b = bnData(); if (b) vp = b.nCharFlags; break; }
      default: break;
    }
    if (d2.clientState() !== "ingame") return vp;
    const rec = privOf(self);
    if (!isUnit(rec)) return vp;
    const p = find(rec);
    if (!p) return vp;
    const u = d2.view("UnitAny", p);

    switch (id) {
      case "UNIT_TYPE": return u.dwType;
      case "UNIT_CLASSID": return u.dwTxtFileNo | 0;
      case "UNIT_MODE": return u.dwMode | 0;
      case "UNIT_NAME": return unitName(p);
      case "ME_MAPID": return d2.var32("D2CLIENT_MapId") | 0;
      case "ME_NOPICKUP": return !!d2.var32("D2CLIENT_NoPickUp");
      case "UNIT_ACT": return (u.dwAct + 1) | 0;
      case "UNIT_AREA": {
        // D2COMMON_GetRoomFromUnit(pUnit)->pRoom2->pLevel->dwLevelNo, which is what unitArea reads
        const area = d2.unitArea(p);
        return area ? area : vp;
      }
      case "UNIT_ID": return u.dwUnitId;
      case "UNIT_XPOS": return d2.unitX(p);
      case "UNIT_YPOS": return d2.unitY(p);
      case "UNIT_TARGETX":
        if ((u.dwType === 0 || u.dwType === 1 || u.dwType === 3) && u.pPath) return d2.view("Path", u.pPath).xTarget;
        return vp;
      case "UNIT_TARGETY":
        if ((u.dwType === 0 || u.dwType === 1 || u.dwType === 3) && u.pPath) return d2.view("Path", u.pPath).yTarget;
        return vp;
      case "UNIT_HP": return (d2.fn("D2COMMON_GetUnitStat", p, 6, 0) >>> 8) | 0;
      case "UNIT_HPMAX": return (d2.fn("D2COMMON_GetUnitStat", p, 7, 0) >>> 8) | 0;
      case "UNIT_MP": return (d2.fn("D2COMMON_GetUnitStat", p, 8, 0) >>> 8) | 0;
      case "UNIT_MPMAX": return (d2.fn("D2COMMON_GetUnitStat", p, 9, 0) >>> 8) | 0;
      case "UNIT_STAMINA": return (d2.fn("D2COMMON_GetUnitStat", p, 10, 0) >>> 8) | 0;
      case "UNIT_STAMINAMAX": return (d2.fn("D2COMMON_GetUnitStat", p, 11, 0) >>> 8) | 0;
      case "UNIT_CHARLVL": return d2.fn("D2COMMON_GetUnitStat", p, 12, 0) | 0;
      case "ME_RUNWALK":
        if (p === d2.playerUnit()) return d2.var32("D2CLIENT_AlwaysRun") | 0;
        return vp;
      case "UNIT_SPECTYPE": {
        const m = u.dwType === UNIT_MONSTER ? d2.view("MonsterData", u.pMonsterData) : null;
        if (!m) return vp;
        let spec = 0;
        if (m.fMinion & 1) spec |= 0x08;
        if (m.fBoss & 1) spec |= 0x04;
        if (m.fChamp & 1) spec |= 0x02;
        if ((m.fBoss & 1) && (m.fNormal & 1)) spec |= 0x01;
        return spec;
      }
      case "UNIT_UNIQUEID": {
        const m = u.dwType === UNIT_MONSTER ? d2.view("MonsterData", u.pMonsterData) : null;
        return m && m.fBoss && m.fNormal ? m.wUniqueNo : -1;
      }
      case "ITEM_CODE": {
        if (!(u.dwType === UNIT_ITEM) && u.pItemData) return vp;
        const code = txtCode(u.dwTxtFileNo);
        return code === null ? "Unknown" : code;
      }
      case "ITEM_PREFIX": { const d = itemData(u); if (d) { const s = affixName(affix(d.wMagicPrefix, 0)); if (s !== undefined) return s; } return vp; }
      case "ITEM_SUFFIX": { const d = itemData(u); if (d) { const s = affixName(affix(d.wMagicSuffix, 0)); if (s !== undefined) return s; } return vp; }
      case "ITEM_PREFIXNUM": { const d = itemData(u); return d ? affix(d.wMagicPrefix, 0) : vp; }
      case "ITEM_SUFFIXNUM": { const d = itemData(u); return d ? affix(d.wMagicSuffix, 0) : vp; }
      case "ITEM_PREFIXES":
      case "ITEM_SUFFIXES": {
        const d = itemData(u);
        if (!d) return vp;
        const va = id === "ITEM_PREFIXES" ? d.wMagicPrefix : d.wMagicSuffix;
        const out: any[] = [];
        for (let i = 0; i < 3; i++) { const s = affixName(affix(va, i)); if (s !== undefined) out[i] = s; }
        return out;
      }
      case "ITEM_PREFIXNUMS":
      case "ITEM_SUFFIXNUMS": {
        const d = itemData(u);
        if (!d) return vp;
        const va = id === "ITEM_PREFIXNUMS" ? d.wMagicPrefix : d.wMagicSuffix;
        const out: any[] = [];
        for (let i = 0; i < 3; i++) { const no = affix(va, i); if (no) out[i] = no; }
        return out;
      }
      case "ITEM_FNAME": {
        if (!itemData(u)) return vp;
        const buf = d2.tmp(512);
        d2.w16(buf, 0);
        d2.fn("D2CLIENT_GetItemName", p, buf, 256);
        return d2.wstr(buf, 256);
      }
      case "ITEM_QUALITY": { const d = itemData(u); return d ? d.dwQuality | 0 : vp; }
      case "ITEM_NODE": { const d = itemData(u); return d ? d.NodePage : vp; }
      case "ITEM_LOC": { const d = itemData(u); return d ? d.GameLocation : vp; }
      case "ITEM_SIZEX":
      case "ITEM_SIZEY":
      case "ITEM_TYPE": {
        if (!itemData(u)) return vp;
        const txt = d2.view("ItemTxt", d2.fn("D2COMMON_GetItemText", u.dwTxtFileNo));
        if (!txt) return vp;
        return id === "ITEM_SIZEX" ? txt.xSize : id === "ITEM_SIZEY" ? txt.ySize : txt.nType;
      }
      case "ITEM_DESC": {
        if (u.dwType !== UNIT_ITEM) return vp;
        const d = d2.view("ItemData", u.pItemData);
        const inv = d && d2.view("Inventory", d.pOwnerInventory);
        if (!inv || !inv.pOwner) return vp;
        // As D2BS does it: the item is made the one the cursor is over (Game.exe 0x7BCBE8, 0x7BCBF4), the game
        // builds its description, and the text is read where the game leaves it (0x841EC8).
        d2.w8(d2.exeBase + 0x3BCBE8, 1);
        d2.w32(d2.exeBase + 0x3BCBF4, p);
        d2.fn("D2CLIENT_LoadItemDesc", inv.pOwner, 0);
        const text: string = d2.wstr(d2.exeBase + 0x441EC8, 1023);
        return text.length > 0 ? text : vp;
      }
      case "ITEM_GFX": { const d = itemData(u); return d ? d.bInvGfxIdx : vp; }
      case "UNIT_ITEMCOUNT": { const inv = d2.view("Inventory", u.pInventory); return inv ? inv.dwItemCount | 0 : vp; }
      case "ITEM_BODYLOCATION": { const d = itemData(u); return d ? d.BodyLocation : vp; }
      case "UNIT_OWNER": return u.dwOwnerId;
      case "UNIT_OWNERTYPE": return u.dwOwnerType | 0;
      case "ITEM_LEVEL": { const d = itemData(u); return d ? d.dwItemLevel | 0 : vp; }
      case "ITEM_LEVELREQ":
        if (u.dwType !== UNIT_ITEM) return vp;
        return d2.fn("D2COMMON_GetItemLevelRequirement", p, d2.playerUnit()) | 0;
      case "UNIT_DIRECTION": {
        const path = d2.view("Path", u.pPath);
        return path && path.pRoom1 ? path.bDirection : vp;
      }
      case "OBJECT_TYPE": {
        // (D2BS masks the type with 255 inside a level and not outside one: a byte either way)
        const o = u.dwType === UNIT_OBJECT ? d2.view("ObjectData", u.pObjectData) : null;
        return o ? o.Type : vp;
      }
      case "OBJECT_LOCKED": {
        const o = u.dwType === UNIT_OBJECT ? d2.view("ObjectData", u.pObjectData) : null;
        return o ? o.ChestLocked : vp;
      }
      case "ME_WSWITCH":
        if (p === d2.playerUnit()) return d2.var32("D2CLIENT_bWeapSwitch") | 0;
        return vp;
      default: break;
    }
    return vp;
  };
  const setProperty = function (_self: any, id: string, v: any) {
    switch (id) {
      case "ME_CHICKENHP": if (isInt(v)) Vars.nChickenHP = v; break;
      case "ME_CHICKENMP": if (isInt(v)) Vars.nChickenMP = v; break;
      case "ME_QUITONHOSTILE": if (typeof v === "boolean") Vars.bQuitOnHostile = v; break;
      case "OOG_QUITONERROR": if (typeof v === "boolean") Vars.bQuitOnError = v; break;
      case "OOG_MAXGAMETIME": if (isInt(v)) d2.shared(1, v); break;
      case "ME_BLOCKKEYS": if (typeof v === "boolean") Vars.bBlockKeys = v; break;
      case "ME_BLOCKMOUSE": if (typeof v === "boolean") Vars.bBlockMouse = v; break;
      case "ME_RUNWALK": d2.setVar32("D2CLIENT_AlwaysRun", (v | 0) ? 1 : 0); break;
      case "ME_AUTOMAP": d2.setVar32("D2CLIENT_AutomapOn", v ? 1 : 0); break;
      case "ME_NOPICKUP": d2.setVar32("D2CLIENT_NoPickUp", (v | 0) ? 1 : 0); break;
    }
  };

  // me_props and unit_props: "name:ID", a "!" before the ones a script may set
  const ME_PROPS = ("account:ME_ACCOUNT charname:ME_CHARNAME diff:ME_DIFF maxdiff:ME_MAXDIFF gamename:ME_GAMENAME gamepassword:ME_GAMEPASSWORD " +
    "gameserverip:ME_GAMESERVERIP gamestarttime:ME_GAMESTARTTIME gametype:ME_GAMETYPE itemoncursor:ME_ITEMONCURSOR !automap:ME_AUTOMAP ladder:ME_LADDER " +
    "ping:ME_PING fps:ME_FPS locale:ME_LOCALE playertype:ME_PLAYERTYPE realm:ME_REALM realmshort:ME_REALMSHORT mercrevivecost:ME_MERCREVIVECOST " +
    "!runwalk:ME_RUNWALK weaponswitch:ME_WSWITCH !chickenhp:ME_CHICKENHP !chickenmp:ME_CHICKENMP !quitonhostile:ME_QUITONHOSTILE !blockKeys:ME_BLOCKKEYS " +
    "!blockMouse:ME_BLOCKMOUSE gameReady:ME_GAMEREADY profile:ME_PROFILE !nopickup:ME_NOPICKUP pid:ME_PID unsupported:ME_UNSUPPORTED charflags:ME_CHARFLAGS " +
    "screensize:OOG_SCREENSIZE windowtitle:OOG_WINDOWTITLE ingame:OOG_INGAME !quitonerror:OOG_QUITONERROR !maxgametime:OOG_MAXGAMETIME " +
    "type:UNIT_TYPE classid:UNIT_CLASSID mode:UNIT_MODE name:UNIT_NAME mapid:ME_MAPID act:UNIT_ACT gid:UNIT_ID x:UNIT_XPOS y:UNIT_YPOS targetx:UNIT_TARGETX " +
    "targety:UNIT_TARGETY area:UNIT_AREA hp:UNIT_HP hpmax:UNIT_HPMAX mp:UNIT_MP mpmax:UNIT_MPMAX stamina:UNIT_STAMINA staminamax:UNIT_STAMINAMAX " +
    "charlvl:UNIT_CHARLVL itemcount:UNIT_ITEMCOUNT owner:UNIT_OWNER ownertype:UNIT_OWNERTYPE spectype:UNIT_SPECTYPE direction:UNIT_DIRECTION " +
    "code:ITEM_CODE prefix:ITEM_PREFIX suffix:ITEM_SUFFIX prefixes:ITEM_PREFIXES suffixes:ITEM_SUFFIXES prefixnum:ITEM_PREFIXNUM suffixnum:ITEM_SUFFIXNUM " +
    "prefixnums:ITEM_PREFIXNUMS suffixnums:ITEM_SUFFIXNUMS fname:ITEM_FNAME quality:ITEM_QUALITY node:ITEM_NODE location:ITEM_LOC sizex:ITEM_SIZEX " +
    "sizey:ITEM_SIZEY itemType:ITEM_TYPE description:ITEM_DESC bodylocation:ITEM_BODYLOCATION ilvl:ITEM_LEVEL").split(" ");
  const UNIT_PROPS = ("type:UNIT_TYPE classid:UNIT_CLASSID mode:UNIT_MODE name:UNIT_NAME act:UNIT_ACT gid:UNIT_ID x:UNIT_XPOS y:UNIT_YPOS targetx:UNIT_TARGETX " +
    "targety:UNIT_TARGETY area:UNIT_AREA hp:UNIT_HP hpmax:UNIT_HPMAX mp:UNIT_MP mpmax:UNIT_MPMAX stamina:UNIT_STAMINA staminamax:UNIT_STAMINAMAX " +
    "charlvl:UNIT_CHARLVL itemcount:UNIT_ITEMCOUNT owner:UNIT_OWNER ownertype:UNIT_OWNERTYPE spectype:UNIT_SPECTYPE direction:UNIT_DIRECTION " +
    "uniqueid:UNIT_UNIQUEID code:ITEM_CODE prefix:ITEM_PREFIX suffix:ITEM_SUFFIX prefixes:ITEM_PREFIXES suffixes:ITEM_SUFFIXES prefixnum:ITEM_PREFIXNUM " +
    "suffixnum:ITEM_SUFFIXNUM prefixnums:ITEM_PREFIXNUMS suffixnums:ITEM_SUFFIXNUMS fname:ITEM_FNAME quality:ITEM_QUALITY node:ITEM_NODE location:ITEM_LOC " +
    "sizex:ITEM_SIZEX sizey:ITEM_SIZEY itemType:ITEM_TYPE description:ITEM_DESC bodylocation:ITEM_BODYLOCATION ilvl:ITEM_LEVEL lvlreq:ITEM_LEVELREQ " +
    "gfx:ITEM_GFX runwalk:ME_RUNWALK weaponswitch:ME_WSWITCH objtype:OBJECT_TYPE islocked:OBJECT_LOCKED").split(" ");
  const propDescriptors = function (list: string[]): PropertyDescriptorMap {
    const out: PropertyDescriptorMap = {};
    for (const entry of list) {
      const settable = entry.charAt(0) === "!";
      const parts = (settable ? entry.substring(1) : entry).split(":");
      const id = parts[1];
      // JSPROP_PERMANENT_VAR (read-only, enumerable, permanent) or JSPROP_STATIC_VAR (the same with a setter)
      const d: PropertyDescriptor = { get: function (this: any) { return getProperty(this, id); }, enumerable: true, configurable: false };
      if (settable) d.set = function (this: any, v: any) { setProperty(this, id, v); };
      out[parts[0]] = d;
    }
    return out;
  };

  // --- the class and its objects
  const Unit: any = function Unit() { throw new Error("Invalid Operation"); };   // EMPTY_CTOR(unit)
  let unitDescriptors: PropertyDescriptorMap = {};
  let meDescriptors: PropertyDescriptorMap = {};
  /** BuildObject(cx, &unit_class, unit_methods, props, private). */
  const build = function (rec: Priv, descriptors: PropertyDescriptorMap): any {
    const o = Object.create(Unit.prototype);
    Object.defineProperties(o, descriptors);
    privates.set(o, rec);
    return o;
  };
  const newUnit = (rec: Priv): any => build(rec, unitDescriptors);
  /** A Unit object for a unit as D2BS's natives make one for a unit they found (getParent, getMerc): its class and mode kept, no name. */
  const wrap = (p: number): any => {
    if (!p) return undefined;
    const u = d2.view("UnitAny", p);
    return newUnit({ priv: PRIVATE_UNIT, id: u.dwUnitId, classId: u.dwTxtFileNo, type: u.dwType, mode: u.dwMode, name: "", ownerId: 0, ownerType: 0 });
  };

  // --- the methods (unit_methods)
  const methods: Record<string, Function> = {
    getNext(this: any, ...argv: any[]) {
      const argc = argv.length;
      const rec = privOf(this);
      if (!rec) return false;
      const searchArgs = () => {
        if (argc > 0 && typeof argv[0] === "string") rec.name = argv[0].substring(0, 127);
        if (argc > 0 && isNum(argv[0]) && !(argc > 1 && argv[1] === null)) rec.classId = argv[0] >>> 0;
        if (argc > 1 && isNum(argv[1]) && !(argc > 2 && argv[2] === null)) rec.mode = argv[1] >>> 0;
      };
      if (rec.priv === PRIVATE_UNIT) {
        const p = find(rec);
        if (!p) return false;
        searchArgs();
        const next = getNextUnit(p, rec.name, rec.classId, rec.type, rec.mode);
        if (!next) return false;
        rec.id = d2.u32(next + oId);
        return true;
      } else if (rec.priv === PRIVATE_ITEM) {
        const p = findUnit(rec.id, rec.type);
        const owner = findUnit(rec.ownerId, rec.ownerType);
        if (!p || !owner) return false;
        searchArgs();
        const next = getInvNextUnit(p, owner, rec.name, rec.classId, rec.mode);
        if (!next) return false;
        rec.id = d2.u32(next + oId);
        return true;
      }
      return false;
    },

    cancel(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const argc = argv.length;
      let mode = -1;
      if (argc > 0 && isNum(argv[0])) mode = argv[0] | 0;
      const automapOn = d2.var32("D2CLIENT_AutomapOn");
      if (!d2.gameReady()) mode = -1;
      else if (argc === 0) {
        if (isScrollingText()) mode = 3;
        else if (d2.fn("D2CLIENT_GetCurrentInteractingNPC")) mode = 2;
        else if (d2.fn("D2CLIENT_GetCursorItem")) mode = 1;
        else mode = 0;
      }
      switch (mode) {
        case 0: d2.fn("D2CLIENT_CloseInteract"); break;
        case 1: d2.fn("D2CLIENT_ClickMap", 0, 10, 10, 0x08); break;
        case 2: d2.fn("D2CLIENT_CloseNPCInteract"); break;
        case 3: d2.fn("D2CLIENT_ClearScreen"); break;
      }
      d2.setVar32("D2CLIENT_AutomapOn", automapOn);
      return true;
    },

    repair(this: any) {
      const rec = privOf(this);
      if (!isUnit(rec)) return false;
      if (!find(rec)) return false;
      const packet = zeros(17);
      packet[0] = 0x35;
      put32(packet, 1, d2.var32("D2CLIENT_RecentInteractId"));
      packet[16] = 0x80;
      if (!sendPacket("unit.repair: D2NET_SendPacket (0x35)", packet)) return false;   // MISSING
      return true;
    },

    useMenu(this: any, ...argv: any[]) {
      if (argv.length < 1 || !isInt(argv[0])) return false;
      const rec = privOf(this);
      if (!isUnit(rec)) return false;
      if (!d2.gameReady()) return false;
      const p = find(rec);
      if (!p) return false;
      return clickNPCMenu(d2.u32(p + oTxt), argv[0]);
    },

    interact(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const argc = argv.length;
      const rec = privOf(this);
      if (!isUnit(rec)) return false;
      const p = find(rec);
      const player = d2.playerUnit();
      if (!p || p === player) return false;
      const u = d2.view("UnitAny", p);

      if (u.dwType === UNIT_ITEM && u.dwMode !== ITEM_MODE_ON_GROUND && u.dwMode !== ITEM_MODE_BEING_DROPPED) {
        const data = d2.view("ItemData", u.pItemData);
        const location = data ? data.GameLocation : -1;   // GetItemLocation
        if (location === LOCATION_INVENTORY || location === LOCATION_STASH) {
          const path = d2.view("Path", d2.view("UnitAny", player).pPath);
          const packet = zeros(13);
          packet[0] = 0x20;
          put32(packet, 1, u.dwUnitId);
          put32(packet, 5, path ? path.xPos : 0);
          put32(packet, 9, path ? path.yPos : 0);
          sendPacket("unit.interact: D2NET_SendPacket (0x20, use an item)", packet);   // MISSING
          return false;   // (as D2BS: sent, and false)
        } else if (location === LOCATION_BELT) {
          const packet = zeros(13);
          packet[0] = 0x26;
          put32(packet, 1, u.dwUnitId);
          sendPacket("unit.interact: D2NET_SendPacket (0x26, use a belt item)", packet);   // MISSING
          return false;
        }
      }

      if (u.dwType === UNIT_OBJECT && argc === 1 && isInt(argv[0])) {
        const waypointId: number = argv[0];
        // FillBaseStat("levels", id, "Waypoint"): 255 is a level without one
        if (typeof global.getBaseStat === "function" && global.getBaseStat("levels", waypointId, "Waypoint") === 255) return false;
        if (!d2.gameReady()) return false;
        // D2CLIENT_TakeWaypoint(rec.id, waypointId) enters the game's function in its middle
        // (D2CLIENT_TakeWaypoint_I), which compiled code has no door for. What the game does from
        // there is send the server its waypoint packet: 0x49, the waypoint's id, the area. Sent here
        // as it is; D2BS then closes the panel.
        const le = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
        d2.sendNetPacket([0x49].concat(le(rec.id), le(waypointId)));
        if (!uiState(UI_GAME)) d2.fn("D2CLIENT_CloseInteract");
        return true;
      }

      if (!d2.gameReady()) return false;
      if (!find(rec)) return false;
      // ClickMap(0, x, y, FALSE, pUnit): a left click on the unit (the global clickMap is 30-game.ts's)
      global.clickMap(0, 0, this);
      return true;
    },

    getStat(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const rec = privOf(this);
      if (!isUnit(rec)) return false;
      const p = find(rec);
      if (!p) return false;
      if (argv.length < 1) return false;
      const nStat = argv[0] | 0, nSubIndex = argv.length > 1 ? argv[1] | 0 : 0;   // "i/i"

      if (nStat >= STAT_HP && nStat <= STAT_MAXSTAMINA) return (d2.fn("D2COMMON_GetUnitStat", p, nStat, nSubIndex) >>> 8) | 0;
      if (nStat === STAT_EXP || nStat === STAT_LASTEXP || nStat === STAT_NEXTEXP) return d2.fn("D2COMMON_GetUnitStat", p, nStat, nSubIndex) >>> 0;
      if (nStat === STAT_ITEMLEVELREQ) return d2.fn("D2COMMON_GetItemLevelRequirement", p, d2.playerUnit()) | 0;
      if (nStat === -1) {
        const list = d2.fn("D2COMMON_GetStatList", p, 0, 0x40);
        if (!list) return false;
        const stats = copyStatList(list);
        const own = d2.view("StatList", d2.view("UnitAny", p).pStats);
        for (const s of own ? statVector(own.StatVec) : []) {
          let inListAlready = false;
          for (const k of stats) if (k.value === s.value && k.stat === s.stat && k.sub === s.sub) inListAlready = true;
          if (!inListAlready) stats.push(s);
        }
        const out: any[] = [];
        for (let i = 0; i < stats.length; i++) out[i] = [stats[i].stat, stats[i].sub, stats[i].value | 0];
        return out;
      }
      if (nStat === -2) {
        const out: any[] = [];
        const merged = mergeUnitStats(p);
        // plain entries first, so that a stat's skill objects come after its highest plain subindex
        for (let pass = 0; pass < 2; pass++) {
          for (const s of merged) if (isSkillEntry(s) === (pass === 1)) insertStat(s, out);
        }
        return out;
      }
      let result = d2.fn("D2COMMON_GetUnitStat", p, nStat, nSubIndex) | 0;
      if (result === 0) {   // not found: look in the 0x40 list
        const list = d2.fn("D2COMMON_GetStatList", p, 0, 0x40);
        if (list) {
          for (const s of copyStatList(list)) if (nStat === s.stat && nSubIndex === s.sub) result = s.value | 0;
        }
      }
      return result;
    },

    getState(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const rec = privOf(this);
      if (!isUnit(rec)) return false;
      if (argv.length < 1) throw new Error("Invalid arguments");
      const p = find(rec);
      if (!p || !isInt(argv[0])) return false;
      const nState: number = argv[0];
      if (nState > 183 || nState < 0) return false;
      return !!d2.fn("D2COMMON_GetUnitState", p, nState);
    },

    getFlags(this: any) {
      if (!waitForGameReady()) return NOT_READY;
      const rec = privOf(this);
      if (!isUnit(rec)) return undefined;
      const u = d2.view("UnitAny", find(rec));
      if (!u || u.dwType !== UNIT_ITEM || !u.pItemData) return undefined;
      return d2.view("ItemData", u.pItemData).dwFlags | 0;
    },

    getFlag(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      if (argv.length < 1 || !isInt(argv[0])) return false;
      const rec = privOf(this);
      if (!isUnit(rec)) return false;
      const u = d2.view("UnitAny", find(rec));
      if (!u || u.dwType !== UNIT_ITEM || !u.pItemData) return false;
      return !!(argv[0] & d2.view("ItemData", u.pItemData).dwFlags);
    },

    getItemCost(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const argc = argv.length;
      const npc = d2.view("UnitAny", d2.fn("D2CLIENT_GetCurrentInteractingNPC"));
      let nNpcClassId: number = npc ? npc.dwTxtFileNo : 0x9A;   // Charsi's
      let nDifficulty = d2.fn("D2CLIENT_GetDifficulty") & 0xFF;
      if (argc < 1 || !isInt(argv[0])) return undefined;
      const rec = privOf(this);
      if (!isUnit(rec)) return undefined;
      const p = find(rec);
      if (!p || d2.u32(p + oType) !== UNIT_ITEM) return undefined;
      const nMode: number = argv[0];

      if (argc > 1) {
        if (argv[1] === null || isObj(argv[1])) {   // JSVAL_IS_OBJECT (null is one)
          const npcRec = privOf(argv[1]);
          if (!isUnit(npcRec)) return undefined;
          const pNpc = find(npcRec);
          if (!pNpc) return undefined;
          nNpcClassId = d2.u32(pNpc + oTxt);
        } else if (isInt(argv[1])) nNpcClassId = argv[1];
        // an NPC that sells nothing: Charsi's prices
        if (typeof global.getBaseStat === "function" && global.getBaseStat("monstats", nNpcClassId, "inventory") === 0) nNpcClassId = 0x9A;
      }
      if (argc > 2 && isInt(argv[2])) nDifficulty = argv[2];

      const priceList = d2.var32("D2CLIENT_ItemPriceList");
      switch (nMode) {
        case 0:   // buy
        case 1:   // sell
          return d2.fn("D2COMMON_GetItemPrice", d2.playerUnit(), p, nDifficulty, priceList, nNpcClassId, nMode) | 0;
        case 2:   // repair
          return d2.fn("D2COMMON_GetItemPrice", d2.playerUnit(), p, nDifficulty, priceList, nNpcClassId, 3) | 0;
      }
      return undefined;
    },

    getItems(this: any) {
      if (!waitForGameReady()) return NOT_READY;
      const rec = privOf(this);
      const out: any[] = [];
      const p = isUnit(rec) ? find(rec) : 0;
      const u = d2.view("UnitAny", p);
      const inv = u && d2.view("Inventory", u.pInventory);
      if (!inv || !inv.pFirstItem) return out;
      const ownerId: number = u.dwUnitId, ownerType: number = u.dwType;
      // (the units' fields are read before the next call into the game, which ends what was read)
      const found: Priv[] = [];
      for (let item = inv.pFirstItem, n = 0; item && n < CHAIN; item = d2.fn("D2COMMON_GetNextItemFromInventory", item), n++) {
        found.push({ priv: PRIVATE_UNIT, id: d2.u32(item + oId), classId: d2.u32(item + oTxt), type: UNIT_ITEM, mode: d2.u32(item + oMode), name: "", ownerId, ownerType });
      }
      for (const r of found) out.push(newUnit(r));
      return out;
    },

    getSkill(this: any, ...argv: any[]) {
      const argc = argv.length;
      if (argc === 0 || argc > 3) return false;
      if (!waitForGameReady()) return NOT_READY;
      let nCharge = false, nSkillId = 0, nExt = 0;
      const rec = privOf(this);
      if (!rec) return false;
      const p = find(rec);
      if (!p) return false;
      if (argc >= 1) { if (!isInt(argv[0])) return false; nSkillId = argv[0]; }
      if (argc >= 2) { if (!isInt(argv[1])) return false; nExt = argv[1]; }
      if (argc === 3) { if (typeof argv[2] !== "boolean") return false; nCharge = argv[2]; }
      const info = d2.view("Info", d2.view("UnitAny", p).pInfo);

      if (argc === 1) {
        switch (nSkillId) {
          case 0:
          case 1: {   // the name of the skill in the right (0) or left (1) hand
            const id = handSkillId(info, nSkillId === 1);
            if (id < 0 || typeof global.getBaseStat !== "function") return false;
            const desc = global.getBaseStat("skills", id, "skilldesc");
            if (typeof desc !== "number") return false;
            const row = global.getBaseStat("skilldesc", desc, "str name");
            if (typeof row !== "number") return false;
            return d2.wstr(d2.fn("D2LANG_GetLocaleText", row & 0xFFFF), 512);
          }
          case 2:
          case 3: {   // its id
            const id = handSkillId(info, nSkillId === 3);
            return id < 0 ? false : id;
          }
          case 4: {   // every skill: [id, base level, level with bonuses]
            const skills: number[][] = [];
            let n = 0;
            for (let skill = info ? d2.view("Skill", info.pFirstSkill) : null; skill && n < CHAIN; skill = d2.view("Skill", skill.pNextSkill), n++) {
              if (!skill.pSkillInfo) continue;
              skills.push([d2.u16(skill.pSkillInfo), skill.dwSkillLevel | 0, skill.$va]);
            }
            for (const s of skills) s[2] = d2.fn("D2COMMON_GetSkillLevel", p, s[2], 1) | 0;
            return skills;
          }
        }
        return false;
      }

      let n = 0;
      for (let skill = info ? d2.view("Skill", info.pFirstSkill) : null; skill && n < CHAIN; skill = d2.view("Skill", skill.pNextSkill), n++) {
        if (skill.pSkillInfo && d2.u16(skill.pSkillInfo) === nSkillId) {
          if ((argc === 2 && skill.IsCharge === 0) || (argc === 3 && (nCharge === false || skill.IsCharge === 1))) {
            return d2.fn("D2COMMON_GetSkillLevel", p, skill.$va, nExt) | 0;
          }
        }
      }
      return false;
    },

    shop(this: any, ...argv: any[]) {
      const argc = argv.length;
      // the mode is the last argument
      if (argc < 1 || !isNum(argv[argc - 1])) return false;
      const dwMode = argv[argc - 1] >>> 0;
      if (!waitForGameReady()) return NOT_READY;
      if (d2.var32("D2CLIENT_TransactionDialog") !== 0 || d2.var32("D2CLIENT_TransactionDialogs") !== 0 || d2.var32("D2CLIENT_TransactionDialogs_2") !== 0) return false;
      const rec = privOf(this);
      if (!isUnit(rec)) return false;
      const pItem = find(rec);
      if (!pItem || d2.u32(pItem + oType) !== UNIT_ITEM) return false;
      if (!uiState(UI_NPCSHOP)) return false;
      const pNPC = d2.fn("D2CLIENT_GetCurrentInteractingNPC");
      if (!pNPC) return false;   // not interacting
      if (dwMode !== 1 && dwMode !== 2 && dwMode !== 6) return false;

      // pItem->pItemData->pOwnerInventory->pOwner->dwUnitId
      const data = d2.view("ItemData", d2.view("UnitAny", pItem).pItemData);
      const inv = data && d2.view("Inventory", data.pOwnerInventory);
      const owner = inv && d2.view("UnitAny", inv.pOwner);
      if (!owner) return false;
      if (dwMode === 1) {   // selling: the item must be the player's
        if (owner.dwUnitId !== d2.u32(d2.playerUnit() + oId)) return false;
        d2.fn("D2CLIENT_ShopAction", pNPC, pItem, 1, 0, 0, 1, 1, 0);
      } else {              // buying: the item must be the NPC's
        if (owner.dwUnitId !== d2.u32(pNPC + oId)) return false;
        d2.fn("D2CLIENT_ShopAction", pNPC, pItem, 0, 0, 0, dwMode, 1, 0);
      }
      return true;
    },

    getParent(this: any) {
      if (!waitForGameReady()) return NOT_READY;
      const rec = privOf(this);
      if (!isUnit(rec)) return undefined;
      const p = find(rec);
      if (!p) return undefined;
      const u = d2.view("UnitAny", p);
      if (u.dwType === UNIT_MONSTER) {
        const ownerId = d2.fn("D2CLIENT_GetMonsterOwner", u.dwUnitId) >>> 0;
        if (ownerId === NONE) return undefined;
        // the game's pet list gives the owner's id without its type: pets are players'
        return wrap(getUnit("", NONE, UNIT_PLAYER, NONE, ownerId));
      } else if (u.dwType === UNIT_OBJECT) {
        const o = d2.view("ObjectData", u.pObjectData);
        return o ? o.szOwner : undefined;
      } else if (u.dwType === UNIT_ITEM) {
        const data = d2.view("ItemData", u.pItemData);
        const inv = data && d2.view("Inventory", data.pOwnerInventory);
        return inv && inv.pOwner ? wrap(inv.pOwner) : undefined;
      } else if (u.dwType === UNIT_MISSILE) {
        return wrap(findMissileOwner(p));
      }
      return undefined;
    },

    // Only players have mercenaries.
    getMerc(this: any) {
      if (!waitForGameReady()) return NOT_READY;
      const rec = privOf(this);
      if (!isUnit(rec)) return null;
      const p = find(rec);
      const merc = p && d2.u32(p + oType) === UNIT_PLAYER ? getMercUnit(p) : 0;
      if (!merc) return null;
      return newUnit({ priv: PRIVATE_UNIT, id: d2.u32(merc + oId), classId: d2.u32(merc + oTxt), type: UNIT_MONSTER, mode: 0, name: "", ownerId: 0, ownerType: 0 });
    },

    getMercHP(this: any) {
      if (!waitForGameReady()) return NOT_READY;
      // called as a global, `this` is no Unit and the player's mercenary is read
      const rec = privOf(this);
      const p = rec ? find(rec) : d2.playerUnit();
      const merc = p && d2.u32(p + oType) === UNIT_PLAYER ? getMercUnit(p) : 0;
      if (!merc) return undefined;
      // the mercenary's own mode: dead is 0
      return d2.u32(merc + oMode) === NPC_MODE_DEAD ? 0 : d2.fn("D2CLIENT_GetUnitHPPercent", d2.u32(merc + oId)) | 0;
    },

    // unit.setSkill(skillId or name, hand [, item])
    setSkill(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const argc = argv.length;
      let nSkillId = 0xFFFF, bLeft = false, itemId = NONE;
      if (argc < 1) return false;
      if (typeof argv[0] === "string") nSkillId = skillByName(argv[0]);
      else if (isInt(argv[0])) nSkillId = argv[0] & 0xFFFF;
      else return false;
      if (argc > 1 && isInt(argv[1])) bLeft = !!argv[1];
      else return false;
      if (argc === 3 && isObj(argv[2])) {
        const item = privOf(argv[2]);
        if (item && item.type === UNIT_ITEM) itemId = item.id;
      }

      // SetSkill
      if (d2.clientState() !== "ingame") return false;
      if (!playerSkillLevel(nSkillId)) return false;
      const packet = zeros(9);
      packet[0] = 0x3C;
      packet[1] = nSkillId & 0xff; packet[2] = (nSkillId >>> 8) & 0xff;
      packet[4] = bLeft ? 0x80 : 0;
      put32(packet, 5, itemId);
      if (!sendPacket("unit.setSkill: D2CLIENT_SendGamePacket (0x3C)", packet)) return false;   // MISSING
      // the hand shows the skill once the server has answered: about a second is waited for it
      for (let timeout = 0; d2.clientState() === "ingame"; ) {
        const player = d2.view("UnitAny", d2.playerUnit());
        const info = player && d2.view("Info", player.pInfo);
        if (handSkillId(info, bLeft) === nSkillId) return true;
        if (timeout > 10) return false;
        timeout++;
        global.delay(100);
      }
      return false;
    },

    overhead(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const rec = privOf(this);
      if (!isUnit(rec)) return false;
      // a unit that is gone gives false before the message is read, so its toString() never runs
      if (!find(rec)) return false;
      if (argv.length < 1) throw new Error("Invalid arguments");
      let text: string | null = null;
      if (argv[0] !== null && argv[0] !== undefined) text = String(argv[0]);
      const p = find(rec);   // toString() can run script
      if (!p) return false;
      if (text) {
        const msg = d2.fn("D2COMMON_GenerateOverheadMsg", 0, d2.tmpCstr(text), d2.var32("D2CLIENT_OverheadTrigger"));
        if (msg) d2.w32(p + d2.off("UnitAny", "pOMsg"), msg);
      }
      return true;
    },

    revive(this: any) {
      if (!waitForGameReady()) return NOT_READY;
      sendPacket("unit.revive: D2NET_SendPacket (0x41)", [0x41]);   // MISSING
      return undefined;
    },

    getItem(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const argc = argv.length;
      const rec = privOf(this);
      if (!isUnit(rec)) return undefined;
      const p = find(rec);
      if (!p || !d2.view("UnitAny", p).pInventory) return undefined;
      let nClassId = NONE, nMode = NONE, nUnitId = NONE, szName = "";
      if (argc > 0 && typeof argv[0] === "string") szName = argv[0].substring(0, 127);
      if (argc > 0 && isNum(argv[0])) nClassId = argv[0] >>> 0;
      if (argc > 1 && isNum(argv[1])) nMode = argv[1] >>> 0;
      if (argc > 2 && isNum(argv[2])) nUnitId = argv[2] >>> 0;
      const item = getInvUnit(p, szName, nClassId, nMode, nUnitId);
      if (!item) return undefined;
      return newUnit({ priv: PRIVATE_ITEM, id: d2.u32(item + oId), classId: nClassId, type: d2.u32(item + oType), mode: nMode, name: szName, ownerId: rec.id, ownerType: rec.type });
    },

    move(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const rec = privOf(this);
      if (!isUnit(rec)) return undefined;
      const p = find(rec);
      const player = d2.playerUnit();
      if (!player || !p) return undefined;
      let x: number, y: number;
      if (p === player) {
        if (argv.length < 2) return undefined;
        x = argv[0] | 0; y = argv[1] | 0;
      } else {
        x = d2.unitX(p); y = d2.unitY(p);
      }
      // ClickMap(0, x, y, FALSE, NULL); Sleep(50); ClickMap(2, x, y, FALSE, NULL)  (the global clickMap is 30-game.ts's)
      global.clickMap(0, 0, x & 0xFFFF, y & 0xFFFF);
      global.delay(50);
      global.clickMap(2, 0, x & 0xFFFF, y & 0xFFFF);
      return undefined;
    },

    getEnchant(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      if (argv.length < 1 || !isInt(argv[0])) return false;
      const rec = privOf(this);
      if (!isUnit(rec)) return false;
      const u = d2.view("UnitAny", find(rec));
      if (!u || u.dwType !== UNIT_MONSTER) return false;
      const m = d2.view("MonsterData", u.pMonsterData);
      if (!m) return 0;
      const enchants: number = m.anEnchants;
      for (let i = 0; i < 9; i++) if (d2.u8(enchants + i) === argv[0]) return true;
      return 0;
    },

    getQuest(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      if (argv.length < 2 || !isInt(argv[0]) || !isInt(argv[1])) return undefined;
      return d2.fn("D2COMMON_GetQuestFlag", d2.fn("D2CLIENT_GetQuestInfo"), argv[0], argv[1]) | 0;
    },

    getMinionCount(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      if (argv.length < 1 || !isInt(argv[0])) return undefined;
      const rec = privOf(this);
      if (!isUnit(rec)) return undefined;
      const p = find(rec);
      if (!p) return undefined;
      const type = d2.u32(p + oType);
      if (type !== UNIT_MONSTER && type !== UNIT_PLAYER) return undefined;
      // D2CLIENT_GetMinionCount: the unit in ecx, the kind in edx, call D2CLIENT_GetMinionCount_I
      return d2.callAt(d2.va("D2CLIENT_GetMinionCount_I"), { ecx: p, edx: argv[0] }, []) | 0;
    },

    getRepairCost(this: any, ...argv: any[]) {
      if (!waitForGameReady()) return NOT_READY;
      const npc = d2.view("UnitAny", d2.fn("D2CLIENT_GetCurrentInteractingNPC"));
      let nNpcClassId: number = npc ? npc.dwTxtFileNo : 0x9A;
      if (argv.length > 0 && isInt(argv[0])) nNpcClassId = argv[0];
      return d2.fn("D2COMMON_GetRepairCost", 0, d2.playerUnit(), nNpcClassId, d2.fn("D2CLIENT_GetDifficulty") & 0xFF, d2.var32("D2CLIENT_ItemPriceList"), 0) | 0;
    },
  };

  // What acts on the game in several steps is done with the game waiting (10-game.ts, atomic).
  for (const name of ["cancel", "repair", "useMenu", "interact", "shop", "setSkill", "move", "revive"]) {
    if (methods[name]) methods[name] = d2.atomic(methods[name]);
  }

  // unit_methods' own order; a function a script may replace, and that for..in does not list
  const METHODS = ["getNext", "cancel", "repair", "useMenu", "interact", "getItem", "getItems", "getMerc", "getMercHP", "getSkill", "getParent", "overhead", "revive",
    "getFlags", "getFlag", "getStat", "getState", "getEnchant", "shop", "setSkill", "move", "getQuest", "getMinionCount", "getRepairCost", "getItemCost"];
  const methodDescriptors: PropertyDescriptorMap = {};
  for (const name of METHODS) methodDescriptors[name] = { value: methods[name], writable: true, configurable: true, enumerable: false };
  unitDescriptors = Object.assign({}, methodDescriptors, propDescriptors(UNIT_PROPS));
  meDescriptors = Object.assign({}, methodDescriptors, propDescriptors(ME_PROPS));

  // The class (InitClass with unit_methods and unit_props): its prototype has them too, and reads as no unit.
  Object.defineProperties(Unit.prototype, unitDescriptors);
  Object.defineProperty(global, "Unit", { value: Unit, writable: true, configurable: true, enumerable: false });

  // `me`: the player, by the id the player has now (ScriptEngine.cpp's context callback, Script::UpdatePlayerGid)
  const mePrivate: Priv = { priv: PRIVATE_UNIT, id: 0, classId: NONE, type: UNIT_PLAYER, mode: NONE, name: "", ownerId: 0, ownerType: 0, me: true };
  if (d2.playerUnit()) Vars.dwGameTime = global.getTickCount();   // a script started in a game: started as it was joined
  Object.defineProperty(global, "me", { value: build(mePrivate, meDescriptors), writable: false, configurable: false, enumerable: true });

  // --- the globals
  /** getUnit(type [, name or classId [, mode [, unitId]]]); type 100: the item on the cursor; 101: the unit under it. */
  global.getUnit = function (...argv: any[]) {
    const argc = argv.length;
    if (argc < 1) return undefined;
    let nType = -1, nClassId = NONE, nMode = NONE, nUnitId = NONE, szName = "";
    if (isInt(argv[0])) nType = argv[0];
    if (argc > 1 && typeof argv[1] === "string") szName = argv[1];
    if (argc > 1 && isNum(argv[1])) nClassId = argv[1] >>> 0;
    if (argc > 2 && isNum(argv[2])) nMode = argv[2] >>> 0;
    if (argc > 3 && isNum(argv[3])) nUnitId = argv[3] >>> 0;

    let p = 0;
    if (nType === 100) p = d2.fn("D2CLIENT_GetCursorItem");
    else if (nType === 101) {
      p = d2.fn("D2CLIENT_GetSelectedUnit");
      if (!p) p = d2.var32("D2CLIENT_SelectedInvItem");
    } else p = getUnit(szName, nClassId, nType >>> 0, nMode, nUnitId);
    if (!p) return undefined;
    // (a name too long for D2BS's buffer is cut, and then matches nothing)
    return newUnit({ priv: PRIVATE_UNIT, id: d2.u32(p + oId), classId: nClassId, type: d2.u32(p + oType), mode: nMode, name: szName.substring(0, 127), ownerId: 0, ownerType: 0 });
  };

  /** copyUnit(unit): another object for the same unit, with the same search kept (my_copyUnit). */
  global.copyUnit = function (...argv: any[]) {
    if (argv.length >= 1 && isObj(argv[0])) {
      const rec = privOf(argv[0]);
      if (!rec) return undefined;
      if (rec.priv === PRIVATE_UNIT || rec.priv === PRIVATE_ITEM) {
        if (rec.me) find(rec);   // (`me` copied: the player as it is now, and no longer following it)
        return newUnit({ priv: rec.priv, id: rec.id, classId: rec.classId, type: rec.type, mode: rec.mode, name: rec.name, ownerId: rec.ownerId, ownerType: rec.ownerType });
      }
    }
    return undefined;
  };

  /** getMercHP(): unit_getMercHP with no unit, which reads the player's mercenary. */
  global.getMercHP = function (this: any) { return methods.getMercHP.call(privOf(this) ? this : undefined); };

  // --- for the interface's other files
  /** The script's Unit object for a UnitAny*; undefined for 0. */
  d2.wrapUnit = function (p: number): any { return wrap(p >>> 0); };
  /** The live UnitAny* of a script's Unit object; 0 for one that is gone, or for anything else. */
  d2.unitPtr = function (unit: any): number {
    const rec = privOf(unit);
    return isUnit(rec) ? find(rec) : 0;
  };
  /** D2CLIENT_FindUnit(id, type): the UnitAny* or 0. */
  d2.findUnit = findUnit;
})(this);
