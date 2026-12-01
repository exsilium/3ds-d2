// What the port's files share for calling the game (Game.exe 1.14d) from a
// native: the conventions' helpers, the registers kept, memory lent on the
// guest stack, and the units' fields. Not PlugY's: this port's.
#ifndef D2_PLUGY_GUEST_H
#define D2_PLUGY_GUEST_H

#include "runtime/cpu.h"
#include "runtime/rt_host.h"

#include <cstdint>
#include <initializer_list>

namespace plugy {

using d2rt::Cpu;

constexpr uint32_t kGameGetObject = 0x00552f60;        // (ecx game, edx type, id): ret 4
constexpr uint32_t kGetClient = 0x005531c0;            // (ecx unit, edx file, line): the NetClient, ret 4
constexpr uint32_t kGetMaxGold = 0x00622e70;           // (unit): ret 4
constexpr uint32_t kAddPlayerStat = 0x006272b0;        // (unit, stat, amount, index): ret 0x10
constexpr uint32_t kGetPlayerStat = 0x00625480;        // (unit, stat, index): ret 0xc
constexpr uint32_t kGetPlayerBaseStat = 0x006253b0;    // (unit, stat, index): ret 0xc
constexpr uint32_t kClientPlayerVa = 0x007A6A70;       // the client's player unit (src/game/d2_units.cpp)
constexpr uint32_t kDataTablesVa = 0x00744304;         // the data tables (PlugY's SgptDataTables)
// A unit, a game.
constexpr uint32_t kUnitType = 0x00, kUnitClass = 0x04, kUnitId = 0x0c, kUnitData = 0x14, kUnitPath = 0x2c,
                   kUnitInventory = 0x60, kUnitGame = 0x80, kUnitSkills = 0xa8;
constexpr uint32_t kGamePool = 0x1c, kGameIsLod = 0x70;
constexpr uint32_t kPlayer = 0, kItem = 4;
// The stats PlugY names.
enum : uint32_t {
    kStatStrength = 0, kStatEnergy, kStatDexterity, kStatVitality, kStatStatPoints, kStatNewSkills, kStatHp, kStatMaxHp,
    kStatMana, kStatMaxMana, kStatStamina, kStatMaxStamina, kStatLevel, kStatExperience, kStatGold, kStatGoldBank,
    kStatSingleSkill = 107,
};

inline uint32_t std_call(Cpu &c, uint32_t va, std::initializer_list<uint32_t> a) { return rt::guest_call(c, va, a); }
inline uint32_t fast_call(Cpu &c, uint32_t va, uint32_t ecx, uint32_t edx, std::initializer_list<uint32_t> a)
{
    c.set_reg(d2rt::R_ECX, ecx);
    c.set_reg(d2rt::R_EDX, edx);
    return rt::guest_call(c, va, a);
}
inline uint8_t rd8(Cpu &c, uint32_t va)
{
    uint8_t v = 0;
    c.read(va, &v, 1);
    return v;
}
inline void wr8(Cpu &c, uint32_t va, uint8_t v) { c.write(va, &v, 1); }

// The registers a native must hand back as it found them.
struct Saved {
    Cpu &c;
    uint32_t r[8];
    explicit Saved(Cpu &cpu) : c(cpu) { c.regs_gp(r); }
    ~Saved()
    {
        for (int i : {d2rt::R_ECX, d2rt::R_EDX, d2rt::R_EBX, d2rt::R_ESI, d2rt::R_EDI, d2rt::R_EBP, d2rt::R_ESP})
            c.set_reg(i, r[i]);
    }
};
// Guest memory under the native's caller's stack, for what a game function
// is handed a pointer to: the stack pointer is lowered past it while held.
struct Below {
    Cpu &c;
    uint32_t esp, va;
    Below(Cpu &cpu, uint32_t bytes) : c(cpu), esp(cpu.reg(d2rt::R_ESP))
    {
        va = (esp - bytes - 64) & ~15u;
        c.set_reg(d2rt::R_ESP, va - 16);
    }
    ~Below() { c.set_reg(d2rt::R_ESP, esp); }
};

}  // namespace plugy

#endif
