// (A place for what is not yet built: names kolbot may ask for, each saying so once when used.)
declare const __d2: any;

(function (global: any) {
  const d2 = __d2;
  const said: Record<string, boolean> = {};
  d2.missing = function (name: string) {
    if (!said[name]) {
      said[name] = true;
      d2.log("[" + d2.file + "] not built yet: " + name + " < " + String(new Error().stack).split("\n").slice(2, 5).join(" < "));
    }
  };
  const names = ["getUnit", "getPath", "getCollision", "getMercHP", "getCursorType", "getSkillByName", "getSkillById", "getLocaleString", "getUIFlag",
    "getTradeInfo", "getWaypoint", "getRoom", "getParty", "getPresetUnit", "getPresetUnits", "getArea", "getBaseStat", "getControl", "getControls",
    "getPlayerFlag", "getInteractedNPC", "getIsTalkingNPC", "getDialogLines", "login", "createCharacter", "selectCharacter", "getCharacterList",
    "focusCharacter", "createGame", "joinGame", "addProfile", "getLocation", "submitItem", "copyUnit", "clickMap", "acceptTrade", "tradeOk", "clickItem",
    "getDistance", "gold", "checkCollision", "quit", "quitGame", "say", "clickParty", "weaponSwitch", "transmute", "useStatPoint", "useSkillPoint",
    "moveNPC", "getPacket", "sendPacket", "sendClick", "sendKey", "revealLevel"];
  // What acts on the game in several steps, or loads rooms to look at them and lets them go again,
  // is done with the game waiting (10-game.ts, atomic).
  for (const n of ["clickMap", "clickItem", "submitItem", "say", "transmute", "weaponSwitch", "useStatPoint", "useSkillPoint", "clickParty", "moveNPC", "gold",
    "getPath", "getCollision", "getPresetUnit", "getPresetUnits", "getArea", "getRoom", "revealLevel"]) {
    if (typeof global[n] === "function") global[n] = d2.atomic(global[n]);
  }
  // The lab's own look at the game's unit tables (threads/LabGround.js): for a type, how many units
  // each of the two sets of tables holds and in what modes.
  global.labUnitTables = function (type: number) {
    const out: Record<string, unknown> = {};
    for (const name of ["D2CLIENT_ServerSideUnitHashTables", "D2CLIENT_ClientSideUnitHashTables"]) {
      const base = d2.va(name) + (type >>> 0) * 128 * 4;
      let units = 0;
      const modes: Record<number, number> = {};
      for (let j = 0; j < 128; j++) {
        let p = d2.u32(base + j * 4);
        for (let n = 0; p && n < 4096; n++) {
          const u = d2.view("UnitAny", p);
          if (!u) break;
          units++;
          modes[u.dwMode] = (modes[u.dwMode] || 0) + 1;
          p = u.pListNext;
        }
      }
      out[name.replace("D2CLIENT_", "").replace("UnitHashTables", "")] = { units, modes };
    }
    return JSON.stringify(out);
  };
  for (const n of names) {
    if (typeof global[n] === "undefined") global[n] = function () { d2.missing(n + "()"); return undefined; };
  }
})(this);
