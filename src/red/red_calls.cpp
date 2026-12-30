// The game functions the port calls by their Game.exe 1.14d address, and the Redivivus function
// each becomes in the game compiled from source (issue #206; docs/red-accessors.md's code table
// is where each pairing comes from). red_rt.cpp's guest_call looks the address up in red::calls[]
// below and calls the wrapper with what the port gave Game.exe's: a fastcall's first two
// arguments (ECX, EDX) and those it pushed. The wrapper puts them in the places the source's own
// declaration has them.
//
// Every Redivivus function is declared here exactly as its source declares it, in its own
// namespace, with the structs only declared and no Redivivus header included. The
// calling-convention words __fastcall and __stdcall are empty macros on this build — checked at
// Source/D2Headers/d2_platform.h:44-48 (they are defined to nothing for GCC off Windows and not
// i386; the red build is devkitARM's GCC, tools/redivivus/ctr.cmake and ctr-build.sh) — so a
// plain declaration here mangles the same as the source's definition. The scalar typedefs are
// this build's own: D2_BACKEND_POSIX is 1 (not Windows, not Mac Carbon —
// Source/D2Headers/D2Arch.h:79-85), so Win32Posix owns the Win32 types
// (Source/StormMac/Win32Posix/Win32Posix.h:43-47: BOOL is int32_t, DWORD is uint32_t) and
// d2_enums.h typedefs the enum names as uint32_t (eD2UnitType line 15307, eD2ItemTypes line
// 3286); typedefs do not change mangling.
#include "red/red_globals.h"

struct D2UnitStrc;    // Source/D2Common/D2UnitStrc.h:130
struct SGAMEDATA;     // Source/D2Server/D2Server.h:50
struct D2ClientStrc;  // Source/D2Game/D2ClientStrc.h
typedef int32_t BOOL;
typedef uint32_t DWORD;
typedef uint32_t eD2UnitType;
typedef uint32_t eD2ItemTypes;
typedef uint32_t eD2UnitStat;  // Source/D2Headers/d2_enums.h:14585

namespace D2Client::UNIT::Player {
// Source/D2Client/Unit/Player.cpp:1841, __fastcall.
int ClickMap(int32_t clickType, int32_t nX, int32_t nY, uint16_t mouseEventFlags);
// Player.cpp:1590, __stdcall.
void ClearRecursionClick();
}   // namespace D2Client::UNIT::Player

namespace D2Client::GAME::Select {
// Source/D2Client/Game/Select.cpp:311, __stdcall.
void ClearSelectedUnit();
}   // namespace D2Client::GAME::Select

namespace D2Client::UI::Inv {
// Source/D2Client/UI/Inv.cpp:3296, __stdcall.
void SetShopPageFromNpc(uint8_t byPage);
// Inv.cpp:6125, __fastcall.
void GetItemName(D2UnitStrc *pUnit, uint16_t *wBuffer, int nSize);
}   // namespace D2Client::UI::Inv

namespace D2Client::UI::Waypoint {
// Source/D2Client/UI/Waypoint.cpp:282, __stdcall.
void PopulateList();
}   // namespace D2Client::UI::Waypoint

namespace D2Common::ITEMS::Items {
// Source/D2Common/Items/Items.cpp:2705, __stdcall.
eD2ItemTypes GetItemDataType(D2UnitStrc *pUnit);
}   // namespace D2Common::ITEMS::Items

namespace D2Game::UNIT::SUnit {
// Source/D2Game/Unit/SUnit.cpp:298, __fastcall.
D2UnitStrc *FindUnitFromTable(::SGAMEDATA *pGame, eD2UnitType eUnitType, uint32_t nUnitGUID);
// SUnit.cpp:475, __fastcall.
D2ClientStrc *UnitGetClient(D2UnitStrc *pUnit, char *szFile, int32_t nLine);
}   // namespace D2Game::UNIT::SUnit

namespace D2Common::Units {
// Source/D2Common/Units/Units.cpp:2687, __stdcall.
int32_t GetInventoryGoldLimit(D2UnitStrc *pUnit);
}   // namespace D2Common::Units

