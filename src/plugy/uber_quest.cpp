// See uber_quest.h. Derived from PlugY v14.03 (GPL-3.0): each function
// names PlugY's it carries over; the numbers are PlugY.ini's.
#include "plugy/uber_quest.h"

#include "game/native_sites.h"
#include "plugy/guest.h"

#include <atomic>
#include <cmath>
#include <random>

namespace plugy {
namespace {

constexpr uint32_t kGetRoom = 0x00620bb0;            // (unit): ret 4
constexpr uint32_t kGetLevelId = 0x0061a1b0;         // (room): ret 4
constexpr uint32_t kGetPosition = 0x00620870;        // (unit, &position): ret 8
constexpr uint32_t kGetDropRoom = 0x0064e810;        // (room, &in, &out, 3, 0x3e01, 0xc01, 0): ret 0x1c
constexpr uint32_t kTestPositionInRoom = 0x00463740; // (ecx room, edx x, y): the room, ret 4
constexpr uint32_t kCreateUnit = 0x00555230;         // (ecx type, edx id, x, y, game, room, 1, 1, 0): ret 0x1c
constexpr uint32_t kCommon10572 = 0x00624690;        // (object, 1): ret 8
constexpr uint32_t kLinkPortal = 0x0056cf40;         // (ecx game; object, to level, from level): ret 0xc
constexpr uint32_t kGetObjectFlags = 0x006222c0;     // (object): ret 4
constexpr uint32_t kSetObjectFlags = 0x00622300;     // (object, flags): ret 8
constexpr uint32_t kCommon11084 = 0x0061aed0;        // (room, 0): ret 8
constexpr uint32_t kSpawnSuperUnique = 0x005a09e0;   // (edi game, ebx which; room, 0, x, y, -1, 0): ret 0x18
constexpr uint32_t kSpawnMonster = 0x005b2f20;       // (ecx game, edx room; x, y, id, mode, 1, 0): ret 0x18
constexpr uint32_t kRoomSpawns = 0x00542b40;         // (ecx game, edx room): PlugY's D2Game235C0
constexpr uint32_t kMonsterUseSkill = 0x005dead0;    // (ecx game, edx monster; arg, skill, target, x, y): ret 0x14
constexpr uint32_t kMonsterMove = 0x005deb60;        // (ecx game, edx monster; target, 2, x, y, 1, 0): ret 0x18
constexpr uint32_t kMephAI = 0x005f78b0, kDiabloAI = 0x005e9170, kBaalAI = 0x005fcfe0;   // (ecx game, edx monster; args): ret 4
// A unit, a room, its RoomEx, a level, a game, an object's data, the AI's arguments, MonStats' row.
constexpr uint32_t kUnitMode = 0x10, kUnitNextInRoom = 0xe8;
constexpr uint32_t kRoomNear = 0x00, kRoomEx = 0x10, kRoomNearCount = 0x24, kRoomX = 0x4c, kRoomY = 0x50, kRoomW = 0x54, kRoomH = 0x58,
                   kRoomFirstUnit = 0x74;
constexpr uint32_t kExNext = 0x24, kExRoom = 0x30, kExLevel = 0x58, kLevelFirstEx = 0x10;
constexpr uint32_t kGameDifficulty = 0x6d, kGameFrame = 0xa8;
constexpr uint32_t kObjectLevel = 0x04;
constexpr uint32_t kAiTarget = 0x08, kAiDistance = 0x14, kAiMonStats = 0x1c, kStatsSkill = 0x170, kStatsSkillArg = 0x180;
constexpr uint32_t kMonster = 1, kObject = 2, kModeKick = 12, kPermanentPortal = 0x3c;
constexpr uint32_t kTown = 109, kPand1 = 133, kPand2 = 134, kPand3 = 135, kPandFinal = 136;
constexpr uint32_t kIzual = 706, kAndariel = 707, kDuriel = 708, kMephisto = 704, kDiablo = 705, kBaal = 709, kPitLord = 711;
// PlugY.ini's [UBER QUEST].
constexpr uint32_t kMephX = 25130, kMephY = 5143, kDiabloX = 25139, kDiabloY = 5139, kBaalX = 25139, kBaalY = 5135;
constexpr uint32_t kMephMinions[] = {725, 726, 727, 728, 729, 730}, kBaalMinions[] = {731, 732}, kDiabloMinions[] = {kPitLord};
constexpr int kMephPercent = 80, kBaalPercent = 30, kDiabloPercent = 30;
constexpr uint32_t kSpawnRadius = 30;
constexpr int kChillingArmorFrames = 6000;

std::atomic<bool> g_on{false};
// questState: the server's thread's alone, of the game it was last used for.
struct {
    bool portal[3] = {}, uber[6] = {};
    int count[3] = {};
} g_state;
uint32_t g_game = 0, g_frame = 0;
int g_armor_frame = 0;
std::minstd_rand g_rand{0x55424552};

int random_below(int n) { return n > 0 ? (int)(g_rand() % (uint32_t)n) : 0; }
double random_unit() { return (double)(g_rand() % 0x10000) / 65535.0; }

// resetQuestState, at a game not seen (PlugY: at the main menu's button).
void for_game(Cpu &c, uint32_t game)
{
    const uint32_t frame = c.read_u32(game + kGameFrame);
    if (game != g_game || frame < g_frame) {
        g_state = {};
        g_state.count[0] = 10 + random_below(10);
        g_state.count[1] = 20 + random_below(40);
        g_state.count[2] = 10 + random_below(20);
        g_armor_frame = 0;
        g_game = game;
    }
    g_frame = frame;
}

bool hell(Cpu &c, uint32_t game) { return game && rd8(c, game + kGameDifficulty) == 2; }

struct Position {
    uint32_t x = 0, y = 0;
};
Position position_of(Cpu &c, uint32_t unit)
{
    Below mem(c, 16);
    c.write_u32(mem.va, 0);
    c.write_u32(mem.va + 4, 0);
    std_call(c, kGetPosition, {unit, mem.va});
    return {c.read_u32(mem.va), c.read_u32(mem.va + 4)};
}

// D2SpawnSuperUnique (PlugY's wrapper for 1.14d).
uint32_t spawn_super_unique(Cpu &c, uint32_t game, uint32_t room, uint32_t x, uint32_t y, uint32_t which)
{
    c.set_reg(d2rt::R_EDI, game);
    c.set_reg(d2rt::R_EBX, which);
    return std_call(c, kSpawnSuperUnique, {room, 0, x, y, 0xffffffffu, 0});
}

// IsInRoom
bool in_room(Cpu &c, uint32_t room, uint32_t x, uint32_t y)
{
    const uint32_t x0 = c.read_u32(room + kRoomX), y0 = c.read_u32(room + kRoomY);
    return x >= x0 && x <= x0 + c.read_u32(room + kRoomW) && y >= y0 && y <= y0 + c.read_u32(room + kRoomH);
}

// openPortalOnLevel: a red portal beside the player in Harrogath.
uint32_t open_portal(Cpu &c, uint32_t game, uint32_t ch, uint32_t level)
{
    uint32_t room = std_call(c, kGetRoom, {ch});
    if (!room || std_call(c, kGetLevelId, {room}) != kTown)
        return 0;
    Position pos = position_of(c, ch);
    {
        Below mem(c, 16);
        c.write_u32(mem.va, pos.x);
        c.write_u32(mem.va + 4, pos.y);
        if (!std_call(c, kGetDropRoom, {room, mem.va, mem.va, 3, 0x3e01, 0xc01, 0}))
            return 0;
        pos = {c.read_u32(mem.va), c.read_u32(mem.va + 4)};
    }
    room = fast_call(c, kTestPositionInRoom, room, pos.x, {pos.y});
    if (!room)
        return 0;
    const uint32_t portal = fast_call(c, kCreateUnit, kObject, kPermanentPortal, {pos.x, pos.y, game, room, 1, 1, 0});
    if (!portal)
        return 0;
    wr8(c, c.read_u32(portal + kUnitData) + kObjectLevel, (uint8_t)level);
    std_call(c, kCommon10572, {portal, 1});
    c.set_reg(d2rt::R_ECX, game);
    std_call(c, kLinkPortal, {portal, level, kTown});
    std_call(c, kSetObjectFlags, {portal, (std_call(c, kGetObjectFlags, {portal}) & 0xff) | 3});
    std_call(c, kCommon11084, {room, 0});
    std_call(c, kCommon11084, {std_call(c, kGetRoom, {portal}), 0});
    return 1;
}

// openPandPortal: one of the three levels not opened yet (any, once all were).
uint32_t pand_portal_native(Cpu &c)
{
    const uint32_t game = c.reg(d2rt::R_ECX), ch = c.reg(d2rt::R_EDX);
    Saved keep(c);
    if (!g_on.load(std::memory_order_relaxed) || !hell(c, game))
        return 0;
    for_game(c, game);
    int free_levels[3], n = 0;
    for (int i = 0; i < 3; i++)
        if (!g_state.portal[i])
            free_levels[n++] = i;
    const int which = n ? free_levels[random_below(n)] : random_below(3);
    const uint32_t ret = open_portal(c, game, ch, kPand1 + (uint32_t)which);
    if (ret)
        g_state.portal[which] = true;
    rt::logf("plugy uber quest: a portal to level %u %s", (unsigned)kPand1 + which, ret ? "opened" : "could not be opened");
    return ret;
}

// openPandFinalPortal
uint32_t pand_final_native(Cpu &c)
{
    const uint32_t game = c.reg(d2rt::R_ECX), ch = c.reg(d2rt::R_EDX);
    Saved keep(c);
    if (!g_on.load(std::memory_order_relaxed) || !hell(c, game))
        return 0;
    for_game(c, game);
    const uint32_t ret = open_portal(c, game, ch, kPandFinal);
    rt::logf("plugy uber quest: the portal to level %u %s", (unsigned)kPandFinal, ret ? "opened" : "could not be opened");
    return ret;
}

// spawnUber: the game's call of 0x542b40 for a room; the levels' bosses first.
uint32_t spawn_native(Cpu &c)
{
    const uint32_t game = c.reg(d2rt::R_ECX), room = c.reg(d2rt::R_EDX);
    Saved keep(c);
    if (g_on.load(std::memory_order_relaxed) && game && room) {
        const uint32_t level = std_call(c, kGetLevelId, {room});
        if (level >= kPand1 && level <= kPandFinal) {
            for_game(c, game);
            static const uint32_t kLesser[3] = {kAndariel, kDuriel, kIzual};
            if (level < kPandFinal) {
                const int i = (int)(level - kPand1);
                if (!g_state.uber[i]) {
                    if (g_state.count[i])
                        g_state.count[i]--;
                    else if (spawn_super_unique(c, game, room, 0, 0, kLesser[i]))
                        g_state.uber[i] = true;
                }
            } else {
                // As PlugY has it: each of the three sets the first's mark.
                if (!g_state.uber[3] && in_room(c, room, kMephX, kMephY) && spawn_super_unique(c, game, room, kMephX, kMephY, kMephisto))
                    g_state.uber[3] = true;
                if (!g_state.uber[4] && in_room(c, room, kDiabloX, kDiabloY) && spawn_super_unique(c, game, room, kDiabloX, kDiabloY, kDiablo))
                    g_state.uber[3] = true;
                if (!g_state.uber[5] && in_room(c, room, kBaalX, kBaalY) && spawn_super_unique(c, game, room, kBaalX, kBaalY, kBaal))
                    g_state.uber[3] = true;
            }
        }
    }
    return fast_call(c, kRoomSpawns, game, room, {});
}

// GetNbMonsters: in the level, and of them within radius of a place.
void count_monsters(Cpu &c, uint32_t level, Position at, int radius, int &in_level, int &near)
{
    in_level = near = 0;
    int rooms = 0;
    for (uint32_t ex = c.read_u32(level + kLevelFirstEx); ex && rooms < 4096; ex = c.read_u32(ex + kExNext), rooms++) {
        const uint32_t room = c.read_u32(ex + kExRoom);
        if (!room)
            continue;
        int units = 0;
        for (uint32_t u = c.read_u32(room + kRoomFirstUnit); u && units < 4096; u = c.read_u32(u + kUnitNextInRoom), units++) {
            if (c.read_u32(u + kUnitType) != kMonster || c.read_u32(u + kUnitMode) == kModeKick || c.read_u32(u + kUnitClass) == kPitLord)
                continue;
            in_level++;
            const Position p = position_of(c, u);
            const double dx = (double)p.x - at.x, dy = (double)p.y - at.y;
            if (std::sqrt(dx * dx + dy * dy) <= radius)
                near++;
        }
    }
}

uint32_t spawn_monster(Cpu &c, uint32_t game, uint32_t room, uint32_t x, uint32_t y, uint32_t id, uint32_t mode)
{
    return fast_call(c, kSpawnMonster, game, room, {x, y, id, mode, 1, 0});
}

// CastSummonMonster
bool summon(Cpu &c, uint32_t game, uint32_t monster, Position at, const uint32_t *minions, int count, uint32_t mode)
{
    const uint32_t id = minions[random_below(count)];
    const uint32_t room = std_call(c, kGetRoom, {monster});
    const uint32_t ex = room ? c.read_u32(room + kRoomEx) : 0;
    const uint32_t level = ex ? c.read_u32(ex + kExLevel) : 0;
    if (!level)
        return false;
    int in_level = 0, near = 0;
    count_monsters(c, level, position_of(c, monster), 25, in_level, near);
    if (near > 16 || in_level > 100)
        return false;
    if (spawn_monster(c, game, room, at.x, at.y, id, mode))
        return true;
    const uint32_t rooms = c.read_u32(room + kRoomNear), n = c.read_u32(room + kRoomNearCount);
    for (uint32_t i = 0; rooms && i < n && i < 64; i++) {
        const uint32_t other = c.read_u32(rooms + 4 * i);
        if (other && in_room(c, other, at.x, at.y) && spawn_monster(c, game, other, at.x, at.y, id, mode))
            return true;
    }
    return false;
}

// RandInCircle
void in_circle(Position &p, uint32_t radius)
{
    const double theta = random_unit() * 6.283185, r = std::sqrt(random_unit()) * radius;
    p.x += (uint32_t)(int32_t)(r * std::cos(theta));
    p.y += (uint32_t)(int32_t)(r * std::sin(theta));
}

struct Ai {
    uint32_t game, monster, args, target, distance, stats;
};
Ai ai_of(Cpu &c)
{
    Ai a{c.reg(d2rt::R_ECX), c.reg(d2rt::R_EDX), c.arg(0), 0, 0, 0};
    if (a.args) {
        a.target = c.read_u32(a.args + kAiTarget);
        a.distance = c.read_u32(a.args + kAiDistance);
        a.stats = c.read_u32(a.args + kAiMonStats);
    }
    return a;
}
void use_skill(Cpu &c, const Ai &a, int slot, uint32_t target, uint32_t x, uint32_t y)
{
    uint16_t skill = 0;
    c.read(a.stats + kStatsSkill + 2 * slot, &skill, 2);
    fast_call(c, kMonsterUseSkill, a.game, a.monster, {rd8(c, a.stats + kStatsSkillArg + slot), skill, target, x, y});
}
void move_to(Cpu &c, const Ai &a, Position p) { fast_call(c, kMonsterMove, a.game, a.monster, {0, 2, p.x, p.y, 1, 0}); }

// uberMephAI
uint32_t meph_native(Cpu &c)
{
    const Ai a = ai_of(c);
    Saved keep(c);
    if (!g_on.load(std::memory_order_relaxed) || !a.args)
        return 0;
    if (random_below(100) < kMephPercent && a.distance < kSpawnRadius && a.target)
        summon(c, a.game, a.monster, position_of(c, a.target), kMephMinions, 6, 8);
    return fast_call(c, kMephAI, a.game, a.monster, {a.args});
}

// uberDiabloAI
uint32_t diablo_native(Cpu &c)
{
    const Ai a = ai_of(c);
    Saved keep(c);
    if (!g_on.load(std::memory_order_relaxed) || !a.args)
        return 0;
    if (random_below(100) < kDiabloPercent && a.distance < kSpawnRadius && a.target) {
        Position p = position_of(c, a.target);
        in_circle(p, 3);
        summon(c, a.game, a.monster, p, kDiabloMinions, 1, 1);
    }
    if (a.target && a.stats && random_below(100) < (int)a.distance - 10) {   // ActiveUberDiabloRushTweekAI
        if (random_below(3) > 0)
            use_skill(c, a, 4, a.target, 0, 0);
        else
            move_to(c, a, position_of(c, a.target));
        return 0;
    }
    return fast_call(c, kDiabloAI, a.game, a.monster, {a.args});
}

// uberBaalAI
uint32_t baal_native(Cpu &c)
{
    const Ai a = ai_of(c);
    Saved keep(c);
    if (!g_on.load(std::memory_order_relaxed) || !a.args)
        return 0;
    for_game(c, a.game);
    if (random_below(100) < kBaalPercent && a.distance < kSpawnRadius && a.target) {
        Position p = position_of(c, a.target);
        in_circle(p, 3);
        summon(c, a.game, a.monster, p, kBaalMinions, 2, 1);
    }
    const int frame = (int)c.read_u32(a.game + kGameFrame);
    if (a.stats && (g_armor_frame == 0 || frame - g_armor_frame > kChillingArmorFrames)) {   // ActiveUberBaalChillingArmorTweekAI
        g_armor_frame = frame;
        use_skill(c, a, 7, 0, 0, 0);
        return 0;
    }
    if (a.target && a.stats && random_below(100) < (int)a.distance - 10) {   // ActiveUberBaalTeleportTweekAI
        const Position p = position_of(c, a.target);
        if (random_below(3) > 0)
            use_skill(c, a, 4, 0, p.x, p.y);
        else
            move_to(c, a, p);
        return 0;
    }
    return fast_call(c, kBaalAI, a.game, a.monster, {a.args});
}

}  // namespace

bool install_uber_quest(Cpu &c)
{
    const uint32_t portal = rt::native_entry("PlugyPandPortal", 0, pand_portal_native);
    const uint32_t final_portal = rt::native_entry("PlugyPandFinalPortal", 0, pand_final_native);
    const uint32_t spawn = rt::native_entry("PlugySpawnUber", 0, spawn_native);
    const uint32_t meph = rt::native_entry("PlugyUberMeph", 1, meph_native);
    const uint32_t diablo = rt::native_entry("PlugyUberDiablo", 1, diablo_native);
    const uint32_t baal = rt::native_entry("PlugyUberBaal", 1, baal_native);
    return portal && final_portal && spawn && meph && diablo && baal &&
           game::apply_sites(c, "plugy_uber_quest",
                             {{"PlugyPandPortal", portal},
                              {"PlugyPandFinalPortal", final_portal},
                              {"PlugySpawnUber", spawn},
                              {"PlugyUberMeph", meph},
                              {"PlugyUberDiablo", diablo},
                              {"PlugyUberBaal", baal}});
}

void set_uber_quest(bool on) { g_on.store(on, std::memory_order_relaxed); }

}  // namespace plugy
