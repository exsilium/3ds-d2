// See rt_net_link.h.
#include "runtime/rt_net_link.h"

#include <algorithm>
#include <cstring>

namespace rt {
namespace link {
namespace {

enum : uint8_t { kSyn = 1, kSynAck = 2, kData = 3, kFin = 4, kRst = 5 };
constexpr size_t kHeader = 16;
constexpr size_t kPayload = kMaxDatagram - kHeader;
constexpr uint32_t kWindow = 16 * (uint32_t)kPayload;   // bytes sent and not acknowledged at once
constexpr uint32_t kRtoFirstMs = 80, kRtoMostMs = 1000, kKeepAliveMs = 1000, kSynEveryMs = 200;

void put16(uint8_t *p, uint16_t v) { p[0] = (uint8_t)v, p[1] = (uint8_t)(v >> 8); }
void put32(uint8_t *p, uint32_t v) { put16(p, (uint16_t)v), put16(p + 2, (uint16_t)(v >> 16)); }
uint16_t get16(const uint8_t *p) { return (uint16_t)(p[0] | p[1] << 8); }
uint32_t get32(const uint8_t *p) { return get16(p) | (uint32_t)get16(p + 2) << 16; }

}  // namespace

Links::Stream *Links::find(int id)
{
    const auto it = streams_.find(id);
    return it == streams_.end() ? nullptr : &it->second;
}
const Links::Stream *Links::find(int id) const
{
    const auto it = streams_.find(id);
    return it == streams_.end() ? nullptr : &it->second;
}

void Links::listen(uint16_t port, bool on)
{
    const auto it = std::find(listening_.begin(), listening_.end(), port);
    if (on && it == listening_.end())
        listening_.push_back(port);
    if (!on && it != listening_.end())
        listening_.erase(it);
}

int Links::connect(uint16_t node, uint16_t port)
{
    while (!next_local_ || streams_.count(next_local_))
        next_local_++;
    const int id = next_local_++;
    Stream &s = streams_[id];
    s.node = node, s.port = port, s.local = (uint16_t)id;
    s.born_at = 0;     // stamped at the next pump, which also sends the SYN: the time is pump's to know
    s.resend_at = 0;
    return id;
}

int Links::accept(uint16_t port)
{
    for (auto &kv : streams_) {
        Stream &s = kv.second;
        if (s.remote && s.port == port && !s.accepted && s.state != State::Connecting && s.born_at == ~0ull) {
            s.accepted = true;
            return kv.first;
        }
    }
    return -1;
}

State Links::state(int id) const
{
    const Stream *s = find(id);
    return s && !s->closing ? s->state : State::None;
}

uint16_t Links::node(int id) const
{
    const Stream *s = find(id);
    return s ? s->node : 0;
}

size_t Links::send(int id, const uint8_t *p, size_t n)
{
    Stream *s = find(id);
    if (!s || s->closing || s->state != State::Open)
        return 0;
    const size_t room = s->out.size() < kSendBuffer ? kSendBuffer - s->out.size() : 0;
    n = std::min(n, room);
    s->out.insert(s->out.end(), p, p + n);
    return n;
}

size_t Links::readable(int id) const
{
    const Stream *s = find(id);
    return s && !s->closing ? s->in.size() : 0;
}

size_t Links::recv(int id, uint8_t *p, size_t n, bool peek)
{
    Stream *s = find(id);
    if (!s || s->closing)
        return 0;
    n = std::min(n, s->in.size());
    std::copy(s->in.begin(), s->in.begin() + n, p);
    if (!peek)
        s->in.erase(s->in.begin(), s->in.begin() + n);
    return n;
}

void Links::close(int id)
{
    Stream *s = find(id);
    if (!s || s->closing)
        return;
    if (s->state != State::Open && s->state != State::Closed) {   // nothing the other end waits for
        if (s->state == State::Connecting && s->remote)
            reset_to(s->node, s->remote);
        streams_.erase(id);
        return;
    }
    s->closing = true;
    s->closed_at = now_;
    s->in.clear();
}

void Links::node_gone(uint16_t node)
{
    for (auto it = streams_.begin(); it != streams_.end();) {
        Stream &s = it->second;
        if (s.node == node && s.closing) {
            it = streams_.erase(it);
            continue;
        }
        if (s.node == node && (s.state == State::Open || s.state == State::Connecting))
            s.state = s.state == State::Open ? State::Lost : State::Refused;
        ++it;
    }
}

bool Links::emit(Stream &s, uint8_t type, uint32_t seq, const uint8_t *p, size_t n)
{
    uint8_t d[kMaxDatagram];
    d[0] = 'L', d[1] = type;
    put16(d + 2, s.port), put16(d + 4, s.local), put16(d + 6, s.remote);
    put32(d + 8, seq), put32(d + 12, s.in_next + (s.fin_received ? 1 : 0));
    if (n)
        std::memcpy(d + kHeader, p, n);
    if (!carrier_.send(s.node, d, kHeader + n)) {
        counts_.not_sent++;
        return false;
    }
    counts_.sent++;
    counts_.bytes_out += n;
    s.said_at = now_;
    s.ack_due = false;
    return true;
}

void Links::reset_to(uint16_t node, uint16_t their_stream)
{
    Stream s;
    s.node = node, s.remote = their_stream;
    emit(s, kRst, 0, nullptr, 0);
}

// DATA from seq `from` up to the window's end, then the FIN if everything before it went.
void Links::send_from(Stream &s, uint32_t from, uint64_t now_ms, bool again)
{
    const uint32_t end = s.out_base + (uint32_t)s.out.size();
    const uint32_t limit = std::min(end, s.out_base + kWindow);
    uint8_t part[kPayload];
    bool went = false;
    while (from < limit) {
        const size_t n = std::min<size_t>(limit - from, kPayload);
        std::copy(s.out.begin() + (from - s.out_base), s.out.begin() + (from - s.out_base) + n, part);
        if (!emit(s, kData, from, part, n))
            break;
        if (again)
            counts_.resent++;
        from += (uint32_t)n;
        went = true;
    }
    if (from > s.out_next)
        s.out_next = from;
    if (s.closing && s.out_next == end && (!s.fin_sent || again) && from == end) {
        if (emit(s, kFin, end, nullptr, 0))
            s.fin_sent = true, went = true;
    }
    if (went && (!s.resend_at || again))
        s.resend_at = now_ms + s.rto_ms;
}

void Links::take(uint16_t node, const uint8_t *p, size_t n, uint64_t now_ms)
{
    if (n < kHeader || p[0] != 'L')
        return;
    const uint8_t type = p[1];
    const uint16_t port = get16(p + 2), theirs = get16(p + 4), ours = get16(p + 6);
    const uint32_t seq = get32(p + 8), ack = get32(p + 12);
    counts_.received++;

    if (type == kSyn) {
        for (auto &kv : streams_)   // the SYN again: its answer was lost
            if (kv.second.node == node && kv.second.remote == theirs && kv.second.born_at == ~0ull) {
                emit(kv.second, kSynAck, 0, nullptr, 0);
                return;
            }
        if (std::find(listening_.begin(), listening_.end(), port) == listening_.end()) {
            reset_to(node, theirs);
            return;
        }
        while (!next_local_ || streams_.count(next_local_))
            next_local_++;
        Stream &s = streams_[next_local_];
        s.node = node, s.port = port, s.local = next_local_++, s.remote = theirs;
        s.state = State::Open;
        s.born_at = ~0ull;   // an incoming one (accept's mark)
        s.heard_at = now_ms;
        emit(s, kSynAck, 0, nullptr, 0);
        return;
    }

    Stream *s = find(ours);
    if (!s || s->node != node || (s->remote && s->remote != theirs)) {
        if (type != kRst)
            reset_to(node, theirs);
        return;
    }
    s->heard_at = now_ms;
    if (type == kRst) {
        if (s->closing) {
            streams_.erase(ours);
            return;
        }
        s->state = s->state == State::Connecting ? State::Refused : s->state == State::Open ? State::Lost : s->state;
        return;
    }
    if (type == kSynAck) {
        if (s->state == State::Connecting) {
            s->remote = theirs;
            s->state = State::Open;
            s->resend_at = 0;
            s->ack_due = true;
        }
        return;
    }
    if (s->state == State::Connecting)
        return;

    // What it acknowledges.
    const uint32_t end = s->out_base + (uint32_t)s->out.size();
    if (ack > s->out_base && ack <= end + (s->fin_sent ? 1 : 0)) {
        const uint32_t bytes = std::min(ack, end) - s->out_base;
        s->out.erase(s->out.begin(), s->out.begin() + bytes);
        s->out_base += bytes;
        if (s->out_next < s->out_base)
            s->out_next = s->out_base;
        if (s->fin_sent && ack == end + 1)
            s->fin_acked = true;
        s->dup_acks = 0;
        s->rto_ms = kRtoFirstMs;
        s->resend_at = s->out_next > s->out_base || (s->fin_sent && !s->fin_acked) ? now_ms + s->rto_ms : 0;
    } else if (ack == s->out_base && s->out_next > s->out_base && n == kHeader && type == kData) {
        if (++s->dup_acks == 3) {   // it got later bytes without this one: send again now
            s->dup_acks = 0;
            send_from(*s, s->out_base, now_ms, true);
        }
    }

    // What it brings.
    const size_t len = n - kHeader;
    if (type == kData && len) {
        if (seq == s->in_next && !s->fin_received) {
            s->in.insert(s->in.end(), p + kHeader, p + n);
            s->in_next += (uint32_t)len;
            counts_.bytes_in += len;
        } else if (seq > s->in_next) {
            counts_.out_of_order++;
        }
        s->ack_due = true;
    }
    if (type == kFin) {
        if (seq == s->in_next && !s->fin_received) {
            s->fin_received = true;
            if (s->state == State::Open)
                s->state = State::Closed;
        }
        s->ack_due = true;
    }
}

void Links::pump(uint64_t now_ms)
{
    now_ = now_ms;
    uint8_t d[kMaxDatagram + 64];
    uint16_t node = 0;
    for (int taken = 0; taken < 256; taken++) {
        const size_t n = carrier_.recv(&node, d, sizeof d);
        if (!n)
            break;
        take(node, d, n, now_ms);
    }
    for (auto it = streams_.begin(); it != streams_.end();) {
        Stream &s = it->second;
        if (s.state == State::Connecting) {
            if (!s.born_at)
                s.born_at = s.heard_at = now_ms ? now_ms : 1;
            if (now_ms - s.born_at > kConnectMs)
                s.state = State::Refused;
            else if (now_ms >= s.resend_at && emit(s, kSyn, 0, nullptr, 0))
                s.resend_at = now_ms + kSynEveryMs;
            ++it;
            continue;
        }
        const bool live = s.state == State::Open || (s.state == State::Closed && s.closing) ||
                          (s.state == State::Closed && !s.out.empty());
        if (s.closing && (s.fin_acked || now_ms - s.closed_at > kLingerMs || !live)) {
            it = streams_.erase(it);
            continue;
        }
        if (!live && !(s.state == State::Closed && s.ack_due)) {
            ++it;
            continue;
        }
        if (s.state == State::Open && now_ms - s.heard_at > kLostMs) {
            s.state = State::Lost;
            ++it;
            continue;
        }
        const uint32_t end = s.out_base + (uint32_t)s.out.size();
        if (s.resend_at && now_ms >= s.resend_at && (s.out_next > s.out_base || (s.fin_sent && !s.fin_acked))) {
            s.rto_ms = std::min(s.rto_ms * 2, kRtoMostMs);
            s.resend_at = 0;
            send_from(s, s.out_base, now_ms, true);
        } else if (s.out_next < end || (s.closing && !s.fin_sent)) {
            send_from(s, s.out_next, now_ms, false);
        }
        if (s.ack_due || now_ms - s.said_at > kKeepAliveMs)
            emit(s, kData, s.out_next, nullptr, 0);
        ++it;
    }
}

}  // namespace link
}  // namespace rt
