// The controls' options that turn buttons into other keys (issue #208): skills on the buttons and
// run by the pad's tilt, against what the game would be sent. No game: rt::input_* are here.
// Run through `scripts/docker.sh test controls`.
#include "game/aim_settings.h"
#include "game/controls.h"
#include "game/help_rows.h"
#include "game/journey.h"
#include "runtime/rt_host.h"

#include <cstdio>
#include <cmath>
#include <cstring>
#include <string>
#include <vector>

using namespace game;

static int g_fail = 0;
#define CHECK(c)                                                     \
    do {                                                             \
        if (!(c)) {                                                  \
            std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); \
            g_fail++;                                                \
        }                                                            \
    } while (0)

static bool g_keys[256];
static int g_downs[256];
static bool g_left, g_right;
static int g_right_downs;

namespace rt {
void input_button(bool right, bool down)
{
    if (right && down && !g_right)
        g_right_downs++;
    (right ? g_right : g_left) = down;
}
void input_key(uint8_t vk, bool down)
{
    if (down && !g_keys[vk])
        g_downs[vk]++;
    g_keys[vk] = down;
}
void input_char(uint32_t) {}
void input_mouse_move(int, int) {}
void logf(const char *, ...) {}
}  // namespace rt

constexpr uint8_t F1 = 0x70, kAlt = 0x12, kCtrl = 0x11, kShift = 0x10;
constexpr uint64_t kSkillList = 1ull << 3, kInventory = 1ull << 1;

struct Rig {
    Controls c;
    uint64_t t = 1000;
    Pad pad;
    Rig(bool skills, bool run = false)
    {
        std::memset(g_keys, 0, sizeof g_keys);
        std::memset(g_downs, 0, sizeof g_downs);
        g_left = g_right = false;
        g_right_downs = 0;
        AimSettings s;
        s.enabled = false;   // the auto-target off: the buttons alone
        s.skill_buttons = skills;
        s.run_tilt = run;
        c.set_frame(800, 600);
        c.set_auto_target(s, nullptr);
        world();
    }
    void world() { c.set_context(true, false, 0, false); }
    void panel(uint64_t ui) { c.set_context(true, true, ui, false); }
    // The pad as it is, for `ms`, a poll every 10 ms.
    void run(uint64_t ms)
    {
        for (uint64_t end = t + ms; t < end; t += 10)
            c.update(pad, t);
    }
    void hold(uint32_t buttons, uint64_t ms) { pad.held = buttons; run(ms); }
};

static void off_is_as_before()
{
    Rig r(false);
    r.hold(kB, 30);
    CHECK(g_right && !g_downs[F1]);   // B: the right button, at once, and no skill's key
    r.hold(0, 30);
    CHECK(!g_right);
    r.hold(kR | kA, 30);
    CHECK(g_keys['C']);               // R + A: the character sheet
    r.hold(0, 30);
    r.hold(kZR | kA, 30);
    CHECK(g_keys[F1]);                // ZR + A: the first skill key, held as it was
    r.hold(0, 30);
    r.hold(kZL, 30);
    CHECK(g_keys['W']);               // ZL: the weapon swap, at once
    r.hold(0, 30);
    r.hold(kX, 30);
    CHECK(g_keys['I']);
    r.hold(0, 30);
    r.hold(kY, 30);
    CHECK(g_keys[kAlt]);
    r.hold(0, 30);
    r.hold(kZR, 30);
    CHECK(!g_keys[kAlt]);             // ZR alone: nothing
}

static void a_skill_in_one_press()
{
    Rig r(true);
    r.pad.held = kB;
    r.run(10);
    CHECK(g_keys[F1] && !g_right);            // the skill's key first, the button not yet
    r.run(60);
    CHECK(!g_keys[F1] && !g_right);           // the key let go; the game has the skill
    r.run(60);
    CHECK(g_right && g_downs[F1] == 1);       // then the right button, for as long as B is held
    r.run(500);
    CHECK(g_right && g_right_downs == 1);
    r.hold(0, 30);
    CHECK(!g_right);
    // Each button its key.
    const struct { uint32_t button; int slot; } each[] = {{kY, 1}, {kX, 2}, {kR, 3}};
    for (const auto &e : each) {
        r.hold(e.button, 200);
        CHECK(g_downs[F1 + e.slot] == 1 && g_right);
        CHECK(!g_keys['I'] && !g_keys[kAlt] && !g_keys['C']);   // not what the button was
        r.hold(0, 30);
        CHECK(!g_right);
    }
    CHECK(g_right_downs == 4);
    // A tap shorter than the wait: the key, and its click all the same.
    r.hold(kB, 40);
    r.hold(0, 300);
    CHECK(g_downs[F1] == 2 && g_right_downs == 5 && !g_right && !g_keys[F1]);
}

static void the_second_set_and_the_swap()
{
    Rig r(true);
    r.hold(kZL, 100);
    CHECK(!g_keys['W'] && !g_downs['W']);     // held: not the swap yet
    r.hold(kZL | kB, 200);
    CHECK(g_downs[F1 + 4] == 1 && !g_downs[F1] && g_right);   // ZL + B: the fifth key
    r.hold(kZL, 30);
    r.hold(kZL | kR, 200);
    CHECK(g_downs[F1 + 7] == 1);              // ZL + R: the eighth
    r.hold(0, 200);
    CHECK(!g_downs['W']);                     // used for skills: no swap when let go
    r.hold(kZL, 120);
    r.hold(0, 30);
    CHECK(g_downs['W'] == 1 && g_keys['W']);  // a short press alone: the swap
    r.hold(0, 100);
    CHECK(!g_keys['W']);
    r.hold(kZL, 600);
    r.hold(0, 100);
    CHECK(g_downs['W'] == 1);                 // held long and let go: nothing
}

