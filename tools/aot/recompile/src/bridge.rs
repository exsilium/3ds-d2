//! The bridge to Redivivus (issue #197, #206): every place this port changes Game.exe, by the
//! function and the source file of Redivivus it is in; the port's writes to the game's data; and
//! a ledger of every fixed 1.14d address the port's own code reads or writes.
//!
//!     recompile --bridge [--maps third_party/redivivus] [--src-root .] [--out build/redivivus]
//!
//! Three lists, written to <out>/bridge.tsv, <out>/bridge.md, <out>/ledger.tsv under build/:
//!
//! 1. The code changes: the sites of src/game/native_sites_table.h (bytes written over the game's
//!    own) and the functions src/game/d2_native.cpp replaces whole (its HOOK list). Each is named
//!    by Redivivus' .cpp.map files. An address no map function covers says 'unmapped' and the
//!    gap's bounds, not the nearest function before it. A site whose bytes cross more than one
//!    function start names each.
//!
//! 2. The data writes: what the port writes to the game's data (tables, globals, option bytes),
//!    found by scanning src/ for write calls at fixed addresses. The code-site list has none of
//!    these because it reads only the code sites and the hooks.
//!
//! 3. The ledger: every fixed 1.14d address in src/game, src/app, src/plugy, each with Redivivus'
//!    name where the maps have one and 'not found' where not. Written by the tool from the source,
//!    not by hand, so that it stays true.
//!
//! Redivivus (https://github.com/jaenster/redivivus, MIT, the Redivivus contributors) is the same
//! game as C++ source. Its .cpp.map files say which function, of which file, an address is in.
//! They name functions only: a data address (a global, a table) has no name in them, and the
//! .globals.h and .data.h headers declare names without addresses, so a data address the maps do
//! not cover is 'not found'. Needs no Game.exe: the port's tables and source, and the maps.

use crate::maps::Maps;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

/// How large a gap between consecutive function starts must be for the addresses in it to be
/// 'unmapped' rather than attributed to the function before. The maps' gaps: 99.9% are under
/// 0x10c0 bytes; the one gap over 64 KB (0x2e9e0, around the C runtime's exit at 0x681e09) is
/// data and runtime code the maps do not name.
const GAP_THRESHOLD: u32 = 0x10000;

/// Game.exe 1.14d's image range: a fixed address of the game's is in [0x00400000, 0x00d00000).
const IMAGE_LO: u32 = 0x00400000;
const IMAGE_HI: u32 = 0x00d00000;

struct Change {
    va: u32,
    kind: &'static str, // "site" | "stub" | "native"
    what: String,       // the site's group, or the native's name
    bytes: usize,
}

/// A write the port makes to the game's data at a fixed address, found in the source.
struct DataWrite {
    va: u32,
    by: String,     // the port's file that writes it
    line: usize,    // the line in that file
    via: String,    // the write's shape: write_u32, memcpy, put32, ...
}

/// A fixed address the port's code reads or writes, with the source files that name it.
struct LedgerEntry {
    va: u32,
    sources: BTreeSet<String>, // the port's files that name this address
}

fn row_args(line: &str, name: &str) -> Option<Vec<String>> {
    let rest = line.strip_prefix(name)?.strip_prefix('(')?;
    let rest = rest.trim_end().strip_suffix(')')?;
    let mut out = Vec::new();
    let (mut cur, mut quoted) = (String::new(), false);
    for ch in rest.chars() {
        match ch {
            '"' => quoted = !quoted,
            ',' if !quoted => {
                out.push(cur.trim().to_string());
                cur.clear();
            }
            _ => cur.push(ch),
        }
    }
    out.push(cur.trim().to_string());
    Some(out)
}

fn hex(s: &str) -> Option<u32> {
    u32::from_str_radix(s.trim().trim_start_matches("0x"), 16).ok()
}

