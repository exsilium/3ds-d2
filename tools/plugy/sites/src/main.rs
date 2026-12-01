//! plugy-sites <PlugY source dir> <Game.exe> [--md]
//!
//! PlugY's patch sites for Game.exe 1.14d, read from its source (issue #175):
//! every mem_seek and the writes after it (memt_byte, MEMT_REF4, MEMT_DWORD,
//! MEMJ_REF4, MEMC_REF4, MEMD_REF4), with the branches its source takes for
//! 1.14d, each checked against the game's own bytes. The work list for the
//! natives of src/plugy/: a site here is a row of the natives' site table
//! there.
//!
//! Version tests are worked out for 1.14d; any other condition (a feature's
//! switch, a variable) is taken as true, so both sides of a feature are
//! listed.

use std::collections::BTreeMap;
use std::collections::HashMap;
use std::fs;
use std::process::ExitCode;

const VERSIONS: [&str; 16] = [
    "V100", "V107", "V108", "V109", "V109b", "V109d", "V110", "V111", "V111b", "V112", "V113c", "V113d", "V114a",
    "V114b", "V114c", "V114d",
];
const NOW: usize = 15; // V114d
const BASE: u32 = 0x0040_0000;

fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Each `version_X op Vn` as 1 or 0 for 1.14d.
fn version_tests(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    let key: Vec<char> = "version_".chars().collect();
    while i < c.len() {
        if c[i..].starts_with(&key) && i + key.len() < c.len() && is_word(c[i + key.len()]) {
            let mut j = i + key.len();
            while j < c.len() && is_word(c[j]) {
                j += 1;
            }
            let mut k = j;
            while k < c.len() && c[k].is_whitespace() {
                k += 1;
            }
            let ops = [">=", "<=", "==", "!=", ">", "<"];
            let rest: String = c[k..].iter().collect();
            if let Some(op) = ops.iter().find(|o| rest.starts_with(**o)) {
                let mut m = k + op.len();
                while m < c.len() && c[m].is_whitespace() {
                    m += 1;
                }
                if m < c.len() && c[m] == 'V' {
                    let mut e = m + 1;
                    while e < c.len() && is_word(c[e]) {
                        e += 1;
                    }
                    if e > m + 1 {
                        let v: String = c[m..e].iter().collect();
                        if let Some(n) = VERSIONS.iter().position(|x| *x == v) {
                            let t = match *op {
                                ">=" => NOW >= n,
                                ">" => NOW > n,
                                "<=" => NOW <= n,
                                "<" => NOW < n,
                                "==" => NOW == n,
                                _ => NOW != n,
                            };
                            out.push(if t { '1' } else { '0' });
                            i = e;
                            continue;
                        }
                        // not a version this tool knows: the text as it is
                        out.extend(c[i..e].iter());
                        i = e;
                        continue;
                    }
                }
            }
        }
        out.push(c[i]);
        i += 1;
    }
    out
}

/// Positions (in characters) of `ch` at bracket depth 0.
fn split_top(s: &[char], ch: char) -> Vec<usize> {
    let mut out = Vec::new();
    let mut d = 0i32;
    for (i, &c) in s.iter().enumerate() {
        if c == '(' || c == '[' {
            d += 1;
        } else if c == ')' || c == ']' {
            d -= 1;
        } else if c == ch && d == 0 {
            out.push(i);
        }
    }
    out
}