static void the_games_list_of_skills()
{
    Rig r(true);
    r.panel(kSkillList);
    r.hold(kY, 300);
    CHECK(g_downs[F1 + 1] == 1 && !g_right && g_right_downs == 0);   // the key alone: the skill under the cursor gets it
    r.hold(0, 30);
    r.hold(kZL | kX, 300);
    CHECK(g_downs[F1 + 6] == 1 && g_right_downs == 0);
    r.hold(0, 30);
}

static void a_panel_keeps_the_buttons()
{
    Rig r(true);
    r.panel(kInventory);
    r.hold(kB, 200);
    CHECK(g_right && !g_downs[F1]);           // the inventory: B is the right button (use, equip)
    r.hold(0, 30);
    r.hold(kX, 30);
    CHECK(g_keys['I'] && !g_downs[F1 + 2]);   // X closes it, as it opened it
    r.hold(0, 30);
    // A skill's button held while a panel opens under it: no click on the panel.
    r.world();
    r.hold(kB, 200);
    CHECK(g_right);
    r.panel(kInventory);
    r.run(30);
    CHECK(!g_right);
    r.hold(0, 30);
}

static void zr_is_the_layer()
{
    Rig r(true);
    r.hold(kZR, 30);
    CHECK(g_keys[kAlt]);                      // held in the game world: the items shown
    // ZR held is the items' mode: the D-pad's left and right go round them, its up or down picks.
    r.hold(kZR | kRight, 30);
    CHECK(r.c.take_item_request() == Controls::ItemRequest::kNext && !g_keys['2']);   // no belt key
    r.hold(kZR, 30);
    r.hold(kZR | kLeft, 30);
    CHECK(r.c.take_item_request() == Controls::ItemRequest::kPrev);
    r.hold(kZR, 30);
    r.hold(kZR | kDown, 30);
    CHECK(r.c.take_item_request() == Controls::ItemRequest::kPick && !g_keys['3']);
    r.hold(kZR, 30);
    r.hold(kZR | kUp, 30);
    CHECK(r.c.take_item_request() == Controls::ItemRequest::kPick && !g_left);
    r.hold(kZR, 30);
    CHECK(r.c.item_alt_held());
    r.hold(kZR | kA, 30);
    CHECK(g_keys['C'] && !g_downs[F1] && r.c.take_item_request() == Controls::ItemRequest::kNone);   // ZR + A: the character sheet (R + A before)
    r.hold(kZR, 30);
    r.hold(kZR | kB, 30);
    CHECK(g_keys['T'] && !g_downs[F1] && !g_right);   // ZR + B: the skill tree, not a skill
    r.hold(kZR, 30);
    r.hold(kZR | kX, 30);
    CHECK(g_keys['I']);                       // ZR + X: the inventory (X alone before)
    r.hold(kZR, 30);
    r.hold(kZR | kY, 30);
    CHECK(g_keys['Q']);                       // ZR + Y: the quests
    r.hold(0, 30);
    CHECK(!g_keys[kAlt] && !g_keys['Q'] && !r.c.item_alt_held());
    // With a panel open ZR + A is the character sheet still, and the D-pad is not the items'.
    r.panel(kInventory);
    r.hold(kZR | kA, 30);
    CHECK(g_keys['C'] && r.c.take_item_request() == Controls::ItemRequest::kNone);
    r.hold(0, 30);
    r.world();
    r.hold(kL, 30);
    CHECK(g_keys[kShift]);                    // L: stand still, as always
    r.hold(kL | kB, 200);
    CHECK(g_keys[kShift] && g_right && g_downs[F1] == 1);   // ...with a skill: cast where he stands
    r.hold(0, 30);
    r.hold(kR | kA, 100);
    CHECK(!g_keys['C'] && g_downs[F1 + 3] == 1);   // R is a skill's button, not a layer
    r.hold(0, 30);
}

static void run_by_the_tilt()
{
    Rig r(false, true);
    r.pad.circle_x = 80;     // half way: a walk
    r.run(200);
    CHECK(g_left && !g_keys[kCtrl]);
    r.pad.circle_x = 150;    // all the way: the Run key with it
    r.run(100);
    CHECK(g_left && g_keys[kCtrl]);
    r.pad.circle_x = 122;    // a little back (within the slack): still a run
    r.run(100);
    CHECK(g_keys[kCtrl]);
    r.pad.circle_x = 80;
    r.run(100);
    CHECK(!g_keys[kCtrl] && g_left);
    r.pad.circle_x = 150;
    r.run(100);
    r.pad.circle_x = 0;      // let go: neither
    r.run(100);
    CHECK(!g_keys[kCtrl] && !g_left);
    // Off: never the Run key.
    Rig off(false, false);
    off.pad.circle_x = 156;
    off.run(300);
    CHECK(g_left && !g_keys[kCtrl]);
}

