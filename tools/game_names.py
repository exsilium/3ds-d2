#!/usr/bin/env python3
"""Names for Game.exe's addresses in the profile tools (issue #107).

Three sources, ours first:
- our natives: the HOOK list in src/game/d2_native.cpp (the address and the
  name each hook is logged under);
- Redivivus (the third_party/redivivus submodule, https://github.com/jaenster/redivivus,
  MIT, issue #197), read from its checkout at run time, never copied: the
  .cpp.map files beside its sources, which give every function of 1.14d
  Game.exe its name, its start and the source file it is in (14,979 of them
  at 1aa0735). The names in a label that are not our natives' are Redivivus'
  where it has one: credit to the Redivivus contributors. A function's line is
  where its definition is found in that file (the maps have a function's
  start, not its lines' addresses);
- d2decomped (the third_party/d2d submodule, GPL-3.0-or-later, issue #105),
  read from its checkout at run time, never copied: docs/research/re/
  names.tsv (the names it has given), game-functions.tsv (each function's
  start and size, and Ghidra's own names for imports, thunks and Storm's
  exports: the FUN_ ones are not names) and structs.tsv (struct fields).

Everything is optional: without a submodule or the source, an address is
printed as it was without it. Labels look like `0x67b850` (PathSearch); an
address inside a named function, like a return address, is `0x5ff5f3` (in
SpriteCacheTouch +0x43, Source/D2CMP/Src/SpriteCache.cpp:257) with Redivivus'
file and the function's line there, `0x5ff5f3` (in SpriteCacheTouch +0x43)
without.

Redivivus' maps are 10 MB of JSON in 489 files: they are read once for a
commit of the submodule and kept as a small table under build/redivivus/
(address, name, namespace, file, line), which is what a run reads.

    python3 -I tools/game_names.py [0x67b850 ...]     what the tables hold, and those addresses' labels
"""
import bisect
import csv
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D2D = os.path.join(ROOT, "third_party", "d2d")
RE_DIR = os.path.join("docs", "research", "re")
NATIVE_SRC = os.path.join(ROOT, "src", "game", "d2_native.cpp")
HOOK = re.compile(r"HOOK\(c,\s*0x([0-9a-fA-F]+),(.*?)\);", re.S)
REDIVIVUS = os.path.join(ROOT, "third_party", "redivivus")
REDIVIVUS_TABLES = os.path.join(ROOT, "build", "redivivus")


def _redivivus_commit(checkout):
    try:
        return subprocess.run(["git", "--no-optional-locks", "-C", checkout, "rev-parse", "HEAD"], capture_output=True, text=True,
                              timeout=20, check=True).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _definition_lines(path, wanted):
    """{name: line} for the functions of `wanted` defined in the C++ file: the first line outside any
    indentation that has the name before a `(` and is no declaration. Best effort: a name not found so
    has no line."""
    out = {}
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            for n, line in enumerate(f, 1):
                if not line or line[0] in " \t#/*}\n" or line.rstrip().endswith(";"):
                    continue
                head = line.split("(", 1)
                if len(head) < 2:
                    continue
                m = re.search(r"([A-Za-z_~][A-Za-z0-9_]*)\s*$", head[0])
                if m and m.group(1) in wanted and m.group(1) not in out:
                    out[m.group(1)] = n
    except OSError:
        pass
    return out


def redivivus_table(checkout=REDIVIVUS, tables=REDIVIVUS_TABLES):
    """[(address, name, namespace, file, line or 0)] from Redivivus' .cpp.map files, by address; [] without
    the submodule. Made once for a commit of it and kept in build/redivivus/functions-<commit>.tsv."""
    if not os.path.isdir(os.path.join(checkout, "Source")):
        return []
    commit = _redivivus_commit(checkout)
    kept = os.path.join(tables, f"functions-{commit[:12] or 'unknown'}.tsv")
    try:
        with open(kept, newline="", encoding="utf-8") as f:
            rows = [(int(r[0], 16), r[1], r[2], r[3], int(r[4])) for r in csv.reader(f, delimiter="\t") if len(r) == 5 and r[0] != "address"]
        if rows:
            return rows
    except (OSError, ValueError):
        pass
    rows = []
    for base, _dirs, files in os.walk(checkout):
        if os.sep + ".git" in base:
            continue
        for name in sorted(files):
            if not name.endswith(".cpp.map"):
                continue
            try:
                with open(os.path.join(base, name), encoding="utf-8") as f:
                    m = json.load(f)
                funcs = [(int(fn["address"], 16), fn["name"], fn.get("namespace") or "") for fn in m.get("functions", [])]
                src = m.get("file") or os.path.relpath(os.path.join(base, name[:-4]), checkout)
            except (OSError, ValueError, KeyError, TypeError):
                continue
            lines = _definition_lines(os.path.join(checkout, src), {n for _a, n, _ns in funcs})
            rows.extend((a, n, ns, src.replace(os.sep, "/"), lines.get(n, 0)) for a, n, ns in funcs)
    rows.sort()
    if rows and commit:
        try:
            os.makedirs(tables, exist_ok=True)
            tmp = kept + ".part"
            with open(tmp, "w", newline="", encoding="utf-8") as f:
                w = csv.writer(f, delimiter="\t", lineterminator="\n")
                w.writerow(["address", "name", "namespace", "file", "line"])
                w.writerows((f"{a:08x}", n, ns, src, line) for a, n, ns, src, line in rows)
            os.replace(tmp, kept)
        except OSError:
            pass
    return rows


