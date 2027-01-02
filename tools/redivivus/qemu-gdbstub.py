#!/usr/bin/env python3
# Sample a qemu-user guest through qemu's gdbstub (-g PORT): where its threads' programme
# counters point, and runtime pokes of named globals (issue #206, task 69: is the red
# build's per-frame host CPU its work, or a wait that spins?). No gdb in the images, so
# this speaks the gdb-remote protocol directly; it runs inside the container beside the
# qemu it measures (tools/redivivus/arm32-run.sh starts it when build/redivivus/gdbstub.on
# exists).
#
# qemu-user's stub does not service the socket while the guest runs (its async interrupt
# is ignored), so the stops come from a software breakpoint: --break names a function, the
# tool plants a Z0 breakpoint on it and every hit stops all threads, which is when it
# reads each thread's pc and lr, applies the --poke list and logs the --peek list. The
# breakpoint's own hit rate is the sampling cadence, so it belongs on a once-per-frame
# function. --unbreak-at removes it after that many seconds (an uncapped run must not pay
# a stop per frame). Everything lands in --out: a maps snapshot, the poke/peek log, the
# samples and a per-function summary.
#
#   python3 tools/redivivus/qemu-gdbstub.py --port 1234 --bin <the guest ELF> --out pcs.txt \
#       --seconds 120 --break 'D2gfx::D2GFX::EndScene' [--poke name=value,...] \
#       [--poke-at 60] [--peek name,...] [--unbreak-at 150] [--no-sample]
import bisect
import os
import re
import socket
import struct
import subprocess
import sys
import time

NM_CANDIDATES = ["arm-linux-gnueabihf-nm", "arm-linux-gnueabi-nm", "llvm-nm", "nm"]


def log(out, line):
    out.write(line + "\n")
    out.flush()


def find_qemu_pid():
    # qemu-user may rename itself to the guest's name (prctl), so match the executable
    # first and the comm as a fallback.
    for p in os.listdir("/proc"):
        if not p.isdigit():
            continue
        try:
            if os.readlink("/proc/%s/exe" % p).endswith("/qemu-arm"):
                return int(p)
        except OSError:
            pass
    for p in os.listdir("/proc"):
        if not p.isdigit():
            continue
        try:
            with open("/proc/%s/comm" % p) as f:
                if f.read().strip() == "qemu-arm":
                    return int(p)
        except OSError:
            pass
    return None


def read_maps(pid):
    with open("/proc/%d/maps" % pid) as f:
        return [line.rstrip("\n") for line in f]


def parse_map_line(line):
    parts = line.split(None, 5)
    start, end = (int(x, 16) for x in parts[0].split("-"))
    offset = int(parts[2], 16)
    path = parts[5] if len(parts) > 5 else ""
    return start, end, offset, path


class Elf:
    # The guest is 32-bit ARM; the program headers give the load bias that turns a runtime
    # pc into a symbol-table address (and back), for PIE and fixed alike. The bias comes
    # from the maps, not assumption: .bss is mapped anonymously, so a maps line's path
    # cannot be trusted to name the binary.
    def __init__(self, path):
        self.path = path
        with open(path, "rb") as f:
            ident = f.read(16)
            if ident[:4] != b"\x7fELF" or ident[4] != 1:
                raise SystemExit("qemu-gdbstub: %s is not a 32-bit ELF" % path)
            e = "<" if ident[5] == 1 else ">"
            vals = struct.unpack(e + "HHIIIIIHHHHHH", f.read(36))
            phoff, phentsize, phnum = vals[4], vals[8], vals[10]
            f.seek(phoff)
            self.loads = []
            for _ in range(phnum):
                ph = f.read(phentsize)
                p_type, p_offset, p_vaddr, _p, p_filesz, p_memsz, _f, _a = struct.unpack(e + "IIIIIIII", ph[:32])
                if p_type == 1:  # PT_LOAD
                    self.loads.append((p_offset, p_vaddr, p_filesz, p_memsz))
        if not self.loads:
            raise SystemExit("qemu-gdbstub: %s has no PT_LOAD" % path)
        # p_vaddr - p_offset is constant across a well-formed ELF's LOADs; with a maps
        # line's start - offset it gives the load bias (0 for a fixed-address binary).
        self.k = self.loads[0][1] - self.loads[0][0]
        self.max_vaddr = max(v + m for _o, v, _f, m in self.loads)

    def bias(self, maps):
        for line in maps:
            start, _end, offset, path = parse_map_line(line)
            if path == self.path:
                return start - offset - self.k
        raise SystemExit("qemu-gdbstub: %s is not in the process's maps" % self.path)

    def runtime_to_vaddr(self, pc, bias):
        v = pc - bias
        return v if 0 <= v < self.max_vaddr else None

    def vaddr_to_runtime(self, vaddr, bias):
        return bias + vaddr if 0 <= vaddr < self.max_vaddr else None


