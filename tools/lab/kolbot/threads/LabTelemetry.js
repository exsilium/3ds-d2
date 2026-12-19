/**
 * The lab's own thread beside kolbot's (issue #189): once a second of the game's clock it says where
 * the character is and what is around it, for the session's record. Written against D2BS's
 * interface like any script; it changes nothing in the game.
 */
function main() {
  var last = { area: -1, dead: false };
  var kills = 0, seen = {}, stood = 0;
  // The game's events as scripts get them, counted (items seen dropped or moved, the game's notices,
  // the player's life told): that they come at all is part of the record.
  var heard = { items: 0, notices: 0, life: 0, dropped: {} };
  addEventListener("itemaction", function (gid, mode, code, global) {
    heard.items++;
    if (mode === 0 && code) heard.dropped[code] = (heard.dropped[code] || 0) + 1;   // new on the ground
  });
  addEventListener("gameevent", function () { heard.notices++; });
  addEventListener("melife", function () { heard.life++; });
  while (true) {
    delay(1000);
    if (!me.gameReady) continue;
    // A kill is a monster that was seen near and able to fight and is now seen dead. (One that is
    // only no longer near, the bot having walked on, was counted too: the count rose with nobody
    // killed.)
    var near = 0, champions = 0, there = {};
    var unit = getUnit(1);
    if (unit) {
      do {
        var gid = unit.gid, isDead = unit.hp <= 0 || unit.mode === 0 || unit.mode === 12;
        if (isDead) {
          if (seen[gid]) kills++;
          continue;   // (not kept: counted once)
        }
        // a monster that can be fought, within two screens
        if (getDistance(me, unit) < 40 && unit.getStat(172) !== 2 && !unit.getParent()) {
          near++;
          if (unit.spectype & 0x0e) champions++;
          there[gid] = true;
        } else if (seen[gid]) {
          there[gid] = true;   // walked away from, alive still: it may yet be killed
        }
      } while (unit.getNext());
    }
    seen = there;
    var dead = me.mode === 0 || me.mode === 17;
    var line = { kind: "bot", area: me.area, x: me.x, y: me.y, hp: me.hp, hpmax: me.hpmax, mp: me.mp, mpmax: me.mpmax, near: near, champions: champions, kills: kills, dead: dead };
    if (me.area !== last.area) line.entered = me.area;
    line.heard = [heard.items, heard.notices, heard.life];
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
