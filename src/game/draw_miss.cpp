// See draw_miss.h.
#include "game/draw_miss.h"

#include "game/native_sites.h"
#include "runtime/cpu.h"
#include "runtime/rt_host.h"

#include <algorithm>
#include <cstdio>
#include <cstddef>
#include <map>
#include <vector>

namespace game {

namespace {

constexpr uint32_t kAskInBackground = 0x006004e0;   // the sprite's description; ret 4
constexpr uint32_t kFetch = 0x006001f0;             // the description, "only if it is there", a third; ret 0xc
constexpr uint32_t kDescBytes = 0x48;
constexpr uint32_t kGiveUpFrames = 250;             // a sprite asked for and not there after so many frames,
constexpr uint64_t kGiveUpUs = 3 * 1000 * 1000;     // or so long: the cache let it go again, or never took it.
// (By frames alone, six that never came held the six places for 250 frames, which at a frame a second
// was three minutes of every miss read at once: the siege on Harrogath, session 2999a440.)
// The most asked for and not there yet. The requests go through the game's one read thread, one at
// a time: with a cache of 7 MiB in Azahar's Cold Plains (hundreds of sprites coming back every 10 s)
// pieces were left out a second on average and 37 s at most, and the frame's thread waited behind
// the read thread for its own reads, 5.9 frames a second against 8.0 without. Past this many, a
// miss is read at once, as before.
constexpr size_t kMostPending = 6;

// The fetch's return addresses that are a draw's: the unit pass's measure of a unit's pieces
// (0x4dbd30 and its two neighbours), the unit's draw (0x471ec0), and a piece's draw in its two
// copies (0x511f.. and 0x6c84..). Each takes a 0 from the fetch as "not this piece".
constexpr uint32_t kDrawSites[] = {
    0x004dbda8, 0x004dbe8c, 0x004dbef4, 0x004dbfb0, 0x00472094,
    0x00511fc9, 0x005120b9, 0x005121b6, 0x00512273, 0x005122fc,
    0x006c84c9, 0x006c85b9, 0x006c86b6, 0x006c8773, 0x006c87fc,
};
// The description's unit type (+8, as 0x4db7b0 fills it from the unit: 0 a player, 1 a monster,
// 2 an object, 3 a missile...). The background request is the game's for monsters: 0x5ffa20, which
// queues it, ends the game on any type but a player's or a monster's (its check at line 0x3a9; an
// object's sprite asked for so ended a new game at its first frame). A player's is read at once
// all the same: the player is never left out of the picture.
constexpr uint32_t kUnitType = 8, kMonster = 1;

// A class's sprites loaded before its monsters come (issue #190). 0x46f870 (the class, and in edx
// whether in the background) walks the modes monstats2 gives the class and for each (0x46f650) every
// component's sprite: asked for in the background, or with edx 0 fetched there and then, the two
// fetches that return to these. The game calls it so, with 0, when a monster is about to be
// brought: the Throne's waves, each a second or two before its monsters are there. On the console
// that was the session's longest frames: 82 files read and decoded in the one frame for the second
// wave, 1.9 s; 53 for the fifth, 3.3 s (session 554a442b). The fetch's answer is not looked at.
//
// So a miss of one of these two is kept instead, and the fetch answers 0: the frames after ask for
// them in the background, a few at a time, the modes a monster is first drawn in ahead of the rest.
constexpr uint32_t kClassSites[] = {0x0046f7b6, 0x0046f838};
constexpr size_t kAheadMost = 512;        // kept to be asked for; past this a miss is read at once
// Asked for and not there yet, at the most. One that is not there 3 s after it was asked for is
// given up, as a draw's is (the cache let it go again, or never took it): four such held the four
// places 30 s each in Azahar's Throne, and the second wave's hundred sprites were 14 to 27 s coming.
constexpr size_t kAheadInFlight = 6;
constexpr uint32_t kAheadAFrame = 2;      // asked for in a frame, at the most: each opens its file on this thread
constexpr uint64_t kAheadForgetUs = 30 * 1000 * 1000;   // one kept this long is let go

bool g_on = true, g_ahead_on = true;
struct Ahead {
    uint8_t desc[kDescBytes];
    uint64_t us, asked_us = 0;
    int rank;
};
std::vector<Ahead> g_ahead;      // to be asked for, the first first
std::vector<Ahead> g_ahead_out;  // asked for, not there yet
struct AheadWindow {
    uint32_t kept = 0, full = 0, asked = 0, came = 0, never = 0, forgot = 0;
    uint64_t us = 0, most_us = 0;   // from kept to there
};
AheadWindow g_aw;

// The modes a monster is drawn in first go first: neutral and walk, then the attack and the hit,
// the others after, its death and its corpse last.
int ahead_rank(uint32_t mode)
{
    return mode == 1 || mode == 2 ? 0 : mode == 4 || mode == 3 ? 1 : mode == 0 || mode == 12 ? 3 : 2;
}

struct Window {
    uint32_t asked = 0, at_once = 0, off_thread = 0, queue_full = 0;
    uint32_t players = 0, monsters = 0, objects = 0, others = 0;   // of at_once: a draw's, by the unit's type
    std::map<uint32_t, uint32_t> at_once_from;       // by the fetch's return address
    // The sprites asked for that came: how long their pieces were left out.
    uint32_t came = 0, frames = 0, most_frames = 0, never = 0;
    uint64_t us = 0, most_us = 0;
};
Window g_w;
// Asked for and not there yet: the description as asked, and since when.
struct Pending {
    uint8_t desc[kDescBytes];
    uint64_t us;
    uint32_t frames;
};
std::vector<Pending> g_pending;

// 0x600445, in the fetch's frame: esi the description, [ebp+0xc] the "only if it is there" flag,
// [ebp+4] who called. Non-zero: the fetch answers 0; zero: it reads the sprite now.
uint32_t on_miss(d2rt::Cpu &c)
{
    const uint32_t ebp = c.reg(d2rt::R_EBP), desc = c.reg(d2rt::R_ESI);
    if (c.read_u32(ebp + 0xc))
        return 1;   // the game's own compare: asked only whether it is there
    const uint32_t from = c.read_u32(ebp + 4);
    const bool site = std::find(std::begin(kDrawSites), std::end(kDrawSites), from) != std::end(kDrawSites);
    const uint32_t type = c.read_u32(desc + kUnitType);
    const bool draw = site && type == kMonster;
    if (g_on && g_ahead_on && type == kMonster && rt::on_frame_thread() &&
        std::find(std::begin(kClassSites), std::end(kClassSites), from) != std::end(kClassSites)) {
        if (g_ahead.size() < kAheadMost) {
            Ahead a;
            c.read(desc, a.desc, kDescBytes);
            a.us = rt::now_us();
            a.rank = ahead_rank(c.read_u32(c.read_u32(ebp) + 0xc));   // 0x46f650's second argument: the mode
            auto at = std::find_if(g_ahead.begin(), g_ahead.end(), [&](const Ahead &o) { return o.rank > a.rank; });
            g_ahead.insert(at, a);
            g_aw.kept++;
            return 1;
        }
        g_aw.full++;
    }
    const bool full = g_pending.size() >= kMostPending;
    if (!g_on || !draw || !rt::on_frame_thread() || full) {
        if (draw && g_on && full && rt::on_frame_thread())
            g_w.queue_full++;
        else if (draw && g_on)
            g_w.off_thread++;
        else {
            g_w.at_once++;
            g_w.at_once_from[from]++;
            if (site)
                (type == 0 ? g_w.players : type == kMonster ? g_w.monsters : type == 2 ? g_w.objects : g_w.others)++;
        }
        return 0;
    }
    uint32_t r[8];
    c.regs_gp(r);
    rt::guest_call(c, kAskInBackground, {desc});
    for (int i : {d2rt::R_ECX, d2rt::R_EDX, d2rt::R_EBX, d2rt::R_ESI, d2rt::R_EDI, d2rt::R_EBP, d2rt::R_ESP})
        c.set_reg(i, r[i]);
    g_w.asked++;
    {
        Pending p;
        c.read(desc, p.desc, kDescBytes);
        p.us = rt::now_us();
        p.frames = 0;
        g_pending.push_back(p);
    }
    return 1;
}

}  // namespace

void set_class_ahead(bool on) { g_ahead_on = on; }

bool install_draw_miss(d2rt::Cpu &c, bool on)
{
    // The request is a call into the game from inside a native, and it may wait (the sprite table's
    // lock, the read thread's queue). Compiled code takes its turn from inside such a call; under
    // Box86 the thread stays where it is and the game stops (the lane's River of Flame, the frame's
    // thread gone from the scheduler's figures a few seconds in). So only where the game is compiled.
    if (on && !rt::native_can_wait()) {
        rt::logf("draw miss: not under Box86 (a call into the game from a native cannot wait there)");
        on = false;
    }
    g_on = on;
    const uint32_t native = rt::native_entry("SpriteMiss", 0, on_miss);
    if (!native || !apply_sites(c, "draw_miss", {{"SpriteMiss", native}}))
        return false;
    if (on)
        rt::logf("class ahead: %s", g_ahead_on ? "a class's sprites loaded before its monsters come are asked for in the background, a few a frame"
                                                : "off, a class's sprites loaded before its monsters come are read at once, as the game does");
    rt::logf("draw miss: %s", on ? "a sprite missing at its draw is asked for in the background, its piece left out meanwhile"
                                 : "off, a sprite missing at its draw is read and decoded there, as the game does");
    return true;
}

void draw_miss_frame(d2rt::Cpu &c)
{
    if ((g_pending.empty() && g_ahead.empty() && g_ahead_out.empty()) || !rt::on_frame_thread())
        return;
    // Each one asked of the fetch again, "only if it is there", from a copy under the stack.
    uint32_t r[8];
    c.regs_gp(r);
    const uint32_t va = (r[d2rt::R_ESP] - kDescBytes - 64) & ~15u;
    const uint64_t now = rt::now_us();
    auto put = [&](const uint8_t *desc) {
        c.write(va, desc, kDescBytes);
        c.write_u32(va + 0x34, 0);
        c.write_u32(va + 0x3c, 0);
        c.set_reg(d2rt::R_ESP, va - 16);
    };
    // A class's, kept (issue #190): those asked for looked for, and more asked for in their place.
    for (size_t i = 0; i < g_ahead_out.size();) {
        Ahead &a = g_ahead_out[i];
        put(a.desc);
        if (rt::guest_call(c, kFetch, {va, 1, 1}) != 0) {
            g_aw.came++;
            g_aw.us += now - a.us;
            g_aw.most_us = std::max(g_aw.most_us, now - a.us);
        } else if (now - a.asked_us >= kGiveUpUs) {
            g_aw.never++;
        } else {
            i++;
            continue;
        }
        g_ahead_out.erase(g_ahead_out.begin() + (std::ptrdiff_t)i);
    }
    for (uint32_t n = 0; n < kAheadAFrame && !g_ahead.empty() && g_ahead_out.size() < kAheadInFlight;) {
        Ahead a = g_ahead.front();
        g_ahead.erase(g_ahead.begin());
        if (now - a.us >= kAheadForgetUs) {
            g_aw.forgot++;
            continue;
        }
        put(a.desc);
        if (rt::guest_call(c, kFetch, {va, 1, 1}) != 0) {   // there by now: a draw asked for it
            g_aw.came++;
            g_aw.us += now - a.us;
            continue;
        }
        put(a.desc);
        rt::guest_call(c, kAskInBackground, {va});
        g_aw.asked++;
        a.asked_us = now;
        g_ahead_out.push_back(a);
        n++;
    }
    for (size_t i = 0; i < g_pending.size();) {
        Pending &p = g_pending[i];
        c.write(va, p.desc, kDescBytes);
        c.write_u32(va + 0x34, 0);
        c.write_u32(va + 0x3c, 0);
        c.set_reg(d2rt::R_ESP, va - 16);
        const bool there = rt::guest_call(c, kFetch, {va, 1, 1}) != 0;
        p.frames++;
        if (there) {
            g_w.came++;
            g_w.frames += p.frames;
            g_w.us += now - p.us;
            g_w.most_frames = std::max(g_w.most_frames, p.frames);
            g_w.most_us = std::max(g_w.most_us, now - p.us);
        } else if (p.frames >= kGiveUpFrames || now - p.us >= kGiveUpUs) {
            g_w.never++;
        } else {
            i++;
            continue;
        }
        g_pending.erase(g_pending.begin() + (std::ptrdiff_t)i);
    }
    for (int i = 0; i < 8; i++)
        c.set_reg(i, r[i]);
}

std::vector<std::string> draw_miss_lines()
{
    std::vector<std::string> out;
    if (g_aw.kept || g_aw.full || g_aw.asked || g_aw.came || g_aw.never || g_aw.forgot) {
        char line[360];
        std::snprintf(line, sizeof line,
                      "[rt] class ahead: %u sprites of a class to come kept for the background instead of read at once (%u read at once, %u kept "
                      "already); %u asked for, %u came, %.0f ms from kept to there on average and %u ms at most; %u never came, %u let go; "
                      "%u waiting, %u asked for and not there",
                      g_aw.kept, g_aw.full, (unsigned)kAheadMost, g_aw.asked, g_aw.came, g_aw.came ? g_aw.us / 1000.0 / g_aw.came : 0.0,
                      (unsigned)(g_aw.most_us / 1000), g_aw.never, g_aw.forgot, (unsigned)g_ahead.size(), (unsigned)g_ahead_out.size());
        out.emplace_back(line);
        g_aw = AheadWindow{};
    }
    if (!g_w.asked && !g_w.at_once && !g_w.off_thread && !g_w.queue_full && !g_w.came && !g_w.never)
        return out;
    // The sites that still read at once, the most first: what the list above leaves out.
    std::vector<std::pair<uint32_t, uint32_t>> top(g_w.at_once_from.begin(), g_w.at_once_from.end());
    std::sort(top.begin(), top.end(), [](const auto &a, const auto &b) { return a.second > b.second; });
    char line[520];
    int at = std::snprintf(line, sizeof line,
                           "[rt] draw miss: %u monsters' sprites missing at a draw asked for in the background; %u came, their pieces left out "
                           "%.1f frames and %.0f ms on average, %u frames and %u ms at most; %u not there after %u frames or 3 s, %u still asked for; "
                           "%u misses read at once (a draw's: %u the player's, %u monsters', %u objects', %u others', %u with %u asked for already, %u off the frame's thread)",
                           g_w.asked, g_w.came, g_w.came ? (double)g_w.frames / g_w.came : 0.0, g_w.came ? g_w.us / 1000.0 / g_w.came : 0.0,
                           g_w.most_frames, (unsigned)(g_w.most_us / 1000), g_w.never, (unsigned)kGiveUpFrames, (unsigned)g_pending.size(),
                           g_w.at_once + g_w.off_thread + g_w.queue_full, g_w.players, g_w.monsters, g_w.objects, g_w.others, g_w.queue_full,
                           (unsigned)kMostPending, g_w.off_thread);
    for (size_t i = 0; i < top.size() && i < 5 && at < (int)sizeof line - 24; i++)
        at += std::snprintf(line + at, sizeof line - at, "%s%ux from %06x", i ? ", " : "; ", top[i].second, top[i].first);
    out.emplace_back(line);
    g_w = Window{};
    return out;
}

}  // namespace game
