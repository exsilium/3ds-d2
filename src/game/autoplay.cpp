// See autoplay.h.
#include "game/autoplay.h"

#include "game/d2_units.h"
#include "game/second_screen.h"

#include "runtime/rt_host.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace game {

namespace {

constexpr int kNpcMenuUi = 0x08;        // GameState::ui: an NPC's menu (talk, trade, travel...)
constexpr uint64_t kUnitRetryMs = 1500; // tapunit, tapmenu: tapped again where the unit is now
constexpr uint64_t kHoverMs = 300;      // ...the cursor on the spot that long before the press
// tapunit: the game pixels a tap may land on, above the bottom panel.
constexpr int kEdgeX0 = 24, kEdgeX1 = 615, kEdgeY0 = 40, kEdgeY1 = 380;

}  // namespace

bool Autoplay::seek_near() const
{
    UnitSpot u;
    return find_object_named(seek_name_.c_str(), u) && u.distance <= 8;
}

// seek: the object if it is loaded; else the nearest room not loaded yet,
// given up on after 15 s without coming 2 subtiles closer. A tap at the
// screen's edge its way: the game finds the path there.
void Autoplay::seek_step(uint64_t now_ms, Controls &controls)
{
    next_retry_ms_ = now_ms + 1500;
    double sx = 0, sy = 0;
    UnitSpot u;
    if (find_object_named(seek_name_.c_str(), u)) {
        sx = u.x - 320;
        sy = u.y - 197;
        rt::logf("autoplay: seek %s: class %u, %.1f subtiles away", seek_name_.c_str(), u.cls, u.distance);
    } else {
        uint32_t room = 0;
        double dx, dy, d;
        if (!frontier_room(seek_skip_, room, dx, dy, d)) {
            rt::logf("autoplay: seek %s: no room left to look in", seek_name_.c_str());
            pad_.circle_x = pad_.circle_y = 0;
            return;
        }
        if (room != seek_room_ || d < seek_best_ - 2) {
            seek_room_ = room;
            seek_best_ = d;
            seek_since_ = now_ms;
        } else if (now_ms - seek_since_ > 15000) {
            seek_skip_.push_back(room);
            seek_room_ = 0;
            seek_best_ = 1e9;
            rt::logf("autoplay: seek %s: room %08x given up on", seek_name_.c_str(), room);
        }
        sx = (dx - dy) * 16;
        sy = (dx + dy) * 8;
        rt::logf("autoplay: seek %s: room %08x %.1f subtiles away", seek_name_.c_str(), room, d);
    }
    const double len = std::sqrt(sx * sx + sy * sy);
    if (len <= 0)
        return;
    // Out from the centre to the edge of the tappable area, at most 240 px.
    const double k = std::min(240.0, len) / len;
    int x = 320 + (int)std::lround(sx * k), y = 197 + (int)std::lround(sy * k);
    x = x < kEdgeX0 ? kEdgeX0 : x > kEdgeX1 ? kEdgeX1 : x;
    y = y < kEdgeY0 ? kEdgeY0 : y > kEdgeY1 ? kEdgeY1 : y;
    controls.warp_cursor(x, y);
    click_at_ = now_ms + kHoverMs;
}

bool Autoplay::goto_near() const
{
    UnitSpot u;
    if (find_unit(goto_cls_, u, goto_type_))
        return u.distance <= 8;
    double dx, dy, d;   // a tile's unit may not be in the tables: its preset's place then
    return goto_type_ == 5 && find_preset(goto_cls_, 5, dx, dy, d) && d <= 6;
}

bool Autoplay::leave_near() const
{
    return leave_level_ > 0 && player_level() == leave_level_;
}

