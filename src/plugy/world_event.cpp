// See world_event.h. Derived from PlugY v14.03 (GPL-3.0): each function
// names PlugY's it carries over; the numbers are PlugY's defaults.
#include "plugy/world_event.h"

#include "game/native_sites.h"
#include "plugy/guest.h"

#include <atomic>
#include <chrono>
#include <cstring>
#include <random>

namespace plugy {
namespace {

constexpr uint32_t kSpawnSuperUnique = 0x005a09e0;   // (edi game, ebx which; room, 0, x, y, -1, 0): ret 0x18
constexpr uint32_t kTestFlags = 0x006280a0;          // (unit, flags, line, file): ret 0x10
constexpr uint32_t kGetGameByClient = 0x0052e860;    // (ecx client id): the game
constexpr uint32_t kAddClient = 0x0052c550;          // (ecx client id)
constexpr uint32_t kCompileCubeInput = 0x00668600;   // (eax text; cube input): ret 4
constexpr uint32_t kCheckItemType = 0x00629bb0;      // (item, type): ret 8
constexpr uint32_t kItemUniqueId = 0x00629da0;       // (item): ret 4
constexpr uint32_t kItemsBin = 0x006335f0;           // (class): ret 4
constexpr uint32_t kSendPacket = 0x0053b280;         // (edi client, data, size): ret 8
constexpr uint32_t kGameDifficulty = 0x6d;           // a byte: 2 Hell
constexpr uint32_t kItemFlags = 0x18;                // of an item's data
constexpr uint32_t kFlagEthereal = 0x00400000, kFlagRuneword = 0x04000000;
constexpr uint32_t kBinCode = 0x80, kBinNorm = 0x84, kBinUber = 0x88, kBinHell = 0x8c;
constexpr uint32_t kStatSockets = 194;
// PlugY's defaults (PlugY.ini's [WORLD EVENT]).
constexpr char kItemsToSell[] = "The Stone of Jordan";
constexpr uint32_t kMonster = 333, kOwnSold = 100, kInitMin = 200, kInitDelta = 2000, kTriggerMin = 75, kTriggerDelta = 51,
                   kAutoSellMin = 0, kAutoSellDelta = 120000;
// CubeInput's flags.
enum : uint16_t {
    kByItem = 1, kByType = 2, kNoSocket = 4, kSockets = 8, kEthereal = 0x10, kNotEthereal = 0x20, kSpecific = 0x40,
    kUpgraded = 0x80, kBasic = 0x100, kExceptional = 0x200, kElite = 0x400, kNotRuneword = 0x800,
};

std::atomic<bool> g_on{false};
// The server's thread's alone.
bool g_started = false, g_active = false, g_spawned = false;
uint32_t g_sold = 0, g_need = 0, g_managed = 0, g_next_ms = 0;
uint64_t g_prev_ms = 0;
struct {
    uint16_t flag = 0, id = 0, specific = 0;
} g_item;
std::minstd_rand g_rand{0x504c5547};

uint64_t now_ms()
{
    return (uint64_t)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
uint32_t random_below(uint32_t n) { return n ? (uint32_t)(g_rand() % n) : 0; }

// Install_WorldEvent's first values, at the first use (PlugY: when it is installed).
void start()
{
    if (g_started)
        return;
    g_started = true;
    g_rand.seed((uint32_t)now_ms() | 1);
    g_sold = random_below(kInitDelta) + kInitMin;
    g_prev_ms = now_ms();
    g_next_ms = random_below(kAutoSellDelta + kAutoSellMin);
}

// worldEventBroadcast, to the client's player: Battle.net's message 0x5a (0x11 the count, 0x12 the event).
void broadcast(Cpu &c, uint32_t game, bool event, uint32_t sold)
{
    const uint32_t me = c.read_u32(kClientPlayerVa);
    const uint32_t ch = me ? fast_call(c, kGameGetObject, game, kPlayer, {c.read_u32(me + kUnitId)}) : 0;
    const uint32_t client = ch ? fast_call(c, kGetClient, ch, 0, {0}) : 0;
    if (!client)
        return;
    uint8_t data[40] = {};
    data[0] = 0x5a;
    data[1] = event ? 0x12 : 0x11;
    data[2] = 4;
    std::memcpy(data + 3, &sold, 4);
    Below mem(c, sizeof data);
    c.write(mem.va, data, sizeof data);
    c.set_reg(d2rt::R_EDI, client);
    std_call(c, kSendPacket, {mem.va, sizeof data});
}

// caller_WEManagement_114: the game's look-up of a client's game (0x52e860, the id in ecx), each time a
// client's messages are read.
uint32_t manage_native(Cpu &c)
{
    const uint32_t id = c.reg(d2rt::R_ECX);
    Saved keep(c);
    const uint32_t game = fast_call(c, kGetGameByClient, id, c.reg(d2rt::R_EDX), {});
    if (!game || !g_on.load(std::memory_order_relaxed))
        return game;
    start();
    while (now_ms() - g_prev_ms >= g_next_ms) {   // others' Stones sold, as time passes
        g_sold++;
        g_prev_ms += g_next_ms;
        g_next_ms = random_below(kAutoSellDelta) + kAutoSellMin;
        if (!g_next_ms)
            g_next_ms = 1;
    }
    if (g_sold == g_managed)
        return game;
    const bool hell = rd8(c, game + kGameDifficulty) == 2;
    const bool event = !g_active && hell && g_sold >= g_need;
    if (event)
        g_active = true;
    if (hell)
        broadcast(c, game, event, g_sold);
    g_managed = g_sold;
    return game;
}

// spawnDClone: with the event on in a Hell game, the next super unique spawned is the event's, once.
uint32_t spawn_native(Cpu &c)
{
    const uint32_t a[6] = {c.arg(0), c.arg(1), c.arg(2), c.arg(3), c.arg(4), c.arg(5)};
    const uint32_t game = c.reg(d2rt::R_EDI);
    Saved keep(c);
    const bool clone = g_on.load(std::memory_order_relaxed) && g_active && game && rd8(c, game + kGameDifficulty) == 2 && !g_spawned;
    if (clone) {
        g_spawned = true;
        c.set_reg(d2rt::R_EBX, kMonster);
    }
    const uint32_t r = std_call(c, kSpawnSuperUnique, {a[0], a[1], a[2], a[3], a[4], a[5]});
    return clone ? 0 : r;   // no minions
}

// verifIfWEItem: an item sold to a merchant that is the event's (a Stone of Jordan) counts, and cannot be bought back.
uint32_t sold_native(Cpu &c)
{
    const uint32_t item = c.arg(0), flags = c.arg(1), line = c.arg(2), file = c.arg(3);
    Saved keep(c);
    if (g_on.load(std::memory_order_relaxed) && item && g_item.flag) {
        const uint32_t cls = c.read_u32(item + kUnitClass);
        const uint32_t bin = std_call(c, kItemsBin, {cls}), want = std_call(c, kItemsBin, {g_item.id});
        const uint32_t data = c.read_u32(item + kUnitData);
        const uint32_t item_flags = data ? c.read_u32(data + kItemFlags) : 0;
        const uint16_t f = g_item.flag;
        auto code = [&](uint32_t b, uint32_t at) { return b ? c.read_u32(b + at) : 0; };
        const uint32_t mine = code(bin, kBinCode);
        const bool upgraded =
            bin && want &&
            ((mine == code(bin, kBinNorm) && mine == code(want, kBinNorm)) || (mine == code(bin, kBinUber) && mine == code(want, kBinNorm)) ||
             (mine == code(bin, kBinUber) && mine == code(want, kBinUber)) || (mine == code(bin, kBinHell) && mine == code(want, kBinNorm)) ||
             (mine == code(bin, kBinHell) && mine == code(want, kBinUber)) || (mine == code(bin, kBinHell) && mine == code(want, kBinHell)));
        const bool kind = ((f & kByType) && std_call(c, kCheckItemType, {item, g_item.id})) || ((f & kByItem) && g_item.id == 0xffff) ||
                          ((f & kByItem) && !(f & kUpgraded) && g_item.id == cls) || ((f & kByItem) && (f & kUpgraded) && upgraded);
        if (kind) {
            const uint32_t sockets = std_call(c, kGetPlayerStat, {item, kStatSockets, 0});
            const bool refused = ((f & kSpecific) && std_call(c, kItemUniqueId, {item}) != (uint32_t)g_item.specific - 1) ||
                                 ((f & kNoSocket) && (int32_t)sockets > 0) || ((f & kSockets) && sockets == 0) ||
                                 ((f & kNotEthereal) && (item_flags & kFlagEthereal)) || ((f & kEthereal) && !(item_flags & kFlagEthereal)) ||
                                 ((f & kBasic) && mine != code(want, kBinNorm)) || ((f & kExceptional) && mine != code(want, kBinUber)) ||
                                 ((f & kElite) && mine != code(want, kBinHell)) || ((f & kNotRuneword) && (item_flags & kFlagRuneword));
            if (!refused) {
                start();
                g_sold += kOwnSold;
                return 1;
            }
        }
    }
    return std_call(c, kTestFlags, {item, flags, line, file});
}

// caller_addClientForWE, initWorldEventVariables: a client joins a game; the event's item compiled, the
// number of Stones the event needs set past those sold.
uint32_t add_client_native(Cpu &c)
{
    const uint32_t id = c.reg(d2rt::R_ECX);
    Saved keep(c);
    if (g_on.load(std::memory_order_relaxed)) {
        start();
        Below mem(c, 0x80);
        uint8_t zero[8] = {};
        c.write(mem.va, zero, sizeof zero);
        c.write(mem.va + 0x10, kItemsToSell, sizeof kItemsToSell);
        c.set_reg(d2rt::R_EAX, mem.va + 0x10);
        std_call(c, kCompileCubeInput, {mem.va});
        c.read(mem.va, &g_item.flag, 2);
        c.read(mem.va + 2, &g_item.id, 2);
        c.read(mem.va + 4, &g_item.specific, 2);
        g_managed = 0;
        g_spawned = false;
        g_active = false;
        while (g_sold >= g_need)
            g_need += random_below(kTriggerDelta) + kTriggerMin;
        rt::logf("plugy world event: %u Stones of Jordan sold, the event at %u (item flags %04x, id %u, unique %u)", (unsigned)g_sold,
                 (unsigned)g_need, g_item.flag, g_item.id, g_item.specific);
    }
    c.set_reg(d2rt::R_ECX, id);
    return rt::guest_call(c, kAddClient, {});
}

}  // namespace

bool install_world_event(Cpu &c)
{
    const uint32_t manage = rt::native_entry("PlugyWorldEvent", 0, manage_native);
    const uint32_t spawn = rt::native_entry("PlugySpawnClone", 6, spawn_native);
    const uint32_t sold = rt::native_entry("PlugyItemSold", 4, sold_native);
    const uint32_t add = rt::native_entry("PlugyAddClient", 0, add_client_native);
    return manage && spawn && sold && add &&
           game::apply_sites(c, "plugy_world_event",
                             {{"PlugyWorldEvent", manage}, {"PlugySpawnClone", spawn}, {"PlugyItemSold", sold}, {"PlugyAddClient", add}});
}

void set_world_event(bool on) { g_on.store(on, std::memory_order_relaxed); }

}  // namespace plugy