namespace D2Common::Stats::StatsEx {
// Source/D2Common/Stats/StatsEx.cpp:289, __stdcall.
int32_t GetUnitStat(D2UnitStrc *pUnit, eD2UnitStat eUnitStat, uint16_t nLayer);
// StatsEx.cpp:526, __stdcall.
int StatsGetCurrentStat(D2UnitStrc *pUnit, eD2UnitStat eUnitStat, uint16_t nLayer);
// StatsEx.cpp:2066, __stdcall.
void AddUnitStat(D2UnitStrc *pUnit, eD2UnitStat eUnitStat, int32_t nValue, int16_t nLayer);
}   // namespace D2Common::Stats::StatsEx

namespace D2Common::Collision {
// Source/D2Common/Collision.cpp:80, __stdcall.
int32_t GetDistanceBetweenUnits(D2UnitStrc *pUnit, D2UnitStrc *pUnit2);
}   // namespace D2Common::Collision

namespace D2Common::Units {
// Source/D2Common/Units/Units.cpp:2538, __stdcall.
BOOL TestCollisionBetweenInteractingUnits(D2UnitStrc *pUnit, D2UnitStrc *pUnit2, int32_t eCollisionFlag);
}   // namespace D2Common::Units

namespace D2Game::ITEMS::ItemMode {
// Source/D2Game/Items/ItemMode.cpp:5627, __fastcall.
BOOL PickToInventory(::SGAMEDATA *pGame, D2UnitStrc *pUnit, DWORD itemUID, uint32_t *pbResult);
}   // namespace D2Game::ITEMS::ItemMode

namespace D2Client::UI::Automap {
// Source/D2Client/UI/Automap.cpp:360, __stdcall.
void InitPosition();
// Automap.cpp:2705, __stdcall.
void DrawPlayersAndParty();
// Automap.cpp:2749, __stdcall.
void Draw();
}   // namespace D2Client::UI::Automap

namespace D2Client::UI::Path {
// Source/D2Client/UI/Path.cpp:38, __stdcall.
uint32_t DrawGetTypeOfBorder();
}   // namespace D2Client::UI::Path

