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

/* What the port has run from the pump (one function; NULL for none). */
void red_set_pump(void (*pump)(void));

#ifdef __cplusplus
}
#endif
#endif
