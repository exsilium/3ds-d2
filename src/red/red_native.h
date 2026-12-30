#pragma once
#include "runtime/cpu.h"
#include <initializer_list>

namespace red {
// Per invocation, including nested callbacks from the item loader. Below in
// plugy/guest.h borrows up to 2 KiB for tooltip text plus alignment and padding.
struct Frame {
    d2rt::Cpu cpu;
    alignas(16) uint32_t scratch[768];
    uint32_t stack[9] = {};  // return slot, then arguments
    uint32_t locals[2] = {}; // caller's [ebp-8] and [ebp-4]
    Frame() {
        cpu.set_reg(d2rt::R_ESP, uintptr_t(stack));
        cpu.set_reg(d2rt::R_EBP, uintptr_t(locals + 2));
    }
    Frame(const Frame &) = delete;
    uint32_t invoke(const char *name, std::initializer_list<uint32_t> args = {});
};
}
