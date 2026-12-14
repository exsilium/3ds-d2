/**
 * The lab's own thread beside kolbot's (issue #189): once a second of the game's clock it says where
 * the character is and what is around it, for the session's record. Written against D2BS's
 * interface like any script; it changes nothing in the game.
 */
function main() {
  var last = { area: -1, dead: false };
  var kills = 0, seen = {};
  while (true) {
    delay(1000);
    if (!me.gameReady) continue;
    var near = 0, champions = 0, alive = {};
    var unit = getUnit(1);
    if (unit) {
      do {
        // a monster that can be fought, within two screens
        if (unit.hp > 0 && unit.mode !== 0 && unit.mode !== 12 && getDistance(me, unit) < 40 && unit.getStat(172) !== 2 && !unit.getParent()) {
          near++;
          if (unit.spectype & 0x0e) champions++;
          alive[unit.gid] = true;
        }
      } while (unit.getNext());
    }
    for (var id in seen) if (!alive[id]) kills++;   // was near and fightable, is no more
    seen = alive;
    var dead = me.mode === 0 || me.mode === 17;
    var line = { kind: "bot", area: me.area, x: me.x, y: me.y, hp: me.hp, hpmax: me.hpmax, mp: me.mp, mpmax: me.mpmax, near: near, champions: champions, kills: kills, dead: dead };
    if (me.area !== last.area) line.entered = me.area;
    if (dead && !last.dead) line.died = true;
    last.area = me.area;
    last.dead = dead;
    print("@lab " + JSON.stringify(line));
  }
}
