// The register and caller values the shared natives see at their AOT sites.
#include "red/red_native.h"
#include <cstring>

extern "C" unsigned RedSound(const char *site, void *record, unsigned value)
{
    red::Frame frame;
    auto &cpu = frame.cpu;
    cpu.set_reg(d2rt::R_ECX, value); // scan tick
    cpu.set_reg(d2rt::R_EAX, uintptr_t(record));
    cpu.set_reg(d2rt::R_ESI, !std::strcmp(site, "SoundBusy") ? value : uintptr_t(record));
    cpu.set_reg(d2rt::R_EDI, 1);
    // Only the scan asks with respect-recency set. The play path alone
    // completes a load synchronously. SoundAsked and SoundLoaded distinguish
    // those callers by [ebp+4] and the first stack argument respectively.
    cpu.set_reg(d2rt::R_EBP, uintptr_t(frame.stack));
    frame.stack[1] = value ? 0x482bd8 : 0;
    frame.stack[1] = !std::strcmp(site, "SoundLoaded") && value ? 0x4829de : frame.stack[1];
    return frame.invoke(site);
}
