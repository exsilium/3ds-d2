#!/usr/bin/env python3
"""plugy_sites.py <PlugY source dir> <Game.exe> [--md]

PlugY's patch sites for Game.exe 1.14d, read from its source (issue #175):
every mem_seek and the writes after it (memt_byte, MEMT_REF4, MEMT_DWORD,
MEMJ_REF4, MEMC_REF4, MEMD_REF4), with the branches its source takes for
1.14d, each checked against the game's own bytes. The work list for the
natives of src/plugy/: a site here is a row of the natives' site table there.

Version tests are worked out for 1.14d; any other condition (a feature's
switch, a variable) is taken as true, so both sides of a feature are listed.
"""
import re, struct, sys, os

VERSIONS = ['V100', 'V107', 'V108', 'V109', 'V109b', 'V109d', 'V110', 'V111', 'V111b', 'V112', 'V113c', 'V113d',
            'V114a', 'V114b', 'V114c', 'V114d']
NOW = VERSIONS.index('V114d')
BASE = 0x400000


def version_tests(s):
    """Each 'version_X op Vn' as 1 or 0 for 1.14d."""
    def one(m):
        op, v = m.group(1), m.group(2)
        if v not in VERSIONS:
            return m.group(0)
        n = VERSIONS.index(v)
        return '1' if {'>=': NOW >= n, '>': NOW > n, '<=': NOW <= n, '<': NOW < n, '==': NOW == n, '!=': NOW != n}[op] else '0'
    return re.sub(r'version_\w+\s*(>=|<=|==|!=|>|<)\s*(V\w+)', one, s)


def split_top(s, ch):
    """Positions of ch at paren depth 0."""
    out, d = [], 0
    for i, c in enumerate(s):
        if c in '([':
            d += 1
        elif c in ')]':
            d -= 1
        elif c == ch and d == 0:
            out.append(i)
    return out


def truth(s):
    """A condition for 1.14d: 1, 0 or None (not a version test alone)."""
    s = version_tests(s).strip()
    while s.startswith('(') and s.endswith(')') and not split_top(s[1:-1], ')'):
        s = s[1:-1].strip()
    if '||' in s:
        parts = [truth(p) for p in s.split('||')]
        return 1 if 1 in parts else (None if None in parts else 0)
    if '&&' in s:
        parts = [truth(p) for p in s.split('&&')]
        return 0 if 0 in parts else (None if None in parts else 1)
    if s.startswith('!'):
        t = truth(s[1:])
        return None if t is None else 1 - t
    return 1 if s == '1' else 0 if s == '0' else None


def ternaries(s):
    """'c ? a : b' chains with version tests, for 1.14d."""
    s = version_tests(s)
    for _ in range(40):
        q = split_top(s, '?')
        if not q:
            break
        i = q[0]
        cond = s[:i]
        # the condition is the innermost expression before '?': after the last top-level ':' or ',' or '('
        start = max([-1] + [p for p in split_top(cond, ':')] + [p for p in split_top(cond, ',')]) + 1
        rest = s[i + 1:]
        colons = split_top(rest, ':')
        qs = split_top(rest, '?')
        # the ':' that pairs with this '?': skip one for each nested '?' before it
        k = 0
        for c in colons:
            if len([x for x in qs if x < c]) <= k:
                break
            k += 1
        else:
            break
        a, b = rest[:c], rest[c + 1:]
        t = truth(cond[start:])
        pick = a if t == 1 else b if t == 0 else None
        if pick is None:
            break
        s = cond[:start] + ' ' + pick.strip() + ' '
    return s.strip()


def clean(line):
    return re.sub(r'//.*', '', line).rstrip()