/// A condition for 1.14d: Some(true), Some(false), or None (not a version test alone).
fn truth(s: &str) -> Option<bool> {
    let mut s = version_tests(s).trim().to_string();
    while s.starts_with('(') && s.ends_with(')') && s.chars().count() >= 2 {
        let inner: String = {
            let c: Vec<char> = s.chars().collect();
            c[1..c.len() - 1].iter().collect()
        };
        s = inner.trim().to_string();
    }
    if s.contains("||") {
        let parts: Vec<Option<bool>> = s.split("||").map(truth).collect();
        return if parts.contains(&Some(true)) {
            Some(true)
        } else if parts.contains(&None) {
            None
        } else {
            Some(false)
        };
    }
    if s.contains("&&") {
        let parts: Vec<Option<bool>> = s.split("&&").map(truth).collect();
        return if parts.contains(&Some(false)) {
            Some(false)
        } else if parts.contains(&None) {
            None
        } else {
            Some(true)
        };
    }
    if let Some(rest) = s.strip_prefix('!') {
        return truth(rest).map(|t| !t);
    }
    match s.as_str() {
        "1" => Some(true),
        "0" => Some(false),
        _ => None,
    }
}

/// `c ? a : b` chains with version tests, for 1.14d.
fn ternaries(s: &str) -> String {
    let mut s: Vec<char> = version_tests(s).chars().collect();
    for _ in 0..40 {
        let q = split_top(&s, '?');
        let Some(&i) = q.first() else { break };
        let cond = &s[..i];
        // the condition is the innermost expression before '?': after the last top-level ':' or ','
        let mut start = 0usize;
        for p in split_top(cond, ':').into_iter().chain(split_top(cond, ',')) {
            start = start.max(p + 1);
        }
        let rest = &s[i + 1..];
        let colons = split_top(rest, ':');
        let qs = split_top(rest, '?');
        // the ':' that pairs with this '?': one is skipped for each nested '?' before it
        let mut k = 0usize;
        let mut found = None;
        for &c in &colons {
            if qs.iter().filter(|&&x| x < c).count() <= k {
                found = Some(c);
                break;
            }
            k += 1;
        }
        let Some(c) = found else { break };
        let (a, b) = (&rest[..c], &rest[c + 1..]);
        let cond_s: String = cond[start..].iter().collect();
        let pick: String = match truth(&cond_s) {
            Some(true) => a.iter().collect(),
            Some(false) => b.iter().collect(),
            None => break,
        };
        let mut next: Vec<char> = cond[..start].to_vec();
        next.push(' ');
        next.extend(pick.trim().chars());
        next.push(' ');
        s = next;
    }
    s.iter().collect::<String>().trim().to_string()
}

/// The line without its `//` comment and trailing blanks.
fn clean(line: &str) -> String {
    match line.find("//") {
        Some(p) => line[..p].trim_end().to_string(),
        None => line.trim_end().to_string(),
    }
}

struct Site {
    install: String,
    va: Option<u32>,
    ops: Vec<(String, String, String)>,
    line: usize,
    text: String,
}

fn skip_ws(c: &[char], mut i: usize) -> usize {
    while i < c.len() && c[i].is_whitespace() {
        i += 1;
    }
    i
}

/// `void Install_x(`-like: the name of an install function a line starts.
fn install_name(line: &str) -> Option<String> {
    let c: Vec<char> = line.chars().collect();
    let mut i = skip_ws(&c, 0);
    let rest: String = c[i..].iter().collect();
    let ty = ["void", "bool", "int", "DWORD"].iter().find(|t| rest.starts_with(**t))?;
    i += ty.len();
    let j = skip_ws(&c, i);
    if j == i {
        return None;
    }
    let mut e = j;
    while e < c.len() && is_word(c[e]) {
        e += 1;
    }
    let name: String = c[j..e].iter().collect();
    if !(name.contains("Install") || name.contains("install")) {
        return None;
    }
    let p = skip_ws(&c, e);
    if p < c.len() && c[p] == '(' {
        Some(name)
    } else {
        None
    }
}

/// After an optional `}` and blanks, `else` as a word: the index after it.
fn after_else(c: &[char]) -> Option<usize> {
    let mut i = 0;
    if i < c.len() && c[i] == '}' {
        i = skip_ws(c, i + 1);
    }
    let key: Vec<char> = "else".chars().collect();
    if c[i..].starts_with(&key) {
        let e = i + key.len();
        if e >= c.len() || !is_word(c[e]) {
            return Some(e);
        }
    }
    None
}

