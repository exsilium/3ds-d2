// Diablo II 1.14d's cinematics, decoded natively (src/game/bink).
//
// How the game plays a video. Its renderers share one function table layout,
// and three entries of it play cinematics: +0x34 "enter video mode", +0x38
// "play" (fastcall: ecx = file name, edx = scaling mode, one stack argument:
// a callback run every loop iteration) and +0x3c "is a video playing". The
// DirectDraw, Direct3D and Glide renderers implement them with binkw32 and a
// modal message loop. The runtime runs the GDI renderer (-w), whose table
// (0x74c4a8) has stubs there: "enter video mode" fails, so the game skips
// every cinematic without calling binkw32 at all. Those imports stay
// unimplemented (rt_shims_misc.cpp).
//
// Here the three GDI entries are replaced. "Play" does what the DirectDraw
// player does: open the file (stored uncompressed in d2video.mpq /
// d2xvideo.mpq, so it is read in place), decode a frame ahead of the one on
// screen, present each at its time, and own the message loop while the
// video runs. Each frame goes to the platform as YUV through
// RunOptions::present, the sound through RunOptions::video_audio. The game's
// callback (an integrity check whose result the player ignores) is not run.
//
// The loop itself is guest code, a few bytes written over the GDI stubs it
// replaces (only their table slots refer to them):
//     if (VideoOpen(name, mode)) while ((ms = VideoStep()) != -1) Sleep(ms);
// Waits must happen in guest code: the scheduler switches threads when a
// shim returns, not inside one, so a native loop could never let the
// game's other threads run (nor, on the virtual clock, let time pass).
// VideoStep does at most one frame's work and says how long until the next.
//
// Timing: the soundtrack is the clock. Audio packets are read and decoded
// up to ~250 ms ahead of what is heard, so the sound keeps going through a
// slow video frame; a frame that is a whole frame late is decoded but not
// shown. Without sound the guest clock paces playback.
//
// Skipping follows the game's rule (its DirectDraw loop): a character key
// (Esc and Enter: Start, R + Start) or a mouse button (A, B, a tap) ends the
// video. The press that ended it is swallowed together with its release, so
// the next screen never sees half of it, and the game's own Escape handling
// never sees it at all: one press skips one video.
#include "game/cinematics.h"


#include "game/bink/bink_audio.h"
#include "game/bink/bink_file.h"
#include "game/bink/bink_video.h"
#include "game/mpq.h"

#include "runtime/rt_host.h"

#include <algorithm>
#include <cstring>
#include <memory>
#include <new>
#include <string>
#include <vector>

namespace game {
namespace {

constexpr uint32_t WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101, WM_CHAR = 0x0102, WM_SYSKEYDOWN = 0x0104,
                   WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_RBUTTONDOWN = 0x0204, WM_RBUTTONUP = 0x0205,
                   WM_MBUTTONDOWN = 0x0207, WM_MBUTTONUP = 0x0208;

bool g_playing = false;

// The video file: loose in the game folder, else stored in an archive.
bool find_video(const std::string &name, std::string &host, uint64_t &offset)
{
    if (rt::host_path(name, false, host)) {
        offset = 0;
        return true;
    }
    for (const char *archive : {"patch_d2.mpq", "d2xvideo.mpq", "d2video.mpq"}) {
        uint32_t size;
        if (rt::host_path(archive, false, host) && mpq_find_stored(host, name, offset, size))
            return true;
    }
    return false;
}

class Session {
public:
    bool open(const std::string &name, const std::string &host, uint64_t offset);
    // One turn of the loop: milliseconds to sleep, or -1 when finished.
    int step();
    ~Session()
    {
        if (audio_out_)
            audio_out_->close();
    }

private:
    static constexpr uint32_t kAhead = 16;          // video packets read ahead, at most
    static constexpr uint64_t kAudioLeadUs = 250000;

    struct Queued {
        std::vector<uint8_t> data;
        size_t size = 0;
    };