class Symbols:
    def __init__(self, path):
        self.by_addr = []  # (vaddr, short name) sorted; short = demangled, args stripped
        nm = None
        for cand in NM_CANDIDATES:
            try:
                subprocess.run([cand, "--version"], capture_output=True, check=True)
                nm = cand
                break
            except (OSError, subprocess.CalledProcessError):
                continue
        if nm is None:
            raise SystemExit("qemu-gdbstub: no nm found")
        out = subprocess.run([nm, "-C", "--defined-only", path], capture_output=True, text=True, check=True).stdout
        for line in out.splitlines():
            parts = line.split(None, 2)
            if len(parts) < 3:
                continue
            try:
                addr = int(parts[0], 16)
            except ValueError:
                continue
            name = parts[2]
            while True:  # strip argument lists and (anonymous namespace), to a fixpoint
                stripped = re.sub(r"\([^()]*\)", "", name)
                if stripped == name:
                    break
                name = stripped
            self.by_addr.append((addr, name))
        self.by_addr.sort()
        self.addrs = [a for a, _ in self.by_addr]

    def resolve(self, vaddr):
        i = bisect.bisect_right(self.addrs, vaddr) - 1
        if i < 0:
            return None
        addr, name = self.by_addr[i]
        if vaddr - addr > 0x100000:
            return None
        return "%s+0x%x" % (name, vaddr - addr) if vaddr != addr else name

    def find(self, query):
        # exact, then qualified (…::name), then unique suffix; runs of colons are
        # collapsed on both sides so "Win32Posix::Mouse" finds the anonymous-namespace
        # "Win32Posix::::Mouse"; ambiguity is an error.
        def norm(s):
            while ":::" in s:
                s = s.replace(":::", "::")
            return s
        nq = norm(query)
        exact = [(a, n) for a, n in self.by_addr if n == query or norm(n) == nq]
        if len(exact) == 1:
            return exact[0][1], exact[0][0]
        qual = [(a, n) for a, n in self.by_addr if n.endswith("::" + query) or norm(n).endswith("::" + nq)]
        if len(qual) == 1:
            return qual[0][1], qual[0][0]
        suff = [(a, n) for a, n in self.by_addr if n.endswith(query) or norm(n).endswith(nq)]
        if len(suff) == 1:
            return suff[0][1], suff[0][0]
        raise SystemExit("qemu-gdbstub: %r matches %d symbols (%s)" % (
            query, len(exact) + len(qual) + len(suff),
            ", ".join(n for _, n in (exact or qual or suff))[:300]))


class Stub:
    def __init__(self, port, timeout=30.0):
        self.sock = None
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                self.sock = socket.create_connection(("127.0.0.1", port), timeout=5)
                break
            except OSError:
                time.sleep(0.1)
        if self.sock is None:
            raise SystemExit("qemu-gdbstub: no gdbstub on port %d" % port)
        self.sock.settimeout(5)
        self.buf = b""

    def _byte(self):
        while not self.buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise SystemExit("qemu-gdbstub: connection closed by qemu")
            self.buf += chunk
        b, self.buf = self.buf[:1], self.buf[1:]
        return b

    def send(self, payload):
        data = payload if isinstance(payload, bytes) else payload.encode()
        self.sock.sendall(b"$" + data + b"#" + ("%02x" % (sum(data) % 256)).encode())

    def recv(self):
        # Returns the payload of the next packet; socket.timeout propagates (no stop yet).
        while True:
            b = self._byte()
            if b == b"$":
                break
        payload = b""
        while True:
            b = self._byte()
            if b == b"#":
                self._byte()
                self._byte()
                break
            payload += b
        self.sock.sendall(b"+")
        return payload

    def cmd(self, payload):
        self.send(payload)
        return self.recv()

    def cont(self):
        self.send(b"c")  # no reply until the next stop

    def step_over(self, break_rt, stop_reply):
        # qemu-user does not step over a software breakpoint on continue: a plain 'c'
        # re-hits the same breakpoint instantly and the guest never advances (verified).
        # The way past is gdb's own: remove the breakpoint, single-step the thread that
        # hit it, re-insert, then continue.
        m = re.search(rb"thread:([0-9a-fA-F]+)", stop_reply)
        if m:
            self.select(int(m.group(1), 16))
        self.clear_break(break_rt)
        self.cmd(b"s")          # one instruction past the breakpoint; reply is a stop
        self.set_break(break_rt)
        self.cont()

    def threads(self):
        tids = []
        reply = self.cmd(b"qfThreadInfo")
        while reply.startswith(b"m"):
            tids.extend(int(t, 16) for t in reply[1:].split(b",") if t)
            reply = self.cmd(b"qsThreadInfo")
        return tids

    def select(self, tid):
        return self.cmd(b"Hg%x" % tid)

    def regs(self):
        return self.cmd(b"g").decode()

    def read_mem(self, addr, n):
        return self.cmd(b"m%x,%x" % (addr, n)).decode()

    def write_mem(self, addr, data):
        return self.cmd(b"M%x,%x:%s" % (addr, len(data), data.hex().encode()))

    def set_break(self, addr, kind=4):
        return self.cmd(b"Z0,%x,%x" % (addr, kind))

    def clear_break(self, addr, kind=4):
        return self.cmd(b"z0,%x,%x" % (addr, kind))


