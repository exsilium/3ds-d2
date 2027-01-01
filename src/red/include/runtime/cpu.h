// "runtime/cpu.h" for the red build (issue #206). The port's units that call a game function
// by its Game.exe address take the AOT build's CPU with them (d2rt::Cpu, the Windows layer's:
// third_party/winx86), put a fastcall's two arguments in its ECX and EDX, and hand it to
// rt::guest_call. The red build has no x86 CPU: this one is the registers alone, which
// src/red/red_rt.cpp's guest_call reads to call the source's own function with them.
#pragma once
#include <cstdint>
bool red_cpu_read(uint32_t va, void *out, uint32_t n);          // src/red/red_rt.cpp
bool red_cpu_write(uint32_t va, const void *in, uint32_t n);
namespace rt { bool readable_for_red(uint32_t, uint32_t); }
namespace d2rt {
enum Reg { R_EAX, R_ECX, R_EDX, R_EBX, R_ESP, R_EBP, R_ESI, R_EDI, R_EIP, R_EFLAGS, R_COUNT };
class Cpu {
public:
    uint32_t reg(int r) const { return regs_[r]; }
    void set_reg(int r, uint32_t v) { regs_[r] = v; }
    // The game's memory, as rt::guest_read has it (a Game.exe address by the table, a pointer
    // as it is). What cannot be read reads as nothing, as an unmapped page of the guest does
    // not for the AOT build: the units check their pointers first.
    uint32_t read_u32(uint32_t va) const { uint32_t v = 0; red_cpu_read(va, &v, 4); return v; }
    // Sound records are native heap pointers, never image globals.
    void *hostptr(uint32_t va, uint32_t n) const {
        return rt::readable_for_red(va, n) ? reinterpret_cast<void *>(va) : nullptr;
    }
    bool read(uint32_t va, void *out, uint32_t n) const { return red_cpu_read(va, out, n); }
    void write_u32(uint32_t va, uint32_t v) { red_cpu_write(va, &v, 4); }
    void regs_gp(uint32_t *out) const {
        for (int i = 0; i < 8; ++i) out[i] = regs_[i];
    }
    uint32_t arg(unsigned i) const { return read_u32(reg(R_ESP) + 4 * (i + 1)); }
    void write(uint32_t va, const void *in, uint32_t n) { red_cpu_write(va, in, n); }
private:
    uint32_t regs_[R_COUNT] = {};
};
}   // namespace d2rt