/// The table's sites. One whose own bytes are all padding (00, cc, 90) is a stub the port writes
/// into a gap between functions: code of the port's, in no function of the game's.
fn sites(table: &Path) -> Vec<Change> {
    let Ok(text) = std::fs::read_to_string(table) else { return Vec::new() };
    let mut out = Vec::new();
    for line in text.lines() {
        let Some(a) = row_args(line, "SITE") else { continue };
        if a.len() < 3 {
            continue;
        }
        let Some(va) = hex(&a[1]) else { continue };
        let old: Vec<&str> = a[2].split_whitespace().collect();
        let pad = !old.is_empty() && old.iter().all(|b| matches!(*b, "00" | "cc" | "90"));
        out.push(Change { va, kind: if pad { "stub" } else { "site" }, what: a[0].clone(), bytes: old.len() });
    }
    out
}

/// d2_native.cpp's HOOK(c, 0x…, …, "Name"…) rows: the function at the address is replaced whole.
fn natives(src: &Path) -> Vec<Change> {
    let Ok(text) = std::fs::read_to_string(src) else { return Vec::new() };
    let mut out = Vec::new();
    let mut rest = text.as_str();
    while let Some(at) = rest.find("HOOK(c,") {
        rest = &rest[at + 7..];
        let end = rest.find(");").unwrap_or(rest.len());
        let body = &rest[..end];
        let Some(va) = body.split(',').next().and_then(hex) else { continue };
        // The last quoted word is the name the hook is logged under.
        let name = body.rsplit('"').nth(1).unwrap_or("").to_string();
        if !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            out.push(Change { va, kind: "native", what: name, bytes: 0 });
        }
    }
    out
}

/// Walk src/game, src/app, src/plugy for .cpp and .h files.
fn source_files(root: &Path) -> Vec<(String, std::path::PathBuf)> {
    let mut out = Vec::new();
    for dir in ["src/game", "src/app", "src/plugy"] {
        let d = root.join(dir);
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if name.ends_with(".cpp") || name.ends_with(".h") {
                if name == "native_sites_table.h" || name == "d2_funcs.inc" || name == "SITES.md" {
                    continue; // read separately, or not source of the port's own
                }
                out.push((format!("{}/{}", dir, name), p));
            }
        }
    }
    out.sort();
    out
}