namespace red {
namespace {

// 0x00462D00, d2_walk.cpp's walk click. CONFIRMED on the argument places: the port sets ECX to
// 0 (left down), EDX to x and pushes {y, run ? 8 : 0} (d2_walk.cpp:24-27); the declaration's
// fastcall takes clickType in ECX, nX in EDX and pushes nY, mouseEventFlags — the same order.
uint32_t call_ClickMap(uint32_t ecx, uint32_t edx, const uint32_t *args, uint32_t nargs)
{
    return (uint32_t)D2Client::UNIT::Player::ClickMap((int32_t)ecx, (int32_t)edx,
        nargs > 0 ? (int32_t)args[0] : 0, nargs > 1 ? (uint16_t)args[1] : 0);
}

// 0x00466FE0, called before and after the walk click with nothing. CONFIRMED: both sides take
// no arguments (d2_walk.cpp:20-21; Select.cpp:311).
uint32_t call_ClearSelectedUnit(uint32_t, uint32_t, const uint32_t *, uint32_t)
{
    D2Client::GAME::Select::ClearSelectedUnit();
    return 0;
}

// 0x00462920, called around the walk click with nothing. CONFIRMED, as above (Player.cpp:1590).
uint32_t call_ClearRecursionClick(uint32_t, uint32_t, const uint32_t *, uint32_t)
{
    D2Client::UNIT::Player::ClearRecursionClick();
    return 0;
}

// 0x00487A10, the shop-tab choice. CONFIRMED: the port pushes the tab number as the only
// argument (d2_walk.cpp:60); __stdcall puts byPage on the stack, where the port pushes it
// (Inv.cpp:3296).
uint32_t call_SetShopPageFromNpc(uint32_t, uint32_t, const uint32_t *args, uint32_t nargs)
{
    D2Client::UI::Inv::SetShopPageFromNpc(nargs > 0 ? (uint8_t)args[0] : 0);
    return 0;
}

// 0x0049C7F0, called after the waypoint act is chosen, with nothing. CONFIRMED (Waypoint.cpp:282).
uint32_t call_PopulateList(uint32_t, uint32_t, const uint32_t *, uint32_t)
{
    D2Client::UI::Waypoint::PopulateList();
    return 0;
}

// 0x0048C060, the client's name of an item. CONFIRMED: the port sets ECX to the item unit, EDX
// to the wide buffer and pushes the length 0x100 (item_pick.cpp:187-191); the fastcall takes
// pUnit in ECX, wBuffer in EDX and pushes nSize (Inv.cpp:6125). In the red build the unit and
// buffer are pointers of this program, passed as they are.
uint32_t call_GetItemName(uint32_t ecx, uint32_t edx, const uint32_t *args, uint32_t nargs)
{
    D2Client::UI::Inv::GetItemName((D2UnitStrc *)(uintptr_t)ecx, (uint16_t *)(uintptr_t)edx,
        nargs > 0 ? (int)args[0] : 0);
    return 0;
}

// 0x0062B400, the item's data type (the port compares 4, gold). CONFIRMED: pUnit is the only
// parameter and __stdcall puts it on the stack, where the port pushes the item
// (item_pick.cpp:196, gold_pickup.cpp; Items.cpp:2705).
uint32_t call_GetItemDataType(uint32_t, uint32_t, const uint32_t *args, uint32_t nargs)
{
    return (uint32_t)D2Common::ITEMS::Items::GetItemDataType(
        nargs > 0 ? (D2UnitStrc *)(uintptr_t)args[0] : nullptr);
}

// 0x00552F60, the server's unit by type and id. CONFIRMED: the port sets ECX to the game, EDX to
// the type and pushes the id (item_pick.cpp:163-166, gold_pickup.cpp); the fastcall takes pGame
// in ECX, eUnitType in EDX and pushes nUnitGUID (SUnit.cpp:298).
uint32_t call_FindUnitFromTable(uint32_t ecx, uint32_t edx, const uint32_t *args, uint32_t nargs)
{
    return (uint32_t)(uintptr_t)D2Game::UNIT::SUnit::FindUnitFromTable(
        (::SGAMEDATA *)(uintptr_t)ecx, (eD2UnitType)edx, nargs > 0 ? args[0] : 0);
}

// 0x00641530, the distance between two units. CONFIRMED: both parameters ride the stack per
// __stdcall, where the port pushes {player, item} (gold_pickup.cpp; Collision.cpp:80).
uint32_t call_GetDistanceBetweenUnits(uint32_t, uint32_t, const uint32_t *args, uint32_t nargs)
{
    return (uint32_t)D2Common::Collision::GetDistanceBetweenUnits(
        nargs > 0 ? (D2UnitStrc *)(uintptr_t)args[0] : nullptr,
        nargs > 1 ? (D2UnitStrc *)(uintptr_t)args[1] : nullptr);
}

// 0x00622B50, the pickup's line test. CONFIRMED: three stack parameters per __stdcall, where the
// port pushes {player, item, mask 0x804} (gold_pickup.cpp; Units.cpp:2538).
uint32_t call_TestCollisionBetweenInteractingUnits(uint32_t, uint32_t, const uint32_t *args, uint32_t nargs)
{
    return (uint32_t)D2Common::Units::TestCollisionBetweenInteractingUnits(
        nargs > 0 ? (D2UnitStrc *)(uintptr_t)args[0] : nullptr,
        nargs > 1 ? (D2UnitStrc *)(uintptr_t)args[1] : nullptr,
        nargs > 2 ? (int32_t)args[2] : 0);
}

// 0x00563560, the pickup into the inventory. CONFIRMED on the first three places: the port sets
// ECX to the game, EDX to the player and pushes {id, out} (gold_pickup.cpp); the fastcall takes
// pGame in ECX, pUnit in EDX and pushes itemUID, pbResult (ItemMode.cpp:5627). The fourth is the
// one judgment call: the port's second pushed word is the ADDRESS of its out word (0x6CB5A8, a
// scratch dword in Game.exe's .text with no red equivalent), so the wrapper answers pbResult
// with a local instead. Nothing is lost: the port writes 0 to that word before the call and
// never reads it after — it checks only the return (gold_pickup.cpp, both scan paths).
uint32_t call_PickToInventory(uint32_t ecx, uint32_t edx, const uint32_t *args, uint32_t nargs)
{
    uint32_t out = 0;
    return (uint32_t)D2Game::ITEMS::ItemMode::PickToInventory((::SGAMEDATA *)(uintptr_t)ecx,
        (D2UnitStrc *)(uintptr_t)edx, nargs > 0 ? (DWORD)args[0] : 0, &out);
}

// ---- round 3 (task 22): the automap stub's calls ------------------------------------------
// All four are __stdcall with no parameters, so the wrappers are trivial: nothing arrives in
// ECX/EDX or on the stack. They are called by the port's automap stub (automap.cpp's
// install_automap_capture), which in the red build is replaced by hooks in Redivivus' source
// (docs/red-accessors.md's round-3 section); the wrappers are here so the port's call sites
// work unchanged until those hooks land.

// 0x00457520, the map setup before the units pass. CONFIRMED: no arguments (Automap.cpp:360).
uint32_t call_InitPosition(uint32_t, uint32_t, const uint32_t *, uint32_t)
{
    D2Client::UI::Automap::InitPosition();
    return 0;
}

// 0x0045AC90, the units pass. CONFIRMED: no arguments (Automap.cpp:2705).
uint32_t call_DrawPlayersAndParty(uint32_t, uint32_t, const uint32_t *, uint32_t)
{
    D2Client::UI::Automap::DrawPlayersAndParty();
    return 0;
}

// 0x0045AD60, draws the game's own map (Tab). CONFIRMED: no arguments (Automap.cpp:2749).
uint32_t call_AutomapDraw(uint32_t, uint32_t, const uint32_t *, uint32_t)
{
    D2Client::UI::Automap::Draw();
    return 0;
}

// 0x0045AE90, the border type the stub compares to 3. CONFIRMED: no arguments, returns the
// border type (Path.cpp:38).
uint32_t call_DrawGetTypeOfBorder(uint32_t, uint32_t, const uint32_t *, uint32_t)
{
    return D2Client::UI::Path::DrawGetTypeOfBorder();
}

// ---- round 4 (task 24): guest.h's calls -------------------------------------------------
// The five functions src/plugy/guest.h names for calling the game from a native. All confirmed
// through the .cpp.map files' paramStorage: the argument places below are the source's own.

// 0x005531C0, guest.h's kGetClient: the unit's NetClient. CONFIRMED: the port sets ECX to the
// unit, EDX to the file (0) and pushes the line (0) (guest.h's fast_call); the fastcall takes
// pUnit in ECX, szFile in EDX and pushes nLine (SUnit.cpp:475).
uint32_t call_UnitGetClient(uint32_t ecx, uint32_t edx, const uint32_t *args, uint32_t nargs)
{
    return (uint32_t)(uintptr_t)D2Game::UNIT::SUnit::UnitGetClient(
        (D2UnitStrc *)(uintptr_t)ecx, (char *)(uintptr_t)edx, nargs > 0 ? (int32_t)args[0] : 0);
}

// 0x00622E70, guest.h's kGetMaxGold: the inventory's gold limit. CONFIRMED: the port pushes the
// unit as the only argument (guest.h's std_call); __stdcall puts pUnit on the stack
// (Units.cpp:2687).
uint32_t call_GetInventoryGoldLimit(uint32_t, uint32_t, const uint32_t *args, uint32_t nargs)
{
    return (uint32_t)D2Common::Units::GetInventoryGoldLimit(
        nargs > 0 ? (D2UnitStrc *)(uintptr_t)args[0] : nullptr);
}

// 0x006272B0, guest.h's kAddPlayerStat: add to a stat. CONFIRMED: the port pushes
// {unit, stat, amount, index} (guest.h's std_call, points.cpp's add_stat); __stdcall puts
// pUnit, eUnitStat, nValue, nLayer on the stack in that order (StatsEx.cpp:2066). The source's
// nLayer is int16_t; the port pushes a full dword (0) — the low 16 bits are what is read.
uint32_t call_AddUnitStat(uint32_t, uint32_t, const uint32_t *args, uint32_t nargs)
{
    D2Common::Stats::StatsEx::AddUnitStat(
        nargs > 0 ? (D2UnitStrc *)(uintptr_t)args[0] : nullptr,
        nargs > 1 ? (eD2UnitStat)args[1] : 0,
        nargs > 2 ? (int32_t)args[2] : 0,
        nargs > 3 ? (int16_t)args[3] : 0);
    return 0;
}

// 0x00625480, guest.h's kGetPlayerStat: a stat's current value. CONFIRMED: the port pushes
// {unit, stat, index} (guest.h's std_call); __stdcall puts pUnit, eUnitStat, nLayer on the
// stack (StatsEx.cpp:526). nLayer is uint16_t; the port pushes a full dword.
uint32_t call_StatsGetCurrentStat(uint32_t, uint32_t, const uint32_t *args, uint32_t nargs)
{
    return (uint32_t)D2Common::Stats::StatsEx::StatsGetCurrentStat(
        nargs > 0 ? (D2UnitStrc *)(uintptr_t)args[0] : nullptr,
        nargs > 1 ? (eD2UnitStat)args[1] : 0,
        nargs > 2 ? (uint16_t)args[2] : 0);
}

// 0x006253B0, guest.h's kGetPlayerBaseStat: a stat's base value. CONFIRMED: the port pushes
// {unit, stat, index} (guest.h's std_call); __stdcall puts pUnit, eUnitStat, nLayer on the
// stack (StatsEx.cpp:289).
uint32_t call_GetUnitStat(uint32_t, uint32_t, const uint32_t *args, uint32_t nargs)
{
    return (uint32_t)D2Common::Stats::StatsEx::GetUnitStat(
        nargs > 0 ? (D2UnitStrc *)(uintptr_t)args[0] : nullptr,
        nargs > 1 ? (eD2UnitStat)args[1] : 0,
        nargs > 2 ? (uint16_t)args[2] : 0);
}

}   // namespace

// The table guest_call looks up. Two of the controls map's thirteen functions are NOT here,
// because they are static in their file and cannot be called from another — each needs a line
// in tools/redivivus/patches, and neither is worked around here:
//
// - 0x0049C760 sSetWaypointArea (Waypoint.cpp:218, `static void sSetWaypointArea(int32_t nAct)`).
//   The port sets EAX to the act and pushes nothing (d2_walk.cpp:78-80) — Game.exe's original
//   took the act in EAX — so even un-static'd, the wrapper could not receive the act: the Call
//   signature carries only ECX, EDX and the pushed words, and the port puts the act in none of
//   them. The call site must pass it in a carried register as well.
// - 0x0052D310 sFreeUnusedItemsPeriodic (Server.cpp:1246, `static void
//   sFreeUnusedItemsPeriodic(::SGAMEDATA *pGamee)`). The port's call site keeps the game pointer
//   in EDI (gold_pickup.cpp's on_frame), which the Call signature does not carry either — the
//   same change is needed. (gold_pickup.cpp is not among the red build's units yet,
//   tools/redivivus/ctr-project.cmake's list, so both gold-pickup wrappers below are dormant
//   until it is.)
const Call calls[] = {
    {0x00462D00u, &call_ClickMap},
    {0x00466FE0u, &call_ClearSelectedUnit},
    {0x00462920u, &call_ClearRecursionClick},
    {0x00487A10u, &call_SetShopPageFromNpc},
    {0x0049C7F0u, &call_PopulateList},
    {0x0048C060u, &call_GetItemName},
    {0x0062B400u, &call_GetItemDataType},
    {0x00552F60u, &call_FindUnitFromTable},
    {0x00641530u, &call_GetDistanceBetweenUnits},
    {0x00622B50u, &call_TestCollisionBetweenInteractingUnits},
    {0x00563560u, &call_PickToInventory},
    {0x00457520u, &call_InitPosition},
    {0x0045AC90u, &call_DrawPlayersAndParty},
    {0x0045AD60u, &call_AutomapDraw},
    {0x0045AE90u, &call_DrawGetTypeOfBorder},
    // Round 4 (task 24): guest.h's calls.
    {0x005531C0u, &call_UnitGetClient},
    {0x00622E70u, &call_GetInventoryGoldLimit},
    {0x006272B0u, &call_AddUnitStat},
    {0x00625480u, &call_StatsGetCurrentStat},
    {0x006253B0u, &call_GetUnitStat},
};
const size_t calls_count = sizeof calls / sizeof calls[0];
}   // namespace red