// A world of one monster below the hero on the screen (the way the rules look while he has not walked), for what A will take.
struct OneMonster : AimWorld {
    bool there = true;
    bool view(AimView &v) override
    {
        v = AimView();
        v.hero_x = 400;
        v.hero_y = 300;
        v.width = 800;
        v.height = 600;
        v.hero_mode = 1;
        return true;
    }
    AimUnit monster() const
    {
        AimUnit u;
        u.type = 1;
        u.id = 7;
        u.cls = 5;
        u.mode = 1;
        u.flags_a = 0x0000000F;   // a live monster the game's hit test may pick (as the aim lane's)
        u.flags_b = 0x80;
        u.feet_x = 400;
        u.feet_y = 370;
        u.distance = 6;
        return u;
    }
    void units(std::vector<AimUnit> &out) override
    {
        if (there)
            out.push_back(monster());
    }
    bool unit(uint32_t id, AimUnit &out) override
    {
        if (!there || id != 7)
            return false;
        out = monster();
        return true;
    }
};

static void what_a_will_take()
{
    OneMonster w;
    Rig r(false);
    AimSettings s;
    s.enabled = true;
    s.preview = true;
    r.c.set_auto_target(s, &w);
    const int x0 = r.c.cursor_x(), y0 = r.c.cursor_y();
    r.run(300);   // standing, nothing held: the cursor goes to the monster, and no button
    CHECK(r.c.cursor_x() == 400 && r.c.cursor_y() == 370 - s.height_px && !g_left && !g_right);
    (void)x0, (void)y0;
    // The pad pushed its way (down the screen): the cursor stays on it as he walks to it, and no button
    // of the auto-target's (issue #208; the walk had the cursor at first).
    r.pad.circle_y = -150;
    r.run(200);
    CHECK(r.c.cursor_x() == 400 && r.c.cursor_y() == 370 - s.height_px && !g_right);
    // Pushed away from it (up the screen): out of the cone, the walk has the cursor.
    r.pad.circle_y = 150;
    r.run(600);
    CHECK(r.c.cursor_x() != 400 || r.c.cursor_y() != 370 - s.height_px);
    r.pad.circle_y = -150;   // (and its way again, so that he faces it when the pad is let go)
    r.run(300);
    r.pad.circle_y = 0;
    r.run(800);   // let go (the stop click over): back onto it
    CHECK(r.c.cursor_x() == 400 && r.c.cursor_y() == 370 - s.height_px);
    // Off: the cursor is left where it is.
    AimSettings off = s;
    off.preview = false;
    Rig q(false);
    q.c.set_auto_target(off, &w);
    const int qx = q.c.cursor_x(), qy = q.c.cursor_y();
    q.run(400);
    CHECK(q.c.cursor_x() == qx && q.c.cursor_y() == qy);
    // Nothing to take: the cursor stays.
    OneMonster none;
    none.there = false;
    Rig n(false);
    n.c.set_auto_target(s, &none);
    const int nx = n.c.cursor_x(), ny = n.c.cursor_y();
    n.run(400);
    CHECK(n.c.cursor_x() == nx && n.c.cursor_y() == ny && !g_left);
}

// The game's own walk: asked for places the pad's way, then for the hero's feet, with no cursor
// moved and no button.
static void the_games_own_walk()
{
    struct Asked { int x, y; bool run; };
    static std::vector<Asked> asked;
    asked.clear();
    Rig r(false);
    AimSettings s;
    s.enabled = false;
    s.walk_native = true;
    s.run_tilt = true;
    r.c.set_auto_target(s, nullptr);
    r.c.set_walk_to([](int x, int y, bool run) { asked.push_back({x, y, run}); return true; });
    const int cx = r.c.cursor_x(), cy = r.c.cursor_y();
    r.pad.circle_x = 80;   // to the right, half way
    r.run(400);
    CHECK(asked.size() >= 2 && asked.size() <= 4);                  // at once, then every 150 ms
    CHECK(asked[0].x > 400 + 100 && asked[0].y > 250 && asked[0].y < 320 && !asked[0].run);   // a place to his right
    CHECK(!g_left && !g_right && r.c.cursor_x() == cx && r.c.cursor_y() == cy && !g_keys[kCtrl]);   // no click, no cursor, no key
    r.pad.circle_x = 0;
    r.pad.circle_y = 156;  // up the screen, all the way: a run
    const size_t before = asked.size();
    r.run(200);
    CHECK(asked.size() > before && asked.back().y < 200 && asked.back().run && !g_keys[kCtrl]);
    r.pad.circle_y = 0;    // let go: one more, for a place just ahead of where he stands (he walked up the screen)
    const size_t n = asked.size();
    r.run(400);
    CHECK(asked.size() == n + 1 && asked.back().x == 400 && !asked.back().run);
    CHECK(asked.back().y < asked[0].y && asked.back().y >= asked[0].y - 30);   // ahead of his feet, and near them
    CHECK(!g_left);
    // A pressed with the pad still out, the auto-target taking a monster: no stop is asked for beside its click.
    {
        OneMonster w;
        AimSettings t = s;
        t.enabled = true;
        Rig a(false);
        a.c.set_auto_target(t, &w);
        asked.clear();
        a.c.set_walk_to([](int x, int y, bool run) { asked.push_back({x, y, run}); return true; });
        a.pad.circle_y = -150;   // down the screen, the monster's way
        a.run(200);
        const size_t walking = asked.size();
        CHECK(walking >= 1);
        a.pad.held = kA;         // the pad still out
        a.run(300);
        CHECK(asked.size() == walking);   // nothing more asked: neither a walk nor a stop
    }
    // Panels open on both sides: nothing is asked. (With one side's alone the pad held out walks on
    // the free half, as the menus' navigation has it.)
    r.panel(kInventory | (1ull << 2));
    r.pad.circle_x = 150;
    const size_t m = asked.size();
    r.run(300);
    CHECK(asked.size() == m);
    // Off: the walk is the click's.
    asked.clear();
    AimSettings off = s;
    off.walk_native = false;
    Rig q(false);
    q.c.set_auto_target(off, nullptr);
    q.c.set_walk_to([](int x, int y, bool run) { asked.push_back({x, y, run}); return true; });
    q.pad.circle_x = 100;
    q.run(300);
    CHECK(asked.empty() && g_left);
}