/// Scan the port's source for `constexpr uint32_t kName = 0x…;` address definitions.
/// Handles multiple declarations on one line (`kA = 0x…, kB = 0x…`), multi-line declarations
/// (a comma at end of line continues), trailing comments, and values that reference other
/// constexprs (`kB = kA + 0x34`). Two passes: hex literals first, then references.
/// Returns (name -> address) and (address -> [names]).
fn scan_constexpr_addresses(files: &[(String, std::path::PathBuf)]) -> (HashMap<String, u32>, HashMap<u32, Vec<String>>) {
    let mut by_name: HashMap<String, u32> = HashMap::new();
    let mut by_addr: HashMap<u32, Vec<String>> = HashMap::new();
    // Collect all constexpr declaration parts from all files first.
    let mut all_parts: Vec<(String, String)> = Vec::new(); // (var name, rhs expression)
    for (_, path) in files {
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        // Join lines: a constexpr declaration may span lines (comma at end continues).
        let mut logical_lines: Vec<String> = Vec::new();
        let mut current = String::new();
        let mut in_constexpr = false;
        for line in text.lines() {
            let stripped = line.split("//").next().unwrap_or("");
            if !in_constexpr && stripped.trim_start().starts_with("constexpr") {
                in_constexpr = true;
                current = stripped.to_string();
            } else if in_constexpr {
                current.push(' ');
                current.push_str(stripped);
            }
            if in_constexpr && stripped.contains(';') {
                logical_lines.push(current.clone());
                current.clear();
                in_constexpr = false;
            }
        }
        if in_constexpr && !current.is_empty() {
            logical_lines.push(current);
        }
        for t in logical_lines {
            let t = t.trim();
            if !t.starts_with("constexpr") {
                continue;
            }
            let rest = t["constexpr".len()..].trim();
            for part in rest.split(',') {
                let part = part.trim().trim_end_matches(';').trim();
                let Some(eq) = part.find('=') else { continue };
                let lhs = part[..eq].trim();
                let rhs = part[eq + 1..].trim();
                let Some(var) = lhs.split_whitespace().last() else { continue };
                if !var.starts_with('k') {
                    continue;
                }
                all_parts.push((var.to_string(), rhs.to_string()));
            }
        }
    }
    // Pass 1: hex literals.
    for (var, rhs) in &all_parts {
        let val = if hex(rhs).is_some() {
            rhs.as_str()
        } else {
            rhs.trim_end_matches(|c: char| matches!(c, 'u' | 'U' | 'l' | 'L'))
        };
        if let Some(va) = hex(val) {
            if va >= IMAGE_LO && va < IMAGE_HI {
                by_name.insert(var.clone(), va);
                by_addr.entry(va).or_default().push(var.clone());
            }
        }
    }
    // Pass 2: references to other constexprs (kB = kA + 0x34, kC = kA).
    for _ in 0..3 {
        // A few passes to resolve chains.
        let mut changed = false;
        for (var, rhs) in &all_parts {
            if by_name.contains_key(var) {
                continue;
            }
            // Try: kA, kA + 0x34, kA + 52 (decimal offset)
            let expr = rhs.trim_end_matches(|c: char| matches!(c, 'u' | 'U' | 'l' | 'L'));
            // Simple cases: just a name, or name + offset.
            let resolved = if let Some(&base) = by_name.get(expr) {
                Some(base)
            } else if let Some(plus) = expr.find('+') {
                let name = expr[..plus].trim();
                let off = expr[plus + 1..].trim();
                if let Some(&base) = by_name.get(name) {
                    let ov = if let Some(h) = off.strip_prefix("0x") {
                        u32::from_str_radix(h, 16).ok()
                    } else {
                        off.parse::<u32>().ok()
                    };
                    ov.map(|o| base + o)
                } else {
                    None
                }
            } else {
                None
            };
            if let Some(va) = resolved {
                if va >= IMAGE_LO && va < IMAGE_HI {
                    by_name.insert(var.clone(), va);
                    by_addr.entry(va).or_default().push(var.clone());
                    changed = true;
                }
            }
        }
        if !changed {
            break;
        }
    }
    (by_name, by_addr)
}

