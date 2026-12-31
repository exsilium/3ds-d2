#pragma once
#include <cstdint>
namespace d2rt { class Cpu; }
namespace red {
void install_pacing(d2rt::Cpu &cpu, bool monster_on, int player_level);
void pacing_lines();
}
