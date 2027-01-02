#include "red/red_bot.h"
#include "game/bot_backend.h"
#include "game/bot_port.h"
#include "red/red_globals.h"
#include "runtime/rt_host.h"
#include "runtime/cpu.h"

#include <algorithm>
#include <atomic>
#include <cstring>

struct D2DrlgActStrc;
struct D2RoomStrc;
namespace D2Common::DUNGEON::Dungeon {
void AddRoomData(D2DrlgActStrc *, uint32_t, int32_t, int32_t, D2RoomStrc *);
void RemoveRoomData(D2DrlgActStrc *, uint32_t, int32_t, int32_t, D2RoomStrc *);
}
extern "C" void red_memory(unsigned *, unsigned *, unsigned *, unsigned *, unsigned *, unsigned *);

namespace D2gfx::D2GFX { uint32_t GetResolutionMode(); }
namespace Fog::BitBuffer { extern uint32_t gadwBitMasks[32]; }
namespace D2Client::UI::Inv { extern uint32_t gbInvExpansionTabVisible; }
struct D2IniConfigStrc;
namespace D2Launch::MainMenus { extern D2IniConfigStrc *D2IniData_launcher; }
struct D2UnitStrc;
struct D2StatListExStrc;
namespace D2Common::Stats::StatsEx { D2StatListExStrc *GetStatList(D2UnitStrc *, uint32_t, uint32_t); }
struct D2BitBufferStrc;
struct D2WaypointStrc;
struct D2SkillStrc;
namespace D2Client::GAME::Game { uint32_t GetD2GSGameType(); }
namespace D2Client::GAME::Msg { void D2GSSendIntInt(uint8_t, int32_t, int32_t); }
struct D2SkillsTxt;
namespace D2Common::Skills {
D2SkillsTxt *GetSkillsTxt(D2SkillStrc *);
D2SkillStrc *GetSkillByIdAndOwner(D2UnitStrc *, uint32_t, int32_t);
int32_t GetOwnerGUID(D2SkillStrc *);
int32_t GetFlags(D2SkillStrc *);
int GetSkillLevel(D2UnitStrc *, D2SkillStrc *, int32_t);
uint32_t GetSkillId(D2SkillStrc *, char *, int32_t);
}
struct D2LevelsTxt;
struct tagPOINT;
namespace D2Client::GAME::Game { uint8_t GetDificulity(); int32_t CheckExpansion(); }
namespace D2Client::UNIT::CUnit { uint16_t *GetName(D2UnitStrc *); }
namespace D2Client::GAME::RosterPets { uint32_t GetRosterOwnerGUID(uint32_t); }
namespace D2Client::GAME::Select { D2UnitStrc *GetSelectedUnit(); }
namespace D2Client::Cursor { D2UnitStrc *GetCursorItem(); }
namespace D2Client::Waypoint { extern D2WaypointStrc *pWaypoint; }
namespace D2Client::UI::ui { int32_t GetUIFlag(uint32_t); }
namespace D2Client::UI::npcmenu {
D2BitBufferStrc *GetQuestInfo();
D2UnitStrc *GetInteractedUnit();
int32_t GetInteractedUnitGuid(int *);
void CloseNPCInteract();
}
namespace D2Client::UI::Text { void CloseNpcInteraction(); int HandleEscapeKey(); }
namespace D2Client::UI::ui {
uint32_t SetUIFlag(uint32_t, uint32_t, uint32_t);
int32_t CloseActivePanels(int32_t, int32_t);
}
namespace D2Common::Units { void GetCoords(D2UnitStrc *, tagPOINT *); }
namespace D2Common::QuestRecord { int32_t GetQuestState(D2BitBufferStrc *, uint32_t, uint32_t); }
namespace D2Common::Waypoints { uint32_t CheckWaypoint(D2WaypointStrc *, uint16_t); }
namespace D2Common::DATATBLS::ItemStats { int32_t StatsGetState(D2UnitStrc *, uint32_t); }
namespace D2Common::DATATBLS::LvlTbls { D2LevelsTxt *LevelsGetLine(uint32_t); }
namespace D2Common::DUNGEON::Dungeon { int32_t IsTownLevelId(int32_t); }
namespace D2Client::UI::CmdTbl { void ToggleAlwaysRun(); }
struct SGAMEDATA;
namespace D2Common::ITEMS::Items {
int32_t CalcRepairAllCost(SGAMEDATA *, D2UnitStrc *, int32_t, int32_t, D2BitBufferStrc *,
                          void (*)(SGAMEDATA *, D2UnitStrc *, D2UnitStrc *));
int32_t CalcTransactionCostThunk(D2UnitStrc *, D2UnitStrc *, int32_t, D2BitBufferStrc *, int32_t, int32_t);
}

namespace D2Lang::StrTable::strtable { uint16_t *GetLocaleString(uint16_t); }

extern "C" int red_arena_read(uint32_t address, void *out, uint32_t size);

namespace rt { bool readable_for_red(uint32_t, uint32_t); }

