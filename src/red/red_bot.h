#pragma once
#include <cstdint>

namespace game::bot {
void install_clock();
void after_pump();
uint64_t paused_us();
}