// A walk to a place of the map's list: the pad held its way for the player, or the game asked for
// its spot, until he is there or takes the pad himself.
static double g_place_dx, g_place_dy;
static bool g_place_there;
static bool find_place(uint32_t type, uint32_t cls, WalkPlace &out)
{
    if (!g_place_there || type != 2 || cls != 119)
        return false;
    out.type = type;
    out.cls = cls;
    out.dx = g_place_dx;
    out.dy = g_place_dy;
    out.distance = std::sqrt(out.dx * out.dx + out.dy * out.dy);
    return true;
}

static void a_walk_to_a_place()
{
    WalkPlace waypoint;
    waypoint.type = 2;
    waypoint.cls = 119;
    waypoint.name = "Waypoint";
    g_place_there = true;
    g_place_dx = 30;   // east in the world: down and to the right on the screen
    g_place_dy = 0;
    Journey j(find_place);
    Pad pad;
    j.start(waypoint, 1000);
    j.step(pad, true, false, 1010);
    CHECK(j.on() && pad.circle_x > 100 && pad.circle_y < -40);   // the pad held its way (y up)
    g_place_dx = 0;
    g_place_dy = 30;   // south in the world: down and to the left
    pad = Pad();
    j.step(pad, true, false, 1020);
    CHECK(pad.circle_x < -100 && pad.circle_y < -40);
    g_place_dy = 5;    // there
    pad = Pad();
    j.step(pad, true, false, 1030);
    CHECK(!j.on() && pad.circle_x == 0 && std::string(j.ended()) == "arrived");
    // The player's own pad takes it back; so does a button, a panel, and the place being gone.
    g_place_dy = 30;
    const struct { int cx; uint32_t held; bool panel; bool there; const char *why; } ends[] = {
        {90, 0, false, true, "the player's own pad"}, {0, kA, false, true, "the player's own pad"},
        {0, 0, true, true, "a panel opened"}, {0, 0, false, false, "the place is not in this level"}};
    for (const auto &e : ends) {
        j.start(waypoint, 2000);
        Pad p;
        p.circle_x = e.cx;
        p.held = e.held;
        g_place_there = e.there;
        j.step(p, true, e.panel, 2010);
        CHECK(!j.on() && std::string(j.ended()) == e.why && p.circle_x == e.cx);   // his pad is left as it is
        g_place_there = true;
    }
    // Where the game can be asked: its own walk, for the place's spot, and the pad left alone.
    struct Asked { int x, y; bool run; };
    static std::vector<Asked> asked;
    asked.clear();
    const Controls::WalkTo walk = [](int x, int y, bool run) { asked.push_back({x, y, run}); return true; };
    g_place_dx = 10;   // near: on the screen, 160 across and 80 down from the hero
    g_place_dy = 0;
    j.start(waypoint, 3000);
    Pad q;
    j.step(q, true, false, 3010, &walk, 800, 600);
    CHECK(j.on() && q.circle_x == 0 && q.circle_y == 0 && asked.size() == 1);
    CHECK(asked[0].x == 400 + 160 && asked[0].y == 282 + 8 + 80 && asked[0].run);
    j.step(q, true, false, 3100, &walk, 800, 600);
    CHECK(asked.size() == 1);   // not asked again so soon
    g_place_dx = 200;           // far: a spot its way, no further than the reach
    j.step(q, true, false, 3400, &walk, 800, 600);
    CHECK(asked.size() == 2 && asked[1].x > 400 + 150 && asked[1].x < 400 + 240 && asked[1].y > 290 && asked[1].y < 420);
}

// The HELP page says the mapping in force, whatever the options are, and fits its page.
static void help_says_what_is_on()
{
    auto has = [](const std::vector<HelpRow> &rows, const char *keys) {
        for (const HelpRow &r : rows)
            if (r.keys == keys)
                return true;
        return false;
    };
    for (int bits = 0; bits < 128; bits++) {
        AimSettings s;
        s.enabled = bits & 1;
        s.menu_nav = bits & 2;
        s.skill_buttons = bits & 4;
        s.run_tilt = bits & 8;
        s.walk_native = bits & 16;
        s.map_places = bits & 32;
        s.preview = bits & 64;
        const std::vector<HelpRow> rows = help_rows(s);
        CHECK(!rows.empty() && (int)rows.size() <= kHelpMostRows);
        for (const HelpRow &r : rows)
            CHECK((int)r.keys.size() <= kHelpKeysWidth && (int)r.action.size() <= kHelpActionWidth && !r.action.empty());
        CHECK(rows.back().keys == "INFO>options");
        CHECK(has(rows, "Touch"));   // nothing is left out for want of room, with whatever is on
        // The keyboard's and the screenshot's buttons are the ones that work now.
        CHECK(has(rows, s.skill_buttons ? "ZR+Select" : "R+Select") && !has(rows, s.skill_buttons ? "R+Select" : "ZR+Select"));
        CHECK(has(rows, s.skill_buttons ? "L+ZR+Select" : "L+R+Select"));
        CHECK(has(rows, "B Y X R") == s.skill_buttons && has(rows, "A / B") == !s.skill_buttons);
        CHECK(has(rows, "ZR+A/B/Y/X") == !s.skill_buttons);   // the skill keys' old way, only where it works
    }
}