def reg_offsets(stub):
    # Where pc and lr sit in the 'g' reply, from the target's own register description;
    # fall back to the classic ARM layout (r0..r15: lr at byte 56, pc at byte 60).
    offsets = {"lr": (56, 4), "pc": (60, 4)}
    try:
        reply = stub.cmd(b"qXfer:features:read:target.xml:0,3fff")
        if reply[:1] in (b"m", b"l"):
            xml = reply[1:].decode()
            offset = 0
            for m in re.finditer(r"<reg\b[^>]*>", xml):
                tag = m.group(0)
                name = re.search(r'name="([^"]+)"', tag)
                bits = re.search(r'bitsize="([^"]+)"', tag)
                if not name or not bits:
                    continue
                if name.group(1) in offsets:
                    offsets[name.group(1)] = (offset, int(bits.group(1)) // 8)
                offset += int(bits.group(1)) // 8
    except Exception:
        pass
    return offsets


def main():
    args = {}
    flags = set()
    i = 1
    while i < len(sys.argv):
        a = sys.argv[i]
        if a.startswith("--"):
            if "=" in a:
                k, v = a.split("=", 1)
                args[k] = v
            elif i + 1 < len(sys.argv) and not sys.argv[i + 1].startswith("--"):
                args[a] = sys.argv[i + 1]
                i += 1
            else:
                flags.add(a)
        i += 1
    port = int(args.get("--port", "1234"))
    binpath = args["--bin"]
    outpath = args["--out"]
    seconds = float(args.get("--seconds", "120"))
    poke_at = float(args.get("--poke-at", "0"))
    unbreak_at = float(args.get("--unbreak-at", "0")) or None
    sample_every = max(1, int(args.get("--sample-every", "1")))
    peek_every = max(1, int(args.get("--peek-every", "1")))
    no_sample = "--no-sample" in flags
    break_name = args.get("--break")
    pokes = []
    for item in args.get("--poke", "").split(","):
        if item.strip():
            name, val = item.split("=")
            pokes.append((name.strip(), int(val, 0)))
    peeks = [p.strip() for p in args.get("--peek", "").split(",") if p.strip()]

    elf = Elf(binpath)
    syms = Symbols(binpath)
    out = open(outpath, "w")
    log(out, "# qemu-gdbstub run: bin=%s port=%d seconds=%g break=%s poke_at=%g unbreak_at=%s no_sample=%s" % (
        binpath, port, seconds, break_name, poke_at, unbreak_at, no_sample))

    pid = find_qemu_pid()
    if pid is None:
        raise SystemExit("qemu-gdbstub: no qemu-arm process found")
    maps = read_maps(pid)
    for line in maps:
        log(out, "map %s" % line)
    bias = elf.bias(maps)
    log(out, "# load bias 0x%x" % bias)

    def runtime_of(query):
        symname, vaddr = syms.find(query)
        rt = elf.vaddr_to_runtime(vaddr, bias)
        if rt is None:
            raise SystemExit("qemu-gdbstub: %s (%s) is not in a mapped segment" % (query, symname))
        log(out, "# target %s: %s vaddr=0x%x runtime=0x%x" % (query, symname, vaddr, rt))
        return rt, symname

    break_rt = None
    if break_name:
        break_rt, break_sym = runtime_of(break_name)
    targets = {}
    for name, val in pokes:
        rt, symname = runtime_of(name)
        targets[name] = (rt, val, symname)
    peek_targets = {}
    for name in peeks:
        rt, symname = runtime_of(name)
        peek_targets[name] = (rt, symname)

    stub = Stub(port)
    offsets = reg_offsets(stub)
    log(out, "# register offsets in 'g': %s" % offsets)
    stub.cmd(b"qSupported")
    stub.cmd(b"?")  # the target starts stopped; this is its stop reply
    if break_rt is not None:
        reply = stub.set_break(break_rt)
        log(out, "# breakpoint at 0x%x (%s): %s" % (break_rt, break_sym, reply.decode(errors="replace")))

    counts = {}
    t0 = time.monotonic()
    unbroken = False
    stop_no = 0
    stub.cont()
    while time.monotonic() - t0 < seconds:
        try:
            reply = stub.recv()
        except socket.timeout:
            continue  # no stop yet; the breakpoint has not been hit
        except SystemExit:
            log(out, "# target gone at t=%.1f s" % (time.monotonic() - t0))
            break
        now = time.monotonic()
        t = now - t0
        stop_no += 1
        if reply[:1] in (b"W", b"X"):
            log(out, "# target exited at t=%.1f s: %r" % (t, reply))
            break
        if not reply.startswith(b"T") and not reply.startswith(b"S"):
            log(out, "# unexpected packet at t=%.1f: %r" % (t, reply[:60]))
            stub.cont()
            continue
        if unbreak_at and not unbroken and t >= unbreak_at and break_rt is not None:
            reply2 = stub.clear_break(break_rt)
            unbroken = True
            log(out, "# breakpoint removed at t=%.1f: %s" % (t, reply2.decode(errors="replace")))
        if peek_targets and stop_no % peek_every == 0:
            # Peeks run before pokes, so a peeked value is what the game left, not what
            # this stop just wrote.
            for name, (rt, _s) in peek_targets.items():
                try:
                    reply2 = stub.read_mem(rt, 4)
                    val = struct.unpack("<I", bytes.fromhex(reply2))[0]
                    log(out, "peek t=%.1f %s=0x%08x" % (t, name, val))
                except Exception as e:
                    log(out, "peek t=%.1f %s unreadable: %s" % (t, name, e))
        if targets and t >= poke_at:
            for name, (rt, val, _s) in targets.items():
                reply2 = stub.write_mem(rt, struct.pack("<I", val))
                log(out, "poke t=%.1f %s=%d %s" % (t, name, val, reply2.decode(errors="replace")))
        if not no_sample and not unbroken and stop_no % sample_every == 0:
            # Libraries are mapped after the first snapshot (the loader runs late), so
            # refresh the maps at each stop for identifying non-binary PCs.
            try:
                maps = read_maps(pid)
            except OSError:
                pass
            try:
                tids = stub.threads()
            except Exception:
                tids = []
            if not tids:
                tids = [0]
            for tid in tids:
                try:
                    if tid:
                        stub.select(tid)
                    g = stub.regs()
                except Exception:
                    continue
                row = {}
                for reg, (off, size) in offsets.items():
                    piece = g[off * 2:(off + size) * 2]
                    if len(piece) < size * 2:
                        continue  # short register reply: skip, do not read pc=0
                    try:
                        row[reg] = int.from_bytes(bytes.fromhex(piece), "little")
                    except ValueError:
                        pass
                pc = row.get("pc")
                if pc is None:
                    continue
                vaddr = elf.runtime_to_vaddr(pc, bias)
                if vaddr is not None:
                    where = syms.resolve(vaddr) or "?0x%x" % vaddr
                else:
                    lib = "?"
                    for line in maps:
                        start, end, _off, path = parse_map_line(line)
                        if start <= pc < end:
                            lib = os.path.basename(path) or "?"
                            break
                    where = "lib:%s+0x%x" % (lib, pc)
                lr = row.get("lr")
                key = (tid, where)
                counts[key] = counts.get(key, 0) + 1
                log(out, "sample t=%.1f tid=%x pc=0x%x lr=0x%x %s" % (t, tid, pc, lr or 0, where))
        if break_rt is not None and not unbroken:
            stub.step_over(break_rt, reply)
        else:
            stub.cont()

    try:
        stub.cmd(b"D")  # detach: qemu runs the guest on to its own end
    except Exception:
        pass
    try:
        for line in read_maps(pid):
            log(out, "mapend %s" % line)
    except OSError:
        pass
    log(out, "# top (tid, function): count")
    for (tid, where), n in sorted(counts.items(), key=lambda kv: -kv[1])[:40]:
        log(out, "top tid=%x %d %s" % (tid, n, where))
    out.close()


if __name__ == "__main__":
    main()
