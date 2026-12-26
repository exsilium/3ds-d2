// A walk to a place of the level, begun by a tap on the map's list (issue #208): the circle pad is
// held the place's way for the player, as a script's "goto" does, until the hero is there. The
// game walks him as the pad always does (by its clicks, or by the game's own walk), so its path
// search takes him round what is in the way. The player's own pad, or any button, ends it.
#ifndef D2_GAME_JOURNEY_H
#define D2_GAME_JOURNEY_H

#include "game/controls.h"
#include "game/d2_units.h"
#include "game/second_screen.h"
#include "game/controls_trace.h"
#include "runtime/rt_host.h"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

namespace game {

class Journey {
public:
    // Where one place is now, by its type and class; false when it is not in the level.
    using Find = bool (*)(uint32_t type, uint32_t cls, WalkPlace &out);
    explicit Journey(Find find = walk_place) : find_(find) {}

    void start(const WalkPlace &to, uint64_t now_ms)
    {
        to_ = to;
        on_ = true;
        since_ms_ = now_ms;
        ended_ = "";
    }
    void stop(const char *why)
    {
        if (on_)
            ended_ = why;
        on_ = false;
    }
    bool on() const { return on_; }
    const WalkPlace &to() const { return to_; }
    const char *ended() const { return ended_; }   // why the last one ended ("" while one goes on)

    // The pad for this poll: the player's own, or held the place's way while he leaves it alone.
    // Where the game itself can be asked to walk (`walk`, with the frame's size), it is asked for
    // the place's own spot once that is near enough to be on or by the screen, and the pad is left
    // alone: the game's path search then takes him round a cart or a wall that stands in the way,
    // where a walk straight at the place would stop against it.
    void step(Pad &pad, bool in_game, bool panel_open, uint64_t now_ms, const Controls::WalkTo *walk = nullptr,
              int width = 0, int height = 0)
    {
        if (!on_)
            return;
        const int cx = pad.circle_x, cy = pad.circle_y;
        if (!in_game)
            return stop("the game ended");
        if (panel_open)
            return stop("a panel opened");
        if (cx * cx + cy * cy > kOwnPad * kOwnPad || (pad.held & ~(uint32_t)kSelect))
            return stop("the player's own pad");
        if (now_ms - since_ms_ > kMostMs)
            return stop("too long on the way");
        WalkPlace now;
        if (!find_(to_.type, to_.cls, now))
            return stop("the place is not in this level");
        if (now.distance <= kNear)
            return stop("arrived");
        // The world's east and south are the screen's two diagonals: across, and down.
        const double sx = (now.dx - now.dy) * 2, sy = now.dx + now.dy, len = std::sqrt(sx * sx + sy * sy);
        if (walk && *walk && width > 0 && height > 0) {
            if (now_ms < ask_ms_)
                return;
            ask_ms_ = now_ms + kAskMs;
            // On the screen a subtile is 16 pixels across and 8 down, of a 600-row frame's 800;
            // the hero's feet are a little under the frame's middle.
            const double scale = height / 600.0;
            double px = (now.dx - now.dy) * 16 * scale, py = (now.dx + now.dy) * 8 * scale;
            const double far = std::sqrt(px * px + py * py), most = kAskReach * scale;
            if (far > most) {
                px *= most / far;
                py *= most / far;
            }
            (*walk)(width / 2 + (int)std::lround(px), (int)(height * 0.47) + (int)(8 * scale) + (int)std::lround(py), true);
            return;
        }
        pad.circle_x = len > 0 ? (int)std::lround(sx / len * kPush) : 0;
        pad.circle_y = len > 0 ? (int)std::lround(-sy / len * kPush) : 0;   // the pad: y up
    }

    static constexpr int kOwnPad = 40;       // the player's own push that takes the walk back (of 156)
    static constexpr int kPush = 150;        // how far the pad is held for him
    static constexpr double kNear = 8;       // subtiles: there
    static constexpr uint64_t kMostMs = 120000;
    static constexpr uint64_t kAskMs = 250;      // the game's own walk is asked again this often
    static constexpr double kAskReach = 230;     // ...for a spot at most this far from the hero (pixels of a 600-row frame)

private:
    Find find_;
    WalkPlace to_;
    bool on_ = false;
    uint64_t since_ms_ = 0, ask_ms_ = 0;
    const char *ended_ = "";
};

// The MAP page's places for the platform's poll (the app's and the lane's alike): the list read
// twice a second while the option is on, shown as the page's rows, a tap begun as a walk, and the
// pad held for it.
class MapPlaces {
public:
    void step(SecondScreen &screen, Pad &pad, bool on, bool in_game, bool panel_open, uint64_t now_ms,
              const Controls *controls = nullptr, bool games_walk = false)
    {
        if (!on || !in_game) {
            if (shown_) {
                screen.set_place_rows({}, -1);
                shown_ = false;
            }
            journey_.stop("turned off");
            screen.take_place_tap();
            return;
        }
        if (now_ms >= next_ms_) {
            next_ms_ = now_ms + 500;
            walk_places(places_, SecondScreen::kPlaceRows);
        }
        const int tapped = screen.take_place_tap();
        if (tapped >= 0 && tapped < (int)places_.size()) {
            const WalkPlace &p = places_[tapped];
            if (journey_.on() && journey_.to().type == p.type && journey_.to().cls == p.cls) {
                journey_.stop("tapped again");
            } else {
                journey_.start(p, now_ms);
                CONTROLS_TRACE("walk: to %s, %.0f subtiles away (a tap on the map's list)", p.name.c_str(), p.distance);
            }
        }
        const bool was = journey_.on();
        if (controls && games_walk)
            journey_.step(pad, in_game, panel_open, now_ms, &controls->walk_to(), controls->frame_width(), controls->frame_height());
        else
            journey_.step(pad, in_game, panel_open, now_ms);
        if (was && !journey_.on())
            CONTROLS_TRACE("walk: to %s: over (%s)", journey_.to().name.c_str(), journey_.ended());
        std::vector<std::string> rows;
        int walking = -1;
        for (size_t i = 0; i < places_.size(); i++) {
            char line[40];
            std::snprintf(line, sizeof line, "%-10.10s %4.0f", places_[i].name.c_str(), places_[i].distance / 3);   // in steps (tiles)
            rows.push_back(line);
            if (journey_.on() && journey_.to().type == places_[i].type && journey_.to().cls == places_[i].cls)
                walking = (int)i;
        }
        screen.set_place_rows(rows, walking);
        shown_ = true;
    }
    bool walking() const { return journey_.on(); }

private:
    Journey journey_;
    std::vector<WalkPlace> places_;
    uint64_t next_ms_ = 0;
    bool shown_ = false;
};

}  // namespace game

#endif