// A store's tabs and the stash's pages: ZL the one before, ZR the next, with the menus' navigation on.
static void the_shoulders_step_tabs()
{
    static std::vector<int> steps;
    steps.clear();
    constexpr uint64_t kShop = 1ull << 0x0C, kStash = 1ull << 0x19;
    AimSettings s;
    s.enabled = false;
    s.menu_nav = true;
    Rig r(false);
    r.c.set_auto_target(s, nullptr);
    r.c.set_panel_step([](int dir) { steps.push_back(dir); return true; });
    r.panel(kShop | kInventory);
    r.hold(kZL, 100);
    CHECK(steps.size() == 1 && steps[0] == -1 && !g_downs['W']);   // at the press, and no weapon swap
    r.hold(0, 30);
    r.hold(kZR, 100);
    CHECK(steps.size() == 1);                                      // ZR: not yet
    r.hold(0, 30);
    CHECK(steps.size() == 2 && steps[1] == 1);                     // let go alone: the next
    r.hold(kZR, 50);
    r.hold(kZR | kA, 50);                                          // used as the layer: no step
    r.hold(0, 30);
    CHECK(steps.size() == 2);
    r.hold(kL, 50);
    CHECK(g_keys[kShift] && steps.size() == 2);                    // L is Shift there, as it has to be
    r.hold(0, 30);
    r.panel(kStash | kInventory);
    r.hold(kZL, 50);
    r.hold(0, 30);
    CHECK(steps.size() == 3 && steps[2] == -1);
    // Another panel, or the game world: ZL is the weapon swap.
    r.panel(kInventory);
    r.hold(kZL, 50);
    CHECK(steps.size() == 3 && g_keys['W']);
    r.hold(0, 30);
    // With skills on the buttons too: the step, and no swap when ZL is let go.
    AimSettings both = s;
    both.skill_buttons = true;
    Rig q(false);
    q.c.set_auto_target(both, nullptr);
    q.c.set_panel_step([](int dir) { steps.push_back(dir); return true; });
    q.panel(kShop | kInventory);
    q.hold(kZL, 100);
    q.hold(0, 200);
    CHECK(steps.size() == 4 && !g_downs['W']);
    // The menus' navigation off: nothing of it.
    AimSettings off = s;
    off.menu_nav = false;
    Rig o(false);
    o.c.set_auto_target(off, nullptr);
    o.c.set_panel_step([](int dir) { steps.push_back(dir); return true; });
    o.panel(kShop | kInventory);
    o.hold(kZL, 50);
    o.hold(0, 30);
    o.hold(kZR, 50);
    o.hold(0, 30);
    CHECK(steps.size() == 4 && g_downs['W'] == 1);
}

// "Pad controls": the one switch the others hang on. The menus' flicks are a switch of their own.
static void the_one_switch()
{
    AimSettings s;
    s.pad = false;
    s.enabled = s.preview = s.menu_nav = s.skill_buttons = s.run_tilt = s.walk_native = s.map_places = true;
    AimSettings off = pad_effective(s);
    CHECK(!off.enabled && !off.preview && !off.skill_buttons && !off.run_tilt && !off.walk_native && !off.map_places);
    CHECK(off.menu_nav);                   // the menus' flicks: on by themselves
    CHECK(s.enabled && s.skill_buttons);   // their own rows are kept as they are
    s.menu_nav = false;
    s.pad = true;
    AimSettings on = pad_effective(s);
    CHECK(on.enabled && on.preview && !on.menu_nav && on.skill_buttons && on.run_tilt && on.walk_native && on.map_places);
    s.skill_buttons = false;   // one of them off under the switch: that one alone
    on = pad_effective(s);
    CHECK(on.enabled && !on.skill_buttons);
    // The row: on with nothing under it on turns the whole of it on; otherwise the rows are left.
    AimSettings none;
    none.pad = false;
    none.enabled = false;
    none.menu_nav = false;
    CHECK(aim_setting_step(none, kAimPadRow, 1) && none.pad && none.enabled && none.skill_buttons && none.map_places);
    CHECK(!none.menu_nav);     // (not the menus' flicks: theirs is another switch)
    CHECK(aim_setting_step(none, kAimPadRow, 1) && !none.pad && none.enabled);   // off again: the rows stay
    none.skill_buttons = false;
    CHECK(aim_setting_step(none, kAimPadRow, 1) && none.pad && !none.skill_buttons);
    CHECK(std::string(aim_setting_label(kAimPadRow)) == "Pad controls" && aim_setting_row_at(0, 1) == kAimPadRow);
    CHECK(std::string(aim_setting_label(aim_setting_row_at(0, 0))) == "Menu flicks");   // first, by itself
    CHECK(aim_setting_needs_pad(0) && aim_setting_needs_pad(16) && !aim_setting_needs_pad(kAimPadRow) && !aim_setting_needs_pad(11) &&
          !aim_setting_needs_pad(15));
    // The HELP page with the switch off is the classic one, whatever is under it, with the menus' rows if those are on.
    s.skill_buttons = true;
    s.pad = false;
    s.menu_nav = true;
    bool classic = false, tabs = false;
    for (const HelpRow &r : help_rows(pad_effective(s))) {
        classic |= r.keys == "R+Select";
        tabs |= r.keys == "ZL / ZR";
    }
    CHECK(classic && tabs);
}