def _tsv(path):
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f, delimiter="\t"))


def native_hooks(path=NATIVE_SRC):
    """{address: name} of the hooks in d2_native.cpp: the last string in
    each HOOK(...) is the name the hook is logged under."""
    try:
        text = open(path, encoding="utf-8").read()
    except OSError:
        return {}
    out = {}
    for addr, body in HOOK.findall(text):
        names = re.findall(r'"([A-Za-z0-9_]+)"', body)
        if names:
            out[int(addr, 16)] = names[-1]
    return out


class Names:
    """Function names and extents for labels. `natives` (ours) take
    precedence over d2d's names, and those over Ghidra's; d2d's sizes say
    whether an address is inside a function."""

    def __init__(self, d2d=D2D, natives=None, redivivus=REDIVIVUS):
        self.natives = dict(native_hooks() if natives is None else natives)
        # Redivivus: every function's name, start and file. A name it has not given yet ("Unknown12")
        # is no name; the start and the file are still the function's.
        self.rdv = {a: (n, ns, src, line) for a, n, ns, src, line in (redivivus_table(redivivus) if redivivus else [])}
        self.rdv_names = {a: v[0] for a, v in self.rdv.items() if not re.fullmatch(r"Unknown\d*", v[0])}
        self.rdv_starts = sorted(self.rdv)
        self.d2d_names, self.ghidra_names, self.extents, self.structs = {}, {}, {}, []
        self.d2d = None
        base = os.path.join(d2d, RE_DIR)
        try:
            for r in _tsv(os.path.join(base, "game-functions.tsv")):
                a = int(r["address"], 16)
                self.extents[a] = int(r["size"])
                if not r["name"].startswith("FUN_"):
                    self.ghidra_names[a] = r["name"]
            for r in _tsv(os.path.join(base, "names.tsv")):
                self.d2d_names[int(r["address"], 16)] = r["name"]
            self.structs = _tsv(os.path.join(base, "structs.tsv"))
            self.d2d = d2d
        except (OSError, KeyError, ValueError):
            self.extents, self.d2d_names, self.ghidra_names, self.structs = {}, {}, {}, []
        self.starts = sorted(self.extents)

    def name(self, addr):
        """The function's own name at its start, or None."""
        return self.natives.get(addr) or self.rdv_names.get(addr) or self.d2d_names.get(addr) or self.ghidra_names.get(addr)

    def containing(self, addr):
        """The function that holds `addr` (its start), or None: d2d's by its size; else Redivivus' whose
        start is the last before `addr` (it has every function, so the next start bounds it)."""
        i = bisect.bisect_right(self.starts, addr) - 1
        if i >= 0 and addr < self.starts[i] + self.extents[self.starts[i]]:
            return self.starts[i]
        j = bisect.bisect_right(self.rdv_starts, addr) - 1
        if j >= 0 and j + 1 < len(self.rdv_starts) and addr - self.rdv_starts[j] < 0x8000:
            # (No size: not past d2d's end of the same function, and not past the next start.)
            s0 = self.rdv_starts[j]
            if s0 in self.extents and addr >= s0 + self.extents[s0]:
                return None
            return s0
        return None

    def in_d2d(self, addr):
        """d2d's function that holds `addr` by its size (its start), or None."""
        i = bisect.bisect_right(self.starts, addr) - 1
        if i >= 0 and addr < self.starts[i] + self.extents[self.starts[i]]:
            return self.starts[i]
        return None

    def where(self, start):
        """Redivivus' file and line for the function at `start`: "Source/…/File.cpp:257", the file alone
        where the line was not found, "" without one."""
        v = self.rdv.get(start)
        if not v:
            return ""
        return f"{v[2]}:{v[3]}" if v[3] else v[2]

    def label(self, addr, code=True):
        """`0x67b850` (PathSearch) at a start; `0x5ff5f3` (in Name +0x43)
        inside a named d2d function; else the bare address. code=False:
        without the backticks."""
        a = f"`{addr:#x}`" if code else f"{addr:#x}"
        n = self.name(addr)
        if n:
            return f"{a} ({n})"
        f = self.containing(addr)
        n = self.name(f) if f is not None else None
        if not n:
            return a
        at = self.where(f)
        return f"{a} (in {n} +{addr - f:#x}{', ' + at if at else ''})"

    def summary(self):
        if not self.d2d:
            rdv = f", Redivivus {len(self.rdv_names)} names of {len(self.rdv)} functions" if self.rdv else ""
            return (f"names: {len(self.natives)} natives{rdv}; d2d's tables not found "
                    f"(git submodule update --init third_party/d2d)")
        rdv = (f"Redivivus {len(self.rdv_names)} names of {len(self.rdv)} functions in {len({v[2] for v in self.rdv.values()})} files "
               f"({sum(1 for v in self.rdv.values() if v[3])} with their line), " if self.rdv else "")
        return (f"names: {len(self.natives)} natives, {rdv}d2d {len(self.d2d_names)} names and {len(self.ghidra_names)} "
                f"of Ghidra's, {len(self.extents)} functions with sizes, {len(self.structs)} struct fields")


def main():
    names = Names()
    print(names.summary())
    for a in sys.argv[1:]:
        print(names.label(int(a, 16)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
