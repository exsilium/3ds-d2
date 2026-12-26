// See item_pick.h.
#include "game/item_pick.h"

#include "runtime/rt_host.h"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <unordered_map>

namespace game {
namespace {

constexpr uint32_t kNameBuild = 0x0048c060;   // (ecx item, edx wide buffer, its length): the client's name of an item
constexpr uint32_t kItemType = 0x0062b400;    // (item): 4 is gold
constexpr uint32_t kFindUnit = 0x00552f60;    // (ecx game, edx type, id): the server's unit
constexpr int kAskServer = 16;                // candidates checked with the server in one scan
constexpr uint32_t kPlayerUnitVa = 0x007A6A70, kUnitTablesVa = 0x007A5E70, kBuckets = 128, kListNext = 0xE4;
constexpr uint32_t kItem = 4, kOnGround = 3;
constexpr int kNear = 30;          // subtiles: about the screen's half width
constexpr int kNamesAScan = 3;     // names asked of the game in one scan
// Where the player's feet are on the frame, at 640x480 with no panel open:
// an item lies on the ground, 28 pixels under the body's middle that
// d2_units.cpp aims at for a unit (seen in the lane: a pile 3.6 subtiles
// off drawn at 305,257, and a click at 304,229 taken for one on the ground).
constexpr int kCentreX = 320, kFeetY = 225;
// A pick: the cursor on the item, the button a few frames later (the game
// must have seen the item under the cursor), held for three, the item
// alone findable a while longer for the click to be read.
constexpr uint64_t kClickAfterMs = 160, kClickHoldMs = 120, kDisarmAfterMs = 400;

std::atomic<bool> g_scan_on{false};
std::atomic<uint32_t> g_asked{0}, g_taken{0}, g_left{0};   // picks, since the last line
constexpr uint64_t kGiveUpMs = 6000;
// A click the game did not take (seen in Azahar: one pick in six left its
// item on the ground, the same pick taken in other runs): made again, twice
// at most, while the item is still there. On the way to a far item it is
// the same walk asked for again.
constexpr uint64_t kAgainMs = 1500;
constexpr int kClicks = 3;
std::atomic<uint32_t> g_only{0};
std::atomic_flag g_lock = ATOMIC_FLAG_INIT;
std::vector<GroundItem> g_items;
struct Known {
    std::string name;
    bool gold = false;
};
std::unordered_map<uint32_t, Known> g_names;   // by the unit's id

struct Lock {
    Lock() { while (g_lock.test_and_set(std::memory_order_acquire)) {} }
    ~Lock() { g_lock.clear(std::memory_order_release); }
};

// The builder's text as one ASCII line: its colour codes (0xff 'c' and a
// character) dropped, its lines (the last is the top one) joined top to
// bottom, anything outside ASCII a '?'.
std::string one_line(const uint16_t *w, int n)
{
    std::vector<std::string> lines(1);
    for (int i = 0; i < n && w[i]; i++) {
        if (w[i] == 0xff && i + 2 < n && w[i + 1] == 'c') {
            i += 2;
            continue;
        }
        if (w[i] == '\n')
            lines.emplace_back();
        else
            lines.back() += w[i] >= 0x20 && w[i] < 0x7f ? (char)w[i] : '?';
    }
    std::string all;
    for (size_t i = lines.size(); i-- > 0;)
        all += " " + lines[i];
    // A magic item with no prefix or no suffix leaves a space where it
    // would be: one space between words, none at the ends.
    std::string s;
    for (char ch : all)
        if (ch != ' ' || (!s.empty() && s.back() != ' '))
            s += ch;
    while (!s.empty() && s.back() == ' ')
        s.pop_back();
    return s;
}

}  // namespace

std::vector<std::string> item_pick_lines()
{
    std::vector<std::string> out;
    const uint32_t asked = g_asked.exchange(0), taken = g_taken.exchange(0), left = g_left.exchange(0);
    if (asked || taken || left) {
        char line[160];
        std::snprintf(line, sizeof line, "[rt] item pickup: %u picks asked for; %u items left the ground, %u still there after %u s",
                      (unsigned)asked, (unsigned)taken, (unsigned)left, (unsigned)(kGiveUpMs / 1000));
        out.push_back(line);
    }
    return out;
}

void set_item_scan(bool on) { g_scan_on.store(on, std::memory_order_relaxed); }

uint32_t item_pick_only() { return g_only.load(std::memory_order_relaxed); }

std::vector<GroundItem> ground_items()
{
    Lock l;
    return g_items;
}

void item_scan(d2rt::Cpu &c, uint32_t game)
{
    if (!g_scan_on.load(std::memory_order_relaxed))
        return;
    const uint32_t me = c.read_u32(kPlayerUnitVa);
    const uint32_t my_path = me ? c.read_u32(me + 0x2C) : 0;
    std::vector<GroundItem> found;
    if (my_path) {
        const int px = (int)(c.read_u32(my_path) >> 16), py = (int)(c.read_u32(my_path + 4) >> 16);
        for (uint32_t b = 0; b < kBuckets; b++) {
            uint32_t u = c.read_u32(kUnitTablesVa + (kItem * kBuckets + b) * 4);
            for (int n = 0; u && n < 64; n++, u = c.read_u32(u + kListNext)) {
                if (c.read_u32(u) != kItem || c.read_u32(u + 0x10) != kOnGround)
                    continue;
                const uint32_t path = c.read_u32(u + 0x2C), data = c.read_u32(u + 0x14);
                if (!path || !data)
                    continue;
                // What the cursor's search itself passes over (0x466870's two
                // tests, d2_native.cpp): an item just picked up stays in the
                // client's list a while, on the ground by its mode.
                if ((c.read_u32(u + 0xc4) >> 21 & 1) || !(c.read_u32(u + 0xc8) & 0x80))
                    continue;
                GroundItem g;
                g.wx = (int)c.read_u32(path + 0x0C);
                g.wy = (int)c.read_u32(path + 0x10);
                const int dx = g.wx - px, dy = g.wy - py;
                if (std::abs(dx) > kNear || std::abs(dy) > kNear)
                    continue;
                g.unit = u;
                g.id = c.read_u32(u + 0x0C);
                g.distance = (float)std::sqrt((double)(dx * dx + dy * dy));
                const uint32_t quality = c.read_u32(data), flags = c.read_u32(data + 0x18);
                g.quality = (uint8_t)(quality < 10 ? quality : 2);
                g.grey = g.quality <= 3 && (flags & (0x00400000 | 0x00000800));   // ethereal, socketed
                found.push_back(g);
            }
        }
    }
    std::sort(found.begin(), found.end(), [](const GroundItem &a, const GroundItem &b) {
        return a.distance != b.distance ? a.distance < b.distance : a.id < b.id;
    });
    // The server's word on each, nearest first: the client keeps a picked
    // up item's unit in its lists, on the ground by its mode and its place
    // (seen: a pile of gold, unchanged in every field read here, after the
    // pickup), and the server's unit is gone or no longer on the ground.
    // In a network game there is no server to ask from here (a joined console has none; a host's runs
    // beside the client, not under it): the client's list as it is, which the server's packets keep.
    if (!game) {
        if ((int)found.size() > kGroundItems)
            found.resize(kGroundItems);
    } else {
        const uint32_t ecx0 = c.reg(d2rt::R_ECX), edx0 = c.reg(d2rt::R_EDX);
        std::vector<GroundItem> there;
        for (size_t i = 0; i < found.size() && (int)i < kAskServer && (int)there.size() < kGroundItems; i++) {
            c.set_reg(d2rt::R_ECX, game);
            c.set_reg(d2rt::R_EDX, kItem);
            const uint32_t server = rt::guest_call(c, kFindUnit, {found[i].id});
            if (server && c.read_u32(server + 0x10) == kOnGround)
                there.push_back(found[i]);
        }
        c.set_reg(d2rt::R_ECX, ecx0);
        c.set_reg(d2rt::R_EDX, edx0);
        found.swap(there);
    }
    // The names: the game's, a few new ones a scan. The buffer is on the
    // guest's stack, under this native's caller's, above the callee's frame.
    const uint32_t esp = c.reg(d2rt::R_ESP), ecx = c.reg(d2rt::R_ECX), edx = c.reg(d2rt::R_EDX);
    int asked = 0;
    for (GroundItem &g : found) {
        auto it = g_names.find(g.id);
        if (it == g_names.end() && asked < kNamesAScan) {
            asked++;
            const uint32_t buf = esp - 0x400;
            for (int i = 0; i < 0x200; i += 4)
                c.write_u32(buf + i, 0);
            c.set_reg(d2rt::R_ESP, buf - 0x10);
            c.set_reg(d2rt::R_ECX, g.unit);
            c.set_reg(d2rt::R_EDX, buf);
            rt::guest_call(c, kNameBuild, {0x100});
            uint16_t w[0x100] = {};
            c.read(buf, w, sizeof w);
            Known k;
            k.name = one_line(w, 0x100);
            c.set_reg(d2rt::R_ESP, buf - 0x10);
            k.gold = rt::guest_call(c, kItemType, {g.unit}) == 4;
            c.set_reg(d2rt::R_ESP, esp);
            if (g_names.size() > 512)
                g_names.clear();
            it = g_names.emplace(g.id, k).first;
        }
        if (it != g_names.end()) {
            g.name = it->second.name;
            g.gold = it->second.gold;
        }
    }
    c.set_reg(d2rt::R_ESP, esp);
    c.set_reg(d2rt::R_ECX, ecx);
    c.set_reg(d2rt::R_EDX, edx);
    found.erase(std::remove_if(found.begin(), found.end(), [](const GroundItem &g) { return g.name.empty(); }),
                found.end());
    if (std::getenv("D2_ITEM_DEBUG")) {   // the lane: the list at each change
        static std::string said;
        std::string now;
        char w[64];
        for (const GroundItem &g : found) {
            std::snprintf(w, sizeof w, " %u:%s@%.1f", (unsigned)g.id, g.name.c_str(), g.distance);
            now += w;
        }
        if (now != said) {
            said = now;
            rt::logf("item list:%s", now.empty() ? " none" : now.c_str());
        }
    }
    Lock l;
    g_items.swap(found);
}

// ---- the picker ----------------------------------------------------------------------

// An item's place on the frame now: from where the player is now.
bool ItemPicker::place(const GroundItem &g, int &x, int &y) const
{
    uint32_t me = 0, path = 0;
    uint16_t p[4] = {};
    if (!rt::guest_read(kPlayerUnitVa, &me, 4) || !me || !rt::guest_read(me + 0x2C, &path, 4) || !path ||
        !rt::guest_read(path, p, sizeof p))
        return false;
    const double dx = g.wx - (p[1] + p[0] / 65536.0), dy = g.wy - (p[3] + p[2] / 65536.0);
    x = kCentreX + (int)std::lround((dx - dy) * 16);
    y = kFeetY + (int)std::lround((dx + dy) * 8);
    return x >= 0 && x < 640 && y >= 0 && y < 400;   // on the frame, above the bottom panel
}

bool ItemPicker::arm(const GroundItem &g, Controls &controls, uint64_t now_ms, bool click)
{
    int x, y;
    if (!place(g, x, y))
        return false;
    g_only.store(g.unit, std::memory_order_relaxed);
    controls.warp_cursor(x, y);
    if (click && !clicking_) {
        clicking_ = true;
        click_at_ms_ = now_ms + kClickAfterMs;
        release_at_ms_ = click_at_ms_ + kClickHoldMs;
        disarm_at_ms_ = release_at_ms_ + kDisarmAfterMs;
        rt::logf("item pick: %s (unit %08x, %.1f subtiles), the cursor to %d,%d", g.name.c_str(), g.unit, g.distance, x,
                 y);
        bool again = false;
        for (Asked &a : asked_)
            if (a.id == g.id) {
                a.clicks++;
                again = true;
            }
        if (!again) {
            g_asked.fetch_add(1, std::memory_order_relaxed);
            asked_.push_back({g.id, now_ms, g.name, 1});
        }
        return true;
    }
    return false;
}

void ItemPicker::step(Controls &controls, const GameState &state, uint64_t now_ms)
{
    // In the game world at 640x480 with no panel open: the items' places on
    // the frame are worked out for that view alone.
    const bool usable = (buttons_ || list_ || want_row_ >= 0) && state.in_game && !state.panel_open &&
                        frame_w_ == 640 && frame_h_ == 480;
    rows_ = usable || clicking_ ? ground_items() : std::vector<GroundItem>();
    const Controls::ItemRequest request = controls.take_item_request();
    if (!asked_.empty()) {   // each pick: its item gone from the ground, or given up
        const std::vector<GroundItem> now = ground_items();
        for (size_t i = 0; i < asked_.size();) {
            const Asked &a = asked_[i];
            bool there = false;
            for (const GroundItem &g : now)
                there |= g.id == a.id;
            const uint64_t since = now_ms - a.at_ms;
            if (there && !clicking_ && a.clicks < kClicks && since >= kAgainMs * (uint64_t)a.clicks) {
                bool again = false;
                for (const GroundItem &g : now)
                    if (g.id == a.id && arm(g, controls, now_ms, true)) {
                        rt::logf("item pick: %s is still there after %u ms: the click again", a.name.c_str(), (unsigned)since);
                        again = true;
                    }
                if (again)
                    break;   // a click is under way; the rest at a later poll
            }
            if (!there && since >= 600) {   // not before the click and a scan after it
                g_taken.fetch_add(1, std::memory_order_relaxed);
                rt::logf("item pick: %s left the ground, %u ms after it was asked for", a.name.c_str(), (unsigned)since);
            } else if (since >= kGiveUpMs) {
                g_left.fetch_add(1, std::memory_order_relaxed);
                rt::logf("item pick: %s is still on the ground, %u ms after it was asked for", a.name.c_str(),
                         (unsigned)since);
            } else {
                i++;
                continue;
            }
            asked_.erase(asked_.begin() + (long)i);
        }
    }
    controls.set_item_alt_hidden(clicking_ || chosen_ >= 0);
    // A click under way: the cursor stays on the item until the button is up.
    if (clicking_) {
        if (now_ms >= click_at_ms_ && now_ms < release_at_ms_)
            controls.click_now(now_ms);
        if (now_ms >= disarm_at_ms_) {
            clicking_ = false;
            if (chosen_ < 0)
                g_only.store(0, std::memory_order_relaxed);
        }
        return;
    }
    if (!usable) {
        chosen_ = -1;
        chosen_id_ = 0;
        want_row_ = -1;
        g_only.store(0, std::memory_order_relaxed);
        return;
    }
    // The choice follows its item through the list's changes of order. Its item gone from the
    // ground (picked up): the one in its place in the list is chosen, so that the pick's button
    // pressed again takes the next, and the next (issue #208).
    if (chosen_ >= 0) {
        const int was = chosen_;
        chosen_ = -1;
        for (size_t i = 0; i < rows_.size(); i++)
            if (rows_[i].id == chosen_id_)
                chosen_ = (int)i;
        if (chosen_ < 0 && !rows_.empty()) {
            chosen_ = was < (int)rows_.size() ? was : (int)rows_.size() - 1;
            chosen_id_ = rows_[chosen_].id;
        }
    }
    const int n = (int)rows_.size();
    const bool held = buttons_ && controls.item_alt_held();
    int pick = -1;
    if (want_row_ >= 0) {   // a row tapped, "pick nearest", a script
        pick = want_row_ < n ? want_row_ : -1;
        want_row_ = -1;
    }
    if (!held) {
        chosen_ = -1;   // Y let go: no choice, no frame
        chosen_id_ = 0;
    } else if (n) {
        if (request == Controls::ItemRequest::kNext)
            chosen_ = chosen_ < 0 ? 0 : (chosen_ + 1) % n;
        else if (request == Controls::ItemRequest::kPrev)
            chosen_ = chosen_ < 0 ? n - 1 : (chosen_ + n - 1) % n;
        else if (request == Controls::ItemRequest::kPick)
            pick = chosen_ < 0 ? 0 : chosen_;   // B with none chosen: the nearest
        if (chosen_ >= 0)
            chosen_id_ = rows_[chosen_].id;
    }
    controls.set_item_alt_hidden(pick >= 0 || chosen_ >= 0);
    if (pick >= 0)
        arm(rows_[pick], controls, now_ms, true);
    else if (chosen_ >= 0)
        arm(rows_[chosen_], controls, now_ms, false);   // the cursor on it: the game lights its label
    else
        g_only.store(0, std::memory_order_relaxed);
}

}  // namespace game
