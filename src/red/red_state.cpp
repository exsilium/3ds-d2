// The red build's game::read_game_state() — the accessor for row C7
// (docs/red-accessors.md). Same signature and result type as src/game/d2_state.cpp,
// so the port's files that call read_game_state() (ctr_game.cpp, d2_walk.cpp,
// gold_pickup.cpp, item_pick.cpp through GameState) need no change; the red build
// compiles this file instead of d2_state.cpp.
//
// DRAFT — not yet built. Every line marked UNSURE is not verified against a
// compile or against Redivivus' headers; the chief compiles it and settles them.
//
// What it reads, named in Redivivus' source (docs/red-accessors.md):
//   - the player unit pointer 0x7A6A70  -> D2Client::UNIT::CUnit::pPlayerUnit
//       (D2UnitStrc*, Source/globals/D2Client.cpp:1630)
//   - the UI table 0x7A27C0             -> D2Client::UI::Draw::GFX_bShowUIFlag
//       (D2UIFlagStrc, 38 BOOLs, Source/globals/D2Client.cpp:112)
//   - the focused control 0x7D55C8      -> D2Win::Src::D2WinMain::pFormSecond
//       (D2ControlStrc*, Source/globals/D2Win.cpp:613)
// The 1.14d layout check (d2_state.cpp's kCheckVa) has no equivalent here: a build
// from source has no Game.exe to be the wrong version of, so known is always true.

#include "game/d2_state.h"

#include <cstdint>
#include <cstdio>
#include <utility>

// UNSURE: whether the red build keeps the port's runtime log (rt::logf) and frame
// trace (frame_trace_note) linkable from this file. docs/red-parity.md row A3 says
// the one log works in red; the frame trace (row J3) is not recorded as working.
#include "runtime/rt_host.h"
#include "game/frame_trace.h"

// ---- the boundary (docs/red-parity.md: "the roots are named in the source, so
// each becomes a small patch-added extern "C" shim") ----
//
// One shim per named global, added to Redivivus' source by the patch series
// (tools/redivivus/patches/). Each returns the global named in its comment; the
// declared types are Redivivus', quoted from docs/red-accessors.md.
extern "C" {

// D2Client::UNIT::CUnit::pPlayerUnit — D2UnitStrc*, Source/globals/D2Client.cpp:1630,
// extern Source/D2Client/D2Client.globals.h:132. Non-null while a game is running.
// UNSURE: the shim's name and whether it returns the pointer or a copy of it.
const void *red_boundary_player_unit();

// D2Client::UI::Draw::GFX_bShowUIFlag — D2UIFlagStrc (38 BOOLs, one per UI id,
// Source/D2Client/D2Client.globals.h:77), Source/globals/D2Client.cpp:112.
// Returns a pointer to the first BOOL (id 0, "Game"); id i is at +4*i.
// UNSURE: the shim's name; the struct is 38 dwords, not the 40 the AOT build reads.
const uint32_t *red_boundary_ui_flags();

// D2Win::Src::D2WinMain::pFormSecond — D2ControlStrc*, Source/globals/D2Win.cpp:613;
// SetFocusedControl (Source/D2Win/Src/D2WinMain.cpp:298) sets it. The focused
// control; its first dword is the form type (eD2FormType, 1 = FORM_EditBox).
// UNSURE: the shim's name; docs/red-accessors.md marks the exact address pairing
// of this global probable, not verified.
const void *red_boundary_focused_control();

} // extern "C"

namespace game {
namespace {

bool g_renote = false; // note_game_state_again

// UI table entries that are panels over the world, as d2_state.cpp lists them
// (inventory, character sheet, skill tree, NPC dialogue, game menu, Configure
// Controls, shop, add-socket, quest log, waypoint, party, trade, stash, cube,
// help, mercenary inventory). All ids are below 38, the declared struct's length.
// UNSURE: id 0x0E — the port calls it "add-socket", Redivivus' field at +0x38 is
// "Cash" (docs/red-accessors.md); kept as the port has it until the chief decides.
constexpr uint8_t kPanels[] = {0x01, 0x02, 0x04, 0x08, 0x09, 0x0B, 0x0C, 0x0E, 0x0F, 0x14,
                               0x16, 0x17, 0x19, 0x1A, 0x21, 0x24};

// UNSURE: the AOT build reads 0x28 (40) dwords of the UI table; Redivivus declares
// D2UIFlagStrc as 38 BOOLs. Reading 40 here would read two dwords past the struct
// into whatever global follows it, so this draft reads 38 and leaves bits 38-39
// of GameState::ui clear. The chief confirms the struct's real length.
constexpr int kUiFlagsDeclared = 38;
constexpr uint32_t kEditBoxType = 1; // eD2FormType FORM_EditBox (Source/D2Headers/d2_enums.h:2962)

} // namespace

void note_game_state_again() { g_renote = true; }

GameState read_game_state()
{
    GameState s;
    // UNSURE: s.video. The AOT build reads the port's own cinematic player
    // (cinematic_playing(), a host atomic). The red build has no port cinematic
    // player yet (docs/red-parity.md row E1 is not determined), so this draft
    // reports false; when E1 lands, this line becomes the red build's own
    // cinematic state.
    s.video = false;
    // No layout check in a build from source (see the header comment).
    s.known = true;
    const void *player = red_boundary_player_unit();
    s.in_game = player != nullptr;
    if (s.in_game) {
        const uint32_t *ui = red_boundary_ui_flags();
        if (ui) {
            for (uint8_t i : kPanels)
                s.panel_open |= ui[i] != 0;
            for (int i = 0; i < kUiFlagsDeclared; i++)
                if (ui[i])
                    s.ui |= 1ull << i;
        }
    }
    // UNSURE: GameState::edit_focus is a uint32_t guest address in the AOT build;
    // here it is the focused control's host pointer. On the 3DS (32-bit) it fits;
    // the port's only use is != 0 and passing it back as an identifier (osk.cpp
    // compares it for change), so the truncation is harmless there.
    const void *focus = red_boundary_focused_control();
    if (focus && *static_cast<const uint32_t *>(focus) == kEditBoxType)
        s.edit_focus = (uint32_t)(uintptr_t)focus;
    // Transitions go to the runtime log (rare, and useful to follow a session).
    // UNSURE: rt::logf and frame_trace_note in the red build (see the includes).
    static bool was_in_game = false, was_panel = false, was_edit = false;
    static uint64_t was_ui = 0;
    if (std::exchange(g_renote, false) || s.in_game != was_in_game || s.panel_open != was_panel ||
        (s.edit_focus != 0) != was_edit || s.ui != was_ui) {
        char line[96];
        std::snprintf(line, sizeof line, "game state: %s%s%s (ui %llx)", s.in_game ? "in game" : "menus",
                      s.panel_open ? ", panel open" : "", s.edit_focus ? ", text field" : "",
                      (unsigned long long)s.ui);
        rt::logf("%s", line);
        frame_trace_note(line); // the frames' windows: in game or not, a panel open
        was_in_game = s.in_game;
        was_panel = s.panel_open;
        was_edit = s.edit_focus != 0;
        was_ui = s.ui;
    }
    return s;
}

} // namespace game
