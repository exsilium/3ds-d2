/**
 * A look at what lies on the ground (the lab's own, started with LAB_ALSO=threads/LabGround.js):
 * every five seconds, the items the game lists, how many of them lie on the ground or are
 * falling, and the nearest few of those.
 */
function main () {
  while (true) {
    delay(5000);
    if (!me.gameReady) continue;
    var all = 0, ground = 0, modes = {}, near = [];
    var item = getUnit(4);
    if (item) {
      do {
        all++;
        modes[item.mode] = (modes[item.mode] || 0) + 1;
        if (item.mode === 3 || item.mode === 5) {
          ground++;
          if (near.length < 5) near.push(item.classid + ":" + item.name + "@" + Math.round(getDistance(me, item)) + " gid " + item.gid);
        }
      } while (item.getNext());
    }
    var mine = me.getItems();
    print("LABTABLES items " + labUnitTables(4) + " monsters " + labUnitTables(1) + " mine " + (mine ? mine.length : mine));
    print("LABGROUND area " + me.area + " items " + all + " modes " + JSON.stringify(modes) + " on the ground " + ground + " " + near.join(", ") + " gold " + me.getStat(14));
  }
}