    bool read_ahead();
    uint64_t audio_decoded_us() const
    {
        return (audio_written_ + (pcm_.size() - pcm_at_) / audio_.channels()) * 1000000 / audio_.rate();
    }
    void feed_audio();
    uint64_t clock_us();
    bool decode_next();
    void present();
    bool poll_skip();
    int finish(const char *how);

    std::string name_;           // as the game asked for it
    bink::File file_;
    bink::VideoDecoder video_;
    bink::AudioDecoder audio_;
    rt::VideoAudio *audio_out_ = nullptr;
    uint32_t frames_ = 0;
    uint64_t period_us_ = 0;   // one frame

    std::vector<Queued> ring_;   // video packets read ahead
    uint32_t ring_head_ = 0, ring_count_ = 0;
    uint32_t next_read_ = 0, next_show_ = 0;
    bool decoded_ = false;       // frame next_show_ is decoded, waiting for its time

    std::vector<int16_t> pcm_;   // decoded, not yet taken by the platform
    size_t pcm_at_ = 0;
    uint64_t audio_written_ = 0; // frames given to the platform
    uint64_t start_us_ = 0;

    uint32_t last_key_ = 0;
    uint32_t release_msg_ = 0, release_key_ = 0;
    uint64_t release_deadline_ms_ = 0;   // nonzero: skipped, swallowing input until the release
    bool started_ = false;