/// `if (`: the index of the '(' when the text starts with `if` and blanks then '(', and holds a ')'.
fn if_paren(c: &[char], from: usize) -> Option<usize> {
    if c.len() >= from + 2 && c[from] == 'i' && c[from + 1] == 'f' {
        let p = skip_ws(c, from + 2);
        if p < c.len() && c[p] == '(' && c[p + 1..].contains(&')') {
            return Some(p);
        }
    }
    None
}

fn sites_of(path: &str) -> Vec<Site> {
    let bytes = fs::read(path).unwrap_or_default();
    let all: String = bytes.iter().map(|&b| b as char).filter(|&ch| ch != '\r').collect(); // latin-1
    let mut out: Vec<Site> = Vec::new();
    let mut install = String::new();
    let mut stack: Vec<bool> = Vec::new(); // per open brace: live
    let mut pending: Option<bool> = None; // an `if` whose statement or block comes next
    let mut last_if: HashMap<usize, Option<bool>> = HashMap::new(); // by depth, for its `else`
    let mut cur: Option<usize> = None;
    const OPS: [&str; 7] = ["memt_byte", "MEMT_REF4", "MEMT_DWORD", "MEMJ_REF4", "MEMC_REF4", "MEMD_REF4", "memt_dword"];
    for (idx, raw) in all.split('\n').enumerate() {
        let no = idx + 1;
        let line = clean(raw);
        if let Some(name) = install_name(&line) {
            if !line.trim().ends_with(';') {
                install = name;
            }
        }
        let live = stack.iter().all(|&x| x);
        let mut text: String = line.trim().to_string();
        let c: Vec<char> = text.chars().collect();
        // `if (...)`, or `else if (...)` after an optional `}`
        let else_end = after_else(&c);
        let else_if = else_end.and_then(|e| {
            let p = skip_ws(&c, e);
            if p > e { if_paren(&c, p) } else { None }
        });
        let plain_if = if_paren(&c, 0);
        let is_if = else_if.or(plain_if);
        let is_else = else_end.is_some() && else_if.is_none() && {
            // `else` not followed by blanks and `if`
            let e = else_end.unwrap();
            let p = skip_ws(&c, e);
            !(p > e && c.len() >= p + 2 && c[p] == 'i' && c[p + 1] == 'f')
        };
        if text.starts_with('}') {
            stack.pop();
        }
        let depth = stack.len();
        if let Some(open) = is_if {
            // the condition, its parentheses balanced, and what follows it
            let body = &c[open + 1..];
            let (mut cnd, mut tail, mut d) = (String::new(), String::new(), 0i32);
            for (i, &ch) in body.iter().enumerate() {
                if ch == '(' {
                    d += 1;
                } else if ch == ')' {
                    if d == 0 {
                        cnd = body[..i].iter().collect();
                        tail = body[i + 1..].iter().collect::<String>().trim().to_string();
                        break;
                    }
                    d -= 1;
                }
            }
            let t = truth(&cnd);
            let before_if = text.split("if").next().unwrap_or("").to_string();
            let cond = if before_if.contains("else") && last_if.get(&depth).copied().flatten() == Some(true) {
                false // an earlier branch of this chain is the one taken; it stays so for the `else` after
            } else {
                last_if.insert(depth, t);
                t != Some(false)
            };
            if tail.starts_with('{') {
                stack.push(cond);
                continue;
            }
            if !tail.is_empty() {
                if !(live && cond) {
                    continue;
                }
                text = tail;
            } else {
                pending = Some(cond);
                continue;
            }
        } else if is_else {
            let t = last_if.get(&depth).copied().flatten();
            let cond = t != Some(true);
            let e = else_end.unwrap();
            let tail: String = c[skip_ws(&c, e)..].iter().collect();
            if tail.starts_with('{') {
                stack.push(cond);
                continue;
            }
            if !tail.is_empty() {
                if !(live && cond) {
                    continue;
                }
                text = tail;
            } else {
                pending = Some(cond);
                continue;
            }
        } else if text == "{" {
            stack.push(pending.unwrap_or(true));
            pending = None;
            continue;
        } else if text.ends_with('{') && !text.starts_with('}') {
            stack.push(true);
            continue;
        }
        if let Some(ok) = pending.take() {
            if !ok {
                continue;
            }
        }
        if !stack.iter().all(|&x| x) {
            continue;
        }
        // mem_seek R8(lib, ..., the 1.14d offset)
        if let Some(p) = text.find("mem_seek") {
            let t: Vec<char> = text[p + "mem_seek".len()..].chars().collect();
            let mut i = skip_ws(&t, 0);
            if i < t.len() && t[i] == '(' {
                i = skip_ws(&t, i + 1);
            }
            let r8: Vec<char> = "R8(".chars().collect();
            let mut fixed = false;
            if t[i..].starts_with(&r8) {
                let args = &t[i + 3..];
                if let Some(close) = args.iter().position(|&ch| ch == ')') {
                    let inside: String = args[..close].iter().collect();
                    let parts: Vec<&str> = inside.split(',').map(|x| x.trim()).collect();
                    let lib_ok = parts.first().is_some_and(|l| !l.is_empty() && l.chars().all(is_word));
                    if lib_ok && parts.len() >= 2 {
                        if let Ok(off) = u32::from_str_radix(parts[parts.len() - 1], 16) {
                            fixed = true;
                            cur = None;
                            if off != 0 {
                                out.push(Site { install: install.clone(), va: Some(BASE + off), ops: Vec::new(), line: no, text: String::new() });
                                cur = Some(out.len() - 1);
                            }
                        }
                    }
                }
            }
            if !fixed {
                out.push(Site { install: install.clone(), va: None, ops: Vec::new(), line: no, text: text.clone() });
                cur = Some(out.len() - 1);
            }
            continue;
        }
        // a write: name ( old , new ) ;
        let t: Vec<char> = text.chars().collect();
        if let Some(op) = OPS.iter().find(|o| text.starts_with(**o)) {
            let p = skip_ws(&t, op.chars().count());
            if p < t.len() && t[p] == '(' {
                // the last ')' that blanks and a ';' follow
                let mut close = None;
                for i in (p + 1..t.len()).rev() {
                    if t[i] == ')' {
                        let q = skip_ws(&t, i + 1);
                        if q < t.len() && t[q] == ';' {
                            close = Some(i);
                            break;
                        }
                    }
                }
                if let (Some(close), Some(ci)) = (close, cur) {
                    let args = &t[p + 1..close];
                    if let Some(&comma) = split_top(args, ',').first() {
                        let old: String = args[..comma].iter().collect();
                        let new: String = args[comma + 1..].iter().collect();
                        out[ci].ops.push((op.to_string(), ternaries(&old), ternaries(&new)));
                    }
                }
            }
        }
    }
    out
}

