// See points.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over.
#include "plugy/points.h"

#include "plugy/guest.h"
#include "plugy/stash.h"

#include <atomic>

namespace plugy {
namespace {

constexpr uint32_t kGetCharStatsBin = 0x004833e0;      // (ecx class): the class's row of CharStats
constexpr uint32_t kSetSkillBaseLevel = 0x00647280;    // (unit, skill, level, remove, file, line): ret 0x18
constexpr uint32_t kGetSkillLevel = 0x006442a0;        // (unit, skill data, with bonus): ret 0xc
constexpr uint32_t kGetSkillCost = 0x00646ca0;         // (unit, skpoints, skill, level): ret 0x10
constexpr uint32_t kSetSkillOnClient = 0x0053c4a0;     // (ecx client, edx unit, skill, level, remove): ret 0xc
// CharStatsBIN, SkillData, SkillsBIN, the unit's skills.
constexpr uint32_t kBaseStr = 0x30, kBaseDex = 0x31, kBaseEne = 0x32, kBaseVit = 0x33, kLifePerVit = 0x46, kStaminaPerVit = 0x47,
                   kManaPerMagic = 0x48;
constexpr uint32_t kSkillBin = 0x00, kSkillNext = 0x04, kSkillState = 0x34;
constexpr uint32_t kBinSkillId = 0x00, kBinCharClass = 0x0c, kBinSkPoints = 0x170;
constexpr uint32_t kSkillsFirst = 0x04;

std::atomic<bool> g_stats{false}, g_skills{false};
// The row's state: the frame thread's alone.
int g_row = 0;          // 0 none, 1 the character's page, 2 the skills'
bool g_many = false;    // a tap takes kShiftPoints
bool g_sure = false;    // the skills' button was tapped once

void add_stat(Cpu &c, uint32_t ch, uint32_t stat, int32_t n) { std_call(c, kAddPlayerStat, {ch, stat, (uint32_t)n, 0}); }

// UnassignStr, UnassignDex, UnassignVit, UnassignEne: nb points at most, down to the class's own.
void unassign(Cpu &c, uint32_t ch, uint32_t stat, int32_t nb)
{
    const uint32_t bin = fast_call(c, kGetCharStatsBin, c.read_u32(ch + kUnitClass), 0, {});
    if (!bin)
        return;
    const uint32_t base_at = stat == kStatStrength ? kBaseStr : stat == kStatDexterity ? kBaseDex : stat == kStatVitality ? kBaseVit : kBaseEne;
    const int32_t base = rd8(c, bin + base_at), cur = (int32_t)std_call(c, kGetPlayerBaseStat, {ch, stat, 0});
    if (cur <= base)
        return;
    int32_t n = cur - base >= nb ? nb : cur - base;
    if (cur - n < 1)
        n = cur - 1;
    add_stat(c, ch, stat, -n);
    if (stat == kStatVitality) {
        add_stat(c, ch, kStatMaxHp, -n * (int32_t)(rd8(c, bin + kLifePerVit) << 6));
        add_stat(c, ch, kStatMaxStamina, -n * (int32_t)(rd8(c, bin + kStaminaPerVit) << 6));
    } else if (stat == kStatEnergy) {
        add_stat(c, ch, kStatMaxMana, -n * (int32_t)(rd8(c, bin + kManaPerMagic) << 6));
    }
    add_stat(c, ch, kStatStatPoints, n);
}

// UnassignAllSkillsPoints
void unassign_skills(Cpu &c, uint32_t ch)
{
    const uint32_t client = fast_call(c, kGetClient, ch, 0, {0});
    const uint32_t skills = c.read_u32(ch + kUnitSkills);
    if (!client || !skills)
        return;
    uint32_t points = 0;
    for (uint32_t s = c.read_u32(skills + kSkillsFirst); s; s = c.read_u32(s + kSkillNext)) {
        const uint32_t bin = c.read_u32(s + kSkillBin);
        if (!bin || rd8(c, bin + kBinCharClass) != (c.read_u32(ch + kUnitClass) & 0xff) || c.read_u32(s + kSkillState) != 0xffffffffu)
            continue;
        uint16_t id16 = 0;
        c.read(bin + kBinSkillId, &id16, 2);
        const uint32_t id = id16;
        const uint32_t keep = !std_call(c, kGetPlayerStat, {ch, kStatSingleSkill, id});
        uint32_t level = std_call(c, kGetSkillLevel, {ch, s, 0});
        const int32_t skpoints = (int32_t)c.read_u32(bin + kBinSkPoints);
        if (skpoints == -1) {
            std_call(c, kSetSkillBaseLevel, {ch, id, 0, keep, 0, 0});
            points += level;
        } else {
            while (level--) {
                std_call(c, kSetSkillBaseLevel, {ch, id, level, keep, 0, 0});
                points += std_call(c, kGetSkillCost, {ch, (uint32_t)skpoints, id, level});
            }
        }
        fast_call(c, kSetSkillOnClient, client, ch, {id, 0, keep});
    }
    add_stat(c, ch, kStatNewSkills, (int32_t)points);
}

}  // namespace

void set_points(bool stats, bool skills)
{
    g_stats.store(stats, std::memory_order_relaxed);
    g_skills.store(skills, std::memory_order_relaxed);
}
bool stat_points_on() { return g_stats.load(std::memory_order_relaxed); }
bool skill_points_on() { return g_skills.load(std::memory_order_relaxed); }

std::vector<std::string> points_row(bool in_game, uint64_t ui)
{
    const int row = !in_game ? 0 : (ui >> 2 & 1) && stat_points_on() ? 1 : (ui >> 4 & 1) && skill_points_on() ? 2 : 0;
    if (row != g_row)
        g_sure = false;
    g_row = row;
    if (row == 1)
        return {"-Str", "-Dex", "-Vit", "-Ene", g_many ? "x5" : "x1"};
    if (row == 2)
        return {g_sure ? "tap again: all skill points back" : "take back all skill points"};
    return {};
}

void points_button(int button)
{
    static const uint32_t kOne[4] = {kUnassignStrPoint, kUnassignDexPoint, kUnassignVitPoint, kUnassignEnePoint};
    if (button < 0)
        return;
    if (g_row == 1 && button < 4) {
        stash_ask(kOne[button] + (g_many ? 4 : 0));
    } else if (g_row == 1 && button == 4) {
        g_many = !g_many;
    } else if (g_row == 2 && button == 0) {
        if (g_sure)
            stash_ask(kUnassignSkills);
        g_sure = !g_sure;
    }
}

bool points_command(Cpu &c, uint32_t ch, uint32_t command)
{
    static const uint32_t kStat[4] = {kStatStrength, kStatEnergy, kStatDexterity, kStatVitality};
    if (command < kUnassignStrPoint || command > kUnassignSkills)
        return false;
    if (command == kUnassignSkills) {
        if (skill_points_on())
            unassign_skills(c, ch);
    } else if (stat_points_on()) {
        const uint32_t i = command - kUnassignStrPoint;
        unassign(c, ch, kStat[i & 3], i < 4 ? 1 : kShiftPoints);
    }
    return true;
}

}  // namespace plugy
