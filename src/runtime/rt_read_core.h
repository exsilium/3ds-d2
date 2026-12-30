// Archive ranges, sprite retention and card timing shared by both file layers.
// A single producer registers files and queues work. Only the worker drains
// the queue and uses the store's private file descriptors.
#pragma once
#include "runtime/rt_host.h"

namespace rt {
extern FileStats g_file_stats;
uint64_t read_clock_us();  // platform monotonic clock, even on a virtual game clock
int pf_register(const std::string &path);
bool pf_serve(int id, uint64_t pos, uint8_t *dst, uint32_t n);
bool keep_serve(int id, uint64_t pos, uint8_t *dst, uint32_t n);
bool keep_wanted(int id, uint64_t pos, uint32_t n);
void keep_put(int id, uint64_t pos, const uint8_t *src, uint32_t n);
void sd_model_wait(uint64_t t0, uint32_t n);
bool queue_background(std::function<void()> task);
bool run_background();
}  // namespace rt