struct Image {
    data: Vec<u8>,
    secs: Vec<(u32, u32, u32)>, // va, size, file offset
}

impl Image {
    fn open(path: &str) -> Option<Image> {
        let d = fs::read(path).ok()?;
        let u32at = |o: usize| u32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]);
        let u16at = |o: usize| u16::from_le_bytes([d[o], d[o + 1]]) as usize;
        let pe = u32at(0x3c) as usize;
        let (n, opt) = (u16at(pe + 6), u16at(pe + 20));
        let mut secs = Vec::new();
        for i in 0..n {
            let s = pe + 24 + opt + 40 * i;
            let (vs, va, rs, ro) = (u32at(s + 8), u32at(s + 12), u32at(s + 16), u32at(s + 20));
            secs.push((BASE + va, vs.max(rs), ro));
        }
        Some(Image { data: d, secs })
    }
    fn read(&self, va: u32, k: usize) -> Vec<u8> {
        for &(a, size, ro) in &self.secs {
            if a <= va && va < a + size {
                let o = (ro + va - a) as usize;
                let e = (o + k).min(self.data.len());
                return if o <= e { self.data[o..e].to_vec() } else { Vec::new() };
            }
        }
        Vec::new()
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join(" ")
}

/// A C integer literal alone (hex or decimal), as a number.
fn number(s: &str) -> Option<i64> {
    let s = s.trim();
    let (neg, body) = match s.strip_prefix('-') {
        Some(r) => (true, r),
        None => (false, s.strip_prefix('+').unwrap_or(s)),
    };
    let v = if let Some(h) = body.strip_prefix("0x").or_else(|| body.strip_prefix("0X")) {
        if h.is_empty() { return None; }
        i64::from_str_radix(h, 16).ok()?
    } else {
        if body.is_empty() || !body.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        if body.len() > 1 && body.starts_with('0') && body.chars().any(|c| c != '0') {
            return None;
        }
        body.parse::<i64>().ok()?
    };
    Some(if neg { -v } else { v })
}