void Autoplay::load(const std::string &script)
{
    events_.clear();
    loaded_ = true;
    finished_ = false;
    checks_ = failures_ = 0;
    type_.clear();
    drag_until_ = 0;
    next_ = 0;
    shift_ms_ = 0;
    wait_at_ = 0;
    waiting_for_.clear();
    retry_tap_ = false;
    retry_unit_ = 0;
    menu_unit_ = 0;
    retry_line_ = 0;
    leave_level_ = 0;
    leave_cached_ = false;
    leave_prev_level_ = 0;
    click_at_ = 0;
    click_until_ = 0;
    skip_videos_ = false;
    skip_release_ms_ = skip_next_ms_ = 0;
    close_panels_ = false;
    close_release_ms_ = close_next_ms_ = 0;
    pad_ = Pad();
    std::string item;
    for (size_t i = 0; i <= script.size(); i++) {
        const char ch = i < script.size() ? script[i] : '\n';
        if (ch == ';' || ch == '\n' || ch == '\r') {
            size_t b = item.find_first_not_of(" \t");
            if (b != std::string::npos && item[b] != '#')
                events_.push_back(item.substr(b));
            item.clear();
        } else {
            item += ch;
        }
    }
}

bool Autoplay::holds(const std::string &what, const GameState &state) const
{
    if (!what.empty() && what[0] == '!')
        return !holds(what.substr(1), state);
    if (what.compare(0, 7, "bottom:") == 0)
        return bottom_ && bottom_->is(what.substr(7));
    return (what == "textfield" && state.edit_focus) || (what == "ingame" && state.in_game) ||
           (what == "menus" && !state.in_game) || (what == "npcmenu" && state.in_game && (state.ui >> kNpcMenuUi & 1)) ||
           (what == "menuclosed" && !(state.in_game && (state.ui >> kNpcMenuUi & 1))) ||
           (what.size() > 2 && what.compare(0, 2, "ui") == 0 && state.in_game && (state.ui >> std::atoi(what.c_str() + 2) & 1)) ||
           (what.size() == 4 && what.compare(0, 3, "act") == 0 && state.in_game && player_act() == what[3] - '0') ||
           (what.size() > 5 && what.compare(0, 5, "level") == 0 && state.in_game && player_level() == std::atoi(what.c_str() + 5)) ||
           (what == "goto" && state.in_game && goto_near()) || (what == "seek" && state.in_game && seek_near()) ||
           (what == "leave" && state.in_game && leave_near()) ||
           (what == "typed" && type_.empty() && !pad_.touching);
}

void Autoplay::fail(const char *fmt, ...)
{
    char line[200];
    va_list ap;
    va_start(ap, fmt);
    std::vsnprintf(line, sizeof line, fmt, ap);
    va_end(ap);
    failures_++;
    rt::logf("autoplay: FAILED: %s", line);
}

void Autoplay::touch(int x, int y, int ms, uint64_t now_ms, bool touchpad)
{
    pad_.touching = true;
    pad_.touchpad = touchpad;
    pad_.touch_x = x;
    pad_.touch_y = y;
    touch_until_ = now_ms + (uint64_t)ms;
}

bool Autoplay::take_finished()
{
    if (!loaded_ || finished_ || active())
        return false;
    finished_ = true;
    rt::logf("autoplay: script done: %u checks, %u failed: %s", (unsigned)checks_, (unsigned)failures_, failures_ ? "FAIL" : "PASS");
    return true;
}

const Pad &Autoplay::step(uint64_t now_ms, Controls &controls, bool &shot, const GameState &state)
{
    script_step(now_ms, controls, shot, state);
    // A tap (tap, tapunit, tapmenu...) and a video's skip press A where the
    // script put the cursor: the auto-target must not move it onto a unit.
    // A plain "press A" in a script is aimed, as the player's would be.
    pad_.aim_off = click_at_ || click_until_ || skip_release_ms_;
    return pad_;
}