// Win32PosixClock.h. Leave wall time and the port's own timeout clock alone.
extern "C" uint64_t (*gpfnWin32PosixClockHook)(uint32_t, uint64_t, const void *);
namespace game::bot {
static std::atomic<uint64_t> paused{0};
uint64_t paused_us() { return paused.load(); }
static uint64_t adjusted(uint32_t clock, uint64_t value, const void *)
{
    if (clock == 1 || clock == 2) return value - paused_us() / 1000;
    if (clock == 3) return value - paused_us() * 10;
    return value;
}
void install_clock() { gpfnWin32PosixClockHook = adjusted; }


static std::vector<uint8_t> buffer;
uint32_t scratch(uint32_t size)
{
    if (buffer.empty()) buffer.resize(size);
    return reinterpret_cast<uint32_t>(buffer.data());
}
static bool in_buffer(uint32_t at, uint32_t n)
{
    const auto offset = at - reinterpret_cast<uint32_t>(buffer.data());
    return offset < buffer.size() && n <= buffer.size() - offset;
}
bool allowed(uint8_t op)
{
    switch (op) {
    case 1: case 2: case 3: case 4: case 5: case 6: case 7: case 8:
    case 10: case 11: case 12: case 13: case 18: case 19:
        return true;
    default:
        rt::logf("bot port: refused op %u", unsigned(op));
        return false;
    }
}
bool allow_free() { return true; }
uint32_t base() { return red::kExeImageBegin; }
// Wire addresses select fields, never native pointers. Only named globals
// and committed allocations reached through them supply bytes.
static const uint8_t *global(uint32_t key, uint32_t size)
{
    for (size_t i = 0; i < red::globals_count; ++i) {
        const auto &g = red::globals[i];
        if (g.exe <= key && key - g.exe < g.have && size <= g.have - (key - g.exe) && g.at)
            return reinterpret_cast<const uint8_t *>(g.at) + (key - g.exe);
    }
    return nullptr;
}

static uint32_t load(const uint8_t *p)
{
    uint32_t value = 0;
    if (p) std::memcpy(&value, p, 4);
    return value;
}

static uint32_t word(uint32_t address)
{
    uint32_t value = 0;
    red_arena_read(address, &value, 4);
    return value;
}

static constexpr uint32_t alwaysRun = 0x7a0660;
static int savedRun = -1;

static uint32_t skillPlayer;
static int savedHand[2] = {-1, -1};

static bool select_skill(uint32_t player, uint32_t id, bool left, bool restore)
{
    using namespace D2Common::Skills;
    if (!player || D2Client::GAME::Game::GetD2GSGameType() > 1 ||
        (skillPlayer && player != skillPlayer)) return false;
    auto unit = reinterpret_cast<D2UnitStrc *>(player);
    auto skill = GetSkillByIdAndOwner(unit, id, -1);
    if (!skill || GetOwnerGUID(skill) != -1 || (GetFlags(skill) & 8) ||
        GetSkillLevel(unit, skill, 1) <= 0) return false;
    // SpellSel.cpp grid filters, D2SkillsTxt passive and leftskill bits.
    // CompileTxt records can live outside the VirtualAlloc arena.
    const auto record = reinterpret_cast<const uint8_t *>(GetSkillsTxt(skill));
    if (!record) return false;
    const auto flags = load(record + 4);
    if ((flags & 0x10) || (left && !(flags & 0x40000000))) return false;
    if (!restore && savedHand[left] < 0) {
        auto list = word(player + 0xa8);
        auto old = reinterpret_cast<D2SkillStrc *>(word(list + (left ? 8 : 12)));
        if (!old || GetOwnerGUID(old) != -1) return false;
        savedHand[left] = GetSkillId(old, nullptr, 0);
        skillPlayer = player;
    }
    D2Client::GAME::Msg::D2GSSendIntInt(0x3c, id | (left ? 0x80000000u : 0), -1);
    return true;
}

// A wait resumes gameplay with the controller still attached.
void after_pump()
{
    if ((savedRun < 0 && !skillPlayer) || bot_port_take_stats().connected) return;
    for (int left = 0; left < 2; ++left) {
        if (savedHand[left] < 0) continue;
        select_skill(load(global(0x7a6a70, 4)), savedHand[left], left, true);
        savedHand[left] = -1;
    }
    skillPlayer = 0;
    if (savedRun < 0) return;
    if (load(global(alwaysRun, 4)) != uint32_t(savedRun))
        D2Client::UI::CmdTbl::ToggleAlwaysRun();
    savedRun = -1;
}

static constexpr uint32_t automapOn = 0x7a27e8; // GFX_bShowUIFlag.Automap
static constexpr uint32_t clickFields[] = {0x7a6a78, 0x7a6a8c, 0x7a6a94, 0x7a6aac, 0x7a6ab0};
bool write(d2rt::Cpu &, uint32_t at, const void *data, uint32_t n)
{
    if (in_buffer(at, n)) {
        std::memcpy(reinterpret_cast<void *>(at), data, n);
        return true;
    }
    if (n == 4) {
        const auto value = load(static_cast<const uint8_t *>(data));
        if (at == alwaysRun && value <= 1 && load(global(0x7a6a70, 4))) {
            const auto current = load(global(alwaysRun, 4));
            if (current != value) {
                if (savedRun < 0) savedRun = current;
                D2Client::UI::CmdTbl::ToggleAlwaysRun();
            }
            return true;
        }
        bool allowed = at == automapOn && value <= 1;
        for (auto key : clickFields) allowed |= at == key;
        if (allowed) {
            if (auto p = global(at, 4)) {
                std::memcpy(const_cast<uint8_t *>(p), data, 4);
                return true;
            }
        }
    }
    rt::logf("bot port: refused write %08lx (%lu bytes)", (unsigned long)at, (unsigned long)n);
    return false;
}

// Look up arguments afresh in the same graph as a held read.
static constexpr uint32_t client = 0x7a5270, server = 0x7a5e70;
template<class Visit>
static uint32_t find_unit(Visit visit)
{
    const auto player = load(global(0x7a6a70, 4));
    if (!player) return 0;
    if (visit(player, 0)) return player;
    unsigned remaining = 4096;
    for (unsigned type = 0; type < 6 && remaining; ++type) {
        const auto buckets = global((type == 3 ? client : server) + type * 512, 512);
        if (!buckets) continue;
        for (unsigned i = 0; i < 128 && remaining; ++i) {
            auto u = load(buckets + 4 * i);
            while (u && remaining && word(u) == type) {
                --remaining;
                if (u != player && visit(u, type)) return u;
                u = word(u + 0xe4);
            }
        }
    }
    return 0;
}

// Removed mercenaries can still have an owner in the client roster.
template<class Visit>
static bool find_pet(uint32_t pet, Visit visit)
{
    for (unsigned i = 0; pet && i < 4096; ++i) {
        uint8_t record[0x34];
        if (!red_arena_read(pet, record, sizeof record)) break;
        if (visit(pet, record)) return true;
        pet = load(record + 0x30);
    }
    return false;
}

static D2UnitStrc *known(uint32_t at, bool item = false)
{
    if (!at) return nullptr;
    return reinterpret_cast<D2UnitStrc *>(find_unit([&](auto u, auto type) {
        return u == at && (!item || (type == 4 && word(u + 0x14)));
    }));
}

static bool skill_of(uint32_t unit, uint32_t skill)
{
    auto list = word(unit + 0xa8);
    auto p = list ? word(list + 4) : 0;
    for (unsigned i = 0; p && i < 512; ++i, p = word(p + 4))
        if (p == skill) return true;
    return false;
}

static uint16_t monsterName[128];
static constexpr uint32_t monsterNameKey = 0xe0004000;
static uint16_t locale[512];
static constexpr uint32_t localeKey = 0xe0002000;

// Wire tokens select only the two named slots. Recheck the live NPC
// separately at execution, even if the controller cached a menu row.
using Option = int (*)();
static Option option(uint32_t token, bool active)
{
    if (!token || token > 48 * 5) return nullptr;
    auto row = global(0x726c48 + (token - 1) / 5 * 44, 44);
    const auto slot = (token - 1) % 5;
    const auto id = load(row);
    if (!row || !row[40] || slot >= load(row + 4)) return nullptr;
    const auto label = load(row + 8 + 2 * slot) & 0xffff;
    if (!(id == 155 && slot == 0 && label == 0xd35) &&
        !(id == 148 && slot == 1 && label == 0xd44)) return nullptr;
    if (active) {
        int guid;
        if (!D2Client::UI::ui::GetUIFlag(8) || D2Client::UI::ui::GetUIFlag(12) ||
            !D2Client::UI::npcmenu::GetInteractedUnitGuid(&guid) ||
            !find_unit([&](auto u, auto type) {
                return type == 1 && word(u + 4) == id && word(u + 12) == uint32_t(guid);
            })) return nullptr;
    }
    return reinterpret_cast<Option>(load(row + 20 + slot * 4));
}
// Legacy calls and stubs in docs/red-rest.md section 1.7. These names
// are diagnostic only. A port wrapper elsewhere does not authorize a call.
static const char *refused_name(uint32_t va)
{
    switch (va) {
    case 0x0044DD60: return "ExitGame";
    case 0x00454080: return "PerformGoldDialogAction";
    case 0x00457B00: return "AddAutomapCell";
    case 0x00457C30: return "NewAutomapCell";
    case 0x00458D40: return "InitAutomapLayer_I";
    case 0x00458F40: return "RevealAutomapRoom";
    case 0x00479080: return "GetUnitHPPercent";
    case 0x00479FC0: return "LeaveParty";
    case 0x0048A0D0: return "Transmute";
    case 0x0048DD90: return "LoadItemDesc";
    case 0x0048FFE0: return "LeftClickItem_I";
    case 0x004B2370: return "SubmitItem";
    case 0x004B32D0: return "GetQuestInfo";
    case 0x004B3870: return "ShopAction";
    case 0x004B8A30: return "TradeOK";
    case 0x004B9070: return "AcceptTrade";
    case 0x004B90B0: return "CancelTrade";
    case 0x004DC440: return "TestPvpFlag";
    case 0x004F59A0: return "GetHwnd";
    case 0x0052AEB0: return "ReceivePacket";
    case 0x0052B920: return "GetPacketSize";
    case 0x0061A070: return "AddRoomData";
    case 0x0061A0C0: return "RemoveRoomData";
    case 0x0061E470: return "GetLayer";
    case 0x00622AA0: return "CheckUnitCollision";
    case 0x006257D0: return "GetStatList";
    case 0x0062BA60: return "GetItemLevelRequirement";
    case 0x0062FE60: return "GetRepairCost";
    case 0x00633EE0: return "GetItemMagicalMods";
    case 0x00640E90: return "GetObjectText";
    case 0x006424A0: return "InitLevel";
    case 0x00643510: return "AbsScreenToMap";
    case 0x00661110: return "GenerateOverheadMsg";
    case 0x006675D0: return "FreePresetUnit";
    case 0x00464A60: return "GetUnitName_I";
    case 0x00478350: return "SendGamePacket_I";
    case 0x004785B0: return "MercItemAction_I";
    case 0x00478EE0: return "GetMinionCount_I";
    case 0x00479EB0: return "ClickParty_I";
    case 0x0047CBDA: return "Say_I";
    case 0x00487740: return "ClickItemRight_I";
    case 0x00498870: return "ClickBelt_I";
    case 0x00498A90: return "ClickBeltRight_I";
    case 0x0049B990: return "ClickParty_II";
    case 0x00721E58: return "BodyClickTable";
    default: return va && va <= 240 ? "NPC menu callback" : "unknown";
    }
}
// A room reference belongs to one hold. Never carry a native pointer
// across a wait, when the client can unload its act.
struct RoomLoad {
    uint32_t act, level, x, y, ex;
    void remove() const {
        D2Common::DUNGEON::Dungeon::RemoveRoomData(
            reinterpret_cast<D2DrlgActStrc *>(act), level, x, y, nullptr);
    }
};
static std::vector<RoomLoad> loads;
static unsigned added, before;

static unsigned free_kib()
{
    unsigned reserved, committed, peak, arena, used, heap;
    red_memory(&reserved, &committed, &peak, &arena, &used, &heap);
    return arena - reserved;
}

void held(uint64_t us)
{
    // The pump ends the hold on release and on socket failure alike.
    if (added) {
        const unsigned pending = loads.size();
        while (!loads.empty()) {
            loads.back().remove();
            loads.pop_back();
        }
        rt::logf("bot port: room release: %u added, %u outstanding, arena free %u -> %u KiB",
                 added, pending, before, free_kib());
        added = 0;
    }
    paused.fetch_add(us);
}

static uint32_t find_room(const RoomLoad &r)
{
    if (!r.act || r.act != load(global(0x7a0634, 4))) return 0;
    const auto misc = word(r.act + 0x48);
    if (!misc || word(misc + 0x46c) != r.act) return 0;
    auto level = word(misc + 0x47c);
    for (unsigned i = 0; level && i < 256; ++i, level = word(level + 0x1ac)) {
        if (word(level + 0x1b4) != misc) return 0;
        if (word(level + 0x1d0) != r.level) continue;
        auto ex = word(level + 0x10);
        for (unsigned j = 0; ex && j < 4096; ++j, ex = word(ex + 0x24)) {
            if (word(ex + 0x58) != level) return 0;
            if (word(ex + 0x34) == r.x && word(ex + 0x38) == r.y) return ex;
        }
        break;
    }
    return 0;
}

static bool room_data(bool add, const std::vector<uint32_t> &a)
{
    if (a.size() != 5) return false;
    RoomLoad r{a[0], a[1], a[2], a[3], 0};
    r.ex = find_room(r);
    if (!r.ex) return false;
    if (a[4]) {
        auto room = word(r.act + 0x10);
        for (unsigned i = 0; room && room != a[4] && i < 256; ++i)
            room = word(room + 0x7c);
        if (room != a[4]) return false;
    }
    // Ignore the optional search hint after checking it. A neighbouring
    // level's cache must never redirect either half of the pair.
    if (add) {
        // Activate.cpp AddRoomDataPrepare skips an existing awRoomsInList[1].
        if (word(r.ex + 0xc) >> 16) return false;
        if (!added) before = free_kib();
        D2Common::DUNGEON::Dungeon::AddRoomData(
            reinterpret_cast<D2DrlgActStrc *>(r.act), r.level, r.x, r.y, nullptr);
        if (!(word(r.ex + 0xc) >> 16)) return false;
        loads.push_back(r);
        ++added;
    } else {
        const auto it = std::find_if(loads.begin(), loads.end(),
            [&](const RoomLoad &item) { return item.ex == r.ex && item.act == r.act; });
        if (it == loads.end()) return false;
        it->remove();
        loads.erase(it);
    }
    return true;
}

bool mapped(d2rt::Cpu &, uint32_t va)
{
    if (va == 0x462d00 || va == 0x466de0 || va == 0x52ae50 || option(va, false)) return true;
    switch (va) {
    case 0x478350:
    case 0x61a070: case 0x61a0c0:
    case 0x4b1620:
    case 0x4b3f10:
    case 0x4a17d0:
    case 0x44c6b0:
    case 0x4b4620:
    case 0x455f20:
    case 0x63b2c0: case 0x63dfa0:
    case 0x44dcd0:
    case 0x463dd0:
    case 0x467a10:
    case 0x4680a0:
    case 0x4538d0:
    case 0x45adf0:
    case 0x45ae20:
    case 0x4f5160:
    case 0x479150:
    case 0x6257d0:
    case 0x625480:
    case 0x620bb0:
    case 0x639df0:
    case 0x6442a0:
    case 0x65c310:
    case 0x660e50:
    case 0x6335f0:
    case 0x61db70:
    case 0x61aaf0:
    case 0x48c060:
    case 0x62fe60:
    case 0x62fdc0:
    case 0x464a60:
    case 0x524a30:
        return true;
    }
    rt::logf("bot port: refused call %s (%08lx)", refused_name(va), (unsigned long)va);
    return false;
}
uint32_t call_game(d2rt::Cpu &cpu, uint32_t va, uint32_t mask, const uint32_t *regs,
                   const std::vector<uint32_t> &args, uint32_t &)
{
    const auto player = load(global(0x7a6a70, 4));
    const auto x = regs[1], y = regs[2];
    const auto n = args.size();
    uint32_t result = 0;
    auto stash = [&]() {
        red::stash_call(cpu, va, args.data(), result);
        return result;
    };
    const auto data = load(global(0x744304, 4));
    auto count = [&](unsigned offset) {
        return data ? load(reinterpret_cast<const uint8_t *>(data) + offset) : 0u;
    };
    using namespace D2Client;
    auto interacting_npc = []() -> uint32_t {
        int guid;
        if (!UI::npcmenu::GetInteractedUnitGuid(&guid)) return 0;
        const auto npc = uintptr_t(UI::npcmenu::GetInteractedUnit());
        if (!npc) return 0;
        return find_unit([&](auto u, auto type) {
            return type == 1 && u == npc && word(u + 12) == uint32_t(guid);
        });
    };
    switch (va) {
    case 0x478350:
        if (mask == 32 && regs[5] == 9 && n == 1 && in_buffer(args[0], 9)) {
            const auto p = reinterpret_cast<const uint8_t *>(args[0]);
            if (p[0] == 0x3c && !p[3] && (p[4] == 0 || p[4] == 0x80) &&
                load(p + 5) == UINT32_MAX && select_skill(player, p[1] | (p[2] << 8), p[4], false))
                return 1;
        }
        rt::logf("bot port: refused SendGamePacket_I arguments");
        return 0;
    case 0x61a070: case 0x61a0c0:
        if (mask || !room_data(va == 0x61a070, args))
            rt::logf("bot port: refused %s arguments", refused_name(va));
        return 0;
    case 0x4b3f10:
        if (!n && player && (UI::ui::GetUIFlag(8) || UI::ui::GetUIFlag(12)))
            UI::npcmenu::CloseNPCInteract();
        return 0;
    case 0x4a17d0:
        return player && n == 1 && !args[0] ? UI::Text::HandleEscapeKey() : 0;
    case 0x44c6b0:
        if (player && !n) UI::Text::CloseNpcInteraction();
        return 0;
    case 0x4b4620:
        return player && !n ? UI::ui::CloseActivePanels(0, 0) : 0;
    case 0x455f20:
        // The controller sends 1 to open, Redivivus UI_SET is zero.
        return player && n == 1 && (mask & 6) == 6 && x == 1 && y <= 1 && args[0] <= 1 ?
            UI::ui::SetUIFlag(x, 1 - y, args[0]) : 0;
    case 0x63b2c0:
        return n == 1 && args[0] && find_unit([&](auto u, auto) {
            return word(u + 0x60) == args[0];
        }) ? stash() : 0;
    case 0x63dfa0:
        return n == 1 && known(args[0], true) ? stash() : 0;
    case 0x44dcd0: return !n && player ? GAME::Game::GetDificulity() : 0;
    case 0x463dd0: return !n && player ? stash() : 0;
    case 0x4b1620: return !mask && !n && player ? interacting_npc() : 0;
    case 0x467a10: return !n && player ? uintptr_t(GAME::Select::GetSelectedUnit()) : 0;
    case 0x4680a0: return !n && player ? uintptr_t(Cursor::GetCursorItem()) : 0;
    case 0x4538d0:
        return !n && (mask & 3) && ((mask & 2) ? x : regs[0]) < 38 ?
            UI::ui::GetUIFlag((mask & 2) ? x : regs[0]) : 0;
    case 0x45adf0: case 0x45ae20: {
        if (n || !(mask & 2)) return 0;
        auto unit = known(x);
        if (!unit || !word(x + 0x2c)) return 0;
        int32_t point[2] = {};
        D2Common::Units::GetCoords(unit, reinterpret_cast<tagPOINT *>(point));
        return point[va == 0x45ae20];
    }
    case 0x4f5160: return !mask && !n ? D2gfx::D2GFX::GetResolutionMode() : 0;
    case 0x479150:
        if (mask != 2 || n || !player) return 0;
        if (!find_pet(load(global(0x7bb5bc, 4)), [&](auto, auto record) {
            return load(record + 8) == x;
        }) && !find_unit([&](auto u, auto type) {
            return type == 1 && word(u + 8) == x;
        })) return 0;
        return GAME::RosterPets::GetRosterOwnerGUID(x);
    case 0x6257d0: {
        if (mask || n != 3 || args[1] || args[2] != 0x40) return 0;
        auto unit = known(args[0]);
        return unit ? uintptr_t(D2Common::Stats::StatsEx::GetStatList(unit, 0, 0x40)) : 0;
    }
    case 0x625480:
        if (n != 3 || args[1] >= count(0xbd4) || args[2] > 65535 || !known(args[0])) return 0;
        break;
    case 0x620bb0:
        if (n != 1 || !known(args[0]) || !word(args[0] + 0x2c)) return 0;
        break;
    case 0x639df0: {
        auto unit = n == 2 ? known(args[0]) : nullptr;
        return unit && args[1] < count(0xc4) ?
            D2Common::DATATBLS::ItemStats::StatsGetState(unit, args[1]) : 0;
    }
    case 0x6442a0:
        return n == 3 && args[2] <= 1 && known(args[0]) && skill_of(args[0], args[1]) ? stash() : 0;
    case 0x65c310: {
        auto q = UI::npcmenu::GetQuestInfo();
        return player && q && n == 3 && args[0] == uintptr_t(q) && args[1] < 48 && args[2] < 16 ?
            D2Common::QuestRecord::GetQuestState(q, args[1], args[2]) : 0;
    }
    case 0x660e50:
        return player && Waypoint::pWaypoint && n == 2 && args[0] == uintptr_t(Waypoint::pWaypoint)
            && args[1] < 112 ? D2Common::Waypoints::CheckWaypoint(Waypoint::pWaypoint, args[1]) : 0;
    case 0x6335f0:
        return player && n == 1 && args[0] < load(global(0x96ca58, 4)) ? stash() : 0;
    case 0x61db70: case 0x61aaf0:
        if (!player || n != 1 || !args[0] || args[0] >= count(0xc5c)) return 0;
        return va == 0x61db70 ? uintptr_t(D2Common::DATATBLS::LvlTbls::LevelsGetLine(args[0]))
                              : D2Common::DUNGEON::Dungeon::IsTownLevelId(args[0]);
    case 0x48c060:
        if (n != 1 || (mask & 6) != 6 || (y & 1) || args[0] < 256 || args[0] > 512 ||
            !in_buffer(y, args[0] * 2) || !known(x, true)) return 0;
        break;
    case 0x62fe60: {
        if (mask || !player || n != 6 || args[0] || args[1] != player || args[5] ||
            args[3] != GAME::Game::GetDificulity()) return 0;
        auto q = UI::npcmenu::GetQuestInfo();
        if (!q || args[4] != uintptr_t(q)) return 0;
        const auto npc = interacting_npc();
        if (args[2] != (npc ? word(npc + 4) : 0x9a)) return 0;
        return D2Common::ITEMS::Items::CalcRepairAllCost(nullptr,
            reinterpret_cast<D2UnitStrc *>(player), args[2], args[3], q, nullptr);
    }
    case 0x62fdc0: {
        auto q = UI::npcmenu::GetQuestInfo();
        if (!player || !q || n != 6 || args[0] != player || args[2] != GAME::Game::GetDificulity()
            || args[3] != uintptr_t(q) || args[4] != 148 || args[5] > 1) return 0;
        auto item = known(args[1], true);
        return item ? D2Common::ITEMS::Items::CalcTransactionCostThunk(
            reinterpret_cast<D2UnitStrc *>(player), item, args[2], q, 148, args[5]) : 0;
    }
    case 0x464a60: {
        // The lab asks for monsters only, in ECX, with no stack arguments.
        if (!player || n || mask != 2) return 0;
        auto unit = known(x);
        if (!unit || word(x) != 1 || !word(x + 0x14)) return 0;
        auto name = UNIT::CUnit::GetName(unit);
        if (!name) return 0;
        std::fill_n(monsterName, 128, 0);
        for (unsigned i = 0; i < 127 && name[i]; ++i) monsterName[i] = name[i];
        return monsterNameKey;
    }
    case 0x524a30: {
        if (!player || n || !(mask & 2) || x > 65535) return 0;
        auto p = D2Lang::StrTable::strtable::GetLocaleString(x);
        if (!p) return 0;
        std::fill_n(locale, 512, 0);
        for (unsigned i = 0; i < 511 && p[i]; ++i) locale[i] = p[i];
        return localeKey;
    }
    default:
        if (va && va <= 240 && !n && player) {
            auto callback = option(va, true);
            return callback ? callback() : 0;
        }
        if (va == 0x52ae50) {
            // SendPacketAfterChecks halts on oversized local packets.
            if (args.size() != 3 || !args[0] || args[0] > 0x204 || !in_buffer(args[2], args[0]))
                return 0;
        } else if (va == 0x466de0) {
            // The controller only uses SetSelectedUnit(NULL).
            if (regs[0] || regs[1] || !args.empty()) return 0;
            va = 0x466fe0;
        } else if (va != 0x462d00 || (mask & 6) != 6 || args.size() != 2 || regs[1] > 5) {
            return 0;
        }
    }
    for (size_t i = 0; i < red::calls_count; ++i)
        if (red::calls[i].exe == va)
            return red::calls[i].call(regs[1], regs[2], args.data(), args.size());
    return 0;
}

const uint8_t *Ranges::get(d2rt::Cpu &, uint32_t va, uint32_t n, uint8_t *dest)
{
    if (!n || n > 4096 || va + n < va || bytes + n > (1u << 20))
        return nullptr;
    uint8_t *out = nullptr;
    auto overlaps = [&](uint32_t at, uint32_t size) {
        return at && size && at + size >= at && at < va + n && at + size > va;
    };
    auto field = [&](uint32_t at, uint32_t size, const void *source = nullptr) {
        if (!overlaps(at, size)) return;
        const uint32_t lo = std::max(at, va), len = std::min(at + size, va + n) - lo;
        if (!out) {
            if (dest) {
                out = dest;
                std::memset(out, 0, n);
            } else {
                pages.emplace_back(n);
                out = pages.back().data();
                bytes += n;
            }
        }
        if (source)
            std::memcpy(out + (lo - va), static_cast<const uint8_t *>(source) + (lo - at), len);
        else if (!red_arena_read(lo, out + (lo - va), len))
            out = nullptr;
    };
    // The controller rounds reads down to a page. Project just the overlap
    // with scratch and leave any bytes outside the allocation zero.
    const auto start = reinterpret_cast<uint32_t>(buffer.data());
    if (overlaps(start, buffer.size())) {
        field(start, buffer.size(), buffer.data());
        return out;
    }
    auto scalar = [&](uint32_t at, uint32_t value) { field(at, 4, &value); };
    constexpr uint32_t playerKey = 0x7a6a70, actKey = 0x7a0634;
    const auto player = load(global(playerKey, 4)), act = load(global(actKey, 4));
    for (auto key : clickFields) scalar(key, load(global(key, 4)));
    constexpr uint32_t keys[] = {0x7a6a98, alwaysRun, 0x7a5208, 0x7a520c};
    for (uint32_t key : keys)
        scalar(key, load(global(key, 4)));
    field(localeKey, sizeof locale, locale);
    field(monsterNameKey, sizeof monsterName, monsterName);
    // ExpCharFlag selects the stash height in the controller.
    scalar(0x7a04f4, player && D2Client::GAME::Game::CheckExpansion());

    // D2LAUNCH_BnData. Project only the character name and realm fields of D2IniConfigStrc.
    // The launcher record also contains account and password storage.
    constexpr uint32_t launchKey = 0xe0003000;
    const auto config = reinterpret_cast<const uint8_t *>(D2Launch::MainMenus::D2IniData_launcher);
    scalar(0x7795d4, config ? launchKey : 0);
    if (config) {
        field(launchKey + 0xbd, 24, config + 0xbd); // szNAME selects the character config
        field(launchKey + 0xd5, 8, config + 0xd5);
        field(launchKey + 0x22d, 24, config + 0x22d);
    }
    // 10-game.ts tests quest bits locally, just as GetQuestState does.
    const auto quest = player ? uintptr_t(D2Client::UI::npcmenu::GetQuestInfo()) : 0;
    scalar(0x7c0d43, quest);
    if (quest) {
        field(quest, 4);
        const auto bits = word(quest);
        if (bits) field(bits, 0x60);
    }
    scalar(0x7bf081, player ? uintptr_t(D2Client::Waypoint::pWaypoint) : 0);
    // Shared by local quest, stat and state tests.
    field(0x6ce268, sizeof Fog::BitBuffer::gadwBitMasks, Fog::BitBuffer::gadwBitMasks);
    // Server packet 0x97 toggles this tab when a weapon swap completes.
    scalar(0x7bcc4c, D2Client::UI::Inv::gbInvExpansionTabVisible);
    const auto pets = player ? load(global(0x7bb5bc, 4)) : 0;
    scalar(0x7bb5bc, pets);
    scalar(playerKey, player);
    scalar(actKey, act);
    scalar(0x7d55bc, load(global(0x7d55bc, 4)));
    if (auto flags = global(0x7a27c0, 152)) field(0x7a27c0, 152, flags);

    constexpr uint32_t menu = 0x726c48, rows = 48;
    if (auto table = global(menu, rows * 44)) {
        scalar(0x725a74, std::min(rows, load(global(0x725a74, 4))));
        if (overlaps(menu, rows * 39)) {
            for (unsigned i = 0; i < rows; ++i, table += 44) {
                const auto row = menu + i * 39;
                field(row, 18, table);
                // Opaque nonzero identifiers for present callbacks. Only the checked slots are callable.
                for (unsigned j = 0; j < 5; ++j)
                    scalar(row + 18 + j * 4, load(table + 20 + j * 4) ? 1 + i * 5 + j : 0);
                field(row + 38, 1, table + 40);
            }
        }
    }

    // sgptDataTable points into static storage. Give it a protocol
    // address so its offsets never alias a linked image or arena page.
    constexpr uint32_t header = 0xe0000000;
    const auto data = load(global(0x744304, 4));
    scalar(0x744304, data ? header : 0);
    auto member = [&](uint32_t offset) {
        return data ? load(reinterpret_cast<const uint8_t *>(uintptr_t(data)) + offset) : 0u;
    };
    // Pointer, count and row stride from docs/red-bot-structs.md.
    struct Table { uint32_t ptr, count, stride; };
    static constexpr Table tables[] = {
        {0x8426f0, 0x8426ec, 424}, // items
        {0xa78, 0xa80, 424}, // monstats
        {0xb8c, 0xb94, 288}, // skilldesc
        {0xb98, 0xba0, 572}, // skills
        {0x96d470, 0x96d474, 448}, // objects
        {0xb64, 0xb6c, 420}, // missiles
        {0xa90, 0xa98, 308}, // monstats2
        {0xbcc, 0xbd4, 324}, // itemstatcost
        {0xc58, 0xc5c, 544}, // levels
        {0xc60, 0xc5c, 156}, // leveldefs
        {0x96ca08, 0x96ca0c, 28}, // lvlmaze
        {0x96ca10, 0x96ca14, 348}, // lvlsub
        {0x96ca00, 0x96ca04, 48}, // lvlwarp
        {0xc64, 0xc68, 432}, // lvlprest
        {0x96c9f0, 0x96c9fc, 1928}, // lvltypes
        {0xbc4, 0xbc8, 196}, // charstats
        {0xc18, 0xc1c, 440}, // setitems
        {0xc24, 0xc28, 332}, // uniqueitems
        {0xc0c, 0xc10, 296}, // sets
        {0xbf8, 0xbfc, 228}, // itemtypes
        {0x96ca9c, 0x96ca98, 288}, // runes
        {0x96d628, 0x96d62c, 328}, // cubemain
        {0x96ca94, 0x96ca90, 192}, // gems
        {0x96c8a8, 0x0, 32}, // experience
        {0xbe8, 0xbf0, 224}, // pettable
        {0xad4, 0xadc, 52}, // superuniques
        {0xb70, 0xb74, 120}, // monlvl
    };
    for (const auto &t : tables) {
        const bool relative = t.ptr < 0x10000;
        const auto base = relative ? header : 0u;
        const auto alias = t.ptr == 0x8426f0 ? 0x96ca5c : t.ptr;
        const auto records = relative ? member(t.ptr) :
            !t.count ? member(0xc78) : load(global(alias, 4));
        scalar(base + t.ptr, records);
        uint32_t count = 0;
        if (t.count) {
            count = relative ? member(t.count) :
                load(global(t.count == 0x8426ec ? 0x96ca58 : t.count, 4));
            scalar(base + t.count, count);
        } else if (records && rt::readable_for_red(records, 28)) {
            for (unsigned i = 0; i < 7; ++i)
                count = std::max(count, load(reinterpret_cast<const uint8_t *>(uintptr_t(records)) + 4 * i));
            count += 2;
        }
        // CompileTxt also allocates outside the VirtualAlloc arena. Check
        // only the requested intersection of the named table's live rows.
        if (count > UINT32_MAX / t.stride || !overlaps(records, count * t.stride))
            continue;
        const auto first = std::max(records, va);
        const auto length = std::min(records + count * t.stride, va + n) - first;
        if (rt::readable_for_red(first, length))
            field(first, length, reinterpret_cast<const void *>(uintptr_t(first)));
    }


    for (auto key : {client, server})
        if (auto buckets = global(key, 3072)) field(key, 3072, buckets);

    if (player && va >= 0x1000000 && va < 0xf0000000) {
        // The lab looks up owners and HP locally from this held list.
        // Expose only the fields it traverses, checking ownership by GUID.
        const bool mismatch = find_pet(pets, [&](auto pet, auto record) {
            if (!overlaps(pet, 0x34)) return false;
            const auto id = load(record + 8);
            const auto owner = D2Client::GAME::RosterPets::GetRosterOwnerGUID(id);
            if (owner != load(record + 0xc)) return true;
            scalar(pet + 8, id);
            scalar(pet + 0xc, owner);
            scalar(pet + 0x1c, load(record + 0x1c));
            scalar(pet + 0x30, load(record + 0x30));
            return false;
        });
        if (mismatch) {
            rt::logf("bot port: pet owner mismatch");
            return nullptr;
        }
        // Keep the 136-byte controller view separate from the 116-byte
        // allocation. A held walk visits buckets in a fixed order.
        uint32_t slot = 0xe1000000;
        auto unit = [&](uint32_t u, uint32_t type) {
            field(u, 0x14);
            field(u + 0x18, 1);
            field(u + 0x1c, 4);
            field(u + 0x2c, 4);
            field(u + 0x5c, 8);
            field(u + 0x94, 8);
            field(u + 0xc8, 4);
            field(u + 0xe4, 8);
            const auto info = word(u + 0x14);
            if (type == 4 && info) {
                scalar(u + 0x14, slot);
                if (overlaps(slot, 0x88)) {
                    uint8_t view[0x88] = {};
                    if (red_arena_read(info, view, 116)) {
                        const auto inv = load(view + 0x5c);
                        const auto owner = inv ? word(inv + 8) : 0;
                        std::memcpy(view + 0x84, &owner, 4);
                        field(slot, sizeof view, view);
                    }
                }
                slot += 0x100;
            } else {
                field(u + 0x14, 4);
                if (type == 0) field(info, 16);
                if (type == 1 && info) {
                    field(info + 0x16, 1);
                    field(info + 0x1c, 9);
                    field(info + 0x26, 2);
                }
                if (type == 2 && info) {
                    field(info, 5);
                    field(info + 0x28, 16);
                }
            }
            const auto path = word(u + 0x2c);
            const bool dynamic = type < 2 || type == 3;
            if (path) {
                field(path, dynamic ? 0x20 : 0x14);
                if (dynamic) field(path + 0x64, 1);
            }
            const auto inv = word(u + 0x60);
            if (inv) {
                field(inv, 4);
                field(inv + 8, 8);
                field(inv + 0x28, 4);
            }
            // clientState also checks FirstControl, loaded act, inventory
            // and level. Never return the client's sound flag as pUpdateUnit.
            scalar(u + 0x70, u == player && (!act || act != word(u + 0x1c) || !path || !inv));
            const auto skills = word(u + 0xa8);
            field(u + 0xa8, 4);
            if (skills) {
                field(skills + 4, u == player ? 12 : 4);
                auto skill = word(skills + 4);
                for (unsigned i = 0; skill && i < 512; ++i, skill = word(skill + 4))
                    field(skill, 8);
            }
            const auto stats = word(u + 0x5c);
            if (stats) {
                field(stats + 0x10, 4);
                auto vector = [&](uint32_t at) {
                    field(at, 8);
                    field(word(at), (word(at + 4) & 0xffff) * 8);
                };
                vector(stats + 0x24);
                if (word(stats + 0x10) & 0x80000000u) {
                    field(stats + 0x44, 4); // owner for the minimum-stat check
                    vector(stats + 0x48);
                    field(stats + 0x3c, 4);
                    auto child = word(stats + 0x3c);
                    for (unsigned i = 0; child && i < 512; ++i, child = word(child + 0x2c)) {
                        field(child + 0x10, 8); // flags and state
                        field(child + 0x2c, 4);
                        if (!word(child + 0x14) && (word(child + 0x10) & 0x40))
                            vector(child + 0x24);
                    }
                }
            }
        };
        unit(player, 0);
        if (act) {
            field(act + 0xc, 9);
            field(act + 0x48, 4);
            // 40-map.ts walks the loaded level list, including rooms
            // without an active collision grid. Never load a room here.
            const auto misc = word(act + 0x48);
            if (misc && word(misc + 0x46c) == act) {
                field(misc + 0x46c, 4);
                field(misc + 0x47c, 4);
                auto level = word(misc + 0x47c);
                unsigned rooms = 4096;
                for (unsigned i = 0; level && i < 256; ++i, level = word(level + 0x1ac)) {
                    if (word(level + 0x1b4) != misc) break;
                    field(level + 0x10, 4);
                    field(level + 0x1c, 16);
                    field(level + 0x1ac, 4);
                    field(level + 0x1b4, 4);
                    field(level + 0x1d0, 4);
                    for (auto ex = word(level + 0x10); ex && rooms; ex = word(ex + 0x24)) {
                        --rooms;
                        if (word(ex + 0x58) != level) break;
                        field(ex + 0x24, 4);
                        field(ex + 0x30, 20); // active room and bounds
                        field(ex + 0x58, 4);
                    }
                }
            }
            auto room = word(act + 0x10);
            for (unsigned i = 0; room && i < 256; ++i, room = word(room + 0x7c)) {
                field(room + 0x10, 4);
                field(room + 0x20, 4);
                const auto grid = word(room + 0x20);
                if (grid) {
                    // The collision map is an inline array of 16-bit cells.
                    field(grid, 0x24);
                    const auto w = word(grid + 8), h = word(grid + 12);
                    if (w && h && w <= 65536 / h && word(grid + 0x20) == grid + 0x24)
                        field(grid + 0x24, w * h * 2);
                }
                field(room + 0x4c, 16);
                field(room + 0x74, 4);
                field(room + 0x7c, 4);
                const auto ex = word(room + 0x10);
                if (!ex) continue;
                field(ex + 0x58, 4);
                const auto level = word(ex + 0x58);
                if (level) field(level + 0x1d0, 4);
            }
        }
        find_unit([&](auto u, auto type) {
            if (u != player) unit(u, type);
            return false;
        });
    }
    if (!out)
        rt::logf("bot port: refused range %08lx +%lu", (unsigned long)va, (unsigned long)n);
    return out;
}
}  // namespace game::bot

extern "C" void red_bot_packet(const char *data, uint32_t size)
{
    d2rt::Cpu cpu;
    game::bot::packet(cpu, reinterpret_cast<uint32_t>(data), size);
}
