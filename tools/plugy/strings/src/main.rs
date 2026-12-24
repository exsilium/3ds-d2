//! plugy-strings <PlugY's PlugYInstaller/PlugY/LocalizedStrings.ini> <its statsinterface.txt>
//!
//! PlugY's own strings (issue #175) in English, as a C++ table for
//! src/plugy/: a line each,
//!
//!   PLUGY_STR(STR_NAME, "the English text")
//!   PLUGY_TYPE("code", "the English text", "the game's string key")
//!
//! from the file's sections: `[STR_NAME]` (a text of PlugY's pages and
//! buttons) and `[TYPE_code]` (an item type's name, for the rune words'
//! page; ITEM= names a string of the game's own in its place). The file is
//! UTF-16 with a mark; the English line is ENG=. The port's bottom screen
//! writes ASCII, so a character outside it is written `?`. And the lines of
//! PlugY's stats pages, from statsinterface.txt's enabled rows, by page and
//! from the top (the greatest y) down:
//!
//!   PLUGY_STAT_LINE("name", page, stat, x, y, colour, font)
//!
//! x from the page's left and y from the screen's bottom, as PlugY places
//! them; an empty colour is 0 (white).

use std::fs;
use std::process::ExitCode;

/// A C string literal's inside.
fn quoted(s: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            ' '..='~' => out.push(ch),
            _ => out.push('?'),
        }
    }
    out
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("usage: plugy-strings <LocalizedStrings.ini> <statsinterface.txt>");
        return ExitCode::from(2);
    }
    let bytes = match fs::read(&args[1]) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("plugy-strings: {}: {}", args[1], e);
            return ExitCode::from(1);
        }
    };
    if bytes.len() < 2 || bytes[0] != 0xff || bytes[1] != 0xfe {
        eprintln!("plugy-strings: {}: not UTF-16 (no ff fe mark)", args[1]);
        return ExitCode::from(1);
    }
    let units: Vec<u16> = bytes[2..].chunks_exact(2).map(|p| u16::from_le_bytes([p[0], p[1]])).collect();
    let text = String::from_utf16_lossy(&units);

    println!("// PlugY's own strings in English (issue #175). Made by scripts/docker.sh plugy-strings");
    println!("// (tools/plugy/strings) from third_party/PlugY's LocalizedStrings.ini: not edited by hand.");
    println!("//   PLUGY_STR(name, \"text\")");
    println!("//   PLUGY_TYPE(\"item type's code\", \"text\", \"the game's own string in its place, or empty\")");
    let (mut name, mut eng, mut item) = (String::new(), String::new(), String::new());
    let (mut strs, mut types) = (0, 0);
    let mut flush = |name: &str, eng: &str, item: &str| {
        if let Some(code) = name.strip_prefix("TYPE_") {
            println!("PLUGY_TYPE(\"{}\", \"{}\", \"{}\")", quoted(code), quoted(eng), quoted(item));
            types += 1;
        } else if name.starts_with("STR_") {
            println!("PLUGY_STR({}, \"{}\")", name, quoted(eng));
            strs += 1;
        }
    };
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        if let Some(rest) = line.strip_prefix('[') {
            flush(&name, &eng, &item);
            name = rest.trim_end_matches(']').to_string();
            eng.clear();
            item.clear();
        } else if let Some(v) = line.strip_prefix("ENG=") {
            eng = v.to_string();
        } else if let Some(v) = line.strip_prefix("ITEM=") {
            item = v.to_string();
        }
    }
    flush(&name, &eng, &item);
    // The stats pages' lines: tab-separated, the first line the columns' names.
    let table = match fs::read_to_string(&args[2]) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("plugy-strings: {}: {}", args[2], e);
            return ExitCode::from(1);
        }
    };
    let mut rows = table.lines().map(|l| l.trim_end_matches('\r'));
    let head: Vec<&str> = rows.next().unwrap_or("").split('\t').collect();
    let col = |name: &str| head.iter().position(|h| *h == name);
    let (Some(desc), Some(enabled), Some(page), Some(stat)) = (col("*desc"), col("enabled"), col("page"), col("statID")) else {
        eprintln!("plugy-strings: {}: not the columns expected", args[2]);
        return ExitCode::from(1);
    };
    println!("//   PLUGY_STAT_LINE(\"its name in the table\", page, stat, x, y, colour, font)   the stats pages' lines");
    let mut lines: Vec<(u32, i64, String, u32, u32, u32, u32)> = Vec::new();   // page, y, name, stat, x, colour, font
    let (y, x, colour, font) = (col("y"), col("x"), col("color"), col("font"));
    for r in rows {
        let f: Vec<&str> = r.split('\t').collect();
        let get = |i: usize| f.get(i).copied().unwrap_or("");
        if get(enabled) != "1" {
            continue;
        }
        let (Ok(pg), Ok(st)) = (get(page).parse::<u32>(), get(stat).parse::<u32>()) else { continue };
        let yy = y.and_then(|i| get(i).parse::<i64>().ok()).unwrap_or(0);
        let num = |c: Option<usize>| c.and_then(|i| get(i).parse::<u32>().ok()).unwrap_or(0);
        lines.push((pg, yy, get(desc).to_string(), st, num(x), num(colour), num(font)));
    }
    lines.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1)));
    for (pg, yy, name, st, xx, co, fo) in &lines {
        println!("PLUGY_STAT_LINE(\"{}\", {}, {}, {}, {}, {}, {})", quoted(name), pg, st, xx, yy, co, fo);
    }
    eprintln!("plugy-strings: {} strings, {} item types, {} stat lines", strs, types, lines.len());
    ExitCode::SUCCESS
}
