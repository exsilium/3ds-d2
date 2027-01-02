// Sound diagnostics shared by both game cores (issue #206, docs/red-parity.md
// row F3). ctr_sondiag.h says what this unit is; the line's format is the AOT
// build's own (ds_emul.cpp's diag_line), so a red log's sondiag lines read
// beside the AOT build's as the same thing.
#include "app/ctr_sondiag.h"

#include <atomic>
#include <cstdio>

namespace sondiag {
namespace {

std::atomic<bool> g_diag{false};
std::atomic<int> g_limit{0};   // the red mixer has no limiter: always off

// The diagnostic counters, the same set ds_emul.cpp keeps (its d_* atomics).
// Fed only while g_diag is on; taken (exchange to zero) by diag_line.
std::atomic<unsigned long long> d_late{0}, d_gap35{0}, d_gapMax{0}, d_lockMax{0}, d_mixMax{0},
    d_clip{0}, d_clipGr{0},
    d_outMin{0xffffffffull},
    d_overGr{0}, d_overMax{0}, d_limGr{0}, d_limMin{65536};
// The mixer's peaks: the window's (reset by diag_line) and the session's.
std::atomic<unsigned long long> c_peak{0}, c_peakall{0};
// The voices census (row F1, task 113): window maxima, reset by voices_line.
std::atomic<unsigned> v_playing{0}, v_sounding{0}, v_fed{0}, v_fedSounding{0};
// Starved grains since start (the host differences it itself).
std::atomic<unsigned long long> c_famine{0};
// The plain counters: fed whatever the setting (the header says why).
// Session totals, never taken by a line.
std::atomic<unsigned long long> c_cb{0}, c_mix{0}, c_nonzero{0};

inline void d_max(std::atomic<unsigned long long> &a, unsigned long long v)
{
    unsigned long long c = a.load(std::memory_order_relaxed);
    while (v > c && !a.compare_exchange_weak(c, v)) {}
}
inline void d_min(std::atomic<unsigned long long> &a, unsigned long long v)
{
    unsigned long long c = a.load(std::memory_order_relaxed);
    while (v < c && !a.compare_exchange_weak(c, v)) {}
}

}  // namespace

void set_diag(bool on) { g_diag.store(on, std::memory_order_relaxed); }
bool diag_on() { return g_diag.load(std::memory_order_relaxed); }

void set_limiter(bool on) { g_limit.store(on ? 1 : 0, std::memory_order_relaxed); }
bool limiter_on() { return g_limit.load(std::memory_order_relaxed) != 0; }

unsigned long long famine_count() { return c_famine.load(std::memory_order_relaxed); }
void feed_famine()
{
    if (g_diag.load(std::memory_order_relaxed))
        c_famine.fetch_add(1, std::memory_order_relaxed);
}

void feed_lock_hold(unsigned long long us)
{
    if (g_diag.load(std::memory_order_relaxed)) d_max(d_lockMax, us);
}
void feed_mix_time(unsigned long long us)
{
    if (g_diag.load(std::memory_order_relaxed)) d_max(d_mixMax, us);
}
void feed_write_late()
{
    if (g_diag.load(std::memory_order_relaxed)) d_late.fetch_add(1, std::memory_order_relaxed);
}
void feed_write_gap(unsigned long long us)
{
    if (!g_diag.load(std::memory_order_relaxed)) return;
    d_max(d_gapMax, us);
    if (us > 35000) d_gap35.fetch_add(1, std::memory_order_relaxed);
}
void feed_write_time(unsigned long long us)
{
    if (g_diag.load(std::memory_order_relaxed)) d_min(d_outMin, us);
}
void feed_clip(unsigned long long samples, bool grain_had_any)
{
    if (!g_diag.load(std::memory_order_relaxed)) return;
    if (samples) {
        d_clip.fetch_add(samples, std::memory_order_relaxed);
        if (grain_had_any) d_clipGr.fetch_add(1, std::memory_order_relaxed);
    }
}
void feed_over_scale(unsigned long long sum_q16)
{
    if (!g_diag.load(std::memory_order_relaxed)) return;
    d_overGr.fetch_add(1, std::memory_order_relaxed);
    d_max(d_overMax, sum_q16);
}
void feed_limiter(unsigned gain_q16)
{
    if (!g_diag.load(std::memory_order_relaxed)) return;
    d_limGr.fetch_add(1, std::memory_order_relaxed);
    d_min(d_limMin, gain_q16);
}
void feed_peak(unsigned peak)
{
    if (!g_diag.load(std::memory_order_relaxed)) return;
    d_max(c_peak, peak);
    d_max(c_peakall, peak);
}

void feed_voices(unsigned playing, unsigned sounding, unsigned fed, unsigned fed_sounding)
{
    if (!g_diag.load(std::memory_order_relaxed)) return;
    auto bmax = [](std::atomic<unsigned> &a, unsigned v) {
        unsigned c = a.load(std::memory_order_relaxed);
        while (v > c && !a.compare_exchange_weak(c, v)) {}
    };
    bmax(v_playing, playing);
    bmax(v_sounding, sounding);
    bmax(v_fed, fed);
    bmax(v_fedSounding, fed_sounding);
}

void feed_cb_call() { c_cb.fetch_add(1, std::memory_order_relaxed); }
void feed_mix_call() { c_mix.fetch_add(1, std::memory_order_relaxed); }
void feed_nonzero(unsigned long long samples)
{
    if (samples) c_nonzero.fetch_add(samples, std::memory_order_relaxed);
}

int raw_line(char *out, unsigned n)
{
    if (!out || !n) return 0;
    int r = std::snprintf(out, n, "sondiag-raw: callbacks=%llu mixes=%llu nonzero-samples=%llu",
        c_cb.load(std::memory_order_relaxed), c_mix.load(std::memory_order_relaxed),
        c_nonzero.load(std::memory_order_relaxed));
    return r < 0 ? 0 : r;
}

int diag_line(char *out, unsigned n)
{
    if (!g_diag.load(std::memory_order_relaxed) || !out || !n) return 0;
    auto take = [](std::atomic<unsigned long long> &a, unsigned long long z) { return a.exchange(z, std::memory_order_relaxed); };
    const unsigned long long omin = take(d_outMin, 0xffffffffull);
    char ob[24];
    if (omin == 0xffffffffull) std::snprintf(ob, sizeof ob, "-"); else std::snprintf(ob, sizeof ob, "%llu", omin);
    // sortie-vite (d_late) is taken and dropped: proposal 176 (issue #206) —
    // on red every SDL_PutAudioStreamData write returns at once, so the
    // counter counts every write and says nothing about lateness. What shows
    // lateness here is the gap between callbacks (trou>35ms, trou-max).
    take(d_late, 0);
    const unsigned long long g35 = take(d_gap35, 0), gmax = take(d_gapMax, 0),
        lk = take(d_lockMax, 0), mx = take(d_mixMax, 0), cl = take(d_clip, 0), clg = take(d_clipGr, 0),
        og = take(d_overGr, 0), om = take(d_overMax, 0), lg = take(d_limGr, 0), lmin = take(d_limMin, 65536);
    const unsigned long long pk = take(c_peak, 0);
    // The AOT build's format (ds_emul.cpp's diag_line), with the fields this
    // core's mixer does not have — streaming-voice events (flux:), stale-byte
    // replay (rejoue:), the minimum lead (avance-min) — at zero, so the line
    // reads the same beside the AOT build's. sortie-vite is the one field
    // dropped (proposal 176): on red the write never blocks, so the figure
    // would count every write and show nothing.
    int r = std::snprintf(out, n,
        "sondiag(10s): trou>35ms=%llu trou-max=%lluus sortie-min=%sus verrou-max=%lluus"
        " melange-max=%lluus ecretes=%llu/%llugrains | flux: depasse=0 reprise=0 fin=0"
        " rejoue=0Kio avance-min=- | rejoue: crete=0 nonnul=0/0 reprise-ms=0/max0 fin-ms=0/max0"
        " | somme>pleine-echelle=%llugrains max=%llu limiteur=%llugrains gain-min=%llu%%"
        " | crete=%llu",
        g35, gmax, ob, lk, mx, cl, clg, og, om, lg, lmin * 100 / 65536, pk);
    return r < 0 ? 0 : r;
}

int voices_line(char *out, unsigned n)
{
    if (!g_diag.load(std::memory_order_relaxed) || !out || !n) return 0;
    const unsigned p = v_playing.exchange(0, std::memory_order_relaxed),
        s = v_sounding.exchange(0, std::memory_order_relaxed),
        f = v_fed.exchange(0, std::memory_order_relaxed),
        fs = v_fedSounding.exchange(0, std::memory_order_relaxed);
    int r = std::snprintf(out, n, "sondiag-voices: playing=%u sounding=%u fed=%u fed-sounding=%u", p, s, f, fs);
    return r < 0 ? 0 : r;
}

}  // namespace sondiag

