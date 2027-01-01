/* The seam between the red build's game (Redivivus, compiled from source) and the 3DS port
 * around it (issue #206; docs/red-parity.md): what the port's own code calls of the game, and
 * what the game calls of the port. In C, for both sides.
 *
 * It is the red build's side of what the AOT build has between its app and its runtime
 * (src/runtime/rt_host.h: RunOptions' present, poll_input and service, and rt::input_*), so
 * that the app's controls and presentation can drive either. */
#ifndef RED_CORE_H
#define RED_CORE_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

/* Depth tags. A pass marks portraits (1) or weather (2) for its lifetime. */
void red_depth_present(int level);
void red_depth_pass(int pass, int active);
void red_depth_cel(uint8_t *frame, uint8_t *dst, int x, int left, int right,
                   uint32_t pitch, int skip, int rows);

/* PlugY's single-player stash. The last two calls reach file-local game functions. */
int RedLoad(void *ch);
void RedSave(void *game, void *ch, int trade, int check);
void RedUnplaced(void *game, void *item);
void RedFreeData(void *pool, void *data);
void *RedNext(void *ch, void *item, int server);
void *RedUpdateItem(void *game, void *ch, uint32_t type, uint32_t id);
void RedOnLoading(void *ch);
int RedClientUpdate(void *packet);
int RedServerUpdate(void *ch, uint32_t command);
int RedCarry(void *ch, void *item, uint32_t id, uint32_t page);
int RedStatsPage(void);
void RedStatsDraw(void);
void *RedStatsClick(void *msg, int down);
void RedSkillsDraw(void);
int RedSkillButton(void);
void RedSkillsClick(void *msg, int down);
int RedCommand(const char *text);
void *RedCharStats(int id);
int RedPrintStat(void *unit, void *list, int stat, int param, int value, uint16_t *out);
int RedInStash(void *item);
void *RedSetItem(void *p, int first);
void *RedStashButtons(void);
void RedPageName(void *text, uint32_t x, uint32_t y, uint32_t colour, uint32_t flag);
int RedStashClick(void *msg, int down);
void RedStashFrame(void *game);
void RedQueuePacket(void *client, uint8_t *bytes, uint32_t size);
int RedDuplicate(void *item, void *bin, void *first);

/* PlugY's stash in a network game (patches/0012; docs/red-plugy.md's sites S26-S40): the
 * character's .d2x sent from a joining console to the host and back, so its pages travel
 * with it. The natives are registered by src/plugy/stash.cpp's install_stash, as the
 * single-player ones are; these wrappers call them from the source hooks. */
/* S26: the client's upload of its .d2x beside its .d2s (buffer, size), after the game's own
 * save-path call in sReadSaveFileToBuffer. */
void RedSendFiles(void *buf, uint32_t size);
/* S27: the server's taking of a client's .d2x pieces (the client+packet, as esi points at
 * it); answers the packet's number, past the handler's cases for a piece taken here. */
uint32_t RedReceiveFiles(void *esi);
/* S29: the server's load of the pages from the received .d2x (the character); 0, or the
 * game's "unable to enter" number. */
uint32_t RedLoadMP(void *ch);
/* S33: the server's save of the .d2x queued for the client (the character, its client),
 * after the .d2s is written to its buffer. */
void RedSaveMP(void *ch, void *client);
/* S35: the server's sender of a save to a client (the client), a piece each time its count
 * runs out; 0 if a .d2x piece went first (the game's own then skipped), else the .d2s. */
uint32_t RedSendNext(void *client);
/* S37: the client's taking of .d2x pieces (the packet, its size); 1 if taken, else the
 * game's own reader's answer. */
uint32_t RedReceive(void *msg, uint32_t size);
/* S38: the client's write of the received .d2x beside its save (the .d2s in eax), where the
 * .d2s that follows has arrived whole; answers eax. */
uint32_t RedSaveClient(uint32_t eax);

/* Proposal 72: the autoplay's shot verb wired to the scripted run's frame capture. Sets the
 * Win32Posix script's shot path, so the game's own renderer saves the next presented frame
 * as a BMP (Win32Posix_TakeShotRequest), at the verified game state the autoplay reached. */
void RedScriptShot(const char *path);

/* The gold pickup (patches/0017; docs/red-parity.md row C6). The server frame's turn, beside
 * RedStashFrame and RedExtrasFrame: the GoldSweep native src/game/gold_pickup.cpp registers,
 * invoked with the game in EDI as the AOT build's site at ServerGameLoop+0xFC has it. The native
 * makes the frame's expiry sweep itself (answered by red_calls.cpp's 0x52d310 case) — the game's
 * own call at the end of ServerGameLoop still runs, and the sweep's own every-1500-frames check
 * makes the two calls' work fall in adjacent frames, not twice in one — then PlugY's frames (also
 * called by the two hooks above; both consume their asks, so the second call is a no-op), and
 * every fifth frame, with the GAMEPLAY row on, the scans for gold near the player. */
void RedGoldSweepFrame(void *game);

/* PlugY's extras (patches/0008; docs/red-plugy.md's sites E1-E30). The AOT build keeps the
 * option flags as bytes at 0x6cbfe0-0x6cbfe8 in Game.exe's .text slack; here they are the
 * port's own array (src/red/red_extras.cpp), written by the unchanged src/plugy/extras.cpp
 * through the red_globals.txt row and read by the hooks. which: 0 regen map, 1 cow portal,
 * 2 Nihlathak's portal, 3 life and mana, 4 Battle.net off, 5 shift limit, 6 skill button,
 * 8 the big stash's panel. */
int RedPlugyFlag(int which);
/* The server frame's turn (from ServerGameLoop, beside RedStashFrame): the GAMEPLAY rows
 * re-read, and extras_frame's copy of them into the flag bytes. */