// Gold on the ground below the hero, and nothing else: A takes it, unless gold is the gold pickup's.
struct GoldOnly : AimWorld {
    bool view(AimView &v) override
    {
        v = AimView();
        v.hero_x = 400;
        v.hero_y = 300;
        v.width = 800;
        v.height = 600;
        v.hero_mode = 1;
        return true;
    }
    static AimUnit gold()
    {
        AimUnit u;
        u.type = 4;
        u.id = 9;
        u.mode = aim_bits::kItemOnTheGround;
        u.flags_a = 0x0000000F;
        u.flags_b = 0x80;
        u.code = aim_bits::kGoldCode;
        u.feet_x = 400;
        u.feet_y = 360;
        u.distance = 5;
        return u;
    }
    void units(std::vector<AimUnit> &) override {}
    bool unit(uint32_t, AimUnit &) override { return false; }
    void ground_units(std::vector<AimUnit> &out) override { out.push_back(gold()); }
    bool ground_unit(uint32_t type, uint32_t id, AimUnit &out) override
    {
        if (type != 4 || id != 9)
            return false;
        out = gold();
        return true;
    }
};

static void gold_is_the_gold_pickups()
{
    for (int leave = 0; leave < 2; leave++) {
        GoldOnly w;
        AimSettings s;
        s.enabled = true;
        s.leave_gold = leave != 0;
        AutoTarget aim;
        aim.set_settings(s);
        AimPoll p;
        p.now_ms = 1000;
        p.allowed = true;
        p.a_held = p.a_pressed = true;
        const AimResult r = aim.update(p, w);
        CHECK(r.aiming == (leave == 0));   // taken by A; left alone while the gold pickup is on
        // ZR + right, the gold command: the same.
        AutoTarget loot;
        loot.set_settings(s);
        AimPoll q;
        q.now_ms = 1000;
        q.allowed = true;
        q.loot = AimLootCommand::kGold;
        q.loot_pressed = true;
        CHECK(loot.update(q, w).aiming == (leave == 0));
    }
}

// A world of one monster whose hover the game shows a few polls after the cursor is on it, as the
// game does: the auto-target presses the button only then.
struct SlowHover : OneMonster {
    int cursor_x = -1, cursor_y = -1, polls_on = 0;
    bool view(AimView &v) override
    {
        OneMonster::view(v);
        v.hover_on = polls_on >= 4;
        v.hover_type = 1;
        v.hover_id = 7;
        return true;
    }
};

// A tap is a click too: A let go before the game has shown the target still clicks it.
static void a_tap_is_a_click()
{
    static int left_downs;
    left_downs = 0;
    SlowHover w;
    AimSettings s;
    s.enabled = true;
    Rig r(false);
    r.c.set_auto_target(s, &w);
    bool was = false;
    auto run = [&](uint32_t held, uint64_t ms) {
        r.pad.held = held;
        for (uint64_t end = r.t + ms; r.t < end; r.t += 10) {
            r.c.update(r.pad, r.t);
            // (the game's hover: once the cursor has rested on the monster)
            w.polls_on = r.c.cursor_x() == 400 && r.c.cursor_y() == 370 - s.height_px ? w.polls_on + 1 : 0;
            if (g_left && !was)
                left_downs++;
            was = g_left;
        }
    };
    run(kA, 30);     // a tap: down for three polls, before the game shows the monster
    CHECK(!g_left && left_downs == 0);
    run(0, 400);     // let go: the click comes all the same, and is let go again
    CHECK(left_downs == 1 && !g_left);
    run(0, 600);
    CHECK(left_downs == 1);
    // Held: one click, down for as long as A is.
    left_downs = 0;
    w.polls_on = 0;
    run(kA, 500);
    CHECK(left_downs == 1 && g_left);
    run(0, 100);
    CHECK(!g_left);
    // A skill's button tapped (skills on the buttons, no auto-target): the key, then a click.
    Rig k(true);
    k.hold(kB, 30);
    k.hold(0, 300);
    CHECK(g_downs[F1] == 1 && g_right_downs == 1 && !g_right);
}

// Two monsters below the hero (the way he faces), each where the test puts it.
struct TwoMonsters : AimWorld {
    struct M {
        bool there = true;
        int x = 400, y = 370;
        float distance = 6;
    } m[2];
    bool view(AimView &v) override
    {
        v = AimView();
        v.hero_x = 400;
        v.hero_y = 300;
        v.width = 800;
        v.height = 600;
        v.hero_mode = 1;
        return true;
    }
    AimUnit monster(int i) const
    {
        AimUnit u;
        u.type = 1;
        u.id = 7 + (uint32_t)i;
        u.cls = 5;
        u.mode = 1;
        u.flags_a = 0x0000000F;
        u.flags_b = 0x80;
        u.feet_x = m[i].x;
        u.feet_y = m[i].y;
        u.distance = m[i].distance;
        return u;
    }
    void units(std::vector<AimUnit> &out) override
    {
        for (int i = 0; i < 2; i++)
            if (m[i].there)
                out.push_back(monster(i));
    }
    bool unit(uint32_t id, AimUnit &out) override
    {
        for (int i = 0; i < 2; i++)
            if (m[i].there && id == 7u + (uint32_t)i) {
                out = monster(i);
                return true;
            }
        return false;
    }
};