def sites_of(path):
    """(install function, va, [ops], source line) for each mem_seek live in 1.14d."""
    lines = open(path, encoding='latin-1').read().replace('\r', '').split('\n')
    out, fn = [], ''
    stack = []      # per open brace: live (True/False)
    pending = None  # the truth of an 'if' whose statement or block comes next
    last_if = {}    # depth -> truth of the last 'if' there, for its 'else'
    cur = None
    for no, raw in enumerate(lines, 1):
        line = clean(raw)
        m = re.match(r'\s*(?:void|bool|int|DWORD)\s+(Install_\w+|\w*[Ii]nstall\w*)\s*\(', line)
        if m and not line.strip().endswith(';'):
            fn = m.group(1)
        live = all(stack)
        text = line.strip()
        cond = None
        m = re.match(r'(?:\}\s*)?else\s+if\s*\((.*)\)\s*(\{)?\s*(.*)$', text) or re.match(r'if\s*\((.*)\)\s*(\{)?\s*(.*)$', text)
        is_else = re.match(r'(?:\}\s*)?else\b(?!\s+if)', text) is not None
        depth = len(stack)
        if text.startswith('}'):
            if stack:
                stack.pop()
            depth = len(stack)
        if m:
            # balance the condition's parentheses
            c, tail, d = '', '', 0
            body = text[text.index('(') + 1:]
            for i, ch in enumerate(body):
                if ch == '(':
                    d += 1
                elif ch == ')':
                    if d == 0:
                        c, tail = body[:i], body[i + 1:].strip()
                        break
                    d -= 1
            t = truth(c)
            if 'else' in text.split('if')[0] and last_if.get(depth) == 1:
                cond = False   # an earlier branch of this chain is the one taken; it stays so for the 'else' after
            else:
                last_if[depth] = t
                cond = (t != 0)
            if tail.startswith('{'):
                stack.append(cond)
                continue
            if tail:
                if not (live and cond):
                    continue
                text = tail
            else:
                pending = cond
                continue
        elif is_else:
            t = last_if.get(depth)
            cond = (t != 1)
            tail = re.sub(r'^(?:\}\s*)?else\s*', '', text)
            if tail.startswith('{'):
                stack.append(cond)
                continue
            if tail:
                if not (live and cond):
                    continue
                text = tail
            else:
                pending = cond
                continue
        elif text == '{':
            stack.append(True if pending is None else pending)
            pending = None
            continue
        elif text.endswith('{') and not text.startswith('}'):
            stack.append(True)
            continue
        if pending is not None:
            ok = pending
            pending = None
            if not ok:
                continue
        if not all(stack):
            continue
        m = re.search(r'mem_seek\s*(?:\(\s*)?R8\(\s*(\w+)\s*,([^)]*)\)', text)
        if m:
            offs = [x.strip() for x in m.group(2).split(',')]
            off = int(offs[-1], 16)
            cur = None
            if off:
                cur = [fn, BASE + off, [], no]
                out.append(cur)
            continue
        if 'mem_seek' in text:
            cur = [fn, None, [], no, text]
            out.append(cur)
            continue
        m = re.match(r'(memt_byte|MEMT_REF4|MEMT_DWORD|MEMJ_REF4|MEMC_REF4|MEMD_REF4|memt_dword)\s*\((.*)\)\s*;', text)
        if m and cur is not None:
            args = m.group(2)
            cs = split_top(args, ',')
            if cs:
                old, new = ternaries(args[:cs[0]]), ternaries(args[cs[0] + 1:])
                cur[2].append((m.group(1), old, new))
    return out


def image(path):
    d = open(path, 'rb').read()
    pe = struct.unpack_from('<I', d, 0x3c)[0]
    n, opt = struct.unpack_from('<H', d, pe + 6)[0], struct.unpack_from('<H', d, pe + 20)[0]
    secs = []
    for i in range(n):
        s = pe + 24 + opt + 40 * i
        vs, va, rs, ro = struct.unpack_from('<IIII', d, s + 8)
        secs.append((BASE + va, max(vs, rs), ro))
    def read(va, k):
        for a, size, ro in secs:
            if a <= va < a + size:
                return d[ro + va - a: ro + va - a + k]
        return b''
    return read


def number(s):
    s = s.strip()
    try:
        return int(s, 0)
    except ValueError:
        return None


