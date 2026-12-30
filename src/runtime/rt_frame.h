// A finished game frame (the source of a blit to the window): an 8-bit
// indexed image in guest memory plus its palette (0x00RRGGBB). Valid only
// during the present callback.
//
// Or a cinematic's frame (src/game/cinematics.cpp): then yuv[0] is set,
// pixels and palette are null, and the picture is planar YUV 4:2:0 (BT.601,
// limited range) of width x height, its chroma planes half size rounded up.
//
// Split out of rt_host.h (proposal 33, issue #206): the presentation unit
// names a frame without the AOT runtime's host interface.
#ifndef D2_RUNTIME_RT_FRAME_H
#define D2_RUNTIME_RT_FRAME_H

#include <cstdint>

namespace rt {

struct Frame {
    const uint8_t *pixels;   // top row
    uint32_t width, height;
    int32_t stride;          // bytes from one row to the next (negative for a bottom-up DIB)
    const uint32_t *palette; // 256 entries
    const uint8_t *yuv[3] = {nullptr, nullptr, nullptr};
    uint32_t yuv_stride[3] = {0, 0, 0};
    // The height the picture is meant to have at its width: twice `height`
    // for a video stored at half height. Gives its aspect ratio.
    uint32_t display_height = 0;
    // A cinematic's file name as the game asked for it, and where this frame
    // is in it (ms from its start, and its length).
    const char *video_name = nullptr;
    uint32_t video_ms = 0, video_length_ms = 0;
};

}  // namespace rt

#endif