// What A will take is followed every poll, and kept: a rival has to be clearly nearer, for a while.
static void the_preview_keeps_its_target()
{
    TwoMonsters w;
    w.m[0] = {true, 380, 370, 6};
    w.m[1] = {true, 430, 380, 7};
    AimSettings s;
    s.enabled = true;
    s.preview = true;
    Rig r(false);
    r.c.set_auto_target(s, &w);
    r.run(300);
    CHECK(r.c.cursor_x() == 380 && r.c.cursor_y() == 370 - s.height_px);   // the nearer one
    // It moves: the cursor with it, at the next poll (not at the next asking, 200 ms apart).
    for (int i = 1; i <= 12; i++) {
        w.m[0].x = 380 + i * 2;
        r.run(10);
        CHECK(r.c.cursor_x() == 380 + i * 2 && r.c.cursor_y() == 370 - s.height_px);
    }
    // The other a little nearer now, as two monsters stepping about are: kept.
    w.m[1].distance = 5.5f;
    r.run(1500);
    CHECK(r.c.cursor_x() == w.m[0].x);
    // Clearly nearer: not at once...
    w.m[1].distance = 3;
    r.run(300);
    CHECK(r.c.cursor_x() == w.m[0].x);
    // ...and back before the wait is over, nothing changes.
    w.m[1].distance = 5.5f;
    r.run(600);
    CHECK(r.c.cursor_x() == w.m[0].x);
    // Clearly nearer and staying so: taken.
    w.m[1].distance = 3;
    r.run(900);
    CHECK(r.c.cursor_x() == 430 && r.c.cursor_y() == 380 - s.height_px);
    // The one it rests on dies: the other at once.
    w.m[0].distance = 6;
    w.m[1].there = false;
    r.run(20);
    CHECK(r.c.cursor_x() == w.m[0].x && r.c.cursor_y() == 370 - s.height_px);
    CHECK(!g_left && !g_right);
}

// The game's own walk with the auto-target on: the cursor goes ahead of the hero, the way the pad points.
static void the_cursor_leads_the_walk()
{
    static int asks;
    asks = 0;
    OneMonster w;
    w.there = false;   // nothing to aim at
    AimSettings s;
    s.enabled = true;
    s.preview = true;
    s.walk_native = true;
    Rig r(false);
    r.c.set_auto_target(s, &w);
    r.c.set_walk_to([](int, int, bool) { asks++; return true; });
    r.pad.circle_x = 150;   // to the right
    r.run(100);
    CHECK(asks >= 1 && r.c.cursor_x() == 400 + 110 && r.c.cursor_y() == 300 - 30 && !g_left);
    r.pad.circle_x = 0;
    r.pad.circle_y = 150;   // up the screen
    r.run(100);
    CHECK(r.c.cursor_x() == 400 && r.c.cursor_y() == 300 - 30 - 110);
    r.pad.circle_y = 0;     // let go, nothing to aim at: it stays ahead of him
    r.run(600);
    CHECK(r.c.cursor_x() == 400 && r.c.cursor_y() == 300 - 30 - 110 && !g_left);
    // The C-stick has the cursor while it is moved.
    r.pad.circle_x = 150;
    r.pad.cstick_x = 100;
    r.run(100);
    CHECK(r.c.cursor_x() != 400 + 110 || r.c.cursor_y() != 300 - 30);
    // The auto-target off: the cursor is left alone, as it was.
    AimSettings off = s;
    off.enabled = false;
    Rig q(false);
    q.c.set_auto_target(off, &w);
    q.c.set_walk_to([](int, int, bool) { return true; });
    const int qx = q.c.cursor_x(), qy = q.c.cursor_y();
    q.pad.circle_x = 150;
    q.run(100);
    CHECK(q.c.cursor_x() == qx && q.c.cursor_y() == qy);
}

// The pad at rest: the nearest enemy all round, behind the hero too; pushed: the cone's. And the
// enemy fought dying under the held button: the next one, wherever it stands.
static void all_round_at_rest()
{
    // (Held, the cursor tries a few heights on its target until the game shows it there: near its feet.)
    auto on = [](const Rig &g, int x, int y) { return g.c.cursor_x() == x && g.c.cursor_y() <= y && g.c.cursor_y() > y - 100; };
    TwoMonsters w;
    w.m[0] = {true, 400, 200, 8};   // up the screen: behind him (he faces down it at first)
    w.m[1] = {false, 520, 300, 9};  // to his right
    AimSettings s;
    s.enabled = true;
    s.preview = false;
    Rig r(false);
    r.c.set_auto_target(s, &w);
    r.run(50);
    r.hold(kA, 300);   // no way given: the one behind is taken
    CHECK(on(r, 400, 200));
    r.hold(0, 100);
    // The pad pushed down the screen, away from it: nothing in the cone, the cursor not put on it.
    Rig q(false);
    q.c.set_auto_target(s, &w);
    q.pad.circle_y = -150;
    q.run(300);
    q.hold(kA, 300);
    CHECK(!on(q, 400, 200));
    // Pushed towards the first and A held on it; it dies: the other, out of the cone, is the next.
    Rig k(false);
    k.c.set_auto_target(s, &w);
    w.m[1].there = true;
    k.pad.circle_y = 150;   // up the screen
    k.run(300);
    k.hold(kA, 300);
    CHECK(on(k, 400, 200));
    w.m[0].there = false;
    k.run(400);
    CHECK(on(k, 520, 300));
}

// A skill's button casts with the auto-target on whether or not the game shows a target under the
// cursor (Blessed Hammer needs none), as it does with nothing to aim at.
static void a_skill_button_casts_at_once()
{
    for (int there = 0; there < 2; there++) {
        OneMonster w;   // (the game never shows it under the cursor here)
        w.there = there != 0;
        AimSettings s;
        s.enabled = true;
        s.skill_buttons = true;
        Rig r(true);
        r.c.set_auto_target(s, &w);
        r.run(50);
        r.hold(kR, 400);
        CHECK(g_right && g_downs[F1 + 3] == 1);
        r.run(1500);   // held on: still down
        CHECK(g_right);
        r.hold(0, 100);
        CHECK(!g_right);
    }
}

