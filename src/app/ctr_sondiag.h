// Sound diagnostics shared by both game cores (issue #206, docs/red-parity.md row F3):
// the clipping counters, the mixer's peaks and the `sondiag(10s)` line in game.log.
//
// The AOT build's counters live in WinVita's DirectSound emulation
// (third_party/winx86/src/runtime/ds_emul.cpp, patched at build time); the red
// build's mixer is Redivivus' own (Source/StormMac/Win32Posix/DirectSound.cpp,
// patched at build time). This unit is the one code both cores compile: the
// counter storage, the feed functions the mixer calls, and the line's format.
// What feeds the counters is each core's thin glue — a patch to ds_emul.cpp on
// AOT, a patch to DirectSound.cpp on red — and nothing here knows which core
// it is built into.
//
// Turned on by the profiler run's "sound clipping" row (game::kProfSound) or
// D2_SONDIAG=1, as on the AOT build; the heartbeat logs the line at its
// kAfterHitchLine phase (src/app/ctr_stats.cpp), as the AOT build's shell does.
#ifndef D2_APP_CTR_SONDIAG_H
#define D2_APP_CTR_SONDIAG_H

#include <cstdint>

namespace sondiag {

// The counters, fed only while diagnostics are on (set_diag(true)); when off,
// no feed function changes anything and diag_line returns 0 bytes.
void set_diag(bool on);
bool diag_on();

// The output limiter switched at run time (D2_SONLIMIT on AOT; the red
// build's mixer has no limiter, so these answer off and ignore the set).
void set_limiter(bool on);
bool limiter_on();

// Grains the mixer found with nothing left to play, since start: a counter a
// host can difference itself without taking the window diag_line keeps.
unsigned long long famine_count();
void feed_famine();

// ---- what the mixer feeds, per grain ----------------------------------------
// Each feed is a no-op when diagnostics are off. All are lock-free, any
// thread; the mixer's thread and the heartbeat's reader never block each
// other.

// The longest hold of the voice lock this grain (us).
void feed_lock_hold(unsigned long long us);
// The longest mix this grain (us).
void feed_mix_time(unsigned long long us);
// A realtime write that returned in under 2 ms (the port's queue already
// empty: a gap was played).
void feed_write_late();
// The gap between two consecutive realtime writes (us); over 35 ms cannot
// have been gapless (one grain is ~23 ms).
void feed_write_gap(unsigned long long us);
// The shortest a realtime write took (us): the output lead at its minimum.
void feed_write_time(unsigned long long us);
// Samples the clamp cut this grain, and whether the grain had any.
void feed_clip(unsigned long long samples, bool grain_had_any);
// A grain whose voice sum exceeded full scale, with the largest sum seen.
void feed_over_scale(unsigned long long sum_q16);
// A grain sent with the limiter's gain below unity, and the smallest gain
// (Q16, 65536 = unity).
void feed_limiter(unsigned gain_q16);
// The grain's peak sample (absolute, 16-bit scale): the window's and the
// session's peak.
void feed_peak(unsigned peak);

// ---- the voices census (red only, issue #206 row F1, task 113) -------------
// One mix call's census of the buffers playing: how many, how many of them
// added a non-zero sample, and how many of those are fed streams — buffers the
// game locks while they play (the music/ambience stream pump; one-shot
// effects are written before they play). Window maxima, taken by voices_line.
// Fed only while diagnostics are on, like the counters above.
void feed_voices(unsigned playing, unsigned sounding, unsigned fed, unsigned fed_sounding);

// The voices line, beside the sondiag line:
// "sondiag-voices: playing=N sounding=M fed=K fed-sounding=J". Returns bytes
// written, 0 when diagnostics are off. Takes the window (maxima since the
// last call, reset).
int voices_line(char *out, unsigned n);

// ---- the plain counters, independent of the setting ------------------------
// Fed always, whether diagnostics are on or off: they answer whether the
// mixer runs at all, which the setting-gated feeds above cannot — a feed
// behind a check that is off reads zero either way. Session totals, never
// reset; the host differences them between two lines.
void feed_cb_call();   // DeviceCallback entered
void feed_mix_call();  // MixLocked entered
// Samples in one grain that were not zero.
void feed_nonzero(unsigned long long samples);

// The plain line, logged beside the sondiag line whatever the setting:
// "sondiag-raw: callbacks=N mixes=M nonzero-samples=K". Returns bytes written.
int raw_line(char *out, unsigned n);

// The 10 s window line, in the AOT build's own format (ds_emul.cpp's
// diag_line), with one field dropped (proposal 176, issue #206): sortie-vite.
// On red every write returns at once, so the figure would count every write
// and show nothing; the gap between callbacks (trou>35ms, trou-max) is what
// shows lateness there. Returns bytes written, 0 when diagnostics are off.
// Takes the window: each counter reads as its value since the last call and
// resets.
int diag_line(char *out, unsigned n);

}  // namespace sondiag

#endif