    // Statistics for the log.
    uint32_t shown_ = 0, dropped_ = 0;
    uint64_t decode_us_ = 0, decode_worst_us_ = 0;   // integers: no floating point on the game's thread (issue #24)
};

bool Session::open(const std::string &name, const std::string &host, uint64_t offset)
{
    name_ = name;
    if (!file_.open(host, offset))
        return false;
    const bink::Header &h = file_.header();
    if (!video_.init(h.width, h.height, h.revision, h.video_flags))
        return false;
    frames_ = h.frames;
    period_us_ = (uint64_t)1000000 * h.fps_den / h.fps_num;
    ring_.resize(kAhead);
    for (Queued &q : ring_)
        q.data.resize(h.largest_frame);
    audio_out_ = rt::options().video_audio;
    if (audio_out_ && h.audio_tracks && audio_.init(h.audio_rate, h.audio_channels, h.audio_dct)) {
        if (!audio_out_->open(h.audio_rate, h.audio_channels))
            audio_out_ = nullptr;
    } else {
        audio_out_ = nullptr;
    }
    rt::logf("cinematic: %ux%u, %u frames at %u/%u fps, sound %s", h.width, h.height, h.frames, h.fps_num, h.fps_den,
             audio_out_ ? "on" : "off");
    return true;
}

// Reads frame next_read_: its audio is decoded at once, its video queued.
bool Session::read_ahead()
{
    bink::File::Packet p;
    if (ring_count_ == kAhead || next_read_ >= frames_ || !file_.read_frame(next_read_, p))
        return false;
    if (audio_out_ && p.audio) {
        pcm_.erase(pcm_.begin(), pcm_.begin() + (ptrdiff_t)pcm_at_);   // drop what the platform took
        pcm_at_ = 0;
        const size_t had = pcm_.size();
        if (!audio_.decode(p.audio, p.audio_size, pcm_))
            pcm_.resize(had);   // a damaged packet: none of it
    }
    Queued &q = ring_[(ring_head_ + ring_count_) % kAhead];
    std::memcpy(q.data.data(), p.video, p.video_size);
    q.size = p.video_size;
    ring_count_++;
    next_read_++;
    return true;
}

void Session::feed_audio()
{
    if (!audio_out_ || pcm_at_ == pcm_.size())
        return;
    const uint32_t ch = audio_.channels();
    const uint32_t frames = (uint32_t)((pcm_.size() - pcm_at_) / ch);
    const uint32_t took = audio_out_->write(&pcm_[pcm_at_], frames);
    pcm_at_ += (size_t)took * ch;
    audio_written_ += took;
}

// Media time: what has been heard, or the guest clock without sound (and
// once the soundtrack has run out or stalls for more than 200 ms).
uint64_t Session::clock_us()
{
    const uint64_t wall = rt::now_us() - start_us_;
    if (!audio_out_)
        return wall;
    const uint64_t heard = audio_out_->played() * 1000000 / audio_.rate();
    return std::max(heard, wall > 200000 ? wall - 200000 : 0);
}

bool Session::decode_next()
{
    Queued &q = ring_[ring_head_];
    const uint64_t t0 = cinematic_host_us();   // host time: the guest clock may be virtual
    const bool ok = video_.decode(q.data.data(), q.size);
    const uint64_t us = cinematic_host_us() - t0;
    decode_us_ += us;
    decode_worst_us_ = std::max(decode_worst_us_, us);
    ring_head_ = (ring_head_ + 1) % kAhead;
    ring_count_--;
    return ok;
}

void Session::present()
{
    if (!rt::options().present)
        return;
    rt::Frame f;
    f.pixels = nullptr;
    f.palette = nullptr;
    f.width = video_.width();
    f.height = video_.height();
    f.stride = 0;
    for (int i = 0; i < 3; i++) {
        f.yuv[i] = video_.plane(i);
        f.yuv_stride[i] = video_.stride(i);
    }
    // 640x146 and 640x240 are stored at half height and shown doubled.
    f.display_height = f.height <= 240 ? 2 * f.height : f.height;
    f.video_name = name_.c_str();
    f.video_ms = (uint32_t)(next_show_ * period_us_ / 1000);
    f.video_length_ms = (uint32_t)(frames_ * period_us_ / 1000);
    rt::options().present(f);
    // The first frame against the first sound (issue #206 row F2, task 113):
    // how much sound the video's channel had already played when the first
    // frame went up — the sink's own lines give the sound's side.
    if (shown_ == 0 && audio_out_)
        rt::logf("cinematic: first frame shown, %llu frames of sound played",
                 (unsigned long long)audio_out_->played());
    shown_++;
}

bool Session::poll_skip()
{
    rt::InputMessage m;
    while (rt::take_input_message(m)) {
        switch (m.message) {
        case WM_KEYDOWN:
        case WM_SYSKEYDOWN:
            last_key_ = m.wparam;
            break;
        case WM_CHAR:
            release_msg_ = WM_KEYUP, release_key_ = last_key_;
            return true;
        case WM_LBUTTONDOWN:
            release_msg_ = WM_LBUTTONUP;
            return true;
        case WM_RBUTTONDOWN:
            release_msg_ = WM_RBUTTONUP;
            return true;
        case WM_MBUTTONDOWN:
            release_msg_ = WM_MBUTTONUP;
            return true;
        default:
            break;   // moves, releases, other keys: swallowed
        }
    }
    return false;
}

int Session::finish(const char *how)
{
    const uint32_t decoded = next_show_ + (decoded_ ? 1 : 0);
    const unsigned avg = decoded ? (unsigned)((decode_us_ / decoded + 5) / 10) : 0,   // hundredths of a ms
        worst = (unsigned)((decode_worst_us_ + 5) / 10);
    rt::logf("cinematic: %s at frame %u/%u: %u shown, %u dropped, decode %u.%02u ms/frame (worst %u.%02u)", how,
             next_show_, frames_, shown_, dropped_, avg / 100, avg % 100, worst / 100, worst % 100);
    if (audio_out_) {
        // The drift at the end (issue #206 row F2, task 113): the sound's played
        // position against the video's, both in ms — the sink's close line gives
        // the channel's totals beside this.
        const uint64_t played_us = audio_out_->played() * 1000000 / audio_.rate();
        const uint64_t video_us = (uint64_t)next_show_ * period_us_;
        rt::logf("cinematic: %s with sound: %llu ms played against %llu ms of video (drift %lld ms)", how,
                 (unsigned long long)(played_us / 1000), (unsigned long long)(video_us / 1000),
                 (long long)(played_us / 1000) - (long long)(video_us / 1000));
    }
    return -1;
}

int Session::step()
{
    if (rt::exit_requested())
        return finish("stopped");
    if (!started_) {
        started_ = true;
        start_us_ = rt::now_us();
    }
    // Skipped: swallow input until the press that skipped is released (at most 5 s).
    if (release_deadline_ms_) {
        rt::InputMessage m;
        while (rt::take_input_message(m))
            if (m.message == release_msg_ && (m.message != WM_KEYUP || m.wparam == release_key_))
                return finish("skipped");
        return rt::now_ms() >= release_deadline_ms_ ? finish("skipped") : 10;
    }
    if (poll_skip()) {
        release_deadline_ms_ = rt::now_ms() + 5000;
        return 0;
    }
    // Keep the next frame's packet at hand, and the sound ahead.
    while (next_read_ < frames_ && ring_count_ < kAhead &&
           (next_read_ <= next_show_ + 1 || (audio_out_ && audio_decoded_us() < clock_us() + kAudioLeadUs)))
        if (!read_ahead())
            break;
    feed_audio();
    if (!decoded_) {
        if (next_show_ >= frames_) {
            // All shown: let the sound finish (or its last frame's time pass).
            if (clock_us() >= (uint64_t)frames_ * period_us_ ||
                (audio_out_ && audio_out_->played() >= audio_written_ && pcm_at_ == pcm_.size()))
                return finish("ended");
            return 10;
        }
        if (!ring_count_ || !decode_next()) {
            rt::logf("cinematic: frame %u could not be %s", next_show_, ring_count_ ? "decoded" : "read");
            return finish("stopped");
        }
        decoded_ = true;
    }
    const uint64_t now = clock_us(), due = next_show_ * period_us_;
    if (now < due)
        return (int)std::min<uint64_t>((due - now) / 1000 + 1, 10);   // input is polled at least every 10 ms
    // A whole frame late, with another one to show: skip this one.
    if (now >= due + period_us_ && next_show_ + 1 < frames_)
        dropped_++;
    else
        present();
    next_show_++;
    decoded_ = false;
    return 0;
}

std::unique_ptr<Session> g_session;

// VideoOpen(name, mode): 1 if the video plays (VideoStep follows), 0 to skip it.
}  // namespace

bool cinematic_playing()
{
    return __atomic_load_n(&g_playing, __ATOMIC_RELAXED);
}

// A video opened by the name the game asks for it by, and played a step at a time: the core's
// own way from the game's video call comes here (cinematics.h).
bool cinematic_open(const std::string &name, unsigned mode)
{
    rt::logf("cinematic: %s (mode %u)", name.c_str(), mode);
    std::string host;
    uint64_t offset = 0;
    if (!find_video(name, host, offset)) {
        rt::logf("cinematic: not found, skipped");
        return false;
    }
    if (rt::options().video_event)
        rt::options().video_event("open");
    // The host heap can be short (issue #24: the JIT's records hold it down
    // to a reserve in a long session, and a video takes about 2 MiB): a
    // video that cannot have its buffers is skipped, not the game ended.
    bool opened = false, no_memory = false;
    try {
        g_session.reset(new Session);
        opened = g_session->open(name, host, offset);
    } catch (const std::bad_alloc &) {
        no_memory = true;
    }
    if (!opened) {
        rt::logf(no_memory ? "cinematic: no host memory for it, skipped" : "cinematic: cannot be decoded, skipped");
        g_session.reset();
        if (rt::options().video_event)
            rt::options().video_event("close");
        return false;
    }
    g_playing = true;
    return true;
}

int cinematic_step()
{
    int ms = -1;
    try {
        ms = g_session ? g_session->step() : -1;
    } catch (const std::bad_alloc &) {   // its sound's buffer could not grow: the video ends here
        rt::logf("cinematic: no host memory to go on, ended");
    }
    if (ms < 0) {
        g_session.reset();   // the decoder's memory goes with it
        g_playing = false;
        if (rt::options().video_event)
            rt::options().video_event("close");
    }
    return ms;
}

}  // namespace game
