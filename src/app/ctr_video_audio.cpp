// The cinematics' sound on the console (rt::VideoAudio, which src/game/cinematics.cpp plays a
// video's soundtrack to): for both of the port's game cores. Moved here from ctr_audio.cpp, which
// keeps the AOT build's own sound sink, as it was.
//
// The sink writes its own diagnostic lines to the port's one log (issue #206 row F2, task 113):
// the channel's peaks and totals while a video plays, so a run shows by numbers what the ear
// would judge — that the video's own channel carries sound, when the first sound goes out
// against the open, and what was written and played by the close. The player's own lines
// (src/game/cinematics.cpp) give the frame side: the first frame against the sound already
// played, and the drift at the end. Times here are the console's own tick, and each line's
// "+ms" is against this open, so the lines compare within themselves on both cores.
#include "runtime/rt_host.h"

#include <3ds.h>

#include <algorithm>
#include <cstring>

namespace d2rt {
namespace audio {
namespace {

// The console's host clock, the same formula src/red/red_rt.cpp's now_us and
// src/app/ctr_writer.cpp use (this file is 3DS-only, so both cores read it).
uint64_t host_us() { return svcGetSystemTick() * 1000000ull / SYSCLOCK_ARM11; }

// The cinematics' soundtrack (rt::VideoAudio): ndsp channel 1 at the video's
// own rate, beside ds_emul's channel 0 (ndspInit is reference-counted). The
// player writes from the game thread and must never wait, so write() takes
// what fits in eight buffers of 1024 frames (~190 ms at 44.1 kHz) and
// returns. A buffer is queued when full, or at once while fewer than two
// are queued, so the DSP never runs dry for want of a full buffer.
class NdspVideoAudio : public rt::VideoAudio {
public:
    bool open(uint32_t rate, uint32_t channels) override
    {
        if (channels < 1 || channels > 2 || R_FAILED(ndspInit()))
            return false;
        channels_ = channels;
        rate_ = rate;
        pcm_ = (int16_t *)linearAlloc(kFrames * kBufs * channels * sizeof(int16_t));
        if (!pcm_) {
            ndspExit();
            return false;
        }
        ndspChnReset(kChannel);
        ndspChnSetInterp(kChannel, NDSP_INTERP_LINEAR);
        ndspChnSetRate(kChannel, (float)rate);
        ndspChnSetFormat(kChannel, channels == 2 ? NDSP_FORMAT_STEREO_PCM16 : NDSP_FORMAT_MONO_PCM16);
        float mix[12] = {1.0f, 1.0f};
        ndspChnSetMix(kChannel, mix);
        std::memset(bufs_, 0, sizeof bufs_);
        for (int i = 0; i < kBufs; i++) {
            bufs_[i].data_pcm16 = pcm_ + (size_t)i * kFrames * channels;
            bufs_[i].status = NDSP_WBUF_FREE;
        }
        next_ = 0, fill_ = 0, submitted_ = 0;
        open_ = true;
        // Diagnostics: a fresh window for this video.
        open_us_ = host_us();
        written_frames_ = 0, nonzero_samples_ = 0, peak_ = 0;
        first_write_us_ = 0, first_heard_us_ = 0, last_say_us_ = open_us_;
        rt::logf("video audio: open %u Hz %uch (ndsp channel %d)", rate, channels, kChannel);
        return true;
    }

    uint32_t write(const int16_t *pcm, uint32_t frames) override
    {
        uint32_t taken = 0;
        while (open_ && taken < frames) {
            ndspWaveBuf &b = bufs_[next_];
            if (b.status == NDSP_WBUF_QUEUED || b.status == NDSP_WBUF_PLAYING)
                break;   // all eight in use
            const uint32_t n = std::min<uint32_t>(frames - taken, kFrames - fill_);
            std::memcpy(b.data_pcm16 + (size_t)fill_ * channels_, pcm + (size_t)taken * channels_,
                        (size_t)n * channels_ * sizeof(int16_t));
            fill_ += n, taken += n;
            if (fill_ == kFrames || queued() < 2)
                submit();
        }
        if (taken)
            say_write(pcm, taken);
        return taken;
    }