/// Scan the port's source for writes to fixed addresses: `write_u32(kName, …)`,
/// `write_u32(0x…, …)`, `memcpy(H(kName), …)`, `memcpy(H(0x…, …)`, `put32(kName, …)` etc.
/// The address argument may be a constexpr name, a hex literal, or a name plus an offset.
///
/// Also finds indirect table writes: a constexpr address read via `U32(kName)` whose result is
/// used as the base of a write (`memcpy(H(var + off), …)`). These are recorded at the constexpr's
/// address with via="table", since the port writes to the table the pointer names, not to the
/// pointer's own slot.
fn scan_data_writes(
    files: &[(String, std::path::PathBuf)],
    constexprs: &HashMap<String, u32>,
) -> Vec<DataWrite> {
    let mut out = Vec::new();
    let write_pats: &[&str] = &[
        "write_u32(",
        "write_u16(",
        "write_u8(",
        "put32(",
        "put16(",
        "memcpy(H(",
        "memcpy( H(",
    ];
    /// Resolve an address expression: a hex literal, a constexpr name, or name + offset.
    /// Offsets are decimal unless prefixed with 0x.
    fn resolve(arg: &str, constexprs: &HashMap<String, u32>) -> Option<u32> {
        let arg = arg.trim();
        if let Some(v) = hex(arg) {
            return Some(v);
        }
        if let Some(v) = constexprs.get(arg) {
            return Some(*v);
        }
        // name + offset, name - offset
        for (name, &base) in constexprs {
            if let Some(rest) = arg.strip_prefix(name) {
                let rest = rest.trim();
                if rest.is_empty() {
                    return Some(base);
                }
                if let Some(off) = rest.strip_prefix('+') {
                    let off = off.trim();
                    let ov = if let Some(h) = off.strip_prefix("0x") {
                        u32::from_str_radix(h, 16).ok()
                    } else {
                        off.parse::<u32>().ok()
                    };
                    if let Some(ov) = ov {
                        return Some(base + ov);
                    }
                }
            }
        }
        None
    }
    for (fname, path) in files {
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        // First pass: find variables assigned from U32(kName) — table pointers.
        // `const uint32_t table = U32(kRendererTable);` or `uint32_t t = U32(kGdiTable);`
        let mut table_vars: HashMap<String, u32> = HashMap::new(); // var name -> constexpr address
        for line in text.lines() {
            let t = line.split("//").next().unwrap_or("").trim();
            if let Some(eq) = t.find('=') {
                let lhs = t[..eq].trim();
                let rhs = t[eq + 1..].trim().trim_end_matches(';').trim();
                // The variable name is the last word on the left.
                if let Some(var) = lhs.split_whitespace().last() {
                    // rhs should be U32(kName) or read_u32(kName)
                    for pat in ["U32(", "read_u32("] {
                        if let Some(inner) = rhs.strip_prefix(pat).and_then(|s| s.strip_suffix(')')) {
                            let inner = inner.trim();
                            if let Some(&va) = constexprs.get(inner) {
                                table_vars.insert(var.to_string(), va);
                            }
                        }
                    }
                }
            }
        }
        for (lineno, line) in text.lines().enumerate() {
            let t = line.trim();
            if t.starts_with("//") {
                continue;
            }
            for pat in write_pats {
                let mut rest = t;
                while let Some(at) = rest.find(pat) {
                    rest = &rest[at + pat.len()..];
                    // The address argument: up to the first comma or close-paren at depth 0.
                    let arg = {
                        let bytes = rest.as_bytes();
                        let mut depth = 0i32;
                        let mut end = 0;
                        for (i, &b) in bytes.iter().enumerate() {
                            match b {
                                b'(' => depth += 1,
                                b')' => {
                                    if depth == 0 {
                                        end = i;
                                        break;
                                    }
                                    depth -= 1;
                                }
                                b',' if depth == 0 => {
                                    end = i;
                                    break;
                                }
                                _ => {}
                            }
                            end = i + 1;
                        }
                        rest[..end].trim()
                    };
                    // Direct address: a constexpr name, hex literal, or name + offset.
                    if let Some(va) = resolve(arg, constexprs) {
                        if va >= IMAGE_LO && va < IMAGE_HI {
                            let via = pat.trim_end_matches('(').trim_end_matches("H(").to_string();
                            out.push(DataWrite {
                                va,
                                by: fname.clone(),
                                line: lineno + 1,
                                via,
                            });
                        }
                    } else {
                        // Indirect: the argument starts with a table-pointer variable.
                        // `H(table + 4 * k)`, `H(g_guard_table + 4 * k)`, `H(at)` where
                        // `at = t + kDepthSlots[kTipSlot].off` and `t = U32(kRendererTable)`.
                        let base_var = arg.split(['+', ' ', '*']).next().unwrap_or("").trim();
                        if let Some(&table_va) = table_vars.get(base_var) {
                            if table_va >= IMAGE_LO && table_va < IMAGE_HI {
                                out.push(DataWrite {
                                    va: table_va,
                                    by: fname.clone(),
                                    line: lineno + 1,
                                    via: "table".to_string(),
                                });
                            }
                        }
                    }
                }
            }
            // Host-pointer array writes: `g_base[kName] = value` where g_base is a host
            // pointer with host = guest + g_base (automap.cpp, dcc_native.cpp).
            {
                let mut rest = t;
                while let Some(at) = rest.find("g_base[") {
                    rest = &rest[at + 7..];
                    if let Some(close) = rest.find(']') {
                        let idx = rest[..close].trim();
                        // Only record if followed by = (a write, not a read).
                        let after = rest[close + 1..].trim_start();
                        if after.starts_with('=') && !after.starts_with("==") {
                            if let Some(va) = resolve(idx, constexprs) {
                                if va >= IMAGE_LO && va < IMAGE_HI {
                                    out.push(DataWrite {
                                        va,
                                        by: fname.clone(),
                                        line: lineno + 1,
                                        via: "g_base[]".to_string(),
                                    });
                                }
                            }
                        }
                        rest = &rest[close + 1..];
                    } else {
                        break;
                    }
                }
            }
        }
    }
    out
}

