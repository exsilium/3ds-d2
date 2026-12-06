// See stash.h. Derived from PlugY v14.03 (GPL-3.0): each function names
// PlugY's it carries over.
#include "plugy/stash.h"

#include "game/d2_state.h"
#include "game/gold_pickup.h"
#include "game/native_sites.h"
#include "plugy/commands.h"
#include "plugy/guest.h"
#include "plugy/points.h"
#include "runtime/rt_host.h"

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <memory>

namespace plugy {
namespace {


// ---- the game's (Game.exe 1.14d; d2_funcs.inc, each convention read from the code) -----------
constexpr uint32_t kInventoryFirstItem = 0x0063b2c0;   // (inventory): ret 4
constexpr uint32_t kUnitNextItem = 0x0063dfa0;         // (item): ret 4
constexpr uint32_t kItemGetPage = 0x00628250;          // (item): a byte, ret 4
constexpr uint32_t kInvRemoveItem = 0x0063ad90;        // (inventory, item): the item, ret 8
constexpr uint32_t kInvAddItem = 0x0063bcc0;           // (inventory, item, x, y, 0xc, client, page): ret 0x1c
constexpr uint32_t kLoadInventory = 0x005335e0;        // (ecx game, edx char, data, 0x60, max, 0, &read): ret 0x14
constexpr uint32_t kSaveItem = 0x006313e0;             // (item, data, max, 1, 1, 0): bytes written, ret 0x18
constexpr uint32_t kSendPacket = 0x0053b280;           // (edi client, data, size): ret 8
constexpr uint32_t kFogGetSavePath = 0x00407050;       // (ecx buffer, edx size)
constexpr uint32_t kFogMemAlloc = 0x0040b380;          // (ecx size, edx file, line, 0): ret 8
constexpr uint32_t kFogMemDeAlloc = 0x0040b3c0;        // (ecx block, edx file, line, 0): ret 8
constexpr uint32_t kFreeMem = 0x0040b480;              // (ecx pool, edx block, file, line, 0): ret 0xc
constexpr uint32_t kDestroyItem = 0x00555600;          // (ecx game, edx item): an item the loader could not place
constexpr uint32_t kLoadRefused = 9;                   // the load's result PlugY gives for a file it cannot use
constexpr uint32_t kSaveSPChar = 0x00532240;           // (ecx game, edx char, a, b): ret 8
constexpr uint32_t kItemQuality = 0x00627e70;          // (item): ret 4
constexpr uint32_t kItemUniqueId = 0x00629da0;         // (item): its row of UniqueItems, ret 4
constexpr uint32_t kItemsBin = 0x006335f0;             // (class): the item's row of the items' tables, ret 4
constexpr uint32_t kVerifyCarry1 = 0x0055ca40;         // (item; ebx its ItemsBIN, eax the inventory's first item): ret 4
constexpr uint32_t kTablesUniques = 0xc24, kTablesUniqueCount = 0xc28, kUniqueSize = 0x14c, kUniqueFlag = 0x2c,
                   kUniqueCarry1 = 4, kQualityUnique = 7;
// A unit, an item's data, a player's data, a game, a net client.
constexpr uint32_t kItemPage = 0x45, kItemNext = 0x64, kItemData2 = 0x69;
constexpr uint32_t kClientFlags = 0x0a;   // a word; bit 2: a hardcore game
constexpr uint32_t kStashPage = 4;

// ---- PlugY's own data, here the host's ------------------------------------------------------
constexpr uint16_t kStashTag = 0x5453, kJmTag = 0x4d4a;      // "ST", "JM"
constexpr uint32_t kFileExtended = 0x4d545343;               // "CSTM"
constexpr uint32_t kFileShared = 0x00535353;                 // "SSS\0"
constexpr uint16_t kVersion01 = 0x3130, kVersion02 = 0x3230;
constexpr uint32_t kPagesPerIndex = 10, kPagesPerIndex2 = 100;
enum : uint32_t { kShared = 1, kIndex = 2, kMainIndex = 4, kReserved = 8 };                // Stash::flags
enum : uint32_t { kSelfOpened = 1, kSharedOpened = 2, kShowShared = 4 };                  // PYPlayerData::flags
enum : uint32_t { kUcSelectStash = 0x18, kUcSharedGold = 0x19, kUcPageName = 0x1a };      // UpdateClientConst

struct Stash {
    uint32_t id = 0, flags = 0;
    std::string name;
    uint32_t items = 0;   // the first of its items: a guest unit, the chain through ItemData +0x64
    Stash *previous = nullptr, *next = nullptr;
};
struct Player {   // PYPlayerData
    uint32_t flags = 0, shared_gold = 0, self_pages = 0, shared_pages = 0;
    Stash *current = nullptr, *self = nullptr, *shared = nullptr;
    uint8_t players_command = 0;   // .d2x's /players byte, kept as it was read
    std::vector<std::unique_ptr<Stash>> all;
};
std::map<uint32_t, Player> g_players;   // by the unit's PlayerData (guest): the server's and the client's each
std::atomic<bool> g_pages_on{false}, g_shared_on{false}, g_shared_gold_on{true};
struct Ask {
    uint32_t command = 0, arg = 0;
    std::string text;
};
std::vector<Ask> g_asks;   // under g_view_lock
struct Window {
    uint32_t loads = 0, saves = 0, switches = 0, pages_read = 0, pages_written = 0;
} g_w;
StashView g_view;
std::atomic_flag g_view_lock = ATOMIC_FLAG_INIT;

Player *player_of(Cpu &c, uint32_t ch, bool make)
{
    if (!ch || c.read_u32(ch + kUnitType) != kPlayer)
        return nullptr;
    const uint32_t data = c.read_u32(ch + kUnitData);
    if (!data)
        return nullptr;
    auto it = g_players.find(data);
    if (it == g_players.end()) {
        if (!make)
            return nullptr;
        it = g_players.emplace(data, Player()).first;
    }
    return &it->second;
}

// ---- InfinityStash.cpp -----------------------------------------------------------------------

// firstClassicStashItem
uint32_t first_stash_item(Cpu &c, uint32_t ch)
{
    for (uint32_t item = std_call(c, kInventoryFirstItem, {c.read_u32(ch + kUnitInventory)}); item;
         item = std_call(c, kUnitNextItem, {item}))
        if ((std_call(c, kItemGetPage, {item}) & 0xff) == kStashPage)
            return item;
    return 0;
}

// endStashList
bool end_of_list(Cpu &c, uint32_t ch, Player &p, Stash *s)
{
    for (; s; s = s->next) {
        if (s->items || (s == p.current && first_stash_item(c, ch)))
            return false;
        if (!s->name.empty())
            return false;
    }
    return true;
}

Stash *last_stash(Stash *s)
{
    while (s && s->next)
        s = s->next;
    return s;
}

// addStash
Stash *add_stash(Player &p, bool shared, bool auto_index, Stash *previous)
{
    previous = last_stash(previous ? previous : shared ? p.shared : p.self);
    if (previous)
        shared = (previous->flags & kShared) != 0;
    p.all.push_back(std::make_unique<Stash>());
    Stash *s = p.all.back().get();
    s->id = shared ? p.shared_pages++ : p.self_pages++;
    if (shared)
        s->flags |= kShared;
    s->previous = previous;
    if (previous) {
        previous->next = s;
        if (auto_index) {
            if ((s->id + 1) % kPagesPerIndex == 0)
                s->flags |= kIndex;
            if ((s->id + 1) % kPagesPerIndex2 == 0)
                s->flags |= kMainIndex;
        }
    } else {
        (shared ? p.shared : p.self) = s;
        s->flags |= kIndex | kMainIndex;
    }
    return s;
}

// getStash
Stash *get_stash(Player &p, bool shared, uint32_t id)
{
    for (Stash *s = shared ? p.shared : p.self; s; s = s->next)
        if (s->id == id)
            return s;
    return nullptr;
}

// changeToSelectedStash_10: the page shown's items out of the inventory and
// into its chain, the new page's from its chain into the inventory.
int change_stash(Cpu &c, uint32_t ch, Player &p, Stash *to, bool only_items, bool client)
{
    if (!to)
        return 0;
    Stash *cur = p.current;
    if (cur == to)
        return 0;
    const uint32_t inv = c.read_u32(ch + kUnitInventory);
    for (uint32_t item = std_call(c, kInventoryFirstItem, {inv}); item;) {
        const uint32_t next = std_call(c, kUnitNextItem, {item});
        if ((std_call(c, kItemGetPage, {item}) & 0xff) == kStashPage) {
            const uint8_t keep = rd8(c, c.read_u32(item + kUnitData) + kItemData2);
            const uint32_t out = std_call(c, kInvRemoveItem, {inv, item});
            if (out) {
                wr8(c, c.read_u32(out + kUnitData) + kItemData2, keep);
                if (cur) {
                    c.write_u32(c.read_u32(out + kUnitData) + kItemNext, cur->items);
                    cur->items = out;
                }
            }
        }
        item = next;
    }
    for (uint32_t item = to->items; item; item = std_call(c, kUnitNextItem, {item})) {
        const uint32_t path = c.read_u32(item + kUnitPath);
        std_call(c, kInvAddItem, {inv, item, c.read_u32(path + 0x0c), c.read_u32(path + 0x10), 0xc, client ? 1u : 0u, kStashPage});
    }
    if (only_items)
        to->items = p.current ? p.current->items : 0;
    else
        p.current = to;
    if (p.current)
        p.current->items = 0;
    g_w.switches++;
    return 1;
}

// autoSetIndex
void auto_set_index(Stash *first)
{
    if (!first)
        return;
    for (Stash *s = first; s; s = s->next)
        if (s->flags & (kIndex | kMainIndex))
            return;
    first->flags |= kIndex | kMainIndex;
    for (Stash *s = first->next; s; s = s->next) {
        s->flags &= ~(kIndex | kMainIndex);
        if ((s->id + 1) % kPagesPerIndex == 0)
            s->flags |= kIndex;
        if ((s->id + 1) % kPagesPerIndex2 == 0)
            s->flags |= kMainIndex;
    }
}

// loadStash: 0 or the game's "unable to enter" number.
uint32_t load_stash(Cpu &c, uint32_t ch, Stash *s, uint32_t data, uint32_t size, uint32_t &at)
{
    auto u16 = [&](uint32_t o) { return (uint16_t)(rd8(c, data + o) | rd8(c, data + o + 1) << 8); };
    auto text = [&](uint32_t o) {
        std::string t;
        for (; o < size; o++) {
            const char ch8 = (char)rd8(c, data + o);
            if (!ch8)
                break;
            t += ch8;
        }
        return t;
    };
    if (at + 2 > size || u16(at) != kStashTag) {
        rt::logf("plugy stash: page %u: no ST at byte %u of %u (%04x there)", (unsigned)s->id + 1, (unsigned)at, (unsigned)size,
                 at + 2 <= size ? u16(at) : 0);
        return 7;   // bad inventory data
    }
    at += 2;
    // The flags, unless the file is of a PlugY that had none: then "JM" follows the name.
    const uint32_t len = (uint32_t)text(at).size();
    if (u16(at + len + 1) != kJmTag) {
        s->flags = c.read_u32(data + at);
        at += 4;
    }
    s->name = text(at);
    at += (uint32_t)s->name.size() + 1;
    // The count of bytes read goes to the spare words after the file's bytes (Loaded).
    struct { uint32_t va; } read = {data + size + 8};
    c.write_u32(read.va, 0);
    const uint32_t game = c.read_u32(ch + kUnitGame);
    const uint32_t ret = fast_call(c, kLoadInventory, game, ch, {data + at, 0x60, size - at, 0, read.va});
    if (ret)
        rt::logf("plugy stash: page %u: the game's reader of items gave %u (%u bytes read of %u from byte %u)", (unsigned)s->id + 1,
                 (unsigned)ret, (unsigned)c.read_u32(read.va), (unsigned)(size - at), (unsigned)at);
    uint32_t used = c.read_u32(read.va);
    if (!ret && !used) {
        // The reader gave no count. Seen only where Box86 cut the reader's
        // call short (the Linux lane's first runs; the x86 build has no pages
        // for that reason); compiled, the reader writes its count. Kept as a
        // guard, and said in the log: the page ends where the next begins
        // ("ST", its flags, a name of at most 20 characters and the items'
        // "JM"), or at the file's end.
        rt::logf("plugy stash: page %u: the game's reader gave no count of bytes; the page's end found from the file", (unsigned)s->id + 1);
        used = size - at;
        for (uint32_t o = at + 4; o + 9 <= size; o++) {
            if (u16(o) != kStashTag)
                continue;
            uint32_t n = o + 6;
            while (n < size && n < o + 27 && rd8(c, data + n) >= 0x20 && rd8(c, data + n) < 0x7f)
                n++;
            if (n + 3 <= size && rd8(c, data + n) == 0 && u16(n + 1) == kJmTag) {
                used = o - at;
                break;
            }
        }
    }
    at += used;
    g_w.pages_read++;
    return ret;
}

// loadStashList
uint32_t load_stash_list(Cpu &c, uint32_t ch, Player &p, uint32_t data, uint32_t size, uint32_t &at, bool shared)
{
    const uint32_t count = c.read_u32(data + at);
    at += 4;
    Stash *s = nullptr;
    for (uint32_t i = 0; i < count; i++) {
        s = add_stash(p, shared, false, s);
        change_stash(c, ch, p, s, false, false);
        if (const uint32_t ret = load_stash(c, ch, s, data, size, at))
            return ret;
    }
    if (!shared) {
        if (p.self)
            auto_set_index(p.self);
        else
            p.current = add_stash(p, false, true, s);
    } else {
        if (p.shared) {
            auto_set_index(p.shared);
        } else {
            s = add_stash(p, true, true, s);
            if (!p.current)
                p.current = s;
        }
    }
    change_stash(c, ch, p, shared ? p.shared : p.self, false, false);
    return 0;
}

// A buffer of the game's that grows as it is written (saveStashList's).
struct Buffer {
    Cpu &c;
    uint32_t va = 0, max = 0, size = 0;
    explicit Buffer(Cpu &cpu) : c(cpu) { va = fast_call(c, kFogMemAlloc, max = 0x4000, 0, {0, 0}); }
    ~Buffer()
    {
        if (va)
            fast_call(c, kFogMemDeAlloc, va, 0, {0, 0});
    }
    bool room(uint32_t more)
    {
        if (!va)
            return false;
        if (size + more <= max)
            return true;
        uint32_t bigger = max;
        while (size + more > bigger)
            bigger *= 2;
        const uint32_t to = fast_call(c, kFogMemAlloc, bigger, 0, {0, 0});
        if (!to)
            return false;
        std::vector<uint8_t> tmp(size);
        c.read(va, tmp.data(), size);
        c.write(to, tmp.data(), size);
        fast_call(c, kFogMemDeAlloc, va, 0, {0, 0});
        va = to;
        max = bigger;
        return true;
    }
    void put(const void *bytes, uint32_t n)
    {
        if (room(n)) {
            c.write(va + size, bytes, n);
            size += n;
        }
    }
    void u16(uint16_t v) { put(&v, 2); }
    void u32(uint32_t v) { put(&v, 4); }
};

// saveStash
void save_stash(Cpu &c, uint32_t ch, Player &p, Stash *s, Buffer &b)
{
    b.u16(kStashTag);
    b.u32(s->flags);
    const std::string name = s->name.substr(0, 20);
    b.put(name.c_str(), (uint32_t)name.size() + 1);
    b.u16(kJmTag);
    const uint32_t count_at = b.size;
    b.u16(0);
    uint16_t count = 0;
    const bool shown = p.current && s->id == p.current->id && ((s->flags ^ p.current->flags) & kShared) == 0;
    for (uint32_t item = shown ? std_call(c, kInventoryFirstItem, {c.read_u32(ch + kUnitInventory)}) : s->items; item;
         item = std_call(c, kUnitNextItem, {item})) {
        if ((std_call(c, kItemGetPage, {item}) & 0xff) != kStashPage)
            continue;
        if (!b.room(0x2000))
            break;
        b.size += std_call(c, kSaveItem, {item, b.va + b.size, b.max - b.size, 1, 1, 0});
        count++;
    }
    c.write(b.va + count_at, &count, 2);
    g_w.pages_written++;
}

// saveStashList
void save_stash_list(Cpu &c, uint32_t ch, Player &p, Stash *s, Buffer &b)
{
    const uint32_t count_at = b.size;
    b.u32(0);
    uint32_t count = 0;
    while (s) {
        save_stash(c, ch, p, s, b);
        count++;
        s = end_of_list(c, ch, p, s->next) ? nullptr : s->next;
    }
    c.write_u32(b.va + count_at, count);
}

// ---- UpdateClient.cpp: the server's word to the client ---------------------------------------

void send_update(Cpu &c, uint32_t ch, uint32_t func, uint32_t p1, uint32_t p2, uint32_t p3, const char *text)
{
    uint8_t packet[0x24] = {};   // DataPacket
    packet[0] = 0x9d;
    packet[1] = (uint8_t)func;
    packet[2] = sizeof packet;
    const uint32_t id = c.read_u32(ch + kUnitId);
    std::memcpy(packet + 0x0c, &id, 4);
    if (text) {
        std::memcpy(packet + 0x10, text, std::min<size_t>(std::strlen(text), 20));
    } else {
        std::memcpy(packet + 0x18, &p1, 4);
        std::memcpy(packet + 0x1c, &p2, 4);
        std::memcpy(packet + 0x20, &p3, 4);
    }
    const uint32_t client = fast_call(c, kGetClient, ch, 0, {0});
    if (!client)
        return;
    Below mem(c, sizeof packet);
    c.write(mem.va, packet, sizeof packet);
    const uint32_t edi = c.reg(d2rt::R_EDI);
    c.set_reg(d2rt::R_EDI, client);
    std_call(c, kSendPacket, {mem.va, sizeof packet});
    c.set_reg(d2rt::R_EDI, edi);
}

// updateSelectedStashClient
void tell_client(Cpu &c, uint32_t ch, Player &p)
{
    if (!p.current)
        return;
    send_update(c, ch, kUcSelectStash, p.current->id, p.current->flags, p.flags, nullptr);
    send_update(c, ch, kUcPageName, 0, 0, 0, p.current->name.c_str());
}

// selectStash
void select_stash(Cpu &c, uint32_t ch, Player &p, Stash *to, bool force = false)
{
    if (!to || (!force && to == p.current))
        return;
    change_stash(c, ch, p, to, false, false);
    tell_client(c, ch, p);
}

// selectNextStash, selectPreviousStash, and the others UpdateServer.cpp names.
// maxSelfPages, maxSharedPages: true, the page is the last a list may have.
std::atomic<uint32_t> g_max_own{0}, g_max_shared{0};
std::atomic<bool> g_open_shared{false}, g_auto_names{false};
bool at_limit(const Stash *s)
{
    const uint32_t max = ((s->flags & kShared) ? g_max_shared : g_max_own).load(std::memory_order_relaxed);
    return max && s->id + 1 >= max;
}

void select_next(Cpu &c, uint32_t ch, Player &p)
{
    Stash *s = p.current;
    if (!s || at_limit(s))
        return;
    s = s->next ? s->next : add_stash(p, (p.flags & kShowShared) != 0, true, s);
    select_stash(c, ch, p, s);
}
void select_previous(Cpu &c, uint32_t ch, Player &p)
{
    if (p.current)
        select_stash(c, ch, p, p.current->previous);
}
void select_index(Cpu &c, uint32_t ch, Player &p, bool forward, uint32_t flag, uint32_t every)
{
    if (forward)
        select_next(c, ch, p);
    else
        select_previous(c, ch, p);
    Stash *s = p.current;
    while (s && !(s->flags & flag))
        s = forward ? s->next : s->previous;
    if (!s) {
        s = p.current;
        if (forward) {
            while ((s->id + 1) % every != 0 && !at_limit(s))
                s = s->next ? s->next : add_stash(p, (p.flags & kShowShared) != 0, true, s);
        } else {
            while (s->previous && (s->id + 1) % every != 0)
                s = s->previous;
        }
    }
    select_stash(c, ch, p, s);
}

// insertStash: an empty page after the one shown, the pages after it one further each.
void insert_stash(Player &p)
{
    Stash *cur = p.current;
    Stash *s = add_stash(p, (cur->flags & kShared) != 0, false, cur);
    while (s->previous != cur) {
        const uint32_t shared = s->flags & kShared;
        s->flags = (s->previous->flags & ~kShared) | shared;
        s->name = s->previous->name;
        s->items = s->previous->items;
        s = s->previous;
    }
    s->flags &= ~(kIndex | kMainIndex);
    s->name.clear();
    s->items = 0;
}

// deleteStash: the page shown, if it is empty; the pages after it one nearer each.
bool delete_stash(Cpu &c, uint32_t ch, Player &p, bool client)
{
    if (first_stash_item(c, ch))
        return false;
    Stash *s = p.current;
    if (!s->next) {
        s->flags &= ~(kIndex | kMainIndex);
        s->name.clear();
        return true;
    }
    s->flags = s->next->flags;
    s->name = s->next->name;
    if (s->next->items)
        change_stash(c, ch, p, s->next, true, client);
    s = s->next;
    while (s->next) {
        s->flags = s->next->flags;
        s->name = s->next->name;
        s->items = s->next->items;
        s = s->next;
    }
    s->flags &= ~(kIndex | kMainIndex);
    s->name.clear();
    s->items = 0;
    return true;
}

// swapStash(page, toggle): the page shown's items for those of page `page` (from 0) of the same list,
// or with toggle of the other list (own for shared).
void swap_stash(Cpu &c, uint32_t ch, Player &p, uint32_t page, bool toggle)
{
    Stash *cur = p.current;
    if (!cur || page > 0xffff)
        return;
    const bool cur_shared = (cur->flags & kShared) != 0, to_shared = cur_shared != toggle;
    if (to_shared && !(p.flags & kSharedOpened))
        return;
    Stash *to = to_shared ? p.shared : p.self;
    if (!to)
        to = add_stash(p, to_shared, true, nullptr);
    for (uint32_t i = 0; i < page; i++)
        to = to->next ? to->next : add_stash(p, to_shared, false, to);
    if (to == cur)
        return;
    change_stash(c, ch, p, to, true, false);
    send_update(c, ch, kUcSelectStash, to->id, to->flags | kReserved, p.flags, nullptr);
}

// handleServerUpdate, the stash's part. me, mirror: the client's unit and its data (single player: PlugY's
// commands change the client's pages before they tell the server).
bool server_command(Cpu &c, uint32_t ch, Player &p, uint32_t command, uint32_t arg, const std::string &text, uint32_t me,
                    Player *mirror)
{
    const bool shared_on = (p.flags & kSharedOpened) != 0;
    switch (command) {
    case kSelectPrevious: select_previous(c, ch, p); return true;
    case kSelectNext: select_next(c, ch, p); return true;
    case kSelectSelf:
        if (shared_on && p.self && p.self != p.current) {
            p.flags &= ~kShowShared;
            select_stash(c, ch, p, p.self);
        }
        return true;
    case kSelectShared:
        if (shared_on && p.shared && p.shared != p.current) {
            p.flags |= kShowShared;
            select_stash(c, ch, p, p.shared);
        }
        return true;
    case kSelectPreviousIndex: select_index(c, ch, p, false, kIndex, kPagesPerIndex); return true;
    case kSelectNextIndex: select_index(c, ch, p, true, kIndex, kPagesPerIndex); return true;
    case kSelectFirst: select_stash(c, ch, p, (p.flags & kShowShared) ? p.shared : p.self); return true;
    case kSelectLast: {   // selectNext2Stash: the last page with an item
        Stash *last = nullptr;
        const uint32_t shown = first_stash_item(c, ch);
        for (Stash *s = (p.flags & kShowShared) ? p.shared : p.self; s; s = s->next)
            if (s->items || (s == p.current && shown))
                last = s;
        select_stash(c, ch, p, last ? last : (p.flags & kShowShared) ? p.shared : p.self);
        return true;
    }
    case kSelectPreviousIndex2: select_index(c, ch, p, false, kMainIndex, kPagesPerIndex2); return true;
    case kSelectNextIndex2: select_index(c, ch, p, true, kMainIndex, kPagesPerIndex2); return true;
    case kSetIndex:
    case kSetMainIndex:
    case kResetIndex:   // setCurrentStashIndex
        if (p.current) {
            p.current->flags &= ~(kIndex | kMainIndex);
            if (command != kResetIndex)
                p.current->flags |= command == kSetMainIndex ? kIndex | kMainIndex : kIndex;
            tell_client(c, ch, p);
        }
        return true;
    case kInsertPage:
        if (p.current) {
            if (mirror && mirror->current)
                insert_stash(*mirror);
            insert_stash(p);
            select_next(c, ch, p);
        }
        return true;
    case kDeletePage:   // the client's first, as PlugY's command does, and the server's if it could
        if (p.current && (!mirror || !mirror->current || delete_stash(c, me, *mirror, true))) {
            delete_stash(c, ch, p, false);
            tell_client(c, ch, p);
        }
        return true;
    case kSwapPage:
    case kTogglePage:
        swap_stash(c, ch, p, arg, command == kTogglePage);
        return true;
    case kPageName:   // renameCurrentStash
        if (p.current) {
            p.current->name = text.substr(0, 20);
            tell_client(c, ch, p);
        }
        return true;
    case kPutGold:
    case kTakeGold: {   // putGold, takeGold: all that fits (arg 0) or arg at most
        if (!(p.flags & kSharedOpened) || !g_shared_gold_on.load(std::memory_order_relaxed))
            return true;
        const uint32_t gold = std_call(c, kGetPlayerStat, {ch, kStatGold, 0});
        uint32_t n;
        if (command == kPutGold) {
            n = std::min(gold, 0xffffffffu - p.shared_gold);
        } else {
            const uint32_t max = std_call(c, kGetMaxGold, {ch});
            n = std::min(max > gold ? max - gold : 0, p.shared_gold);
        }
        if (arg && n > arg)
            n = arg;
        std_call(c, kAddPlayerStat, {ch, kStatGold, command == kPutGold ? 0u - n : n, 0});
        p.shared_gold = command == kPutGold ? p.shared_gold + n : p.shared_gold - n;
        send_update(c, ch, kUcSharedGold, p.shared_gold, 0, 0, nullptr);
        return true;
    }
    default: return false;
    }
}

// ---- the files (ExtendedSaveFile.cpp, SharedSaveFile.cpp) -------------------------------------

// The game's save folder and a name in it, as a host path.
bool save_file_path(Cpu &c, const std::string &name, bool write, std::string &host)
{
    Below mem(c, 512);
    wr8(c, mem.va, 0);
    fast_call(c, kFogGetSavePath, mem.va, 512 - 40, {});
    std::string guest;
    for (uint32_t i = 0; i < 512; i++) {
        const char ch8 = (char)rd8(c, mem.va + i);
        if (!ch8)
            break;
        guest += ch8;
    }
    return rt::host_path(guest + name, write, host);
}

std::string player_name(Cpu &c, uint32_t ch)
{
    const uint32_t data = c.read_u32(ch + kUnitData);
    std::string name;
    for (uint32_t i = 0; i < 16; i++) {
        const char ch8 = (char)rd8(c, data + i);
        if (!ch8)
            break;
        name += ch8;
    }
    return name;
}

bool read_file(Cpu &c, const std::string &name, std::vector<uint8_t> &bytes)
{
    std::string host;
    if (!save_file_path(c, name, false, host))
        return false;
    FILE *f = std::fopen(host.c_str(), "rb");
    if (!f)
        return false;
    std::fseek(f, 0, SEEK_END);
    const long n = std::ftell(f);
    std::fseek(f, 0, SEEK_SET);
    bytes.resize(n > 0 ? (size_t)n : 0);
    const bool ok = bytes.empty() || std::fread(bytes.data(), 1, bytes.size(), f) == bytes.size();
    std::fclose(f);
    return ok;
}

// The whole of a buffer to <name>, by way of <temp> beside it.
bool write_file(Cpu &c, const std::string &temp, const std::string &name, Buffer &b)
{
    std::string host_temp, host;
    if (!save_file_path(c, temp, true, host_temp) || !save_file_path(c, name, true, host))
        return false;
    std::vector<uint8_t> bytes(b.size);
    c.read(b.va, bytes.data(), b.size);
    FILE *f = std::fopen(host_temp.c_str(), "wb");
    if (!f)
        return false;
    const bool ok = std::fwrite(bytes.data(), 1, bytes.size(), f) == bytes.size();
    std::fclose(f);
    if (!ok)
        return false;
    std::remove(host.c_str());
    return std::rename(host_temp.c_str(), host.c_str()) == 0;
}

// A file's bytes in the game's memory, for the game's reader of items.
// readSharedSaveFile's and writeSharedSaveFile's name: a hardcore character's shared stash is a file of
// its own (PlugY's SeparateHardcoreStash, its default), by the game's mark of a hardcore client.
std::string shared_file(Cpu &c, uint32_t ch, const char *ext)
{
    const uint32_t client = fast_call(c, kGetClient, ch, 0, {0});
    uint16_t flags = 0;
    if (client)
        c.read(client + kClientFlags, &flags, 2);
    return std::string((flags & 4) ? "_LOD_HC_" : "_LOD_") + "SharedStashSave" + ext;
}

struct Loaded {
    Cpu &c;
    uint32_t va = 0, size = 0;
    Loaded(Cpu &cpu, const std::vector<uint8_t> &bytes) : c(cpu), size((uint32_t)bytes.size())
    {
        va = fast_call(c, kFogMemAlloc, size + 16, 0, {0, 0});
        if (va)
            c.write(va, bytes.data(), size);
    }
    ~Loaded()
    {
        if (va)
            fast_call(c, kFogMemDeAlloc, va, 0, {0, 0});
    }
};

// What a page holds, to compare two pages: each item's class, place and
// quality, sorted. (Not the items' saved bytes: an item taken out of the
// inventory does not save as it did in it.)
std::vector<std::string> page_items(Cpu &c, uint32_t first, bool in_inventory)
{
    std::vector<std::string> out;
    int guard = 0;
    for (uint32_t item = first; item && guard < 512; item = std_call(c, kUnitNextItem, {item}), guard++) {
        if (in_inventory && (std_call(c, kItemGetPage, {item}) & 0xff) != kStashPage)
            continue;
        const uint32_t path = c.read_u32(item + kUnitPath), data = c.read_u32(item + kUnitData);
        char key[64];
        std::snprintf(key, sizeof key, "%u@%u,%u q%u", (unsigned)c.read_u32(item + 4), path ? (unsigned)c.read_u32(path + 0x0c) : 0,
                      path ? (unsigned)c.read_u32(path + 0x10) : 0, data ? (unsigned)c.read_u32(data) : 0);
        out.push_back(key);
    }
    std::sort(out.begin(), out.end());
    return out;
}

std::map<std::string, std::vector<uint8_t>> g_written;   // (see unchanged, below)
uint32_t g_writes_spared = 0;

// LoadSPCustomData: 0, or the game's "unable to enter" number. given: LoadMPCustomData's, the .d2x a
// console sent to the host (issue #178); null: the file beside the save. The shared stash is single
// player's alone.
uint32_t load_custom_data(Cpu &c, uint32_t ch, const std::vector<uint8_t> *given = nullptr)
{
    if (!g_pages_on.load(std::memory_order_relaxed))
        return 0;
    if (!ch || c.read_u32(ch + kUnitType) != kPlayer)
        return 0;
    const uint32_t game = c.read_u32(ch + kUnitGame);
    if (!game || !c.read_u32(game + kGameIsLod))
        return 0;
    Player *p = player_of(c, ch, true);
    if (!p)
        return 0;
    const std::string name = player_name(c, ch);
    g_written.clear();   // (what is on the card is read anew: nothing is taken for written)
    g_w.loads++;
    // The .d2s's own stash is in the inventory now. PlugY drops it when the
    // .d2x has pages (the first change of page has no page to give the items
    // to), trusting the .d2x to hold the same page. Here the character may
    // have been played with the pages off since, and then it does not: the
    // items are kept in a page of their own (`kept`), and after the load
    // become a new last page unless a page read holds just the same items.
    Stash kept;
    p->current = &kept;
    // readExtendedSaveFile, loadExtendedSaveFile
    {
        std::vector<uint8_t> bytes;
        if (given)
            bytes = *given;
        if (given ? bytes.size() < 14 : !read_file(c, name + ".d2x", bytes)) {
            bytes.assign(14, 0);
            std::memcpy(bytes.data(), &kFileExtended, 4);
            std::memcpy(bytes.data() + 4, &kVersion01, 2);
        }
        Loaded data(c, bytes);
        if (!data.va || data.size < 14)
            return 9;
        if (c.read_u32(data.va) != kFileExtended || (uint16_t)c.read_u32(data.va + 4) != kVersion01)
            return 9;   // bad header
        p->players_command = rd8(c, data.va + 6);
        uint32_t at = 10;
        if (const uint32_t ret = load_stash_list(c, ch, *p, data.va, data.size, at, false))
            return ret;
        p->flags |= kSelfOpened;
    }
    // readSharedSaveFile, loadSharedSaveFile
    if (!given && g_shared_on.load(std::memory_order_relaxed)) {
        std::vector<uint8_t> bytes;
        if (!read_file(c, shared_file(c, ch, ".sss"), bytes)) {
            bytes.assign(14, 0);
            std::memcpy(bytes.data(), &kFileShared, 4);
            std::memcpy(bytes.data() + 4, &kVersion02, 2);
        }
        Loaded data(c, bytes);
        if (!data.va || data.size < 10 || c.read_u32(data.va) != kFileShared)
            return 9;
        uint32_t at = 4;
        const uint16_t version = (uint16_t)c.read_u32(data.va + at);
        at += 2;
        if (version == kVersion02) {
            p->shared_gold = c.read_u32(data.va + at);
            at += 4;
        } else if (version != kVersion01) {
            return 9;
        }
        if (const uint32_t ret = load_stash_list(c, ch, *p, data.va, data.size, at, true))
            return ret;
        p->flags |= kSharedOpened;
    }
    if (kept.items) {
        const std::vector<std::string> mine = page_items(c, kept.items, false);
        bool held = false;
        for (Stash *list : {p->self, p->shared})
            for (Stash *s = list; s && !held; s = s->next)
                held = mine == (s == p->current ? page_items(c, std_call(c, kInventoryFirstItem, {c.read_u32(ch + kUnitInventory)}), true)
                                                : page_items(c, s->items, false));
        if (!held) {
            Stash *s = add_stash(*p, false, false, nullptr);
            s->items = kept.items;
            s->name = "from the save";
            rt::logf("plugy stash: %s's own stash (%u items) is in no page of its .d2x: kept as page %u", name.c_str(),
                     (unsigned)mine.size(), (unsigned)s->id + 1);
        }
    }
    rt::logf("plugy stash: %s entered with %u pages of its own%s", name.c_str(), (unsigned)p->self_pages,
             (p->flags & kSharedOpened) ? (", " + std::to_string(p->shared_pages) + " shared").c_str() : "");
    return 0;
}

// saveExtendedSaveFile's bytes: the .d2x of a player whose pages are open; empty: none.
std::vector<uint8_t> extended_bytes(Cpu &c, uint32_t ch)
{
    std::vector<uint8_t> out;
    Player *p = player_of(c, ch, false);
    if (!p || !(p->flags & kSelfOpened))
        return out;
    Buffer b(c);
    b.u32(kFileExtended);
    b.u16(kVersion01);
    b.u32(p->players_command);
    save_stash_list(c, ch, *p, p->self, b);
    out.resize(b.size);
    c.read(b.va, out.data(), b.size);
    return out;
}

// What was last written of each file, by its name: the pages are saved with every save of the
// character, each 10 to 45 seconds while a game is played, and the card is written only when they have
// changed since (a write is a tenth of a second and more of the frame's thread).
bool unchanged(Cpu &c, const std::string &file, const Buffer &b)
{
    std::vector<uint8_t> now(b.size);
    c.read(b.va, now.data(), b.size);
    auto it = g_written.find(file);
    if (it != g_written.end() && it->second == now) {
        g_writes_spared++;
        return true;
    }
    if (g_written.size() > 8)
        g_written.clear();
    g_written[file] = std::move(now);
    return false;
}

// SaveSPPlayerCustomData
void save_custom_data(Cpu &c, uint32_t ch)
{
    Player *p = player_of(c, ch, false);
    if (!p)
        return;
    const uint32_t game = c.read_u32(ch + kUnitGame);
    if (!game || !c.read_u32(game + kGameIsLod))
        return;
    const std::string name = player_name(c, ch);
    if (p->flags & kSelfOpened) {   // saveExtendedSaveFile, writeExtendedSaveFile
        Buffer b(c);
        b.u32(kFileExtended);
        b.u16(kVersion01);
        b.u32(p->players_command);
        save_stash_list(c, ch, *p, p->self, b);
        if (!unchanged(c, name + ".d2x", b) && !write_file(c, name + ".d2~", name + ".d2x", b)) {
            g_written.erase(name + ".d2x");
            rt::logf("plugy stash: %s.d2x could not be written", name.c_str());
        }
    }
    if (p->flags & kSharedOpened) {   // saveSharedSaveFile, writeSharedSaveFile
        Buffer b(c);
        b.u32(kFileShared);
        if (p->shared_gold) {
            b.u16(kVersion02);
            b.u32(p->shared_gold);
        } else {
            b.u16(kVersion01);
        }
        save_stash_list(c, ch, *p, p->shared, b);
        const std::string file = shared_file(c, ch, ".sss");
        if (!unchanged(c, file, b) && !write_file(c, shared_file(c, ch, ".ss~"), file, b)) {
            g_written.erase(file);
            rt::logf("plugy stash: the shared stash could not be written");
        }
    }
    g_w.saves++;
}

// ---- the natives -----------------------------------------------------------------------------

// 0x53447a's stub: LoadSPCustomData(char), the game's own load having given 0.
// 0x5336c5, the loader's call of 0x555600 (ecx the game, edx the item) for an item it could not place:
// the item is destroyed as the game has it, and counted.
std::atomic<uint32_t> g_unplaced{0};
std::vector<std::string> g_notice;   // under g_view_lock
uint32_t unplaced_native(Cpu &c)
{
    const uint32_t game = c.reg(d2rt::R_ECX), item = c.reg(d2rt::R_EDX);
    Saved keep(c);
    g_unplaced.fetch_add(1, std::memory_order_relaxed);
    rt::logf("plugy: the game's loader has no place for an item (class %u): it is not kept", item ? (unsigned)c.read_u32(item + kUnitClass) : 0u);
    return fast_call(c, kDestroyItem, game, item, {});
}

uint32_t load_native(Cpu &c)
{
    Saved keep(c);
    const uint32_t ch = c.arg(0);
    uint32_t ret = load_custom_data(c, ch);
    const uint32_t lost = g_unplaced.exchange(0, std::memory_order_relaxed);
    if (!ret && lost) {
        // Nothing is written by a load that fails: the save still holds every item.
        const std::string name = ch ? player_name(c, ch) : std::string("The character");
        rt::logf("plugy: %s is not loaded: %u of its items had no place (the big stash's squares with the big stash off?)", name.c_str(),
                 (unsigned)lost);
        std::vector<std::string> notice = {name + " was not loaded.",
                                           std::to_string(lost) + (lost == 1 ? " item has" : " items have") + " no place in the stash:",
                                           "the game would destroy " + std::string(lost == 1 ? "it." : "them."),
                                           "Turn on \"PlugY: big stash\" (INFO,",
                                           "options, gameplay), restart, and move",
                                           "the items out of its extra squares."};
        while (g_view_lock.test_and_set(std::memory_order_acquire)) {}
        g_notice = notice;
        g_view_lock.clear(std::memory_order_release);
        ret = kLoadRefused;
    }
    return ret;
}

// 0x5324ec, the call of 0x532240 (D2SaveSPChar): caller_SaveSPPlayerCustomData_114.
uint32_t save_native(Cpu &c)
{
    const uint32_t game = c.reg(d2rt::R_ECX), ch = c.reg(d2rt::R_EDX), a = c.arg(0), b = c.arg(1);
    Saved keep(c);
    // PlugY's stub leaves its files out when the second argument is 0, and so did the port. That is the
    // game's own save every five minutes or so while it is played (Save and Exit Game's has 1): the .d2s
    // is written either way, and a game that then ended otherwise than by Save and Exit Game (two "ran
    // out of memory" on a console, 2026-12-05 and -06) left a .d2s of its last minutes beside a .d2x of
    // the session before; what had been put on the other pages since was in neither. Both, always.
    save_custom_data(c, ch);
    return fast_call(c, kSaveSPChar, game, ch, {a, b});
}

// 0x6220dd, the call of 0x40b480 that frees a unit's PlayerData: free_PlayerCustomData.
uint32_t free_native(Cpu &c)
{
    const uint32_t pool = c.reg(d2rt::R_ECX), data = c.reg(d2rt::R_EDX), a = c.arg(0), b = c.arg(1), d = c.arg(2);
    Saved keep(c);
    g_players.erase(data);
    return fast_call(c, kFreeMem, pool, data, {a, b, d});
}

// getNextItemToFree: after a unit's last item, the items of its pages not shown.
uint32_t next_item_to_free(Cpu &c, uint32_t ch, uint32_t item)
{
    if (const uint32_t next = std_call(c, kUnitNextItem, {item}))
        return next;
    Player *p = player_of(c, ch, false);
    if (!p)
        return 0;
    for (Stash *s = p->self; s; s = s->next)
        if (s->items) {
            const uint32_t first = s->items;
            s->items = 0;
            return first;
        }
    for (Stash *s = p->shared; s; s = s->next)
        if (s->items) {
            const uint32_t first = s->items;
            s->items = 0;
            return c.read_u32(first + kUnitType) == kItem ? first : 0;
        }
    return 0;
}
// 0x555b34 (the server's, the unit at [ebp-8]) and 0x466d02 (the client's, [ebp-4]): calls of 0x63dfa0.
uint32_t next_item_server_native(Cpu &c)
{
    const uint32_t item = c.arg(0), ch = c.read_u32(c.reg(d2rt::R_EBP) - 8);
    Saved keep(c);
    return next_item_to_free(c, ch, item);
}
uint32_t next_item_client_native(Cpu &c)
{
    const uint32_t item = c.arg(0), ch = c.read_u32(c.reg(d2rt::R_EBP) - 4);
    Saved keep(c);
    return next_item_to_free(c, ch, item);
}

// carry1Limit: one of a unique item that says so (a charm) carried, counted without the stash. An item
// going anywhere but the stash is checked against the inventory by the game's own check (0x55ca40: the
// item on the stack, its ItemsBIN in ebx, the inventory's first item in eax; ret 4), which the fourth
// site makes pass over the items in the stash. Off (0, the game's own rule) with the pages off.
uint32_t carry1_native(Cpu &c)
{
    const uint32_t ch = c.arg(0), given = c.arg(1), id = c.arg(2), page = c.arg(3) & 0xff;
    Saved keep(c);
    if (!g_pages_on.load(std::memory_order_relaxed) || !ch || page == kStashPage)
        return 0;
    const uint32_t item = given ? given : fast_call(c, kGameGetObject, c.read_u32(ch + kUnitGame), kItem, {id});
    if (!item || std_call(c, kItemQuality, {item}) != kQualityUnique)
        return 0;
    const int32_t unique = (int32_t)std_call(c, kItemUniqueId, {item});
    const uint32_t tables = c.read_u32(kDataTablesVa);
    if (!tables || unique < 0 || (uint32_t)unique >= c.read_u32(tables + kTablesUniqueCount))
        return 0;
    if (!(rd8(c, c.read_u32(tables + kTablesUniques) + (uint32_t)unique * kUniqueSize + kUniqueFlag) & kUniqueCarry1))
        return 0;
    const uint32_t bin = std_call(c, kItemsBin, {c.read_u32(item + kUnitClass)});
    const uint32_t first = std_call(c, kInventoryFirstItem, {c.read_u32(ch + kUnitInventory)});
    if (!bin || !first)
        return 0;
    c.set_reg(d2rt::R_EBX, bin);
    c.set_reg(d2rt::R_EAX, first);
    return std_call(c, kVerifyCarry1, {item});
}
// caller_carry1OutOfStash: the game's check passes over an item in the stash (1).
uint32_t in_stash_native(Cpu &c)
{
    const uint32_t item = c.arg(0);
    Saved keep(c);
    return g_pages_on.load(std::memory_order_relaxed) && (std_call(c, kItemGetPage, {item}) & 0xff) == kStashPage;
}

// getNextItemForSet, initGetNextItemForSet (Interface_Stash.cpp): the client's count of a set's items
// the character has (their names in green) goes on through the pages not shown, the shared ones too.
Stash *g_set_stash = nullptr;
uint32_t g_set_seen = 0;
uint32_t next_item_for_set(Cpu &c, uint32_t item)
{
    if (const uint32_t next = item ? std_call(c, kUnitNextItem, {item}) : 0)
        return next;
    const uint32_t ch = c.read_u32(kClientPlayerVa);
    Player *p = ch && g_pages_on.load(std::memory_order_relaxed) ? player_of(c, ch, false) : nullptr;
    if (!p)
        return 0;
    for (;;) {
        if (g_set_stash) {
            g_set_stash = g_set_stash->next;
        } else if (g_set_seen < 2) {
            g_set_stash = g_set_seen++ == 0 ? p->self : p->shared;
        } else {
            return 0;
        }
        if (g_set_stash && g_set_stash->items)
            return g_set_stash->items;
    }
}
uint32_t set_first_native(Cpu &c)
{
    const uint32_t inv = c.arg(0);
    Saved keep(c);
    g_set_stash = nullptr;
    g_set_seen = 0;
    const uint32_t item = std_call(c, kInventoryFirstItem, {inv});
    return item ? item : next_item_for_set(c, 0);
}
uint32_t set_next_native(Cpu &c)
{
    const uint32_t item = c.arg(0);
    Saved keep(c);
    return next_item_for_set(c, item);
}

// getStashFromItem
Stash *stash_of_item(Cpu &c, uint32_t ch, Player &p, uint32_t item)
{
    for (Stash *list : {p.self, p.shared})
        for (Stash *s = list; s; s = s->next)
            for (uint32_t i = s == p.current ? std_call(c, kInventoryFirstItem, {c.read_u32(ch + kUnitInventory)}) : s->items; i;
                 i = std_call(c, kUnitNextItem, {i}))
                if (i == item)
                    return s;
    return nullptr;
}

// 0x5978f3 and 0x597943, calls of 0x552f60 (the server's unit by id): updateItem.
// An item of a page not shown has its page shown first.
uint32_t update_item_native(Cpu &c)
{
    const uint32_t game = c.reg(d2rt::R_ECX), type = c.reg(d2rt::R_EDX), id = c.arg(0), ch = c.reg(d2rt::R_EDI);
    Saved keep(c);
    const uint32_t item = fast_call(c, kGameGetObject, game, type, {id});
    Player *p = item ? player_of(c, ch, false) : nullptr;
    if (p && c.read_u32(game + kGameIsLod) && (std_call(c, kItemGetPage, {item}) & 0xff) == kStashPage) {
        Stash *s = stash_of_item(c, ch, *p, item);
        if (!s)
            return 0;
        select_stash(c, ch, *p, s, s->id == 0);
    }
    return item;
}

// 0x539a20's stub: updateClientPlayerOnLoading(char).
uint32_t on_loading_native(Cpu &c)
{
    const uint32_t ch = c.arg(0);
    Saved keep(c);
    Player *p = player_of(c, ch, false);
    if (!p)
        return 0;
    const uint32_t game = c.read_u32(ch + kUnitGame);
    if (game && c.read_u32(game + kGameIsLod)) {
        // updateClientPlayerOnLoading: the shared pages first if asked for (OpenSharedStashOnLoading).
        const bool shared = g_open_shared.load(std::memory_order_relaxed) && (p->flags & kSharedOpened) && p->shared;
        p->flags = shared ? p->flags | kShowShared : p->flags & ~kShowShared;
        select_stash(c, ch, *p, shared ? p->shared : p->self, true);
    }
    send_update(c, ch, kUcSharedGold, p->shared_gold, 0, 0, nullptr);
    return 0;
}

// 0x45ec99's stub: handleClientUpdate(packet). 1: the message was PlugY's.
uint32_t client_update_native(Cpu &c)
{
    const uint32_t packet = c.arg(0);
    Saved keep(c);
    const uint32_t func = rd8(c, packet + 1);
    const uint32_t ch = c.read_u32(kClientPlayerVa);
    if (func < kUcSelectStash || func > kUcPageName || !ch)
        return 0;
    Player *p = player_of(c, ch, true);
    if (!p)
        return 0;
    if (func == kUcSelectStash) {   // setSelectedStashClient
        const uint32_t id = c.read_u32(packet + 0x18), flags = c.read_u32(packet + 0x1c);
        const bool shared = (flags & kShared) != 0;
        Stash *s = get_stash(*p, shared, id);
        if (!s)
            do
                s = add_stash(*p, shared, false, s);
            while (s->id < id);
        s->flags = flags;
        change_stash(c, ch, *p, s, (flags & kReserved) != 0, true);
        p->flags = c.read_u32(packet + 0x20);
    } else if (func == kUcSharedGold) {
        p->shared_gold = c.read_u32(packet + 0x18);
    } else if (p->current) {   // UC_PAGE_NAME: renameCurrentStash
        char name[21] = {};
        c.read(packet + 0x10, name, 20);
        p->current->name = name;
    }
    // What the bottom screen's controls show.
    StashView v;
    v.active = true;
    v.has_shared = (p->flags & kSharedOpened) != 0;
    v.shared_gold = p->shared_gold;
    if (p->current) {
        v.shared = (p->current->flags & kShared) != 0;
        v.page = p->current->id;
        v.index = (p->current->flags & kIndex) != 0;
        v.main_index = (p->current->flags & kMainIndex) != 0;
        v.name = p->current->name;
    }
    while (g_view_lock.test_and_set(std::memory_order_acquire)) {}
    g_view = v;
    g_view_lock.clear(std::memory_order_release);
    return 1;
}

// ---- a character's .d2x between a console and its host (issue #178) ---------------------------
// LoadPlayerData.cpp's and SavePlayerData.cpp's multiplayer sites. A console that joins a game sends its
// .d2x to the host with its .d2s, in pieces of the game's own packet for that (0x6c) marked as PlugY's by
// the size's top bit; the host's server loads the pages from it when it builds the player. At each save
// the host sends the .d2x back before the .d2s (0xb3, marked the same), and the console writes it beside
// its save when the .d2s that follows has arrived whole. The shared stash stays at home: single player's.
//
// A host without these sites takes a marked 0x6c for a save too big and stops; a console sends none
// unless its pages are on, and joined they are on only by the host's hello (play_options.h).
constexpr uint32_t kSendToServerData = 0x0052ae50;   // (size, 0, data): ret 0xc; the client's
constexpr uint32_t kSendToClientData = 0x0052b330;   // (0, client id, data, size): ret 0x10; the server's
constexpr uint32_t kReceivePacket = 0x0045c850;      // (ecx packet, edx size): the client's reader of 0xaf..0xb4
constexpr uint32_t kClientCharName = 0x007a05c4;     // the name of the character the client plays
constexpr uint32_t kClientId = 0x00, kClientSave = 0x17c;   // NetClient: its id; the .d2s being sent to it
constexpr uint32_t kCustomMark = 0x80000000u, kPiece = 0xfe;
struct Upload {   // the host's, by client: a .d2x arriving
    std::vector<uint8_t> bytes;
    uint32_t size = 0;
    bool complete = false;
};
struct Download {   // the host's, by client: a .d2x to send before the next .d2s
    std::vector<uint8_t> bytes;
    uint32_t at = 0;
};
std::map<uint32_t, Upload> g_uploads;
std::map<uint32_t, Download> g_downloads;
struct Received {   // the console's: the .d2x the host is sending
    std::vector<uint8_t> bytes;
    uint32_t size = 0;
} g_received;
bool g_sent_pages = false;   // the console sent its .d2x for the game it is in: what comes back is written

// 0x47807d, the client's call of the save path (0x407050) where it reads the .d2s to send: SendSaveFiles.
uint32_t send_files_native(Cpu &c)
{
    const uint32_t buf = c.reg(d2rt::R_ECX), size = c.reg(d2rt::R_EDX);
    Saved keep(c);
    const uint32_t r = fast_call(c, kFogGetSavePath, buf, size, {});
    g_sent_pages = false;
    g_received = Received();
    if (!g_pages_on.load(std::memory_order_relaxed) || !rt::net_role())
        return r;
    std::string name;
    for (uint32_t i = 0; i < 16; i++) {
        const char ch8 = (char)rd8(c, kClientCharName + i);
        if (!ch8)
            break;
        name += ch8;
    }
    std::vector<uint8_t> bytes;
    if (name.empty() || !read_file(c, name + ".d2x", bytes) || bytes.size() < 14) {
        bytes.assign(14, 0);   // none yet: an empty one, as PlugY sends
        std::memcpy(bytes.data(), &kFileExtended, 4);
        std::memcpy(bytes.data() + 4, &kVersion01, 2);
    }
    Below mem(c, 0x110);
    for (uint32_t at = 0; at < bytes.size();) {
        const uint32_t n = std::min<uint32_t>((uint32_t)bytes.size() - at, kPiece);
        uint8_t pack[8 + kPiece] = {};
        pack[0] = 0x6c;
        pack[1] = (uint8_t)(n + 1);
        const uint32_t total = (uint32_t)bytes.size() | kCustomMark;
        std::memcpy(pack + 2, &total, 4);
        pack[6] = 0;   // the .d2x (1: PlugY's shared stash, not sent)
        std::memcpy(pack + 7, bytes.data() + at, n);
        c.write(mem.va, pack, n + 8);
        std_call(c, kSendToServerData, {n + 8, 0, mem.va});
        at += n;
    }
    g_sent_pages = true;
    rt::logf("plugy stash: %s's .d2x sent to the host (%u bytes)", name.c_str(), (unsigned)bytes.size());
    return r;
}

// 0x53f114, the server's handler of a client's packets 0x67..0x70 (esi: the client's id, then the
// packet): ReceiveSaveFiles. eax as the code replaced leaves it (the packet's number), past the
// handler's cases for a piece taken here.
uint32_t receive_files_native(Cpu &c)
{
    const uint32_t esi = c.reg(d2rt::R_ESI);
    const uint32_t client = c.read_u32(esi), msg = esi + 4;
    uint32_t id = rd8(c, msg);
    const uint32_t total = c.read_u32(msg + 2);
    if (id == 0x6c && (total & kCustomMark)) {
        const uint32_t n = rd8(c, msg + 1), type = rd8(c, msg + 6), size = total & ~kCustomMark;
        if (type == 0 && n >= 1 && size <= 0x400000) {
            Upload &u = g_uploads[client];
            if (u.complete || u.size != size) {
                u = Upload();
                u.size = size;
            }
            std::vector<uint8_t> piece(n - 1);
            c.read(msg + 7, piece.data(), piece.size());
            u.bytes.insert(u.bytes.end(), piece.begin(), piece.end());
            if (u.bytes.size() >= u.size) {
                u.bytes.resize(u.size);
                u.complete = true;
                rt::logf("plugy stash: client %u's .d2x arrived (%u bytes)", (unsigned)client, (unsigned)u.size);
            }
        }
        id = 0x6c + 10;   // no case of the handler's
    }
    return id;
}

// 0x534572's stubs, in the server's load of a network game's character: LoadMPCustomData(char). 0, or
// the game's "unable to enter" number.
uint32_t load_mp_native(Cpu &c)
{
    Saved keep(c);
    const uint32_t ch = c.arg(0);
    const uint32_t client = ch ? fast_call(c, kGetClient, ch, 0, {0}) : 0;
    if (!client)
        return 0;
    const uint32_t id = c.read_u32(client + kClientId);
    const auto it = g_uploads.find(id);
    // The host's pages off, or a console that sent none (its own off, or not this port): the game's own stash.
    if (!g_pages_on.load(std::memory_order_relaxed) || it == g_uploads.end() || !it->second.complete) {
        g_uploads.erase(id);
        return 0;
    }
    const std::vector<uint8_t> bytes = std::move(it->second.bytes);
    g_uploads.erase(it);
    uint32_t ret = load_custom_data(c, ch, &bytes);
    if (ret)
        rt::logf("plugy stash: client %u's pages could not be loaded (%u)", (unsigned)id, (unsigned)ret);
    const uint32_t lost = g_unplaced.exchange(0, std::memory_order_relaxed);
    if (!ret && lost) {
        rt::logf("plugy: %s is not let in: %u of its items had no place", player_name(c, ch).c_str(), (unsigned)lost);
        ret = kLoadRefused;
    }
    return ret;
}

// 0x532398, in the server's save of a network game's character (ebx the character, esi its client),
// after the .d2s is written to its buffer: SendSaveFilesToSave. edi as the code replaced loads it.
uint32_t save_mp_native(Cpu &c)
{
    const uint32_t ch = c.reg(d2rt::R_EBX), client = c.reg(d2rt::R_ESI), ebp = c.reg(d2rt::R_EBP);
    {
        Saved keep(c);
        std::vector<uint8_t> bytes = extended_bytes(c, ch);
        if (!bytes.empty() && client) {
            Download &d = g_downloads[c.read_u32(client + kClientId)];
            d.bytes = std::move(bytes);
            d.at = 0;
            g_w.saves++;
        }
    }
    return c.read_u32(ebp - 0x2008);   // what the code replaced loads into edi (the stub moves it there)
}

// 0x52e13e, the server's sender of a .d2s to a client (esi), a piece each time its count runs out:
// ManageNextPacketToSend. A piece of the .d2x goes first while there is one, the game's own then
// skipped (ecx 0); else ecx is the .d2s, as the code replaced loads it.
uint32_t send_next_native(Cpu &c)
{
    const uint32_t client = c.reg(d2rt::R_ESI);
    const uint32_t id = c.read_u32(client + kClientId);
    const auto it = g_downloads.find(id);
    if (it == g_downloads.end())
        return c.read_u32(client + kClientSave);   // (the stub moves the answer to ecx)
    {
        Saved keep(c);
        Download &d = it->second;
        const uint32_t n = std::min<uint32_t>((uint32_t)d.bytes.size() - d.at, kPiece);
        uint8_t pack[9 + kPiece] = {};
        pack[0] = 0xb3;
        pack[1] = (uint8_t)(n + 1);
        pack[2] = d.at == 0;   // the first piece
        const uint32_t total = (uint32_t)d.bytes.size() | kCustomMark;
        std::memcpy(pack + 3, &total, 4);
        pack[7] = 0;   // the .d2x
        std::memcpy(pack + 8, d.bytes.data() + d.at, n);
        Below mem(c, 0x110);
        c.write(mem.va, pack, n + 8);
        std_call(c, kSendToClientData, {0, id, mem.va, n + 8});
        d.at += n;
        if (d.at >= d.bytes.size())
            g_downloads.erase(it);
    }
    return 0;
}

// 0x44c70c, the client's call of its reader of the server's packets (0x45c850; ecx the packet, edx its
// size or -1): ReceiveSaveFilesToSave. A piece of the .d2x is kept and the packet is the game's no more.
uint32_t receive_native(Cpu &c)
{
    const uint32_t msg = c.reg(d2rt::R_ECX), size = c.reg(d2rt::R_EDX);
    Saved keep(c);
    if (size != 0xffffffffu && msg && rd8(c, msg) == 0xb3 && (c.read_u32(msg + 3) & kCustomMark)) {
        const uint32_t n = rd8(c, msg + 1), total = c.read_u32(msg + 3) & ~kCustomMark;
        if (rd8(c, msg + 7) == 0 && n >= 1 && total <= 0x400000) {
            if (rd8(c, msg + 2) || g_received.size != total) {
                g_received = Received();
                g_received.size = total;
            }
            std::vector<uint8_t> piece(n - 1);
            c.read(msg + 8, piece.data(), piece.size());
            g_received.bytes.insert(g_received.bytes.end(), piece.begin(), piece.end());
        }
        return 1;
    }
    return fast_call(c, kReceivePacket, msg, size, {});
}

// 0x45c565's stubs, where the client has a .d2s from the server whole and checks it before writing it:
// SaveMPPlayerCustomData. The .d2x that came before it is written beside the save.
uint32_t save_client_native(Cpu &c)
{
    const uint32_t eax = c.reg(d2rt::R_EAX);   // the .d2s, which the code after the stubs reads
    Saved keep(c);
    if (!g_sent_pages || !g_received.size || g_received.bytes.size() < g_received.size)
        return eax;
    std::string name;
    for (uint32_t i = 0; i < 16; i++) {
        const char ch8 = (char)rd8(c, kClientCharName + i);
        if (!ch8)
            break;
        name += ch8;
    }
    std::string host_temp, host;
    if (!name.empty() && save_file_path(c, name + ".d2~", true, host_temp) && save_file_path(c, name + ".d2x", true, host)) {
        FILE *f = std::fopen(host_temp.c_str(), "wb");
        const bool ok = f && std::fwrite(g_received.bytes.data(), 1, g_received.size, f) == g_received.size;
        if (f)
            std::fclose(f);
        if (ok) {
            std::remove(host.c_str());
            std::rename(host_temp.c_str(), host.c_str());
            rt::host_path_changed(host);
            rt::logf("plugy stash: %s.d2x written from the host's (%u bytes)", name.c_str(), (unsigned)g_received.size);
        } else {
            rt::logf("plugy stash: %s.d2x could not be written", name.c_str());
        }
    }
    g_received = Received();
    return eax;
}

// ---- UpdateServer.cpp over the network (issue #178) -------------------------------------------
// In a network game a console's commands reach the server as PlugY's do: the game's button packet
// (0x3a) with a command past the game's own stat numbers and one byte of argument. The server's handler
// of that packet (0x54bd10) asks the native below with the player's unit, whichever console's it is.
//
// The port's own, in PlugY's unused numbers: an argument past one byte is sent first, most significant
// byte first (kArgByte3..1); a text goes a character a packet under its command, a zero ending it, as
// PlugY's rename does. What a player has sent so far is kept by its unit, not once for the process.
constexpr uint32_t kSendToServer = 0x00478350;   // (edi size, data): ret 4; the client's packet to the server
constexpr uint32_t kArgByte3 = 0x34, kArgByte2 = 0x35, kArgByte1 = 0x36;
// And one that is not PlugY's at all, for gold pickup as a host's rule (game/gold_pickup.h): a console
// says when a panel of its own opens (1) or closes (0), so that gold it drops is known for its own.
constexpr uint32_t kPanelState = 0x37;
struct Pending {
    uint32_t arg_high = 0;
    std::string text;
};
std::map<uint32_t, Pending> g_pending;   // by the server's unit

bool server_packet(Cpu &c, uint32_t ch, uint32_t command, uint32_t arg)
{
    if (command == kPanelState) {
        game::set_gold_panel(c.read_u32(ch + kUnitId), arg != 0);
        return true;
    }
    Pending &pd = g_pending[ch];
    if (command >= kArgByte3 && command <= kArgByte1) {
        pd.arg_high = (pd.arg_high << 8) | arg;
        return true;
    }
    std::string text;
    if (command == kRenameChar || command == kPageName) {
        if (arg) {
            if (pd.text.size() < 20)
                pd.text.push_back((char)arg);
            return true;
        }
        text.swap(pd.text);
        if (command == kRenameChar && text.empty())
            return true;
    }
    const uint32_t full = (pd.arg_high << 8) | arg;
    pd.arg_high = 0;
    const uint32_t game = c.read_u32(ch + kUnitGame);
    Player *p = player_of(c, ch, false);
    if (!points_command(c, ch, command) && !commands_server(c, game, ch, command, text) && p && (p->flags & kSelfOpened))
        server_command(c, ch, *p, command, full, text, 0, nullptr);
    return true;
}

// The site's: ebx the player's unit, esi the packet's word. 0x100: PlugY's, done (the handler leaves);
// else the word's low byte, the game's own stat.
uint32_t server_update_native(Cpu &c)
{
    const uint32_t ch = c.reg(d2rt::R_EBX), word = c.reg(d2rt::R_ESI) & 0xffff;
    const uint32_t command = word & 0xff, arg = word >> 8;
    if (ch && command >= 0x10 && command <= 0x39) {
        Saved keep(c);
        server_packet(c, ch, command, arg);
        return 0x100;
    }
    return command;
}

void send_command(Cpu &c, uint32_t command, uint32_t arg)
{
    Below mem(c, 4);
    const uint8_t packet[3] = {0x3a, (uint8_t)command, (uint8_t)arg};
    c.write(mem.va, packet, sizeof packet);
    const uint32_t edi = c.reg(d2rt::R_EDI);
    c.set_reg(d2rt::R_EDI, sizeof packet);
    std_call(c, kSendToServer, {mem.va});
    c.set_reg(d2rt::R_EDI, edi);
}

}  // namespace

// The client's side of the above, at each of its frames in a game (automap.cpp's pass): what the
// controls asked for goes to the server in packets. PlugY's commands that change the client's own pages
// first do so here.
void stash_client_frame(Cpu &c)
{
    if (!rt::net_role())
        return;
    std::vector<Ask> asks;
    while (g_view_lock.test_and_set(std::memory_order_acquire)) {}
    asks.swap(g_asks);
    g_view_lock.clear(std::memory_order_release);
    const uint32_t me = c.read_u32(kClientPlayerVa);
    if (!me)
        return;
    Saved keep(c);
    {   // this console's panels, told to the host at each change (and once for each character entered)
        static uint32_t told_for = 0;
        static bool told = false;
        const bool open = game::read_game_state().panel_open;
        if (told_for != me || open != told) {
            told_for = me;
            told = open;
            send_command(c, kPanelState, open);
        }
    }
    for (const Ask &a : asks) {
        Player *mine = player_of(c, me, false);
        if (a.command == kInsertPage && mine && mine->current)
            insert_stash(*mine);
        if (a.command == kDeletePage && mine && mine->current && !delete_stash(c, me, *mine, true))
            continue;
        if (a.command == kRenameChar || a.command == kPageName) {
            for (size_t i = 0; i < a.text.size() && i < 20; i++)
                if (a.text[i])
                    send_command(c, a.command, (uint8_t)a.text[i]);
            send_command(c, a.command, 0);
            continue;
        }
        if (a.arg >> 8) {
            send_command(c, kArgByte3, a.arg >> 24);
            send_command(c, kArgByte2, (a.arg >> 16) & 0xff);
            send_command(c, kArgByte1, (a.arg >> 8) & 0xff);
        }
        send_command(c, a.command, a.arg & 0xff);
    }
}

bool install_stash(Cpu &c)
{
    const uint32_t load = rt::native_entry("PlugyLoadSP", 1, load_native);
    const uint32_t save = rt::native_entry("PlugySaveSP", 2, save_native);
    const uint32_t free_data = rt::native_entry("PlugyFreePlayerData", 3, free_native);
    const uint32_t next_server = rt::native_entry("PlugyNextItemServer", 1, next_item_server_native);
    const uint32_t next_client = rt::native_entry("PlugyNextItemClient", 1, next_item_client_native);
    const uint32_t update_item = rt::native_entry("PlugyUpdateItem", 1, update_item_native);
    const uint32_t on_loading = rt::native_entry("PlugyOnLoading", 1, on_loading_native);
    const uint32_t client_update = rt::native_entry("PlugyClientUpdate", 1, client_update_native);
    const uint32_t carry1 = rt::native_entry("PlugyCarry1", 4, carry1_native);
    const uint32_t in_stash = rt::native_entry("PlugyInStash", 1, in_stash_native);
    const uint32_t set_first = rt::native_entry("PlugySetFirstItem", 1, set_first_native);
    const uint32_t set_next = rt::native_entry("PlugySetNextItem", 1, set_next_native);
    const uint32_t unplaced = rt::native_entry("PlugyItemUnplaced", 0, unplaced_native);
    const uint32_t server_update = rt::native_entry("PlugyServerUpdate", 0, server_update_native);
    const uint32_t send_files = rt::native_entry("PlugySendFiles", 0, send_files_native);
    const uint32_t receive_files = rt::native_entry("PlugyReceiveFiles", 0, receive_files_native);
    const uint32_t load_mp = rt::native_entry("PlugyLoadMP", 1, load_mp_native);
    const uint32_t save_mp = rt::native_entry("PlugySaveMP", 0, save_mp_native);
    const uint32_t send_next = rt::native_entry("PlugySendNext", 0, send_next_native);
    const uint32_t receive = rt::native_entry("PlugyReceive", 0, receive_native);
    const uint32_t save_client = rt::native_entry("PlugySaveClient", 0, save_client_native);
    return send_files && receive_files && load_mp && save_mp && send_next && receive && save_client && server_update && load && save && free_data && next_server && next_client && update_item && on_loading && client_update && carry1 &&
           in_stash && set_first && set_next && unplaced &&
           game::apply_sites(c, "plugy_stash",
                             {{"PlugyLoadSP", load},
                              {"PlugySaveSP", save},
                              {"PlugyFreePlayerData", free_data},
                              {"PlugyNextItemServer", next_server},
                              {"PlugyNextItemClient", next_client},
                              {"PlugyUpdateItem", update_item},
                              {"PlugyOnLoading", on_loading},
                              {"PlugyClientUpdate", client_update},
                              {"PlugyCarry1", carry1},
                              {"PlugyInStash", in_stash},
                              {"PlugySetFirstItem", set_first},
                              {"PlugySetNextItem", set_next},
                              {"PlugyItemUnplaced", unplaced},
                              {"PlugyServerUpdate", server_update},
                              {"PlugySendFiles", send_files},
                              {"PlugyReceiveFiles", receive_files},
                              {"PlugyLoadMP", load_mp},
                              {"PlugySaveMP", save_mp},
                              {"PlugySendNext", send_next},
                              {"PlugyReceive", receive},
                              {"PlugySaveClient", save_client}});
}

void set_stash(bool pages, bool shared)
{
    const bool was_pages = g_pages_on.exchange(pages), was_shared = g_shared_on.exchange(pages && shared);
    if (pages != was_pages || (pages && shared) != was_shared)
        rt::logf("plugy stash: %s%s (from the next character entered)", pages ? "pages on" : "off",
                 pages && shared ? ", the shared stash on" : "");
}

std::vector<std::string> take_load_notice()
{
    std::vector<std::string> out;
    while (g_view_lock.test_and_set(std::memory_order_acquire)) {}
    out.swap(g_notice);
    g_view_lock.clear(std::memory_order_release);
    return out;
}

void set_stash_limits(uint32_t own_pages, uint32_t shared_pages, bool open_shared, bool auto_names)
{
    g_max_own.store(own_pages, std::memory_order_relaxed);
    g_max_shared.store(shared_pages, std::memory_order_relaxed);
    g_open_shared.store(open_shared, std::memory_order_relaxed);
    g_auto_names.store(auto_names, std::memory_order_relaxed);
}
bool stash_auto_names() { return g_auto_names.load(std::memory_order_relaxed); }

void stash_ask(uint32_t command, uint32_t arg, const std::string &text)
{
    while (g_view_lock.test_and_set(std::memory_order_acquire)) {}
    if (g_asks.size() < 8)
        g_asks.push_back({command, arg, text});
    g_view_lock.clear(std::memory_order_release);
}

void stash_frame(Cpu &c, uint32_t game)
{
    if (rt::net_role())   // a network game: the asks go as packets, from the client's frame (stash_client_frame)
        return;
    std::vector<Ask> asks;
    while (g_view_lock.test_and_set(std::memory_order_acquire)) {}
    asks.swap(g_asks);
    g_view_lock.clear(std::memory_order_release);
    if (asks.empty() || !game)
        return;
    const uint32_t me = c.read_u32(kClientPlayerVa);
    if (!me)
        return;
    Saved keep(c);
    const uint32_t ch = fast_call(c, kGameGetObject, game, kPlayer, {c.read_u32(me + kUnitId)});
    if (!ch)
        return;
    Player *p = player_of(c, ch, false);
    for (const Ask &a : asks)   // handleServerUpdate: the points' commands, the save's and the name's, then the stash's
        if (!points_command(c, ch, a.command) && !commands_server(c, game, ch, a.command, a.text) && p && (p->flags & kSelfOpened))
            server_command(c, ch, *p, a.command, a.arg, a.text, me, ch != me ? player_of(c, me, false) : nullptr);
}

StashView stash_view()
{
    while (g_view_lock.test_and_set(std::memory_order_acquire)) {}
    const StashView v = g_view;
    g_view_lock.clear(std::memory_order_release);
    return v;
}

std::vector<std::string> stash_lines()
{
    std::vector<std::string> out;
    if (!(g_w.loads || g_w.saves || g_w.switches))
        return out;
    char line[200];
    std::snprintf(line, sizeof line,
                  "[rt] plugy stash: %u characters read (%u pages), %u saves (%u pages written), %u changes of page",
                  (unsigned)g_w.loads, (unsigned)g_w.pages_read, (unsigned)g_w.saves, (unsigned)g_w.pages_written,
                  (unsigned)g_w.switches);
    out.push_back(line);
    g_w = Window{};
    return out;
}

}  // namespace plugy