struct Row {
    file: String,
    install: String,
    va: Option<u32>,
    line: usize,
    write: String,
    expect: String,
    game: String,
    check: String,
    new: String,
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("plugy-sites <PlugY source dir> <Game.exe> [--md]");
        return ExitCode::from(2);
    }
    let (src, exe) = (&args[1], &args[2]);
    let md = args.iter().any(|a| a == "--md");
    let Some(img) = Image::open(exe) else {
        eprintln!("plugy-sites: cannot read {exe}");
        return ExitCode::from(1);
    };
    let mut names: Vec<String> = match fs::read_dir(src) {
        Ok(d) => d.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".cpp")).collect(),
        Err(_) => {
            eprintln!("plugy-sites: cannot read {src}");
            return ExitCode::from(1);
        }
    };
    names.sort();
    let mut rows: Vec<Row> = Vec::new();
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for name in &names {
        for site in sites_of(&format!("{src}/{name}")) {
            let Some(va) = site.va else {
                let short: String = site.text.chars().take(70).collect();
                rows.push(Row { file: name.clone(), install: site.install.clone(), va: None, line: site.line,
                                write: format!("not at a fixed address: {short}"), expect: String::new(), game: String::new(),
                                check: String::new(), new: String::new() });
                continue;
            };
            let mut at = va;
            if site.ops.is_empty() {
                rows.push(Row { file: name.clone(), install: site.install.clone(), va: Some(va), line: site.line,
                                write: "(no write read from the source)".into(), expect: String::new(), game: hex(&img.read(va, 4)),
                                check: "?".into(), new: String::new() });
            }
            for (op, old, new) in &site.ops {
                let size = if op == "memt_byte" { 1 } else { 4 };
                let game = img.read(at, size);
                let mut check = "?".to_string();
                let mut want = String::new();
                let new_s;
                let o = number(old);
                if op == "memt_byte" && o.is_some() {
                    let o = o.unwrap();
                    want = format!("{:02x}", o);
                    check = if game == [o as u8] { "ok" } else { "DIFFERS" }.into();
                    new_s = match number(new) {
                        Some(n) => format!("{:02x}", n),
                        None => new.clone(),
                    };
                } else if (op == "MEMT_REF4" || op == "MEMT_DWORD" || op == "memt_dword") && o.is_some() {
                    let le = ((o.unwrap() as u64 & 0xffff_ffff) as u32).to_le_bytes();
                    want = hex(&le);
                    check = if game == le { "ok" } else { "DIFFERS" }.into();
                    new_s = if op == "MEMT_REF4" {
                        new.clone()
                    } else {
                        match number(new) {
                            Some(n) => format!("{:08x}", n),
                            None => new.clone(),
                        }
                    };
                } else {
                    // a call's or a jump's target (MEMJ, MEMC), or a pointer's (MEMD): the game's function PlugY names
                    if game.len() == 4 {
                        let rel = i32::from_le_bytes([game[0], game[1], game[2], game[3]]);
                        let before = img.read(at - 1, 1);
                        if op == "MEMD_REF4" {
                            want = format!("pointer {:08x}", u32::from_le_bytes([game[0], game[1], game[2], game[3]]));
                        } else {
                            let kind = if before == [0xe8] { "call" } else if before == [0xe9] { "jmp" } else { "rel" };
                            want = format!("{} {:08x}", kind, at.wrapping_add(4).wrapping_add(rel as u32));
                        }
                        check = if before == [0xe8] || before == [0xe9] || op == "MEMD_REF4" { "ok" } else { "?" }.into();
                    }
                    want = if want.is_empty() { old.clone() } else { format!("{old} = {want}") };
                    new_s = new.clone();
                }
                rows.push(Row { file: name.clone(), install: site.install.clone(), va: Some(at), line: site.line, write: op.clone(),
                                expect: want, game: hex(&game), check: check.clone(), new: new_s });
                *counts.entry(check).or_insert(0) += 1;
                at += size as u32;
            }
        }
    }
    if !md {
        for r in &rows {
            println!("{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}", r.file, r.install, r.va.map(|v| format!("{v:08x}")).unwrap_or_default(), r.line,
                     r.write, r.expect, r.game, r.check, r.new);
        }
        println!("{}", counts.iter().map(|(k, v)| format!("{k} {v}")).collect::<Vec<_>>().join(", "));
        return ExitCode::SUCCESS;
    }
    println!("# PlugY's patch sites on Game.exe 1.14d\n");
    println!("Made by `scripts/docker.sh plugy-sites <game-dir>` (`tools/plugy/sites`) from PlugY v14.03's source: every `mem_seek` its");
    println!("source reaches for 1.14d and the writes after it, each checked against the game's bytes. The work list for the");
    println!("natives in this directory (issue #175): a line here becomes a row of the natives' site table, or is noted as not");
    println!("needed on this port.\n");
    println!("- **ok**: the game's bytes are what PlugY expects there (a byte or a dword), or the address holds the operand");
    println!("  of a call or a jump (the target is given).");
    println!("- **DIFFERS** or **?**: to be read by hand.\n");
    let mut files: Vec<&String> = Vec::new();
    for r in &rows {
        if !files.contains(&&r.file) {
            files.push(&r.file);
        }
    }
    println!("| File | Sites | Writes |");
    println!("|---|---|---|");
    for f in &files {
        let rs: Vec<&Row> = rows.iter().filter(|r| &&r.file == f).collect();
        let mut lines: Vec<usize> = rs.iter().map(|r| r.line).collect();
        lines.sort();
        lines.dedup();
        println!("| `{}` | {} | {} |", f, lines.len(), rs.len());
    }
    println!("\nWrites checked: {}.\n", counts.iter().map(|(k, v)| format!("{k} {v}")).collect::<Vec<_>>().join(", "));
    let esc = |s: &str| s.replace('|', "\\|");
    for f in &files {
        println!("\n## {f}\n");
        println!("| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |");
        println!("|---|---|---|---|---|---|---|---|");
        for r in rows.iter().filter(|r| &&r.file == f) {
            let va = r.va.map(|v| format!("`0x{v:08x}`")).unwrap_or_default();
            let game = if r.game.is_empty() { String::new() } else { format!("`{}`", r.game) };
            println!("| {} | {} | {} | {} | {} | {} | {} | {} |", r.install, va, r.line, r.write, esc(&r.expect), game, r.check, esc(&r.new));
        }
    }
    ExitCode::SUCCESS
}
