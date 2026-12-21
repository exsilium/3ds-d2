/**
 * The lab's own thread beside kolbot's (issue #189): once a second of the game's clock it says where
 * the character is and what is around it, for the session's record. Written against D2BS's
 * interface like any script; it changes nothing in the game.
 */
function main() {
  var last = { area: -1, dead: false };
  var kills = 0, seen = {}, stood = 0, kinds = {};
  // The game's events as scripts get them, counted (items seen dropped or moved, the game's notices,
  // the player's life told): that they come at all is part of the record.
  var heard = { items: 0, notices: 0, life: 0, dropped: {} };
  addEventListener("itemaction", function (gid, mode, code, global) {
    heard.items++;
    if (mode === 0 && code) heard.dropped[code] = (heard.dropped[code] || 0) + 1;   // new on the ground
  });
  addEventListener("gameevent", function () { heard.notices++; });
  addEventListener("melife", function () { heard.life++; });
  // For a character of the lab's own (the lab says so in lab-telemetry.json, in the run's folder):
  // its sheet every minute and a half (what it is, wears and carries, its quests), and outside
  // town the game's own map of where it is, shown for a moment for the lab to take a picture of.
  var want = { sheet: false, maps: false };
  try { want = JSON.parse(FileTools.readText("lab-telemetry.json")); } catch (e) { /* none asked for */ }
  var sheetAt = -1e9, mapAt = -1e9;
  var plain = function (text) { return String(text || "").replace(/\u00ffc./g, ""); };
  var itemOf = function (item) {
    // (its full name is given the last line first, the base's name: turned round, in a line)
    var full = plain(item.fname).split("\n").reverse().join(" ").replace(/\s+/g, " ").trim();
    // Its picture in the inventory: the unique's or the set's own if it has one, a ring's or a charm's
    // variant, else its kind's (the game's tables; data\global\items\<name>.dc6).
    var inv = "";
    var col = function (table, row, name) { try { var v = getBaseStat(table, row, name); return typeof v === "string" ? v.replace(/[^A-Za-z0-9_]/g, "") : ""; } catch (e) { return ""; } };
    try {
      if (item.quality === 7) inv = col("uniqueitems", item.uniqueid, "invfile") || col("items", item.classid, "uniqueinvfile");
      else if (item.quality === 5) inv = col("setitems", item.uniqueid, "invfile") || col("items", item.classid, "setinvfile");
      if (!inv) {
        var variants = 0;
        try { variants = getBaseStat("itemtypes", item.itemType, "varinvgfx") | 0; } catch (e) { variants = 0; }
        if (variants > 0) inv = col("itemtypes", item.itemType, "invgfx" + ((item.gfx | 0) + 1));
      }
      if (!inv) inv = col("items", item.classid, "invfile");
    } catch (e) { inv = ""; }
    // What the game says of it when the mouse is over it, its lines the last first, colours as codes.
    var desc = "";
    if (want.descriptions !== false) { try { desc = String(item.description || ""); } catch (e) { desc = ""; } }
    return { name: full || plain(item.name), inv: inv.toLowerCase(), desc: desc, classid: item.classid, code: item.code, quality: item.quality, ilvl: item.ilvl, mode: item.mode,
      location: item.location, body: item.bodylocation, x: item.x, y: item.y, w: item.sizex, h: item.sizey,
      ethereal: !!item.getFlag(0x400000), runeword: !!item.getFlag(0x4000000), sockets: item.getStat(194) };
  };
  var sheet = function () {
    var s = { kind: "sheet", name: me.name, classid: me.classid, level: me.charlvl, exp: me.getStat(13), gold: me.getStat(14), stashGold: me.getStat(15),
      strength: me.getStat(0), energy: me.getStat(1), dexterity: me.getStat(2), vitality: me.getStat(3), statPoints: me.getStat(4), skillPoints: me.getStat(5),
      hpmax: me.hpmax, mpmax: me.mpmax, fire: me.getStat(39), lightning: me.getStat(41), cold: me.getStat(43), poison: me.getStat(45),
      act: me.act, diff: me.diff, area: me.area, items: [], merc: null, quests: [] };
    var items = me.getItems();
    if (items) for (var i = 0; i < items.length; i++) { try { s.items.push(itemOf(items[i])); } catch (e) { /* gone meanwhile */ } }
    try {
      var merc = me.getMerc();
      if (merc) {
        s.merc = { classid: merc.classid, name: plain(merc.name), level: merc.charlvl, hp: merc.hp, hpmax: merc.hpmax, items: [] };
        var worn = merc.getItems();
        if (worn) for (var k = 0; k < worn.length; k++) { try { s.merc.items.push(itemOf(worn[k])); } catch (e) { /* gone */ } }
      }
    } catch (e) { /* no mercenary to look at */ }
    // each quest's sixteen flags as a number (bit 0: done)
    for (var q = 0; q <= 41; q++) {
      var bits = 0;
      for (var b = 0; b < 16; b++) if (me.getQuest(q, b)) bits |= 1 << b;
      s.quests.push(bits);
    }
    return s;
  };
  while (true) {
    delay(1000);
    if (!me.gameReady) continue;
    if (want.sheet && getTickCount() - sheetAt >= 90000) {
      sheetAt = getTickCount();
      try { print("@lab " + JSON.stringify(sheet())); } catch (e) { print("LabTelemetry: no sheet (" + e + ")"); }
    }
    if (want.maps && !me.inTown && getTickCount() - mapAt >= 60000 && me.mode !== 0 && me.mode !== 17) {
      mapAt = getTickCount();
      try {
        var had = me.automap;
        me.automap = true;
        delay(300);
        print("@lab " + JSON.stringify({ kind: "mapshot", area: me.area }));
        delay(500);
        me.automap = had;
      } catch (e) { /* no map this time */ }
    }
    // A kill is a monster that was seen near and able to fight, and is now seen dead, or is gone
    // from the game's list while the bot still stands near where it last was (the list drops the
    // dead). One that is no longer there because the bot walked on is not a kill: counted so, the
    // count rose with nobody killed.
    var near = 0, champions = 0, there = {}, listed = {};
    var newKinds = [];
    var unit = getUnit(1);
    if (unit) {
      do {
        // (what is cheapest to know first: over a far line every further look at a unit is a round trip)
        var gid = unit.gid, isDead = unit.mode === 0 || unit.mode === 12 || unit.hp <= 0;
        // A kind of monster seen for the first time in this game: said once, with its name (for what
        // the game read when it came, issue #190).
        if (!kinds[unit.classid]) {
          kinds[unit.classid] = true;
          // (... and the token its sprites' folder has, from the game's own table of monsters)
          var token = "";
          try {
            var code = getBaseStat("monstats", unit.classid, "Code");
            if (typeof code === "number") token = String.fromCharCode(code & 255, (code >> 8) & 255, (code >> 16) & 255, (code >>> 24) & 255).replace(/[^A-Za-z0-9]/g, "");
            else if (typeof code === "string") token = code.replace(/[^A-Za-z0-9]/g, "");
          } catch (e) { /* the lab works it out from what was read */ }
          newKinds.push([unit.classid, String(unit.name || ""), token.toUpperCase()]);
        }
        listed[gid] = true;
        if (isDead) {
          if (seen[gid]) kills++;
          continue;   // (not kept: counted once)
        }
        // a monster that can be fought, within two screens
        if (!seen[gid] && getDistance(me, unit) >= 40) continue;   // far off and never near: not looked at further
        if (getDistance(me, unit) < 40 && unit.getStat(172) !== 2 && !unit.getParent()) {
          near++;
          if (unit.spectype & 0x0e) champions++;
          there[gid] = { x: unit.x, y: unit.y };
        } else if (seen[gid]) {
          there[gid] = seen[gid];   // walked away from, alive still: it may yet be killed
        }
      } while (unit.getNext());
    }
    for (var id in seen) {
      if (!listed[id] && getDistance(me.x, me.y, seen[id].x, seen[id].y) < 30) kills++;
    }
    seen = there;
    var dead = me.mode === 0 || me.mode === 17;
    var line = { kind: "bot", area: me.area, x: me.x, y: me.y, hp: me.hp, hpmax: me.hpmax, mp: me.mp, mpmax: me.mpmax, near: near, champions: champions, kills: kills, dead: dead };
    if (me.area !== last.area) line.entered = me.area;
    line.heard = [heard.items, heard.notices, heard.life];
    if (newKinds.length) line.kinds = newKinds;
    if (dead && !last.dead) line.died = true;
    // Standing in one place outside town for six seconds and more, alive: what the character's
    // hands, the game's panels and the game's own notion of what is selected say then (for finding
    // why a walk does nothing).
    if (!me.inTown && !dead && me.x === last.x && me.y === last.y) stood++; else stood = 0;
    last.x = me.x;
    last.y = me.y;
    if (stood === 6 || stood === 20) {
      var ui = [];
      for (var f = 0; f < 0x26; f++) if (getUIFlag(f)) ui.push(f);
      var sel = __d2.va("D2CLIENT_PlayerUnit");
      line.stuck = { secs: stood, mode: me.mode, left: me.getSkill(2), right: me.getSkill(3), ui: ui, runwalk: me.runwalk,
        sel: [__d2.u32(sel + 0x08), __d2.u32(sel + 0x1c), __d2.u32(sel + 0x24), __d2.u32(sel + 0x28)],
        coll: getCollision(me.area, me.x, me.y), stamina: me.stamina, states: [1, 2, 9, 11, 21, 55, 60, 62].filter(function (st) { return me.getState(st); }) };
    }
    last.area = me.area;
    last.dead = dead;
    print("@lab " + JSON.stringify(line));
  }
}
