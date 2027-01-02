#pragma once
#include <cstdint>
#include <vector>

namespace d2rt { class Cpu; }
namespace game::bot {
// One per response. A piece must survive all later lookups until the last send.
// With a destination, copy there instead (the single read, including in batches).
struct Ranges {
    const uint8_t *get(d2rt::Cpu &, uint32_t va, uint32_t n, uint8_t *dest = nullptr);
    std::vector<std::vector<uint8_t>> pages;
    uint32_t bytes = 0;
};
bool allowed(uint8_t op);
bool allow_free();
uint32_t scratch(uint32_t size);
uint32_t base();
void held(uint64_t us);
bool write(d2rt::Cpu &, uint32_t, const void *, uint32_t);
bool mapped(d2rt::Cpu &, uint32_t);
uint32_t call_game(d2rt::Cpu &, uint32_t, uint32_t, const uint32_t *, const std::vector<uint32_t> &, uint32_t &);
void packet(d2rt::Cpu &, uint32_t, uint32_t);
}  // namespace game::bot