void RedExtrasFrame(void *game);
/* E11/E13: an item's level appended to its popup's text (popup, item). */
void RedItemLevel(void *popup, void *item);
/* E15/E16: stat and skill points a level (unit, stat, the game's amount, index, levels gained). */
void RedLevelStats(void *unit, uint32_t stat, uint32_t amount, uint32_t index, uint32_t levels);
void RedLevelSkills(void *unit, uint32_t stat, uint32_t amount, uint32_t index, uint32_t levels);
/* E17/E18/E22: a table just compiled and stored (the table pointer). */
void RedRunesTxt(void *table);
void RedExperienceTxt(void *table);
void RedInventoryTxt(void *table);
/* E19: the game's read of a .ds1 file, asked first (pool, name, &size, file, line); answers the
 * data pointer, as the game's own read does. */
void *RedTownFile(void *pool, const char *name, void *size_at, const char *file, uint32_t line);
/* E27: whether a file of PlugY's own folder is beside the saves (the port's mod_file), and the
 * card path to open it by. */
int RedModFile(const char *name);
int RedModFilePath(const char *name, char *out, uint32_t size);

/* PlugY's World Event and Uber Quest (patches/0008; sites W1-W4, U1-U6; src/red/red_events.cpp). */
/* W1: the super-unique spawn, asked first (game, room, x, y, which); answers the spawned unit. */
void *RedSpawnClone(void *game, void *room, uint32_t x, uint32_t y, uint32_t which);
/* W2: an item sold to a merchant, asked in place of the game's flag test (item, flags, line, file). */
int RedItemSold(void *item, uint32_t flags, uint32_t line, const char *file);
/* W3: the game's look-up of a client's game, asked in its place (the client's game token). */
void *RedWorldEventManage(uint32_t token);
/* W4: a client joining, asked in place of the game's join check (the client id). */
uint32_t RedAddClientForWE(uint32_t client_id);
/* U1/U2: the Pandemonium portals' cube outputs, whole-function replacements (game, character). */
int RedPandPortal(void *game, void *ch);
int RedPandFinalPortal(void *game, void *ch);
/* U6: a room's initialization, asked in place of the game's RoomInit (game, room). */
void RedSpawnUber(void *game, void *room);
/* U3-U5: the uber bosses' AIs, whole-function replacements (game, monster, the AI's arguments). */
void RedUberBaal(void *game, void *monster, void *args);
void RedUberMeph(void *game, void *monster, void *args);
void RedUberDiablo(void *game, void *monster, void *args);
/* Defined in the patched game source for its file-local functions (0006's pattern): the
 * super-unique spawn (Monsters.cpp) and the cube input's parser (Cube.cpp). */
void *RedSpawnSuperUnique(uint32_t which, void *game, void *room, void *coord_list, uint32_t x, uint32_t y, uint32_t guid, uint32_t set_or_not);
int RedCompileCubeInput(char *text, void *input);

/* ---- the game to the port ---- */

/* The game's finished frame, from its video driver (patches/0005): 8 bits a pixel with a
 * palette of 256 0xAARRGGBB words, `stride` bytes a row. Not zero: the port showed it. */
int RedPresent(const unsigned char* pixels, int width, int height, int stride, int depth, const uint32_t* palette);

/* From the game's message pump, on the game's own thread, each time it looks for messages
 * (patches/0005): where the port samples its controls and does its housekeeping. */
void RedPump(void);

/* ---- the port to the game ----
 * Input, as rt::input_* gives it to the AOT build: each call queues the window messages Windows
 * would send to the game's main window and updates the key and cursor state at once.
 * Coordinates are the game's own pixels. To be called on the game's thread (from the pump). */
int  red_input_ready(void);                       /* the game's main window exists */
void red_input_mouse_move(int x, int y);
void red_input_button(int right, int down);       /* at the cursor */
void red_input_key(uint8_t vk, int down);         /* WM_KEYDOWN/UP (Alt: WM_SYSKEY*); Enter, Esc and Backspace add WM_CHAR */
void red_input_char(uint32_t ch);                 /* WM_CHAR */
void red_set_key(uint8_t vk, int down);           /* key state only, no message */

/* The game's memory, in KiB: of its arena what it has reserved and committed now and reserved at
 * the most, the arena's size, what malloc has in use beside the arena, and the heap both are in. */
void red_memory(unsigned* reserved, unsigned* committed, unsigned* reserved_most, unsigned* arena, unsigned* malloc_used, unsigned* heap);

/* The bottom screen's buffer the port drew last (for the screens' test picture). */
void red_capture_screens(void);
void red_bottom_shown(const void* buffer);

/* The oldest keyboard or mouse message queued for the game, taken from its queue (for a loop of
 * the port's own that stands where the game's would read them: the cinematics player's). Not
 * zero: there was one. And whether the game has been asked to quit. */
int red_take_input_message(uint32_t* message, uint32_t* wparam, uint32_t* lparam);
int red_quit_pending(void);
/* The game asked to close, as its window's close button would (HOME's "close", the power button). */
void red_request_quit(void);
/* What the start and the end have to say, said once the port's session has the log open
 * (compat.c; src/red/red_main.cpp calls them around the game's main). */
void red_start_say(void);
void red_end_say(void);

/* The read-past-the-end case made on purpose (task 78, issue #206): behind red/readpast.txt on
 * the card, said once the log is open (called from red_start_say in compat.c; src/red/red_rt.cpp). */
void red_readpast_start(void);

/* What the port has run from the pump (one function; NULL for none). */
void red_set_pump(void (*pump)(void));

#ifdef __cplusplus
}
#endif
#endif