#include "red_core.h"
#include "runtime/cpu.h"
#include "runtime/rt_host.h"
#include <cstdio>
#include <cstdlib>

struct D2InventoryStrc;
struct D2ItemsTxt;
struct D2StatListExStrc;
struct D2GfxDataStrc;
struct D2GamePalShiftGreenBloodStrc;
struct DC6;
namespace D2Common::INVENTORY::Inventory {
D2UnitStrc *GetFirstItem(D2InventoryStrc *);
D2UnitStrc *GetNextItem(D2UnitStrc *);
D2UnitStrc *RemoveItem(D2InventoryStrc *, D2UnitStrc *);
BOOL PlaceItemAtCoords(D2InventoryStrc *, D2UnitStrc *, int32_t, int32_t, int32_t, int32_t, uint8_t);
}
namespace D2Common::ITEMS::Items {
uint8_t GetContainingInventoryPage(D2UnitStrc *);
int GetItemQuality(D2UnitStrc *);
int GetItemDataFileIndex(D2UnitStrc *);
int32_t SerializeItem(D2UnitStrc *, uint8_t *, size_t, D2StatListExStrc *, BOOL, BOOL);
}
namespace D2Common::DATATBLS::ItemTbls { D2ItemsTxt *ItemsGetLine(uint32_t); }
namespace D2Game::PLAYER::PlayerSave {
int PlrSaveLoadItemListFromStream(SGAMEDATA *, D2UnitStrc *, uint8_t *, uint32_t, int32_t, int32_t, uint32_t *);
}
namespace D2Win::Src::D2WinFont {
int32_t DrawText0(uint16_t *);
void TextTooltipSetAttributes(uint16_t *, int32_t, int32_t, int32_t, int32_t);
void D2WinFontDrawText(uint16_t *, int32_t, int32_t, int32_t, BOOL);
int32_t SetAndReturnLastFont(int32_t);
}
namespace D2Client::UNIT::Player { D2UnitStrc *GetPlayerUnitUI(); }
namespace D2Client::UI::ui {
DC6 *GetBuySellBtnDC6();
DWORD SetUIFlag(uint32_t, uint32_t, DWORD);
}
namespace D2Client::Sound { int SoundPlaySound(uint32_t, D2UnitStrc *, int32_t, int32_t, int32_t); }
namespace D2Lang::StrTable::strtable { uint16_t *GetLocaleString(uint16_t); }
namespace D2gfx::D2GFX {
BOOL DrawImage(D2GfxDataStrc *, int32_t, int32_t, int32_t, uint32_t, D2GamePalShiftGreenBloodStrc *);
}
namespace Storm { int SMsgBreakHandlerChain(void *); }
namespace Fog::Source::SFile { int FOG_GetSavePath(char *, size_t); }
namespace D2CMP::SRC::CelCmp { void FixupPointersAndPrepare(DC6 *, DC6 **, char *, int32_t, int32_t, char *); }

