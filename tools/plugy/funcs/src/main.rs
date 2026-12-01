//! plugy-funcs <PlugY's Commons/D2Funcs.h>
//!
//! The game's functions and variables PlugY names (issue #175), at their
//! addresses in Game.exe 1.14d, as a C++ table for src/plugy/: a line each,
//!
//!   PLUGY_FN(name, 0x<address>, STD|FAST, "<result>", "<parameters>")
//!   PLUGY_VAR(name, 0x<address>, "<type>")
//!
//! from the header's F8, A8 (functions: a calling convention, the library,
//! nine versions' offsets, the result, the name, the parameters) and C8
//! (variables) lines. The ninth offset is 1.14d's, from Game.exe's base; a
//! line without one (00000) is left out. PlugY wraps some of these for
//! 1.14d with registers of their own (its D2functions.cpp, the `_114`
//! stubs): the table gives the header's convention, and what differs is
//! said where the function is called.

use std::fs;
use std::process::ExitCode;

const BASE: u32 = 0x0040_0000;

/// The arguments of `NAME( ... )` split at top-level commas.
fn args_of(line: &str, open: usize) -> Option<Vec<String>> {
    let c: Vec<char> = line.chars().collect();
    let (mut d, mut cur, mut out) = (0i32, String::new(), Vec::new());
    for &ch in &c[open + 1..] {
        match ch {
            '(' => {
                d += 1;
                cur.push(ch);
            }
            ')' if d == 0 => {
                out.push(cur.trim().to_string());
                return Some(out);
            }
            ')' => {
                d -= 1;
                cur.push(ch);
            }
            ',' if d == 0 => {
                out.push(cur.trim().to_string());
                cur.clear();
            }
            _ => cur.push(ch),
        }
    }
    None
}

fn quoted(s: &str) -> String {
    let one: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    one.replace('\\', "\\\\").replace('"', "\\\"")
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 {
        eprintln!("plugy-funcs <D2Funcs.h>");
        return ExitCode::from(2);
    }
    let Ok(bytes) = fs::read(&args[1]) else {
        eprintln!("plugy-funcs: cannot read {}", args[1]);
        return ExitCode::from(1);
    };
    let text: String = bytes.iter().map(|&b| b as char).filter(|&c| c != '\r').collect(); // latin-1
    let (mut fns, mut vars, mut none) = (Vec::new(), Vec::new(), 0usize);
    for line in text.split('\n') {
        let kind = if line.starts_with("F8(") || line.starts_with("A8(") {
            'f'
        } else if line.starts_with("C8(") {
            'v'
        } else {
            continue;
        };
        let Some(a) = args_of(line, 2) else { continue };
        if kind == 'f' && a.len() >= 14 {
            // convention, library, nine offsets, result, name, (parameters)
            let Ok(off) = u32::from_str_radix(&a[10], 16) else { continue };
            if off == 0 {
                none += 1;
                continue;
            }
            let params = a[13..].join(", ");
            fns.push(format!(
                "PLUGY_FN({}, 0x{:08x}, {}, \"{}\", \"{}\")",
                a[12],
                BASE + off,
                a[0],
                quoted(&a[11]),
                quoted(&params)
            ));
        } else if kind == 'v' && a.len() >= 12 {
            // library, nine offsets, type, name
            let Ok(off) = u32::from_str_radix(&a[9], 16) else { continue };
            if off == 0 {
                none += 1;
                continue;
            }
            vars.push(format!("PLUGY_VAR({}, 0x{:08x}, \"{}\")", a[11], BASE + off, quoted(&a[10])));
        }
    }
    println!("// The game's functions and variables PlugY names, at their addresses in");
    println!("// Game.exe 1.14d. Made by `scripts/docker.sh plugy-funcs` (tools/plugy/funcs)");
    println!("// from third_party/PlugY/Commons/D2Funcs.h (PlugY v14.03, GPL-3.0): not to be");
    println!("// edited. {} functions, {} variables; {} more have no 1.14d address.", fns.len(), vars.len(), none);
    println!("//");
    println!("//   PLUGY_FN(name, address, STD|FAST, \"result\", \"parameters\")");
    println!("//   PLUGY_VAR(name, address, \"type\")");
    println!("//");
    println!("// STD: every argument on the stack. FAST: the first two in ecx and edx. PlugY");
    println!("// calls some of these through stubs of its own for 1.14d (D2functions.cpp's");
    println!("// _114): where a function takes other registers, its caller here says so.");
    for l in fns.iter().chain(vars.iter()) {
        println!("{l}");
    }
    ExitCode::SUCCESS
}