// A panel of one row of six cells, for the menus' flicks.
struct RowOfCells : MenuWorld {
    void windows(uint64_t, int, int, std::vector<NavWindow> &out) override
    {
        NavWindow w;
        w.name = "row";
        w.area = {400, 100, 400 + 6 * 30, 130};
        for (int i = 0; i < 6; i++)
            w.cells.push_back({400 + i * 30, 100, 430 + i * 30, 130});
        out.clear();
        out.push_back(w);
    }
};

// A flick held out is made again (Menu repeat), and with a panel open the pad held out walks only
// where Panel walk says so.
static void a_held_flick_repeats()
{
    constexpr uint64_t kBoth = kInventory | (1ull << 2);   // panels on both sides: no free half
    auto cell = [](const Rig &r) { return (r.c.cursor_x() - 400) / 30; };
    auto flick_right = [](Rig &r, uint64_t hold_ms) {   // out of the centre fast, then held
        r.pad.circle_x = 150;
        r.run(hold_ms);
    };
    RowOfCells menus;
    AimSettings s;
    s.enabled = false;
    s.menu_nav = true;
    s.panel_walk_ms = 0;
    s.menu_repeat_ms = 100;
    Rig r(false);
    r.c.set_auto_target(s, nullptr);
    r.c.set_menu_nav(&menus);
    r.panel(kBoth);
    r.c.warp_cursor(415, 115);   // the first cell
    r.run(50);
    flick_right(r, 100);
    CHECK(cell(r) == 1 && !g_left);          // the flick: one cell
    r.run(200);
    CHECK(cell(r) == 1);                     // held: nothing more before the first wait is over
    r.run(200);
    CHECK(cell(r) >= 2);                     // then again
    const int then = cell(r);
    r.run(110);
    CHECK(cell(r) == then + 1 && !g_left);   // and again, a tenth of a second apart; the hero does not walk
    r.pad.circle_x = 0;
    const int at = cell(r);
    r.run(400);
    CHECK(cell(r) == at);                    // let go: it stops
    // Menu repeat off (0): a held flick is one step, as before.
    AimSettings once = s;
    once.menu_repeat_ms = 0;
    Rig o(false);
    o.c.set_auto_target(once, nullptr);
    o.c.set_menu_nav(&menus);
    o.panel(kBoth);
    o.c.warp_cursor(415, 115);
    o.run(50);
    flick_right(o, 900);
    CHECK(cell(o) == 1 && !g_left);
    // The D-pad in a screen before the game: a press is a step, and held it is made again the same way.
    Rig d(false);
    d.c.set_auto_target(s, nullptr);
    d.c.set_menu_nav(&menus);
    d.c.set_context(false, false, 0, false);
    d.c.warp_cursor(415, 115);
    d.run(50);
    d.hold(kRight, 100);
    CHECK(cell(d) == 1);
    d.run(200);
    CHECK(cell(d) == 1);
    d.run(200);
    const int dpad_then = cell(d);
    CHECK(dpad_then >= 2);
    d.run(110);
    CHECK(cell(d) == dpad_then + 1);
    d.hold(0, 400);
    CHECK(cell(d) == dpad_then + 1);
    Rig e(false);   // Menu repeat off: one step a press
    e.c.set_auto_target(once, nullptr);
    e.c.set_menu_nav(&menus);
    e.c.set_context(false, false, 0, false);
    e.c.warp_cursor(415, 115);
    e.run(50);
    e.hold(kRight, 900);
    CHECK(cell(e) == 1);
    // The rows: their words, and the two ends.
    AimSettings v;
    v.menu_repeat_ms = 0;
    v.panel_walk_ms = 0;
    CHECK(std::string(aim_setting_label(22)) == "Menu repeat" && aim_setting_value(v, 22) == "off");
    CHECK(std::string(aim_setting_label(23)) == "Panel walk" && aim_setting_value(v, 23) == "off");
    CHECK(aim_setting_step(v, 22, 1) && v.menu_repeat_ms == 25 && aim_setting_value(v, 22) == "25 ms");
    CHECK(!aim_setting_step(v, 23, -1) && aim_setting_step(v, 23, 1) && v.panel_walk_ms == 40);
    CHECK(aim_setting_row_at(2, 4) == 22 && aim_setting_row_at(2, 5) == 23);
}

int main()
{
    a_held_flick_repeats();
    the_preview_keeps_its_target();
    the_cursor_leads_the_walk();
    all_round_at_rest();
    a_skill_button_casts_at_once();
    a_tap_is_a_click();
    the_one_switch();
    gold_is_the_gold_pickups();
    the_shoulders_step_tabs();
    help_says_what_is_on();
    a_walk_to_a_place();
    the_games_own_walk();
    what_a_will_take();
    off_is_as_before();
    a_skill_in_one_press();
    the_second_set_and_the_swap();
    the_games_list_of_skills();
    a_panel_keeps_the_buttons();
    zr_is_the_layer();
    run_by_the_tilt();
    if (g_fail) {
        std::printf("RESULT controls FAIL (%d)\n", g_fail);
        return 1;
    }
    std::printf("RESULT controls PASS (20 tests)\n");
    return 0;
}