struct D2SkillStrc;
struct D2CubeMainTxt;
struct D2ItemTypesTxt;
struct D2GemsTxt;
struct D2RunesTxtTableStrc;
struct D2RunesTxt;
namespace D2Common::Skills {
int GetSkillLevel(D2UnitStrc *, D2SkillStrc *, BOOL);
int32_t D2GetSkillCalc(D2UnitStrc *, int32_t, uint32_t, int32_t);
void AddSkill(D2UnitStrc *, uint32_t, int32_t, int32_t, char *, int32_t);
}
namespace D2Game::GAME::SCmd { void SendSetSkillLevel(D2ClientStrc *, D2UnitStrc *, uint16_t, uint8_t, uint8_t); }
namespace D2Game::GAME::Server { void SaveAllPlayers(SGAMEDATA *); }
namespace D2Common::Txt::Cube {
D2CubeMainTxt *GetRecipeByIndex(int32_t);
int32_t GetRecipeCount();
}
namespace D2Common::ITEMS::Items { D2ItemTypesTxt *GetLine(int32_t); }
namespace D2Common::DATATBLS::ItemTbls {
D2GemsTxt *GemsGetLine(int32_t);
D2RunesTxtTableStrc *GetRuneTableSize();
D2RunesTxt *GetRunewordTxtRecord(int32_t);
}
namespace D2Lang::StrTable::strtable { uint16_t *GetStringByKey(uint8_t *); }
namespace D2gfx::D2GFX { void DrawSolidRectEx(int32_t, int32_t, int32_t, int32_t, uint8_t, uint32_t); }

