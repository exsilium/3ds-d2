// Connections over datagrams (issue #178, local wireless play): the game speaks TCP, the console's local
// wireless (UDS) carries datagrams that may be lost, doubled or late. This makes, of a datagram carrier,
// streams of bytes that arrive whole and in order, with a connect, a listen and an accept, so the socket
// shims (rt_shims_net.cpp) can give the game a socket whose other end is a console nearby.
//
// No I/O and no clock of its own: the carrier is the caller's, pump() is given the time. One thread at a
// time (the guest lock, as the shims run). Tested by itself over a carrier that loses, doubles and
// reorders (scripts/docker.sh test link).
//
// The protocol, each datagram: a 16-byte header {'L', type, port, the sender's stream, the receiver's
// stream, seq, ack} then a DATA's bytes. seq counts the stream's bytes from 0; ack is the next byte
// expected. Go-back-N: bytes are taken in order only, the sender sends again from the first byte not
// acknowledged after a timeout (80 ms, doubling to 1 s) or three acks for the same byte. A FIN takes one
// seq. A SYN names the port; a SYN to a port nobody listens on, or a datagram for a stream not known,
// gets a RST.
#pragma once

#include <cstddef>
#include <cstdint>
#include <deque>
#include <map>
#include <vector>

namespace rt {
namespace link {

constexpr size_t kMaxDatagram = 1400;   // UDS carries 0x5C6 (1478) bytes; the header and room to spare

struct Carrier {
    // One datagram to `node`. False: not sent now (the radio's buffer is full); it is sent again later.
    virtual bool send(uint16_t node, const uint8_t *p, size_t n) = 0;
    // One datagram waiting, into buf: its size and where it came from. 0: none.
    virtual size_t recv(uint16_t *node, uint8_t *buf, size_t cap) = 0;
    // The network the datagrams travel in, for a carrier that has to make or find one (the console's
    // local wireless; the lane's stand-in needs none). node: this console's place in it, 0 while in none
    // (the one that hosts is always 1). host: the game began, or stopped, listening for players: the
    // network made, or given up. join: the game connects to another console: a network nearby found and
    // entered (1), none (0), or not known yet, to be asked again in a moment (2: the player is choosing
    // among several). Either may take a second.
    virtual uint16_t node() { return 0; }
    virtual bool host(bool on) { return true; }
    virtual int join() { return 1; }
    // The game has closed its last socket: a network joined is left (one hosted went with its listener).
    virtual void idle() {}
    // A node that left the network since this was last asked (its console was switched off, went out
    // of range, or left): one at each call, false when there is no more. Its streams are then Lost at
    // once, not after kLostMs of silence.
    virtual bool node_left(uint16_t *node) { return false; }
    virtual ~Carrier() {}
};

enum class State {
    None,         // no such stream
    Connecting,   // a connect not answered yet
    Open,
    Closed,       // the other end closed it, after its last byte (what was received can still be read)
    Lost,         // nothing heard for kLostMs, or the other end no longer knows the stream
    Refused,      // nobody listens at that port there, or nobody answered the connect
};

struct Counts {
    uint64_t sent = 0, received = 0, resent = 0, out_of_order = 0, not_sent = 0, bytes_out = 0, bytes_in = 0;
};

class Links {
public:
    explicit Links(Carrier &carrier) : carrier_(carrier) {}

    void listen(uint16_t port, bool on);
    // A stream to `port` at `node`: its id, Connecting. Never fails here; state() says how it went.
    int connect(uint16_t node, uint16_t port);
    // A stream somebody opened to `port`: its id (Open), or -1.
    int accept(uint16_t port);
    State state(int id) const;
    uint16_t node(int id) const;
    // Bytes taken to send (the stream holds at most kSendBuffer not acknowledged). 0 while Connecting.
    size_t send(int id, const uint8_t *p, size_t n);
    // Bytes received and not read yet, and reading them.
    size_t readable(int id) const;
    size_t recv(int id, uint8_t *p, size_t n, bool peek);
    // The stream given up: what was sent is still delivered (for kLingerMs at most), then it is forgotten.
    void close(int id);
    // Every stream to and from `node` is Lost (the node left the network).
    void node_gone(uint16_t node);
    // Datagrams taken from the carrier, acknowledgements and what is due sent. Call it often (each
    // socket call, and every few ms while one waits).
    void pump(uint64_t now_ms);
    const Counts &counts() const { return counts_; }

    static constexpr size_t kSendBuffer = 256 * 1024;
    static constexpr uint32_t kLostMs = 15000, kConnectMs = 5000, kLingerMs = 3000;

private:
    struct Stream {
        uint16_t node = 0, port = 0, local = 0, remote = 0;
        State state = State::Connecting;
        bool closing = false;        // close() was called: forgotten once its FIN is acknowledged
        bool fin_sent = false, fin_acked = false, fin_received = false;
        std::deque<uint8_t> out;     // from out_base: sent and not acknowledged, then not sent yet
        uint32_t out_base = 0;       // seq of out[0]
        uint32_t out_next = 0;       // the next seq to send for the first time
        std::deque<uint8_t> in;      // received in order, not read yet
        uint32_t in_next = 0;        // the next seq expected
        bool ack_due = false;
        uint32_t dup_acks = 0;
        uint32_t rto_ms = 80;
        uint64_t resend_at = 0, heard_at = 0, said_at = 0, born_at = 0, closed_at = 0;
        bool accepted = false;       // an incoming one: handed out by accept()
    };

    Stream *find(int id);
    const Stream *find(int id) const;
    bool emit(Stream &s, uint8_t type, uint32_t seq, const uint8_t *p, size_t n);
    void send_from(Stream &s, uint32_t from, uint64_t now_ms, bool again);
    void take(uint16_t node, const uint8_t *p, size_t n, uint64_t now_ms);
    void reset_to(uint16_t node, uint16_t their_stream);

    Carrier &carrier_;
    std::map<int, Stream> streams_;   // by the local stream number
    std::vector<uint16_t> listening_;
    uint16_t next_local_ = 1;
    uint64_t now_ = 0;
    Counts counts_;
};

}  // namespace link
}  // namespace rt
