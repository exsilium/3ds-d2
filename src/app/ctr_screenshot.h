// Screenshots into the Camera album (src/app/ctr_screenshot.cpp).
// Declarations moved out of src/app/ctr_game.cpp (issue #206) so the session
// unit (ctr_session.cpp) can save a staged frame.
#ifndef D2_APP_CTR_SCREENSHOT_H
#define D2_APP_CTR_SCREENSHOT_H

#include <cstdint>
#include <string>

namespace shot {
struct Source {
    const uint8_t *pixels;
    uint32_t width, height;
    const uint32_t *palette;
    bool yuv;
    uint32_t display_height;
    const uint16_t *fb565 = nullptr;
    const uint8_t *rgb = nullptr;
};
// The frame, and the bottom screen as shown (RGB565, the framebuffer's
// layout), as a pair.
bool save(const Source &src, const uint16_t *bottom, std::string &msg);
}  // namespace shot

#endif