int16_t GetKeyState(int);
volatile uint32_t red_key_entry = 0x6cc45c;

// PlugY's loose pictures live beside the saves. The archive loader searches the MPQs.
static DC6 *button_image(char *name)
{
    std::string path;
    if (!rt::host_path(std::string(name) + ".dc6", false, path)) return nullptr;
    FILE *file = std::fopen(path.c_str(), "rb");
    if (!file) return nullptr;
    std::fseek(file, 0, SEEK_END);
    long size = std::ftell(file);
    std::rewind(file);
    auto *data = size > 0 ? (DC6 *)std::malloc(size) : nullptr;
    bool ok = data && std::fread(data, 1, size, file) == size_t(size);
    std::fclose(file);
    if (!ok) { std::free(data); return nullptr; }
    DC6 *dc6 = nullptr;
    D2CMP::SRC::CelCmp::FixupPointersAndPrepare(data, &dc6, name, 0, -1, name);
    return dc6;
}

namespace red {
// The packet queue and carry check also use EDI and EBX/EAX.
bool stash_call(d2rt::Cpu &cpu, uint32_t va, const uint32_t *a, uint32_t &result)
{
    using namespace D2Common::INVENTORY::Inventory;
    using namespace D2Common::ITEMS::Items;
    using namespace D2Win::Src::D2WinFont;
    const auto x = cpu.reg(d2rt::R_ECX), y = cpu.reg(d2rt::R_EDX);
    result = 0;
    if (va == red_key_entry) { result = GetKeyState(a[0]); return true; }
    switch (va) {
    // The source hook precedes the original call, including its extra filename argument.
    case 0x532240: case 0x555600: case 0x40b480: break;
    case 0x407050: result = Fog::Source::SFile::FOG_GetSavePath((char *)x, y); break;
    case 0x40b380: result = uintptr_t(std::calloc(1, x)); break;
    case 0x40b3c0: std::free((void *)x); break;
    case 0x63b2c0: result = uintptr_t(GetFirstItem((D2InventoryStrc *)a[0])); break;
    case 0x63dfa0: result = uintptr_t(GetNextItem((D2UnitStrc *)a[0])); break;
    case 0x628250: result = GetContainingInventoryPage((D2UnitStrc *)a[0]); break;
    case 0x63ad90: result = uintptr_t(RemoveItem((D2InventoryStrc *)a[0], (D2UnitStrc *)a[1])); break;
    case 0x63bcc0: result = PlaceItemAtCoords((D2InventoryStrc *)a[0], (D2UnitStrc *)a[1], a[2], a[3], a[4], a[5], a[6]); break;
    case 0x5335e0: result = D2Game::PLAYER::PlayerSave::PlrSaveLoadItemListFromStream(
        (SGAMEDATA *)x, (D2UnitStrc *)y, (uint8_t *)a[0], a[1], a[2], a[3], (uint32_t *)a[4]); break;
    case 0x6313e0: result = SerializeItem((D2UnitStrc *)a[0], (uint8_t *)a[1], a[2], (D2StatListExStrc *)a[3], a[4], a[5]); break;
    case 0x53b280: RedQueuePacket((void *)cpu.reg(d2rt::R_EDI), (uint8_t *)a[0], a[1]); break;
    case 0x627e70: result = GetItemQuality((D2UnitStrc *)a[0]); break;
    case 0x629da0: result = GetItemDataFileIndex((D2UnitStrc *)a[0]); break;
    case 0x6335f0: result = uintptr_t(D2Common::DATATBLS::ItemTbls::ItemsGetLine(a[0])); break;
    case 0x55ca40: result = RedDuplicate((void *)a[0], (void *)cpu.reg(d2rt::R_EBX), (void *)cpu.reg(d2rt::R_EAX)); break;
    // Panel points, extra pages and chat. The stat formatter takes its output in ESI.
    case 0x4833e0: result = uintptr_t(RedCharStats(x)); break;
    case 0x647280: D2Common::Skills::AddSkill((D2UnitStrc *)a[0], a[1], a[2], a[3], (char *)a[4], a[5]); break;
    case 0x6442a0: result = D2Common::Skills::GetSkillLevel((D2UnitStrc *)a[0], (D2SkillStrc *)a[1], a[2]); break;
    case 0x646ca0: result = D2Common::Skills::D2GetSkillCalc((D2UnitStrc *)a[0], a[1], a[2], a[3]); break;
    case 0x53c4a0: D2Game::GAME::SCmd::SendSetSkillLevel((D2ClientStrc *)x, (D2UnitStrc *)y, a[0], a[1], a[2]); break;
    case 0x52ca10: D2Game::GAME::Server::SaveAllPlayers((SGAMEDATA *)x); break;
    case 0x4e4d80: result = RedPrintStat((void *)a[0], (void *)a[1], a[2], a[3], a[4], (uint16_t *)cpu.reg(d2rt::R_ESI)); break;
    case 0x524e20: result = uintptr_t(D2Lang::StrTable::strtable::GetStringByKey((uint8_t *)x)); break;
    case 0x639cb0: result = uintptr_t(D2Common::DATATBLS::ItemTbls::GetRuneTableSize()); break;
    case 0x639d60: result = uintptr_t(D2Common::DATATBLS::ItemTbls::GetRunewordTxtRecord(a[0])); break;
    case 0x555c90: result = uintptr_t(GetLine(x)); break;
    case 0x6372c0: result = uintptr_t(D2Common::DATATBLS::ItemTbls::GemsGetLine(a[0])); break;
    case 0x4f6300: D2gfx::D2GFX::DrawSolidRectEx(a[0], a[1], a[2], a[3], a[4], a[5]); break;
    case 0x66a1b0: result = uintptr_t(D2Common::Txt::Cube::GetRecipeByIndex(a[0])); break;
    case 0x66a200: result = D2Common::Txt::Cube::GetRecipeCount(); break;
    case 0x463dd0: result = uintptr_t(D2Client::UNIT::Player::GetPlayerUnitUI()); break;
    case 0x454600: result = uintptr_t(D2Client::UI::ui::GetBuySellBtnDC6()); break;
    case 0x455f20: result = D2Client::UI::ui::SetUIFlag(x, y, a[0]); break;
    case 0x524a30: result = uintptr_t(D2Lang::StrTable::strtable::GetLocaleString(x)); break;
    case 0x4788b0: result = uintptr_t(button_image((char *)x)); break;
    case 0x4f6480: result = D2gfx::D2GFX::DrawImage((D2GfxDataStrc *)a[0], a[1], a[2], a[3], a[4], (D2GamePalShiftGreenBloodStrc *)a[5]); break;
    case 0x502320: D2WinFontDrawText((uint16_t *)x, y, a[0], a[1], a[2]); break;
    case 0x502280: TextTooltipSetAttributes((uint16_t *)x, y, a[0], a[1], a[2]); break;
    case 0x501820: result = DrawText0((uint16_t *)x); break;
    case 0x502ef0: result = SetAndReturnLastFont(x); break;
    case 0x4b9a00: result = D2Client::Sound::SoundPlaySound(x, (D2UnitStrc *)y, a[0], a[1], a[2]); break;
    case 0x420290: result = Storm::SMsgBreakHandlerChain((void *)a[0]); break;
    default: return false;
    }
    return true;
}
}
