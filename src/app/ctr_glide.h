// The game's Glide mode on the PICA200 (issue #120, an experiment): rt_glide.h's backend with citro3d.
#pragma once

#include "runtime/rt_glide.h"

namespace ctr_glide {

// The backend, drawing on the top screen. `log` takes its lines (one every 250 frames). `half_rows`: a
// texture is kept with half its columns and rows. `dump_every`: every that many frames the top screen's buffer is
// written to the card's logs/ as glide<frame>.raw (a measurement's; 0 never).
rt::glide::Backend *backend(void (*log)(const char *line), bool half_rows, uint32_t dump_every);

}  // namespace ctr_glide