const Pad &Autoplay::script_step(uint64_t now_ms, Controls &controls, bool &shot, const GameState &state)
{
    static const struct { const char *name; uint32_t bit; } kNames[] = {
        {"A", kA}, {"B", kB}, {"X", kX}, {"Y", kY}, {"L", kL}, {"R", kR}, {"ZL", kZL}, {"ZR", kZR},
        {"START", kStart}, {"SELECT", kSelect}, {"UP", kUp}, {"DOWN", kDown}, {"LEFT", kLeft}, {"RIGHT", kRight},
    };
    shot = false;
    // skipvideos: A (a left click) while a cinematic plays skips it; one
    // press per video, the next no sooner than a second after a release.
    if (skip_videos_) {
        if (skip_release_ms_) {
            if (now_ms >= skip_release_ms_) {
                pad_.held &= ~kA;
                skip_release_ms_ = 0;
                skip_next_ms_ = now_ms + 1000;
            }
        } else if (state.video && now_ms >= skip_next_ms_) {
            rt::logf("autoplay: A to skip the video");
            pad_.held |= kA;
            skip_release_ms_ = now_ms + 100;
        }
    }
    // closepanels: START (Escape) while a panel is open in the game (an
    // NPC's menu a walk clicked into, say); one press, the next no sooner
    // than a second after the release, so the panel has closed.
    if (close_panels_) {
        if (close_release_ms_) {
            if (now_ms >= close_release_ms_) {
                pad_.held &= ~kStart;
                close_release_ms_ = 0;
                close_next_ms_ = now_ms + 1000;
            }
        } else if (state.in_game && state.panel_open && now_ms >= close_next_ms_) {
            rt::logf("autoplay: START to close a panel (ui %llx)", (unsigned long long)state.ui);
            pad_.held |= kStart;
            close_release_ms_ = now_ms + 100;
        }
    }
    // The click of a tap (tap, tapuntil, tapunit, tapmenu): A, the left
    // mouse button, once the cursor has been over the spot for a few frames
    // (the game resolves a click against what the cursor hovered in the
    // frame before). A, not a touch: the bottom screen would take a touch.
    if (click_at_ && now_ms >= click_at_) {
        click_at_ = 0;
        pad_.held |= kA;
        click_until_ = now_ms + 100;
    }
    if (click_until_ && now_ms >= click_until_) {
        pad_.held &= ~kA;
        click_until_ = 0;
    }
    // drag: the touch on its way.
    if (drag_until_) {
        const uint64_t span = drag_until_ - drag_from_, at = now_ms >= drag_until_ ? span : now_ms - drag_from_;
        pad_.touch_x = drag_x0_ + (int)((int64_t)(drag_x1_ - drag_x0_) * (int64_t)at / (int64_t)span);
        pad_.touch_y = drag_y0_ + (int)((int64_t)(drag_y1_ - drag_y0_) * (int64_t)at / (int64_t)span);
        if (now_ms >= drag_until_)
            drag_until_ = 0;   // let go at touch_until_, a little after arriving
    }
    // type: the next key, once the last touch is up.
    if (!type_.empty() && !pad_.touching && now_ms >= type_next_ms_) {
        const char c = type_[0];
        const bool capital = std::isupper((unsigned char)c) != 0;
        std::string key = "key:";
        if (capital && !type_shifted_)
            key += "shift";
        else if (c == ' ')
            key += "space";
        else
            key += (char)std::tolower((unsigned char)c);
        int x = 0, y = 0;
        std::string why;
        if (!bottom_ || !bottom_->target(key, x, y, why)) {
            fail("type: %s: %s", key.c_str(), bottom_ ? why.c_str() : "no bottom screen");
            type_.clear();
        } else {
            touch(x, y, 100, now_ms);
            if (capital && !type_shifted_) {
                type_shifted_ = true;
            } else {
                type_shifted_ = false;
                type_.erase(0, 1);
            }
            type_next_ms_ = now_ms + 250;
        }
    }
    if (!waiting_for_.empty()) {
        bool met = holds(waiting_for_, state);
        const bool check = waiting_for_.find("bottom:") <= 1;   // "bottom:..." or "!bottom:..."
        if (check && !met && now_ms >= wait_until_) {
            fail("wait %s: not within 10 s (the bottom screen shows %s)", waiting_for_.c_str(),
                 bottom_ ? bottom_->state().c_str() : "nothing");
            met = true;   // the script goes on
        } else if (check && met) {
            checks_++;
        }
        if (waiting_for_ == "seek" && !met && now_ms >= next_retry_ms_ && !click_until_ && !click_at_)
            seek_step(now_ms, controls);
        if (waiting_for_ == "goto" && !met && now_ms >= next_retry_ms_) {
            // Steer towards the preset: the circle pad held its way, the
            // game walking (and finding its path) towards the cursor.
            double dx, dy, d;
            if (find_preset(goto_cls_, goto_type_, dx, dy, d)) {
                const double sx = (dx - dy) * 16, sy = (dx + dy) * 8, len = std::sqrt(sx * sx + sy * sy);
                pad_.circle_x = len > 0 ? (int)std::lround(sx / len * 140) : 0;
                pad_.circle_y = len > 0 ? (int)std::lround(-sy / len * 140) : 0;   // the pad: y up
                rt::logf("autoplay: goto %u, %.1f subtiles away, circle %d %d", goto_cls_, d, pad_.circle_x,
                         pad_.circle_y);
            } else {
                rt::logf("autoplay: goto %u: no such preset in this level", goto_cls_);
            }
            next_retry_ms_ = now_ms + 1000;
        }
        if (waiting_for_ == "leave" && !met && now_ms >= next_retry_ms_) {
            // Steer towards the way out: a tap at the screen's edge its way,
            // the game finding the path there (round a wall, through a gap).
            // The target point is cached on the first read and held fixed, so
            // the hero walks to one point and not after a moving one.
            // The hero's place and level are kept at each poll, so a crossing
            // (the level changing) records the last place inside the level left.
            double dx, dy, d;
            {
                double px, py;
                if (player_place(px, py)) {
                    leave_prev_x_ = px;
                    leave_prev_y_ = py;
                    leave_prev_level_ = player_level();
                }
            }
            if (!leave_cached_) {
                if (way_out(leave_level_, dx, dy, d, &leave_tx_, &leave_ty_))
                    leave_cached_ = true;
                else
                    rt::logf("autoplay: leave %d: no way out to that level from this one", leave_level_);
            }
            if (leave_cached_) {
                // The offset from the hero's current place to the cached target.
                double px, py;
                if (player_place(px, py)) {
                    dx = leave_tx_ - px;
                    dy = leave_ty_ - py;
                    d = std::sqrt(dx * dx + dy * dy);
                }
                const double sx = (dx - dy) * 16, sy = (dx + dy) * 8, len = std::sqrt(sx * sx + sy * sy);
                if (len > 0) {
                    const double k = std::min(240.0, len) / len;
                    int x = 320 + (int)std::lround(sx * k), y = 197 + (int)std::lround(sy * k);
                    x = x < kEdgeX0 ? kEdgeX0 : x > kEdgeX1 ? kEdgeX1 : x;
                    y = y < kEdgeY0 ? kEdgeY0 : y > kEdgeY1 ? kEdgeY1 : y;
                    controls.warp_cursor(x, y);
                    click_at_ = now_ms + kHoverMs;
                    rt::logf("autoplay: leave %d, %.1f subtiles away, tap %d %d", leave_level_, d, x, y);
                }
            }
            next_retry_ms_ = now_ms + 1000;
        }
        if (!met) {
            if (retry_tap_ && now_ms >= next_retry_ms_ && !click_until_ && !click_at_ && retry_unit_) {
                // tapunit: where the unit is now; one off the screen is
                // walked towards (the spot at the edge in its direction).
                // tapmenu: the line of its menu, where the unit is now.
                UnitSpot u;
                if (find_unit(retry_unit_, u, retry_type_)) {
                    int x = u.x < kEdgeX0 ? kEdgeX0 : u.x > kEdgeX1 ? kEdgeX1 : u.x;
                    int y = u.y < kEdgeY0 ? kEdgeY0 : u.y > kEdgeY1 ? kEdgeY1 : u.y;
                    if (retry_line_)
                        npc_menu_line(u, retry_line_, x, y);
                    if (retry_line_)
                        rt::logf("autoplay: unit %u at %d,%d (%.1f subtiles), menu line %d at %d,%d", u.cls, u.x, u.y,
                                 u.distance, retry_line_, x, y);
                    else
                        rt::logf("autoplay: unit %u at %d,%d (%.1f subtiles), tapping %d,%d", u.cls, u.x, u.y,
                                 u.distance, x, y);
                    controls.warp_cursor(x, y);
                    click_at_ = now_ms + kHoverMs;
                }
                next_retry_ms_ = now_ms + kUnitRetryMs;
            } else if (retry_tap_ && now_ms >= next_retry_ms_ && !click_until_ && !click_at_) {
                controls.warp_cursor(retry_x_, retry_y_);
                click_at_ = now_ms + kHoverMs;
                next_retry_ms_ = now_ms + 5000;
            }
            if (pad_.touching && now_ms >= touch_until_)
                pad_.touching = false;
            return pad_;
        }
        retry_tap_ = false;
        retry_unit_ = 0;
        retry_line_ = 0;
        click_at_ = 0;
        if (click_until_) {
            pad_.held &= ~kA;
            click_until_ = 0;
        }
        rt::logf("autoplay: %s reached", waiting_for_.c_str());
        if (waiting_for_ == "goto" || waiting_for_ == "seek" || waiting_for_ == "leave")
            pad_.circle_x = pad_.circle_y = 0;
        if (waiting_for_ == "leave") {
            // The level became the target: keep the last place inside the level
            // left, by level pair, so a way back walks to this crossing.
            if (leave_prev_level_ > 0 && leave_prev_level_ != leave_level_) {
                leave_crossings_[(uint32_t)((leave_prev_level_ << 16) | leave_level_)] = {leave_prev_x_, leave_prev_y_};
                rt::logf("autoplay: leave: crossing %d->%d kept at %.1f,%.1f", leave_prev_level_, leave_level_, leave_prev_x_,
                         leave_prev_y_);
            }
            leave_cached_ = false;
            leave_prev_level_ = 0;
        }
        if (waiting_for_ == "seek") {
            UnitSpot u;
            if (find_object_named(seek_name_.c_str(), u))
                seek_cls_ = u.cls;
            rt::logf("autoplay: seek %s: class %u", seek_name_.c_str(), seek_cls_);
        }
        waiting_for_.clear();
        shift_ms_ = (int64_t)now_ms - (int64_t)wait_at_;   // later events count from here
    }
    while (next_ < events_.size()) {
        const char *ev = events_[next_].c_str();
        unsigned long long at = 0;
        char verb[16] = {}, arg[64] = {};
        int x = 0, y = 0;
        if (std::sscanf(ev, "%llu %15s", &at, verb) < 2) {   // malformed: skip it
            next_++;
            continue;
        }
        const unsigned long long script_at = at;
        at = (unsigned long long)((int64_t)at + shift_ms_);
        if (at > now_ms)
            break;
        next_++;
        rt::logf("autoplay %s", ev);
        const std::string v = verb;
        if (v == "tap" && std::sscanf(ev, "%*s %*s %d %d", &x, &y) == 2) {
            controls.warp_cursor(x, y);
            click_at_ = now_ms + kHoverMs;
        } else if (v == "skipvideos") {
            skip_videos_ = true;
        } else if (v == "closepanels") {
            close_panels_ = std::strstr(ev, "closepanels off") == nullptr;
        } else if (v == "touch" && std::sscanf(ev, "%*s %*s %d %d", &x, &y) == 2) {
            int ms = 100;
            std::sscanf(ev, "%*s %*s %*d %*d %d", &ms);
            touch(x, y, ms, now_ms);
        } else if (v == "touchbtn" && std::sscanf(ev, "%*s %*s %63s", arg) == 1) {
            int ms = 100;
            std::sscanf(ev, "%*s %*s %*s %d", &ms);
            std::string why;
            if (bottom_ && bottom_->target(arg, x, y, why)) {
                rt::logf("autoplay: %s is at %d,%d", arg, x, y);
                touch(x, y, ms, now_ms);
            } else {
                fail("touchbtn %s: %s", arg, bottom_ ? why.c_str() : "no bottom screen");
            }
        } else if (v == "type") {
            const char *t = std::strstr(ev, "type ");
            type_ = t ? t + 5 : "";
            type_shifted_ = false;
            type_next_ms_ = now_ms;
            waiting_for_ = "typed";
            wait_at_ = script_at;
            break;
        } else if (v == "drag") {
            int x1 = 0, y1 = 0, ms = 500;
            if (std::sscanf(ev, "%*s %*s %d %d %d %d %d", &x, &y, &x1, &y1, &ms) >= 4 && ms > 0) {
                drag_x0_ = x, drag_y0_ = y, drag_x1_ = x1, drag_y1_ = y1;
                drag_from_ = now_ms;
                drag_until_ = now_ms + (uint64_t)ms;
                touch(x, y, ms + 60, now_ms, std::strstr(ev, " pad") != nullptr);
            }
        } else if (v == "padtap") {
            int ms = 100;
            std::sscanf(ev, "%*s %*s %d", &ms);
            touch(160, 120, ms, now_ms, true);
        } else if (v == "expect" && std::sscanf(ev, "%*s %*s %63s", arg) == 1) {
            checks_++;
            if (holds(arg, state))
                rt::logf("autoplay: ok: %s", arg);
            else if (std::strstr(arg, "bottom:"))
                fail("expect %s (the bottom screen shows %s)", arg, bottom_ ? bottom_->state().c_str() : "nothing");
            else
                fail("expect %s", arg);
        } else if (v == "hover" && std::sscanf(ev, "%*s %*s %d %d", &x, &y) == 2) {
            controls.warp_cursor(x, y);
        } else if (v == "circle" && std::sscanf(ev, "%*s %*s %d %d", &x, &y) == 2) {
            pad_.circle_x = x;
            pad_.circle_y = y;
        } else if ((v == "press" || v == "release") && std::sscanf(ev, "%*s %*s %15s", arg) == 1) {
            for (const auto &n : kNames)
                if (std::strcmp(arg, n.name) == 0)
                    pad_.held = v == "press" ? (pad_.held | n.bit) : (pad_.held & ~n.bit);
        } else if (v == "text") {
            const char *t = std::strstr(ev, "text ");
            for (t = t ? t + 5 : ""; *t; t++)
                rt::input_char((unsigned char)*t);
        } else if (v == "shot") {
            shot = true;
        } else if (v == "profile" && std::sscanf(ev, "%*s %*s %63s", arg) == 1) {
            profile_ = arg;
        } else if (v == "tapmenu" && std::sscanf(ev, "%*s %*s %d", &x) == 1 && x > 0) {
            if (!menu_unit_) {
                rt::logf("autoplay: tapmenu without an NPC (tapunit first)");
                continue;
            }
            retry_unit_ = menu_unit_;
            retry_type_ = 1;
            retry_line_ = x;
            waiting_for_ = "menuclosed";
            wait_at_ = script_at;
            retry_tap_ = true;
            next_retry_ms_ = now_ms;
            break;
        } else if (v == "pickitem" && std::sscanf(ev, "%*s %*s %d", &x) == 1) {
            pick_item_ = x;   // the item pickup helper's row (item_pick.h), for the host to pass on
        } else if (v == "units") {
            log_units(std::strstr(ev, " all") != nullptr);
        } else if (v == "tapobject" && std::sscanf(ev, "%*s %*s %15s", arg) == 1) {
            char state[16] = "ui20";   // the waypoint's panel
            std::sscanf(ev, "%*s %*s %*s %15s", state);
            retry_type_ = std::strncmp(arg, "tile:", 5) == 0 ? 5 : 2;
            retry_unit_ = std::strcmp(arg, "last") == 0 ? seek_cls_ : (uint32_t)std::strtoul(retry_type_ == 5 ? arg + 5 : arg, nullptr, 10);
            retry_line_ = 0;
            waiting_for_ = state;
            wait_at_ = script_at;
            retry_tap_ = true;
            next_retry_ms_ = now_ms;
            break;
        } else if (v == "tapunit" && std::sscanf(ev, "%*s %*s %15s", arg) == 1) {
            char state[16] = "npcmenu";
            std::sscanf(ev, "%*s %*s %*s %15s", state);
            retry_type_ = 1;
            retry_unit_ = menu_unit_ = unit_class(arg);
            if (!retry_unit_) {
                rt::logf("autoplay: no unit named %s", arg);
                continue;
            }
            waiting_for_ = state;
            wait_at_ = script_at;
            retry_tap_ = true;
            next_retry_ms_ = now_ms;
            break;
        } else if (v == "tapuntil" && std::sscanf(ev, "%*s %*s %15s %d %d", arg, &x, &y) == 3) {
            waiting_for_ = arg;
            wait_at_ = script_at;
            retry_tap_ = true;
            retry_x_ = x;
            retry_y_ = y;
            next_retry_ms_ = now_ms;   // the first tap right away
            break;
        } else if (v == "seek" && std::sscanf(ev, "%*s %*s %63s", arg) == 1) {
            seek_name_ = arg;
            seek_skip_.clear();
            seek_room_ = 0;
            seek_best_ = 1e9;
            seek_since_ = now_ms;
            waiting_for_ = "seek";
            wait_at_ = script_at;
            next_retry_ms_ = now_ms;
            break;
        } else if (v == "goto" && std::sscanf(ev, "%*s %*s %15s", arg) == 1) {
            goto_type_ = std::strncmp(arg, "tile:", 5) == 0 ? 5 : 2;
            goto_cls_ = (uint32_t)std::strtoul(goto_type_ == 5 ? arg + 5 : arg, nullptr, 10);
            waiting_for_ = "goto";
            wait_at_ = script_at;
            next_retry_ms_ = now_ms;
            break;
        } else if (v == "leave" && std::sscanf(ev, "%*s %*s %15s", arg) == 1) {
            leave_level_ = (int)std::strtol(arg, nullptr, 10);
            if (leave_level_ <= 0) {
                rt::logf("autoplay: leave %s: not a level number", arg);
                continue;
            }
            leave_cached_ = false;
            leave_prev_level_ = 0;
            // A way back: if the hero crossed from the target level into this
            // one before, walk to the place kept from that crossing (at the
            // opening) instead of the rectangle's closest point.
            const int cur = player_level();
            const auto it = leave_crossings_.find((uint32_t)((leave_level_ << 16) | cur));
            if (cur > 0 && it != leave_crossings_.end()) {
                leave_tx_ = it->second.first;
                leave_ty_ = it->second.second;
                leave_cached_ = true;
                rt::logf("autoplay: leave %d: back by the crossing kept at %.1f,%.1f", leave_level_, leave_tx_, leave_ty_);
            }
            waiting_for_ = "leave";
            wait_at_ = script_at;
            next_retry_ms_ = now_ms;
            break;
        } else if (v == "wait" && std::sscanf(ev, "%*s %*s %63s", arg) == 1) {
            waiting_for_ = arg;
            wait_at_ = script_at;   // this event's own script time
            wait_until_ = now_ms + 10000;
            break;
        }
    }
    if (pad_.touching && now_ms >= touch_until_)
        pad_.touching = false;
    return pad_;
}

}  // namespace game
