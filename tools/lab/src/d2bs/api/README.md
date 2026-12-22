# D2BS's interface, rebuilt for the lab

kolbot's scripts run here unchanged, so every global, class, property and method they use has to
behave as D2BS's does. What D2BS does is its C++ in `third_party/d2bs`; what kolbot expects is typed
in `third_party/kolbot/d2bs/kolbot/sdk/globals.d.ts`. Neither is copied here: these files are that
behaviour written again over the bot port.

## How these files run

- Each `NN-name.ts` is evaluated in order inside a script's own JavaScript world (a `vm` context),
  after Node strips its types. So: no `import`/`export`, no `enum`, no `namespace`, no parameter
  properties, no decorators. Wrap the file in `(function (global: any) { ... })(this);`.
- Everything a script receives must be made inside that world, which it is as long as it is made
  in these files. The bridge `__d2` only passes numbers, strings and booleans.
- A script's world is one thread; the game is held while it runs and moves only in `delay()`.
  Nothing here needs D2BS's locks, critical sections or `AutoCriticalRoom`.
- Throw `new Error(...)` where D2BS's `THROW_ERROR` does; return what D2BS returns otherwise.

## The bridge (`__d2`)

Memory (guest addresses, numbers):
`u8 u16 u32 i8 i16 i32 (va)`, `ok(va)` (readable?), `cstr(va, most?)`, `wstr(va, most?)`,
`hex(va, n)`, `w8 w16 w32 (va, v)`, `writeHex(va, hex)`, `writeCstr(va, s)`, `writeWstr(va, s)`.
Reads are cached until the game runs or something is called or written, so read freely.

The game by D2BS's names (`10-game.ts`):
- `fn(name, ...args)`: a `FUNCPTR` of `D2Ptrs.h`, by its declared convention; returns eax
  (`fnSigned` for a signed result). `callAt(va, {ecx, edx, eax, ebx, esi, edi}, [stack args])` for
  an `ASMPTR` or a function taking registers; `lastEdx` after it.
- `va(name)`: a `VARPTR`'s address; `var32(name)`: the 32 bits there (a `VARPTR(X, T*, ..)` is a
  pointer variable: `var32` is the pointer).
- `view(struct, va)`: an object whose properties are the structure's fields (null for a null
  pointer); `.$(field)`: that field's address; `.$va`: the structure's. Arrays and inner
  structures read as their address; `char[]`/`wchar_t[]` as strings; bit-fields as numbers.
- `off(struct, field)`, `sizeOf(struct)`.
- `tmp(n)`, `tmpCstr(s)`, `tmpWstr(s)`: the game's memory to hand to a function (short-lived).
- `playerUnit()`: the player's `UnitAny*` or 0. `clientState()`: "ingame" | "busy" | "menu" | "null"
  (D2BS's `ClientState`). `gameReady()`.
- `unitX(ptr)`, `unitY(ptr)`: D2BS's `GetUnitX/GetUnitY`. `unitArea(ptr)`: its level number or 0.

The script's world (`00-core.ts`): `fire(name, args)` raises an event for the script's listeners;
`log(line)`; `missing(name)` says once that something is not built.

Between these files (each is owned by one file; the others may call it):
- `wrapUnit(ptr)`: the script's `Unit` object for a `UnitAny*`, or `undefined` for 0 (20-unit.ts).
- `unitPtr(unit)`: the live `UnitAny*` of a script's `Unit` object, or 0 (20-unit.ts).
- `getLevel(levelNo)`: D2BS's `GetLevel`: the `Level*`, loading it if need be (40-map.ts).

## Checking

`node test/api-syntax.ts` strips and compiles every file here. A live check needs the game
(`scripts/docker.sh test aot` with `AOT_RUNS=bot`), which only one session can drive at a time.