/// Scan the port's source for every hex literal in Game.exe's image range.
fn scan_fixed_addresses(files: &[(String, std::path::PathBuf)]) -> Vec<LedgerEntry> {
    let mut by_addr: BTreeMap<u32, LedgerEntry> = BTreeMap::new();
    for (fname, path) in files {
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        for line in text.lines() {
            let t = line.trim();
            if t.starts_with("//") {
                continue;
            }
            let bytes = t.as_bytes();
            let mut i = 0;
            while i + 2 < bytes.len() {
                if bytes[i] == b'0' && (bytes[i + 1] == b'x' || bytes[i + 1] == b'X') {
                    let start = i + 2;
                    let mut end = start;
                    while end < bytes.len() && bytes[end].is_ascii_hexdigit() {
                        end += 1;
                    }
                    if end - start >= 6 && end - start <= 8 {
                        if let Ok(s) = std::str::from_utf8(&bytes[start..end]) {
                            if let Ok(va) = u32::from_str_radix(s, 16) {
                                if va >= IMAGE_LO && va < IMAGE_HI {
                                    by_addr
                                        .entry(va)
                                        .or_insert_with(|| LedgerEntry { va, sources: BTreeSet::new() })
                                        .sources
                                        .insert(fname.clone());
                                }
                            }
                        }
                    }
                    i = end;
                } else {
                    i += 1;
                }
            }
        }
    }
    by_addr.into_values().collect()
}

/// What the maps say of an address: a function that covers it, a gap no function covers, or
/// before/after every function the maps have.
enum Classification {
    /// The address is at or inside a function the maps name.
    Mapped(u32),
    /// The address is in a gap between function starts too large to be a function's body.
    Unmapped { gap_lo: u32, gap_hi: u32 },
    /// The address is before the first or after the last function the maps have.
    Outside,
}

/// Classify an address against the sorted function starts. An address at a function start is
/// mapped to it. An address between two starts is mapped to the preceding function unless the gap
/// between the starts exceeds GAP_THRESHOLD, when it is unmapped with the gap's bounds.
fn classify(va: u32, starts: &[u32]) -> Classification {
    let i = starts.partition_point(|s| *s <= va);
    if i == 0 {
        return Classification::Outside;
    }
    let prev = starts[i - 1];
    if va == prev {
        return Classification::Mapped(prev);
    }
    if i < starts.len() {
        let next = starts[i];
        if next - prev > GAP_THRESHOLD {
            return Classification::Unmapped { gap_lo: prev, gap_hi: next };
        }
    }
    Classification::Mapped(prev)
}

/// The function starts a site's byte range [va, va+bytes) covers: every start in the range.
fn covered_starts(va: u32, bytes: usize, starts: &[u32]) -> Vec<u32> {
    if bytes == 0 {
        return Vec::new();
    }
    let end = va + bytes as u32;
    let lo = starts.partition_point(|s| *s < va);
    let hi = starts.partition_point(|s| *s < end);
    starts[lo..hi].to_vec()
}

