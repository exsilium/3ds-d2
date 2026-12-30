#pragma once
#include <cstdint>
namespace d2rt { class Cpu; }
namespace red {
void install_reads(d2rt::Cpu &cpu, bool direct, bool sounds, uint32_t rate);
}