    uint64_t played() override
    {
        if (!open_)
            return 0;
        uint64_t pending = 0;
        for (const ndspWaveBuf &b : bufs_)
            if (b.status == NDSP_WBUF_QUEUED || b.status == NDSP_WBUF_PLAYING)
                pending += b.nsamples;
        pending -= std::min<uint64_t>(pending, ndspChnGetSamplePos(kChannel));
        const uint64_t result = submitted_ - pending;
        if (result && !first_heard_us_) {
            first_heard_us_ = host_us();
            rt::logf("video audio: first sound out +%llu ms",
                     (unsigned long long)((first_heard_us_ - open_us_) / 1000));
        }
        return result;
    }

    void close() override
    {
        if (!open_)
            return;
        // Diagnostics, read before the channel is cleared: what the video's own
        // channel carried, and how much of it the DSP had played by the close.
        const uint64_t played_frames = played();
        const uint64_t now = host_us();
        rt::logf("video audio: close +%llu ms: %llu frames written (%llu ms), %llu played (%llu ms),"
                 " peak %u, nonzero %llu%s",
                 (unsigned long long)((now - open_us_) / 1000),
                 (unsigned long long)written_frames_, (unsigned long long)(written_frames_ * 1000 / rate_),
                 (unsigned long long)played_frames, (unsigned long long)(played_frames * 1000 / rate_),
                 peak_, (unsigned long long)nonzero_samples_,
                 first_write_us_ ? "" : " (no sound written)");
        open_ = false;
        ndspChnWaveBufClear(kChannel);
        ndspChnReset(kChannel);
        linearFree(pcm_);
        pcm_ = nullptr;
        ndspExit();
    }

private:
    static constexpr int kChannel = 1, kBufs = 8;
    static constexpr uint32_t kFrames = 1024;

    // Diagnostics for one write: the peak sample and the non-zero count over
    // what was taken, the totals, the first write's line, and a line every
    // ~3 s so the log shows the channel carrying sound while the video plays.
    void say_write(const int16_t *pcm, uint32_t frames)
    {
        for (uint32_t i = 0; i < frames * channels_; i++) {
            const int v = pcm[i];
            if (v)
                nonzero_samples_++;
            const unsigned a = v < 0 ? (unsigned)(-(int64_t)v) : (unsigned)v;
            if (a > peak_)
                peak_ = a;
        }
        written_frames_ += frames;
        const uint64_t now = host_us();
        if (!first_write_us_) {
            first_write_us_ = now;
            rt::logf("video audio: first write +%llu ms (%u frames)",
                     (unsigned long long)((now - open_us_) / 1000), frames);
        }
        if (now - last_say_us_ >= 3000000) {
            last_say_us_ = now;
            rt::logf("video audio: +%llu ms: %llu frames written, peak %u, nonzero %llu",
                     (unsigned long long)((now - open_us_) / 1000),
                     (unsigned long long)written_frames_, peak_,
                     (unsigned long long)nonzero_samples_);
        }
    }

    int queued() const
    {
        int n = 0;
        for (const ndspWaveBuf &b : bufs_)
            n += b.status == NDSP_WBUF_QUEUED || b.status == NDSP_WBUF_PLAYING;
        return n;
    }
    void submit()
    {
        ndspWaveBuf &b = bufs_[next_];
        b.nsamples = fill_;
        DSP_FlushDataCache(b.data_pcm16, fill_ * channels_ * sizeof(int16_t));
        ndspChnWaveBufAdd(kChannel, &b);
        submitted_ += fill_;
        fill_ = 0;
        next_ = (next_ + 1) % kBufs;
    }

    bool open_ = false;
    uint32_t channels_ = 2, fill_ = 0;
    int next_ = 0;
    uint64_t submitted_ = 0;
    int16_t *pcm_ = nullptr;
    ndspWaveBuf bufs_[kBufs];
    // Diagnostics (row F2): this open's window.
    uint32_t rate_ = 44100;
    uint64_t open_us_ = 0, written_frames_ = 0, nonzero_samples_ = 0;
    unsigned peak_ = 0;
    uint64_t first_write_us_ = 0, first_heard_us_ = 0, last_say_us_ = 0;
};

NdspVideoAudio g_video_audio;

}  // namespace

rt::VideoAudio *video_sink() { return &g_video_audio; }

}  // namespace audio
}  // namespace d2rt
