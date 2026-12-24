//! Redivivus' address maps (issue #197): https://github.com/jaenster/redivivus (MIT, the Redivivus
//! contributors), 1.14d's Game.exe recovered as C++ source. Beside each source file it keeps a
//! `.cpp.map` (JSON: `file`, then `functions` with `name`, `address`, `namespace`, `lines`) that
//! gives every function its name and its address in 1.14d Game.exe.
//!
//! Read from the submodule (third_party/redivivus) when it is there, never copied. What the
//! recompiler takes of them:
//! - a function's start, as one more word on whether an address the game's code or data holds is
//!   a function (main.rs, --all): the maps have every function, d2d's list has not;
//! - a function's name and file: in what the recompiler says of it (the functions it refuses), in
//!   a table of the compiled functions beside the C (aot_names.tsv), and in a comment at the end
//!   of the first line of each function's C. A comment and nothing else: no name of the maps'
//!   is in the C's code or its tables, compiled or linked into a build. No line is added (the
//!   build's debug lines are the same with the maps and without), and the comments are put in
//!   as the files are written, after the functions are shared out between them (by size:
//!   counted in, they moved functions from file to file). So a build is the same build with the
//!   submodule and without it.
//!
//! Without the submodule there are no maps, and the recompiler does what it did without them.

use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;

pub struct MapFn {
    pub name: String,
    pub file: String,
}

#[derive(Default)]
pub struct Maps {
    pub fns: HashMap<u32, MapFn>,
    pub files: usize,
}

static MAPS: OnceLock<Maps> = OnceLock::new();

/// The maps under `dir`, read once; none where it is not there.
pub fn load(dir: &str) -> &'static Maps {
    MAPS.get_or_init(|| {
        let mut m = Maps::default();
        if Path::new(dir).join("Source").is_dir() {
            walk(Path::new(dir), &mut m);
        }
        m
    })
}

/// The maps as load() read them (none before it has).
pub fn get() -> &'static Maps {
    static NONE: OnceLock<Maps> = OnceLock::new();
    MAPS.get().unwrap_or_else(|| NONE.get_or_init(Maps::default))
}

impl Maps {
    /// A function's label for a comment in C: nothing that could end the comment.
    pub fn comment(&self, va: u32) -> Option<String> {
        self.label(va).map(|l| l.replace("*/", "* /").replace(['\n', '\r'], " "))
    }

    pub fn contains(&self, va: u32) -> bool {
        self.fns.contains_key(&va)
    }

    /// "Name, Source/…/File.cpp" for what is said of a function; a name the maps have not given
    /// yet ("Unknown12") is no name, and the file is still the function's.
    pub fn label(&self, va: u32) -> Option<String> {
        let f = self.fns.get(&va)?;
        let unknown = f.name.strip_prefix("Unknown").is_some_and(|r| r.chars().all(|c| c.is_ascii_digit()));
        Some(if unknown { f.file.clone() } else { format!("{}, {}", f.name, f.file) })
    }
}

fn walk(dir: &Path, m: &mut Maps) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = rd.flatten().map(|e| e.path()).collect();
    entries.sort();
    for p in entries {
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if p.is_dir() {
            if name != ".git" {
                walk(&p, m);
            }
        } else if name.ends_with(".cpp.map") {
            if let Ok(text) = std::fs::read_to_string(&p) {
                if let Some(V::Obj(top)) = (Parser { s: text.as_bytes(), at: 0 }).value() {
                    let file = match field(&top, "file") {
                        Some(V::Str(f)) => f.clone(),
                        _ => continue,
                    };
                    let Some(V::List(funcs)) = field(&top, "functions") else { continue };
                    m.files += 1;
                    for f in funcs {
                        let V::Obj(f) = f else { continue };
                        let (Some(V::Str(n)), Some(V::Str(a))) = (field(f, "name"), field(f, "address")) else { continue };
                        if let Ok(va) = u32::from_str_radix(a, 16) {
                            m.fns.insert(va, MapFn { name: n.clone(), file: file.clone() });
                        }
                    }
                }
            }
        }
    }
}

// ---- JSON, as much of it as the maps are ----

enum V {
    Str(String),
    List(Vec<V>),
    Obj(Vec<(String, V)>),
    Other,
}

fn field<'v>(o: &'v [(String, V)], k: &str) -> Option<&'v V> {
    o.iter().find(|(kk, _)| kk == k).map(|(_, v)| v)
}

struct Parser<'s> {
    s: &'s [u8],
    at: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while self.at < self.s.len() && self.s[self.at].is_ascii_whitespace() {
            self.at += 1;
        }
    }

    fn eat(&mut self, c: u8) -> bool {
        self.ws();
        if self.at < self.s.len() && self.s[self.at] == c {
            self.at += 1;
            true
        } else {
            false
        }
    }

    fn string(&mut self) -> Option<String> {
        if !self.eat(b'"') {
            return None;
        }
        let mut out: Vec<u8> = Vec::new();
        while self.at < self.s.len() {
            let c = self.s[self.at];
            self.at += 1;
            match c {
                b'"' => return String::from_utf8(out).ok(),
                b'\\' => {
                    let e = *self.s.get(self.at)?;
                    self.at += 1;
                    match e {
                        b'n' => out.push(b'\n'),
                        b't' => out.push(b'\t'),
                        b'r' => out.push(b'\r'),
                        b'b' => out.push(8),
                        b'f' => out.push(12),
                        b'u' => {
                            let h = std::str::from_utf8(self.s.get(self.at..self.at + 4)?).ok()?;
                            let cp = u32::from_str_radix(h, 16).ok()?;
                            self.at += 4;
                            let mut buf = [0u8; 4];
                            out.extend_from_slice(char::from_u32(cp).unwrap_or('?').encode_utf8(&mut buf).as_bytes());
                        }
                        other => out.push(other),
                    }
                }
                _ => out.push(c),
            }
        }
        None
    }

    fn value(&mut self) -> Option<V> {
        self.ws();
        match *self.s.get(self.at)? {
            b'"' => self.string().map(V::Str),
            b'{' => {
                self.at += 1;
                let mut items = Vec::new();
                if self.eat(b'}') {
                    return Some(V::Obj(items));
                }
                loop {
                    let k = self.string()?;
                    if !self.eat(b':') {
                        return None;
                    }
                    items.push((k, self.value()?));
                    if self.eat(b',') {
                        continue;
                    }
                    return if self.eat(b'}') { Some(V::Obj(items)) } else { None };
                }
            }
            b'[' => {
                self.at += 1;
                let mut items = Vec::new();
                if self.eat(b']') {
                    return Some(V::List(items));
                }
                loop {
                    items.push(self.value()?);
                    if self.eat(b',') {
                        continue;
                    }
                    return if self.eat(b']') { Some(V::List(items)) } else { None };
                }
            }
            _ => {
                // A number, true, false or null: passed over.
                while self.at < self.s.len() && !matches!(self.s[self.at], b',' | b'}' | b']') && !self.s[self.at].is_ascii_whitespace() {
                    self.at += 1;
                }
                Some(V::Other)
            }
        }
    }
}
