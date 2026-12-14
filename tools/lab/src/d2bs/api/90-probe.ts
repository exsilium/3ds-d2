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
  for (const n of names) {
    if (typeof global[n] === "undefined") global[n] = function () { d2.missing(n + "()"); return undefined; };
  }
})(this);