def main():
    src, exe = sys.argv[1], sys.argv[2]
    read = image(exe)
    rows, counts = [], {}
    for name in sorted(os.listdir(src)):
        if not name.endswith('.cpp'):
            continue
        for site in sites_of(os.path.join(src, name)):
            fn, va, ops, no = site[0], site[1], site[2], site[3]
            if va is None:
                rows.append((name, fn, None, no, 'not at a fixed address: ' + site[4][:70], '', '', ''))
                continue
            at = va
            if not ops:
                rows.append((name, fn, va, no, '(no write read from the source)', '', read(va, 4).hex(' '), '?'))
            for op, old, new in ops:
                size = 1 if op == 'memt_byte' else 4
                game = read(at, size)
                check = '?'
                want = ''
                o = number(old)
                if op == 'memt_byte' and o is not None:
                    want = '%02x' % o
                    check = 'ok' if game == bytes([o]) else 'DIFFERS'
                    new_s = ('%02x' % number(new)) if number(new) is not None else new
                elif op in ('MEMT_REF4', 'MEMT_DWORD', 'memt_dword') and o is not None:
                    want = struct.pack('<I', o & 0xffffffff).hex(' ')
                    check = 'ok' if game == struct.pack('<I', o & 0xffffffff) else 'DIFFERS'
                    new_s = new if op == 'MEMT_REF4' else ('%08x' % number(new) if number(new) is not None else new)
                else:
                    # a call's or jump's target (MEMJ, MEMC), or a pointer's (MEMD): the game's function PlugY names
                    if len(game) == 4:
                        rel = struct.unpack('<i', game)[0]
                        before = read(at - 1, 1)
                        if op == 'MEMD_REF4':
                            want = 'pointer %08x' % struct.unpack('<I', game)[0]
                        else:
                            want = '%s %08x' % ('call' if before == b'\xe8' else 'jmp' if before == b'\xe9' else 'rel', (at + 4 + rel) & 0xffffffff)
                        check = 'ok' if before in (b'\xe8', b'\xe9') or op == 'MEMD_REF4' else '?'
                    want = (old + ' = ' + want) if want else old
                    new_s = new
                rows.append((name, fn, at, no, op, want, game.hex(' '), check, new_s))
                counts[check] = counts.get(check, 0) + 1
                at += size
    if '--md' in sys.argv:
        print('# PlugY\'s patch sites on Game.exe 1.14d\n')
        print('Made by `tools/plugy_sites.py third_party/PlugY/PlugY <Game.exe>` from PlugY v14.03\'s source: every `mem_seek` its')
        print('source reaches for 1.14d and the writes after it, each checked against the game\'s bytes. The work list for the')
        print('natives in this directory (issue #175): a line here becomes a row of the natives\' site table, or is noted as not')
        print('needed on this port.\n')
        print('- **ok**: the game\'s bytes are what PlugY expects there (a byte or a dword), or the address holds the operand')
        print('  of a call or a jump (the target is given).')
        print('- **DIFFERS** or **?**: to be read by hand.\n')
        files = []
        for r in rows:
            if r[0] not in files:
                files.append(r[0])
        print('| File | Sites | Writes |')
        print('|---|---|---|')
        for f in files:
            rs = [r for r in rows if r[0] == f]
            print('| `%s` | %d | %d |' % (f, len(set(r[3] for r in rs)), len(rs)))
        print('\nWrites checked: ' + ', '.join('%s %d' % (k, v) for k, v in sorted(counts.items())) + '.\n')
        for f in files:
            print('\n## %s\n' % f)
            print('| Install | Address | Line | Write | The game\'s, as PlugY expects | The game\'s bytes | Check | PlugY writes |')
            print('|---|---|---|---|---|---|---|---|')
            for r in [r for r in rows if r[0] == f]:
                va = ('`0x%08x`' % r[2]) if r[2] else ''
                esc = lambda s: str(s).replace('|', '\\|')
                print('| %s | %s | %d | %s | %s | %s | %s | %s |' % (r[1], va, r[3], r[4], esc(r[5]) if len(r) > 5 else '', ('`' + r[6] + '`') if len(r) > 6 and r[6] else '',
                                                             r[7] if len(r) > 7 else '', esc(r[8]) if len(r) > 8 else ''))
    else:
        for r in rows:
            print(r)
        print(counts)


main()
