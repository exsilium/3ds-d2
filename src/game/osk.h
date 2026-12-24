// On-screen keyboard for the game's text fields (character names, chat):
// a grid of keys drawn in a 320x140-pixel area of the bottom screen and
// tapped with the touch screen. Typed keys go to the game as WM_CHAR
// (rt::input_char); Backspace and Enter as real key presses. While it is
// open the bottom screen's touch and the buttons below belong to it:
//   B       backspace          Y       shift
//   Start   OK (Enter) + close Select  close
// Platform-neutral: the platform draws title() and keys() in pixels and
// passes taps, in the same coordinates, to tap().
//
// open_text() instead types into a string of the platform's, outside the
// game (a report's description, before the game starts or after it ended):
// nothing goes to the game and nothing is logged.
#ifndef D2_GAME_OSK_H
#define D2_GAME_OSK_H

#include <cstdint>
#include <string>
#include <vector>

namespace game {

class Osk {
public:
    // The area it draws in, in pixels; (0, 0) is its top-left corner.
    static constexpr int kWidth = 320, kHeight = 140;

    void open();
    void open_text(std::string *text);
    void close() { open_ = false; }
    bool is_open() const { return open_; }

    // A tap at pixel (x, y) of the area. Returns true if a key was hit.
    bool tap(int x, int y);
    // The clock, once per poll: ends the flash of a pressed key.
    void tick(uint64_t now_ms);
    // Buttons, as Button bits newly pressed this poll (controls.h).
    void buttons(uint32_t pressed);

    // What to draw: the title line (8-pixel text at the top of the area)
    // and each key's rectangle and label. The label is to be centred in
    // the rectangle; a pressed key is drawn inverted for a moment.
    struct KeyView {
        int x, y, w, h;
        std::string label;
        bool pressed;
    };
    std::string title() const;
    std::vector<KeyView> keys() const;
    // How many keys it has taken since it was opened (a scripted run's check; what was typed is
    // not kept: d2_state.h).
    uint32_t taken() const { return taken_; }
    bool dirty() const { return dirty_; }    // what to draw changed since the last clear_dirty()
    void clear_dirty() { dirty_ = false; }

private:
    void press(int code);

    std::string *text_ = nullptr;      // open_text's string, or null: the game's text field
    bool open_ = false, shift_ = false, dirty_ = true;
    int flash_ = -1;                   // index of the key shown pressed, -1 = none
    uint64_t now_ms_ = 0, flash_until_ms_ = 0;
    uint32_t taken_ = 0;
};

struct Pad;

// The keyboard's part of each poll, before SecondScreen::update (the console app's and the lane's
// alike, issue #67): a newly focused text field (the hero name box, a game name) opens it; while it
// is open it has the touch screen and the buttons, and the game gets an idle pad, which also releases
// anything that was held; the button that closed it does not reach the game.
class OskPump {
public:
    void step(Osk &osk, Pad &pad, uint32_t edit_focus, uint64_t now_ms, int osk_y);

private:
    uint32_t last_focus_ = 0, prev_held_ = 0;
    bool prev_touch_ = false, wait_release_ = false;
};

}  // namespace game

#endif
