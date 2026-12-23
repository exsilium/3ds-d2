// The 3D experiment's depth (stereo_draw.h's stereo_draw): how far apart the
// two eyes' pictures are at a row of the game's frame. The frame has no
// depth of its own, so it comes from where a row is on the screen: the view
// looks down on the ground, and a row higher up is further away. Everything
// is behind the glass: the row where the HUD's strip begins is on it, so the
// world meets the HUD without a step.
//
// The cut-out modes add a tag a pixel (depth_tags.h): what stands on the
// ground (a character, a monster, a wall) has the depth of the row its foot
// is on, all the way up, instead of leaning back with the ground behind it.
//
// Platform-neutral.
#ifndef D2_GAME_STEREO_H
#define D2_GAME_STEREO_H

#include <cstdint>

namespace game {

enum StereoMode : int {
    kStereoFlat = 0,     // the same picture for both eyes, each drawn: the screen's mode and the cost, no depth
    kStereoTilt = 1,     // the ground leaning away: the depth grows row by row to the frame's top
    kStereoCutouts = 2,  // tilt, and what stands on the ground upright at its foot's depth; the HUD and text on the glass
    kStereoFull = 3,     // cut-outs, and what is drawn over the world (labels, text, the cursor) at its own row's depth
    kStereoTagView = 4,  // no depth: the tags shown in colour over the picture (what the cut-outs are made from)
    kStereoModeCount,
};
inline constexpr const char *kStereoModeNames[kStereoModeCount] = {"flat check", "tilt", "cut-outs", "full",
                                                                   "tags shown"};
// The modes that read the tags (the game's thread writes them only then).
inline constexpr bool stereo_uses_tags(int mode) { return mode >= kStereoCutouts && mode < kStereoModeCount; }

// The most the eyes' pictures are apart (slider at its top, the frame's top
// row), in the screen's 400-column pixels.
inline constexpr int kStereoMax[] = {4, 8, 12};
inline constexpr int kStereoMaxCount = sizeof kStereoMax / sizeof kStereoMax[0];
inline constexpr int kStereoMaxMost = 12;

// The HUD's strip at the frame's foot (640x480: rows 433 to 479).
inline constexpr int kStereoHudRows = 47;

// How far apart the eyes' pictures are at source row `sy` of a frame
// `height` rows high, in 1/256 of a screen pixel: `depth` is that for the
// frame's top row (the slider times the most, and less while it eases).
inline int stereo_apart(int mode, int depth, int sy, int height)
{
    const int hud = height - kStereoHudRows;
    if (mode == kStereoFlat || mode == kStereoTagView || depth <= 0 || hud <= 0 || sy >= hud)
        return 0;
    return depth * (hud - (sy < 0 ? 0 : sy)) / hud;   // tilt, and the ground of the cut-out modes
}

// An eye's shift for that, in eighths of a screen pixel (half of it each:
// the left eye's picture is sampled that far to the right, the right eye's
// to the left, which puts the row behind the glass).
inline int stereo_shift8(int apart) { return (apart * 4 + 128) >> 8; }

// A pixel's tag: 0 the ground (its row's depth), 255 on the glass, else the
// row its foot is on, in 240ths of the frame's height.
inline constexpr uint8_t kTagGround = 0, kTagGlass = 255, kTagRowMost = 241;
inline uint8_t stereo_tag_of_row(int foot, int height)
{
    if (foot < 0)
        foot = 0;
    const int t = 1 + foot * 240 / (height > 0 ? height : 480);
    return (uint8_t)(t > kTagRowMost ? kTagRowMost : t);
}
inline int stereo_row_of_tag(uint8_t tag, int height) { return (tag - 1) * height / 240; }

// The tags of a frame, half its size each way (a tag for 2x2 pixels), and a
// flag a row of them: some tag in it is not the ground's.
struct StereoTags {
    const uint8_t *tags = nullptr;
    const uint8_t *rows = nullptr;
    int w2 = 0, h2 = 0;
};

}  // namespace game

#endif
