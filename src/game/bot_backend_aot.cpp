#include "game/bot_backend.h"
#include "game/bot_port.h"
#include "game/native_sites.h"
#include "runtime/cpu.h"
#include "runtime/rt_host.h"

namespace game {
const uint8_t *bot::Ranges::get(d2rt::Cpu &c, uint32_t va, uint32_t n, uint8_t *dest)
{
    if (dest)
        return c.read(va, dest, n) ? dest : nullptr;
    return static_cast<const uint8_t *>(c.hostptr(va, n));
}

bool bot::allowed(uint8_t) { return true; }
bool bot::allow_free() { return true; }
uint32_t bot::scratch(uint32_t size) { return rt::va_alloc(size, 0x00b07); }
uint32_t bot::base() { return rt::exe_base(); }
void bot::held(uint64_t us)
{
    if (rt::real_clock())
        rt::hold_guest_clock(us);
}
bool bot::write(d2rt::Cpu &c, uint32_t va, const void *p, uint32_t n) { return c.write(va, p, n); }
bool bot::mapped(d2rt::Cpu &c, uint32_t va) { return c.mapped(va); }

uint32_t bot::call_game(d2rt::Cpu &c, uint32_t va, uint32_t mask, const uint32_t regs[6], const std::vector<uint32_t> &args,
                   uint32_t &edx)
{
    // guest_call keeps the caller's registers; the ones a fastcall or a register-argument function
    // of the game's wants are put in first, and the pump's own are back afterwards.
    static const int kReg[6] = {d2rt::R_EAX, d2rt::R_ECX, d2rt::R_EDX, d2rt::R_EBX, d2rt::R_ESI, d2rt::R_EDI};
    uint32_t before[6];
    for (int i = 0; i < 6; i++) {
        before[i] = c.reg(kReg[i]);
        if (mask >> i & 1)
            c.set_reg(kReg[i], regs[i]);
    }
    const uint32_t eax = rt::guest_call_regs(c, va, args.data(), (uint32_t)args.size(), &edx);
    for (int i = 0; i < 6; i++)
        c.set_reg(kReg[i], before[i]);
    return eax;
}

bool install_bot_packets(d2rt::Cpu &c)
{
    const uint32_t native = rt::native_entry("BotPacket", 0, [](d2rt::Cpu &c) -> uint32_t {
        bot::packet(c, c.reg(d2rt::R_ECX), c.reg(d2rt::R_EDX));
        return c.reg(d2rt::R_EAX);   // (the game's eax, as it was)
    });
    if (!native || !apply_sites(c, "bot_packets", {{"BotPacket", native}})) {
        rt::logf("bot port: the client's receive is not the game's bytes: no packets for the controller");
        return false;
    }
    return true;
}

}  // namespace game