// ---- the red build's seam ----------------------------------------------------
// The patch to Redivivus' DirectSound.cpp (tools/redivivus/patches/0020) calls
// these from the game's own mixer (MixLocked, DeviceCallback); they are thin
// wrappers over the shared unit above, which knows nothing of either core.
// On the AOT build nothing calls them: ds_emul.cpp keeps its own counters.
extern "C" {

void RedSondiagLockHold(unsigned long long us) { sondiag::feed_lock_hold(us); }
void RedSondiagMixTime(unsigned long long us) { sondiag::feed_mix_time(us); }
void RedSondiagWriteLate() { sondiag::feed_write_late(); }
void RedSondiagWriteGap(unsigned long long us) { sondiag::feed_write_gap(us); }
void RedSondiagWriteTime(unsigned long long us) { sondiag::feed_write_time(us); }
void RedSondiagClip(unsigned long long samples, int grain_had_any) { sondiag::feed_clip(samples, grain_had_any != 0); }
void RedSondiagOverScale(unsigned long long sum_q16) { sondiag::feed_over_scale(sum_q16); }
void RedSondiagPeak(unsigned peak) { sondiag::feed_peak(peak); }
void RedSondiagCbCall() { sondiag::feed_cb_call(); }
void RedSondiagMixCall() { sondiag::feed_mix_call(); }
void RedSondiagNonZero(unsigned long long n) { sondiag::feed_nonzero(n); }
void RedSondiagVoices(unsigned playing, unsigned sounding, unsigned fed, unsigned fed_sounding)
{
    sondiag::feed_voices(playing, sounding, fed, fed_sounding);
}

}