pub fn bridge(maps: &Maps, src_root: &str, outdir: &str, hot: &str) {
    if maps.fns.is_empty() {
        eprintln!("bridge: no maps of Redivivus' (git submodule update --init third_party/redivivus)");
        std::process::exit(1);
    }
    let root = Path::new(src_root);
    let mut changes = sites(&root.join("src/game/native_sites_table.h"));
    let n_sites = changes.len();
    changes.extend(natives(&root.join("src/game/d2_native.cpp")));
    let n_natives = changes.len() - n_sites;
    changes.sort_by_key(|c| (c.va, c.kind));
    // The functions that ran in the profiles (tools/aot/hot_functions.txt), to say which of a
    // file's functions carry the game's time.
    let hot_set: BTreeSet<u32> = std::fs::read_to_string(root.join(hot))
        .map(|t| t.lines().filter(|l| !l.starts_with('#')).filter_map(|l| hex(l.split_whitespace().next().unwrap_or(""))).collect())
        .unwrap_or_default();

    let starts: Vec<u32> = {
        let mut v: Vec<u32> = maps.fns.keys().copied().collect();
        v.sort();
        v
    };

    // ---- List 1: the code changes ----

    let mut tsv = String::from(
        "# What this port changes in Game.exe, by Redivivus' function and file (https://github.com/jaenster/redivivus, MIT). Issue #197, #206.\n\
         address\tkind\tgroup_or_native\tbytes\tfunction_start\toffset\tfunction\tfile\thot\n",
    );
    // file -> function start -> the changes in it
    let mut by_file: BTreeMap<String, BTreeMap<u32, Vec<&Change>>> = BTreeMap::new();
    let (mut stubs, mut unmapped, mut outside, mut multi) = (0usize, 0usize, 0usize, 0usize);
    for c in &changes {
        if c.kind == "stub" {
            stubs += 1;
            tsv.push_str(&format!("{:08x}\tstub\t{}\t{}\t\t\t\t\t\n", c.va, c.what, c.bytes));
            continue;
        }
        // A site whose bytes cross function starts names each function it covers.
        let covered = covered_starts(c.va, c.bytes, &starts);
        if covered.len() > 1 {
            multi += 1;
            let names: Vec<String> = covered
                .iter()
                .map(|f| {
                    let m = &maps.fns[f];
                    format!("{} ({})", m.name, m.file)
                })
                .collect();
            tsv.push_str(&format!(
                "{:08x}\t{}\t{}\t{}\tmulti\t\t{}\t\t\n",
                c.va,
                c.kind,
                c.what,
                c.bytes,
                names.join("; ")
            ));
            for f in &covered {
                let m = &maps.fns[f];
                by_file.entry(m.file.clone()).or_default().entry(*f).or_default().push(c);
            }
            continue;
        }
        match classify(c.va, &starts) {
            Classification::Mapped(f) => {
                let m = &maps.fns[&f];
                tsv.push_str(&format!(
                    "{:08x}\t{}\t{}\t{}\t{:08x}\t{}\t{}\t{}\t{}\n",
                    c.va,
                    c.kind,
                    c.what,
                    c.bytes,
                    f,
                    c.va - f,
                    m.name,
                    m.file,
                    if hot_set.contains(&f) { 1 } else { 0 }
                ));
                by_file.entry(m.file.clone()).or_default().entry(f).or_default().push(c);
            }
            Classification::Unmapped { gap_lo, gap_hi } => {
                unmapped += 1;
                tsv.push_str(&format!(
                    "{:08x}\t{}\t{}\t{}\tunmapped\t\tgap {:08x}..{:08x}\t\t\n",
                    c.va, c.kind, c.what, c.bytes, gap_lo, gap_hi
                ));
            }
            Classification::Outside => {
                outside += 1;
                tsv.push_str(&format!("{:08x}\t{}\t{}\t{}\t\t\t\t\t\n", c.va, c.kind, c.what, c.bytes));
            }
        }
    }

    // ---- List 2: the data writes ----

    let files = source_files(root);
    let (constexprs, _) = scan_constexpr_addresses(&files);
    let data_writes = scan_data_writes(&files, &constexprs);
    // Deduplicate by (va, file, line).
    let mut seen_dw: BTreeSet<(u32, String, usize)> = BTreeSet::new();
    let data_writes: Vec<&DataWrite> = data_writes
        .iter()
        .filter(|w| seen_dw.insert((w.va, w.by.clone(), w.line)))
        .collect();

    let mut dw_tsv = String::from(
        "# What this port writes to the game's data, at fixed addresses (issue #206). Found by scanning src/ for write calls.\n\
         address\tby_file\tline\tvia\tredivivus_name\tredivivus_file\n",
    );
    let mut dw_md = String::from("## The port's writes to the game's data\n\n");
    dw_md.push_str(
        "Found by scanning `src/game`, `src/app`, `src/plugy` for write calls (`write_u32`, `write_u16`, `write_u8`, `put32`, `memcpy(H(…))`) at fixed addresses. The code-site list above has none of these: it reads only the code sites and the hooks. Redivivus' maps name functions only; a data address has no name in them, so the name column is empty where the maps have none.\n\n",
    );
    dw_md.push_str("| Address | Written by | Line | Via | Redivivus' name |\n| --- | --- | --- | --- | --- |\n");
    let mut dw_count = 0usize;
    let mut dw_named = 0usize;
    for w in &data_writes {
        dw_count += 1;
        let (name, file) = match maps.fns.get(&w.va) {
            Some(m) => {
                dw_named += 1;
                (m.name.clone(), m.file.clone())
            }
            None => (String::new(), String::new()),
        };
        dw_tsv.push_str(&format!(
            "{:08x}\t{}\t{}\t{}\t{}\t{}\n",
            w.va, w.by, w.line, w.via, name, file
        ));
        dw_md.push_str(&format!(
            "| `{:#010x}` | {} | {} | {} | {} |\n",
            w.va,
            w.by,
            w.line,
            w.via,
            if name.is_empty() { "not found".to_string() } else { format!("{} ({})", name, file) }
        ));
    }

    // ---- List 3: the ledger of fixed addresses ----

    let ledger = scan_fixed_addresses(&files);
    let mut led_tsv = String::from(
        "# Every fixed 1.14d address the port's own code reads or writes (issue #206). Found by scanning src/game, src/app, src/plugy for hex literals in Game.exe's image range.\n\
         address\tredivivus_name\tredivivus_file\tsource_files\n",
    );
    let mut led_md = String::from("## The ledger of fixed addresses\n\n");
    led_md.push_str(
        "Every hex literal in Game.exe's image range (0x00400000..0x00d00000) in `src/game`, `src/app`, `src/plugy`, with Redivivus' name where the `.cpp.map` files have one. The maps name functions only: a data address (a global, a table) has no entry in them, and the `.globals.h` and `.data.h` headers declare names without addresses, so a data address is 'not found' by this way. What the tool cannot find by this way: names for data addresses, and addresses written as computed values (a base plus an offset) rather than as literals.\n\n",
    );
    led_md.push_str("| Address | Redivivus' name | Source files |\n| --- | --- | --- |\n");
    let mut led_count = 0usize;
    let mut led_named = 0usize;
    for e in &ledger {
        led_count += 1;
        let (name, file) = match maps.fns.get(&e.va) {
            Some(m) => {
                led_named += 1;
                (m.name.clone(), m.file.clone())
            }
            None => (String::new(), String::new()),
        };
        let srcs: Vec<&str> = e.sources.iter().map(|s| s.as_str()).collect();
        led_tsv.push_str(&format!(
            "{:08x}\t{}\t{}\t{}\n",
            e.va,
            name,
            file,
            srcs.join(";")
        ));
        led_md.push_str(&format!(
            "| `{:#010x}` | {} | {} |\n",
            e.va,
            if name.is_empty() { "not found".to_string() } else { format!("{} ({})", name, file) },
            srcs.join(", ")
        ));
    }

    // ---- The markdown report ----

    let functions: usize = by_file.values().map(|m| m.len()).sum();
    let mut md = String::new();
    md.push_str("# What this port changes in Game.exe, by Redivivus' source\n\n");
    md.push_str("Made by `recompile --bridge` (issue #197, #206) from `src/game/native_sites_table.h`, `src/game/d2_native.cpp`, the port's own source under `src/`, and the `.cpp.map` files of [Redivivus](https://github.com/jaenster/redivivus) (MIT, the Redivivus contributors), whose names and files these are. A list, not a conversion: where a build of that source would have to be changed to do what this port does.\n\n");
    md.push_str(&format!(
        "- {} sites in the table: {} change one of the game's functions, {} are stubs the port writes into the gaps between functions (code of its own, in no function).\n- {} functions replaced whole by a native.\n- {} sites name more than one function (their bytes cross function starts).\n- {} sites are unmapped: no function of the maps covers their address (a gap over {:#x} bytes between function starts); the gap's bounds are in the TSV.\n- Together the mapped changes are in {} of Redivivus' functions, in {} files.\n\n",
        n_sites,
        n_sites - stubs - unmapped - outside,
        stubs,
        n_natives,
        multi,
        unmapped,
        GAP_THRESHOLD,
        functions,
        by_file.len()
    ));
    if outside > 0 {
        md.push_str(&format!("- {} changes are outside every function the maps have (before the first or after the last).\n\n", outside));
    }
    // By folder, then by file, the most changed first.
    let mut folders: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    for (file, fns) in &by_file {
        let folder: String = file.split('/').take(2).collect::<Vec<_>>().join("/");
        let e = folders.entry(folder).or_default();
        e.0 += fns.len();
        e.1 += 1;
    }
    md.push_str("| Folder | Functions changed | Files |\n| --- | --- | --- |\n");
    let mut fv: Vec<_> = folders.iter().collect();
    fv.sort_by(|a, b| b.1 .0.cmp(&a.1 .0).then(a.0.cmp(b.0)));
    for (k, (f, n)) in fv {
        md.push_str(&format!("| {} | {} | {} |\n", k, f, n));
    }
    let mut files_sorted: Vec<_> = by_file.iter().collect();
    files_sorted.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(a.0.cmp(b.0)));
    for (file, fns) in files_sorted {
        md.push_str(&format!("\n## {}\n\n| Function | At | What the port does there | Ran in the profiles |\n| --- | --- | --- | --- |\n", file));
        for (f, cs) in fns {
            let mut what: Vec<String> = Vec::new();
            for c in cs {
                let s = if c.kind == "native" {
                    format!("replaced whole by the native {}", c.what)
                } else {
                    format!("{} bytes at +{:#x} ({})", c.bytes, c.va - f, c.what)
                };
                if !what.contains(&s) {
                    what.push(s);
                }
            }
            md.push_str(&format!("| {} | `{:#x}` | {} | {} |\n", maps.fns[f].name, f, what.join("; "), if hot_set.contains(f) { "yes" } else { "" }));
        }
    }

    md.push_str("\n---\n\n");
    md.push_str(&dw_md);
    md.push_str(&format!("\n{} data writes, {} named by the maps.\n\n", dw_count, dw_named));
    md.push_str("---\n\n");
    md.push_str(&led_md);
    md.push_str(&format!("\n{} fixed addresses, {} named by the maps, {} not found.\n", led_count, led_named, led_count - led_named));

    let out = Path::new(outdir);
    std::fs::create_dir_all(out).unwrap_or_else(|e| panic!("{}: {}", outdir, e));
    std::fs::write(out.join("bridge.tsv"), tsv).unwrap_or_else(|e| panic!("bridge.tsv: {}", e));
    std::fs::write(out.join("bridge.md"), md).unwrap_or_else(|e| panic!("bridge.md: {}", e));
    std::fs::write(out.join("data_writes.tsv"), dw_tsv).unwrap_or_else(|e| panic!("data_writes.tsv: {}", e));
    std::fs::write(out.join("ledger.tsv"), led_tsv).unwrap_or_else(|e| panic!("ledger.tsv: {}", e));
    println!(
        "bridge: {} sites ({} mapped, {} stubs, {} unmapped, {} outside, {} multi-function) and {} natives; in {} of Redivivus' {} functions, in {} files; {} data writes ({} named); {} fixed addresses ({} named, {} not found); {}/bridge.tsv, bridge.md, data_writes.tsv, ledger.tsv",
        n_sites,
        n_sites - stubs - unmapped - outside - multi,
        stubs,
        unmapped,
        outside,
        multi,
        n_natives,
        functions,
        maps.fns.len(),
        by_file.len(),
        dw_count,
        dw_named,
        led_count,
        led_named,
        led_count - led_named,
        outdir
    );
}
