//! The bridge to Redivivus (issue #197): every place this port changes Game.exe, by the function
//! and the source file of Redivivus it is in.
//!
//!     recompile --bridge [--maps third_party/redivivus] [--src-root .] [--out build/redivivus]
//!
//! The port changes the game at addresses: the sites of src/game/native_sites_table.h (bytes
//! written over the game's own) and the functions src/game/d2_native.cpp replaces whole (its HOOK
//! list). Redivivus (https://github.com/jaenster/redivivus, MIT, the Redivivus contributors) is
//! the same game as C++ source, and its .cpp.map files say which function, of which file, an
//! address is in. Put together they are the list of what would have to be changed in source for
//! a build of that source to do what this port does: nothing is converted here, the list is made.
//!
//! Written to <out>/bridge.tsv (a row a change) and <out>/bridge.md (by file), under build/, and
//! the totals printed. Needs no Game.exe: the table, the hook list and the maps.

use crate::maps::Maps;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

struct Change {
    va: u32,
    kind: &'static str, // "site" | "stub" | "native"
    what: String,       // the site's group, or the native's name
    bytes: usize,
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
    let holder = |va: u32| -> Option<u32> {
        let i = starts.partition_point(|s| *s <= va);
        (i > 0).then(|| starts[i - 1])
    };

    let mut tsv = String::from(
        "# What this port changes in Game.exe, by Redivivus' function and file (https://github.com/jaenster/redivivus, MIT). Issue #197.\n\
         address\tkind\tgroup_or_native\tbytes\tfunction_start\toffset\tfunction\tfile\thot\n",
    );
    // file -> function start -> the changes in it
    let mut by_file: BTreeMap<String, BTreeMap<u32, Vec<&Change>>> = BTreeMap::new();
    let (mut stubs, mut nowhere) = (0usize, 0usize);
    for c in &changes {
        if c.kind == "stub" {
            stubs += 1;
            tsv.push_str(&format!("{:08x}\tstub\t{}\t{}\t\t\t\t\t\n", c.va, c.what, c.bytes));
            continue;
        }
        let Some(f) = holder(c.va) else {
            nowhere += 1;
            tsv.push_str(&format!("{:08x}\t{}\t{}\t{}\t\t\t\t\t\n", c.va, c.kind, c.what, c.bytes));
            continue;
        };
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

    let functions: usize = by_file.values().map(|m| m.len()).sum();
    let mut md = String::new();
    md.push_str("# What this port changes in Game.exe, by Redivivus' source\n\n");
    md.push_str("Made by `recompile --bridge` (issue #197) from `src/game/native_sites_table.h`, `src/game/d2_native.cpp` and the `.cpp.map` files of [Redivivus](https://github.com/jaenster/redivivus) (MIT, the Redivivus contributors), whose names and files these are. A list, not a conversion: where a build of that source would have to be changed to do what this port does.\n\n");
    md.push_str(&format!(
        "- {} sites in the table: {} change one of the game's functions, {} are stubs the port writes into the gaps between functions (code of its own, in no function).\n- {} functions replaced whole by a native.\n- Together they are in {} of Redivivus' functions, in {} files.\n\n",
        n_sites,
        n_sites - stubs,
        stubs,
        n_natives,
        functions,
        by_file.len()
    ));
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
    let mut files: Vec<_> = by_file.iter().collect();
    files.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(a.0.cmp(b.0)));
    for (file, fns) in files {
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

    let out = Path::new(outdir);
    std::fs::create_dir_all(out).unwrap_or_else(|e| panic!("{}: {}", outdir, e));
    std::fs::write(out.join("bridge.tsv"), tsv).unwrap_or_else(|e| panic!("bridge.tsv: {}", e));
    std::fs::write(out.join("bridge.md"), md).unwrap_or_else(|e| panic!("bridge.md: {}", e));
    println!(
        "bridge: {} sites ({} in the game's functions, {} stubs in gaps) and {} natives; in {} of Redivivus' {} functions, in {} files{}; {}/bridge.tsv and bridge.md",
        n_sites,
        n_sites - stubs,
        stubs,
        n_natives,
        functions,
        maps.fns.len(),
        by_file.len(),
        if nowhere > 0 { format!("; {} before any function", nowhere) } else { String::new() },
        outdir
    );
}
