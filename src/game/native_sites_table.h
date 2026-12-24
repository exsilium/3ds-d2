// The natives' sites (issue #138, docs/aot.md "The natives' site table"):
// every change a native makes to the game's code, in one table that the
// install code (native_sites.cpp) and the AOT recompiler
// (tools/aot/recompile, which compiles the code as changed) both read.
//
// Included with the three macros defined; the recompiler reads these lines
// as text, so each row stays on one line, with plain literals:
//
//   NATIVE(name, stack_dwords)   a native the sites call: rt::native_entry's
//                                name and the dwords its ret pops
//   GROUP(name, compiled)        sites applied together, by the install code
//                                that owns them; compiled 1: the recompiler
//                                compiles the game's code with them
//   SITE(group, va, "game bytes", "bytes written")
//
// Bytes are hex pairs. In the bytes written, {Name} is the rel32 to that
// native (4 bytes) and {=0x...} the rel32 to that address in the game's code.
// Nothing written depends on the run: a value the run chooses goes in data
// the site's code reads.

#ifndef NATIVE
#define NATIVE(name, stack_dwords)
#define GROUP(name, compiled)
#define SITE(group, va, game_bytes, bytes_written)
#define NATIVE_SITES_TABLE_DEFAULTS
#endif

// dcc_native.cpp: 0x60bff0's per-direction loop, 0x60c10a (21 bytes), becomes
// a call to the native decoder and the loop's compare.
NATIVE(DccDecode, 0)
GROUP(dcc, 1)
SITE(dcc, 0x0060c10a, "8b 45 14 3b 85 c0 fc ff ff 89 b5 8c fc ff ff 89 b5 d0 fc ff ff", "e8 {DccDecode} 3b 85 c0 fc ff ff 90 90 90 90 90 90 90 90 90 90")

// d2_memory.cpp, install_sprite_frames: the sprites' frames in blocks of
// their own (issue #44). 0x60bff0's call to 0x40b430 at 0x60c103 asks a
// native for the group's frames. 0x409ab0 (a pool's free) sends a pointer in a
// 64 KiB granule the frames hold (the byte map at 0x6cb8c0; the granules'
// base and length in the data dwords at 0x6cb8b8 and 0x6cb8bc) to a native.
// 0x409c80 (a pool system's destroy) tells a native first. 0x5ff6e0 counts a
// decoded group as the block its frames hold (0x5ff72d), and 0x5fffa0 a DCC
// file's bytes as none (0x60002d). The stubs are in .text's zero slack.
NATIVE(SpriteFramesAlloc, 3)
NATIVE(SpriteFramesFree, 1)
NATIVE(SpriteFramesPoolGone, 1)
NATIVE(SpriteFramesHeld, 2)
GROUP(sprite_frames, 1)
SITE(sprite_frames, 0x0060c103, "e8 28 f3 df ff", "e8 {SpriteFramesAlloc}")
SITE(sprite_frames, 0x006cb820, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "8b 02 2b 05 b8 b8 6c 00 3b 05 bc b8 6c 00 73 1e c1 e8 10 80 b8 c0 b8 6c 00 00 74 12 51 52 ff 32 e8 {SpriteFramesFree} 5a 59 85 c0 74 03 c2 08 00 55 8b ec 51 53 e9 {=0x409ab5}")
SITE(sprite_frames, 0x006cb860, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "51 52 ff 74 24 0c e8 {SpriteFramesPoolGone} 5a 59 55 8b ec 83 ec 08 e9 {=0x409c86}")
SITE(sprite_frames, 0x006cb880, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "ff 76 18 ff 76 14 e8 {SpriteFramesHeld} 6a 00 50 e9 {=0x5ff733}")
SITE(sprite_frames, 0x006cb8a0, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "50 8b 45 08 f6 00 02 58 74 02 33 c0 50 e8 {=0x5ff630} e9 {=0x600033}")
SITE(sprite_frames, 0x00409ab0, "55 8b ec 51 53", "e9 {=0x6cb820}")
SITE(sprite_frames, 0x00409c80, "55 8b ec 83 ec 08", "e9 {=0x6cb860} 90")
SITE(sprite_frames, 0x005ff72d, "8b 4e 18 6a 00 51", "e9 {=0x6cb880} 90")
SITE(sprite_frames, 0x0060002d, "50 e8 fd f5 ff ff", "e9 {=0x6cb8a0} 90")

// d2_memory.cpp, install_sprite_decode_timer: 0x5ff6e0 (a sprite's decode
// into the cache, ret 0xc) timed by two natives around it. Its stub calls the
// function's first bytes, moved to their own row after it, which jump to the
// rest (the recompiler compiles that call's target as a function).
NATIVE(SpriteDecodeBegin, 0)
NATIVE(SpriteDecodeEnd, 0)
GROUP(decode_timer, 1)
SITE(decode_timer, 0x006cb740, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "50 51 52 e8 {SpriteDecodeBegin} 5a 59 58 ff 74 24 0c ff 74 24 0c ff 74 24 0c e8 {=0x6cb774} 50 51 52 e8 {SpriteDecodeEnd} 5a 59 58 c2 0c 00")
SITE(decode_timer, 0x006cb774, "00 00 00 00 00 00 00 00 00 00", "55 8b ec 53 56 e9 {=0x5ff6e5}")
SITE(decode_timer, 0x005ff6e0, "55 8b ec 53 56", "e9 {=0x6cb740}")

// d2_memory.cpp, install_pool_release: 0x40a080 (the pool system's
// allocation) frees the blocks a native hands it first, while the flag byte
// at 0x6cb6a0 is set: VirtualFree and free (0x683fc0) for each.
NATIVE(PoolReleaseNext, 0)
GROUP(pool_release, 1)
SITE(pool_release, 0x006cb660, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d a0 b6 6c 00 00 74 28 50 51 52 e8 {PoolReleaseNext} 85 c0 74 19 52 68 00 80 00 00 6a 00 50 ff 15 20 c2 6c 00 e8 {=0x683fc0} 83 c4 04 eb de 5a 59 58 55 8b ec 53 8b d9 e9 {=0x40a086}")
SITE(pool_release, 0x0040a080, "55 8b ec 53 8b d9", "e9 {=0x6cb660} 90")

// d2_memory.cpp, pool_block_alloc: the pool system's VirtualAlloc for a block of its own (0x409681, four
// stack arguments) by way of a native that, refused, has the sprite cache let go and asks again.
// draw_miss.cpp (issue #183): the fetch's miss, 0x600445 (cmp [ebp+0xc], ebx; jne 0x6003c9), asks a
// native whether the sprite is read now (0: on to 0x60044e) or asked for in the background and the
// fetch answers 0 (0x6003c9). The stub is in the padding after two functions' returns.
NATIVE(SpriteMiss, 0)
GROUP(draw_miss, 1)
SITE(draw_miss, 0x00600445, "39 5d 0c 0f 85 7b ff ff ff", "e9 {=0x600781} 90 90 90 90")
SITE(draw_miss, 0x00600781, "cc cc cc cc cc cc cc cc cc cc cc cc cc cc cc", "e8 {SpriteMiss} e9 {=0x600951} cc cc cc cc cc")
SITE(draw_miss, 0x00600951, "cc cc cc cc cc cc cc cc cc cc cc cc cc cc cc", "85 c0 0f 84 {=0x60044e} e9 {=0x6003c9} cc cc")

// bot_port.cpp (issue #189): the packets the game's client receives, for the bot port's controller
// (a script's gamepacket, chatmsg, gameevent and itemaction events are made of them). The client's
// call of its receive (0x45f802: ecx the packet, edx its length; D2BS's own hook is there) goes by a
// pad where the port's native looks at the two and the call goes on.
NATIVE(BotPacket, 0)
GROUP(bot_packets, 1)
SITE(bot_packets, 0x0045f802, "e8 19 c1 0c 00", "e8 {=0x45f111}")
SITE(bot_packets, 0x0045f111, "cc cc cc cc cc cc cc cc cc cc cc cc cc cc cc", "e8 {BotPacket} e9 {=0x52b920} cc cc cc cc cc")

NATIVE(PoolBlockAlloc, 4)
GROUP(pool_block_rescue, 1)
SITE(pool_block_rescue, 0x00409681, "ff 15 1c c2 6c 00", "e8 {PoolBlockAlloc} 90")

// d2_memory.cpp, set_pool_block_size: 0x409dd0's blocks of 0x80000 bytes
// (mov eax, 0x80000 at 0x409fa8) become the data dword's at 0x6cb6a4, or one
// unit where a unit is larger.
GROUP(pool_block_size, 1)
SITE(pool_block_size, 0x006cb6b0, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "a1 a4 b6 6c 00 3b f0 7e 02 8b c6 e9 {=0x409fad}")
SITE(pool_block_size, 0x00409fa8, "b8 00 00 08 00", "e9 {=0x6cb6b0}")

// d2_memory.cpp, install_sprite_cache_counter: 0x5ff3f0 counts a sprite into
// the cache at 0x5ff476; a native counts it too.
NATIVE(SpriteCacheInsert, 0)
GROUP(sprite_cache_counter, 1)
SITE(sprite_cache_counter, 0x006cb6c0, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "e8 {SpriteCacheInsert} 8b 55 08 83 47 0c 01 01 57 08 e9 {=0x5ff480}")
SITE(sprite_cache_counter, 0x005ff476, "8b 55 08 83 47 0c 01 01 57 08", "e9 {=0x6cb6c0} 90 90 90 90 90")

// d2_memory.cpp, install_fatal_exit: exit (0x681e09) with -1 goes to a native
// that ends the run; any other code runs exit's body, moved to two runs of
// int3 padding (0x6814d1 and 0x681531).
NATIVE(FatalExit, 0)
GROUP(fatal_exit, 1)
SITE(fatal_exit, 0x006814d1, "cc cc cc cc cc cc cc cc cc cc cc cc cc", "6a 00 6a 00 ff 74 24 0c e9 {=0x681531}")
SITE(fatal_exit, 0x00681531, "cc cc cc cc cc cc cc cc cc", "e8 {=0x681d27} 83 c4 0c c3")
SITE(fatal_exit, 0x00681e09, "6a 00 6a 00 ff 74 24 0c e8 11 ff ff ff 83 c4 0c", "83 7c 24 04 ff 0f 85 {=0x6814d1} e9 {FatalExit}")

// automap.cpp, install_automap_capture: the UI pass's automap calls at
// 0x456f93 (in 0x456ee0, 23 bytes) become a call to a stub in .text's slack:
// a native decides (eax bit 0 the game's map, bit 1 the units), and the
// units' pass (0x457520, 0x45ac90) runs between two natives that capture it.
// 0x45a860 (one unit's cross and name) goes through a filter that skips the
// player's unit while the flag byte at 0x6cb640 is set.
NATIVE(AutomapDecide, 0)
NATIVE(AutomapBegin, 0)
NATIVE(AutomapEnd, 0)
GROUP(automap, 1)
SITE(automap, 0x006cb5b0, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "e8 {AutomapDecide} 85 c0 74 31 50 e8 {=0x45ae90} 83 f8 03 74 25 f6 04 24 02 74 14 e8 {=0x457520} e8 {AutomapBegin} e8 {=0x45ac90} e8 {AutomapEnd} f6 04 24 01 74 05 e8 {=0x45ad60} 58 c3")
SITE(automap, 0x006cb600, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d 40 b6 6c 00 00 74 09 3b 05 70 6a 7a 00 75 01 c3 55 8b ec 83 ec 14 e9 {=0x45a866}")
SITE(automap, 0x0045a860, "55 8b ec 83 ec 14", "e9 {=0x6cb600} 90")
SITE(automap, 0x00456f93, "39 1d e8 27 7a 00 74 0f e8 f0 3e 00 00 83 f8 03 74 05 e8 b6 3d 00 00", "e8 {=0x6cb5b0} 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90")

// storm_reads.cpp, install_storm_read_priority: SFileReadFile's deadline for
// a queued read (push 0x7fffffff at 0x41aeb2) is 0 for a read without
// OVERLAPPED ([ebp+0x18] 0), so it is taken next.
// (And 0 for a sound's file, whoever reads it, issue #190: a native says which, eax, ecx and edx
// kept around it: push eax; push ecx; push edx; call; pop edx; pop ecx; xchg [esp], eax.)
NATIVE(StormDeadline, 0)
GROUP(storm_priority, 1)
SITE(storm_priority, 0x006cb780, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "50 51 52 e8 {StormDeadline} 5a 59 87 04 24 e9 {=0x41aeb7} cc cc cc cc cc")
SITE(storm_priority, 0x0041aeb2, "68 ff ff ff 7f", "e9 {=0x6cb780}")

// storm_reads.cpp, set_storm_read_rate: the game sets the read thread's
// rate limit with push 0x40000; call 0x4164a0 at 0x40a3b8. The call goes to
// a native, which keeps the run's rate where Storm does.
NATIVE(StormRate, 1)
GROUP(storm_rate, 1)
SITE(storm_rate, 0x0040a3bd, "e8 de c0 00 00", "e8 {StormRate}")

// storm_reads.cpp, install_storm_direct_reads: the read thread sets a flag
// byte before it leaves Storm's lock to read (0x41a66c) and clears it after
// (0x41a725); SFileReadFile's check for an asynchronous archive (0x41ace2, 13
// bytes) asks a native, which sets ecx: 1 queues. The flag is in scratch
// memory the run allocates (a write to a page of code would throw its
// translations away); its address is in the data dword at 0x6cb7dc.
NATIVE(StormDirectRead, 0)
GROUP(storm_direct, 1)
SITE(storm_direct, 0x006cb7a0, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "8b 1d dc b7 6c 00 c6 03 01 8b 1d 14 c2 6c 00 e9 {=0x41a672}")
SITE(storm_direct, 0x006cb7b8, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "50 a1 dc b7 6c 00 c6 00 00 58 83 7e 28 00 0f 84 {=0x41a763} e9 {=0x41a72b}")
SITE(storm_direct, 0x0041a66c, "8b 1d 14 c2 6c 00", "e9 {=0x6cb7a0} 90")
SITE(storm_direct, 0x0041a725, "83 7e 28 00 74 38", "e9 {=0x6cb7b8} 90")
SITE(storm_direct, 0x0041ace2, "83 ba 10 01 00 00 00 0f 85 04 01 00 00", "e8 {StormDirectRead} 85 c9 0f 85 {=0x41adf3}")

// frame_reads.cpp, install_frame_reads: SFileReadFile (0x41aad0) calls a
// native first, which names the game thread's read and clears *read as the
// 19 bytes replaced did (test eax, eax; je; mov dword [eax], 0), then makes
// its frame.
NATIVE(FrameRead, 0)
GROUP(frame_reads, 1)
SITE(frame_reads, 0x0041aad0, "55 8b ec 8b 45 14 83 ec 2c 85 c0 74 06 c7 00 00 00 00 00", "e8 {FrameRead} 55 8b ec 83 ec 2c 90 90 90 90 90 90 90 90")

// monster_pace.cpp, install_monster_pace: 0x46feb0's call of 0x46fda0 for
// a mode (0x46ff31, 9 bytes: mov edx, [ebp+8]; push edx; call) goes through
// a stub in .text's slack: a native gives the mode to go on with, or -1 for
// a mode left to a later walk. 0x470350 walks every 100 ms, not 600.
NATIVE(MonsterMode, 0)
GROUP(monster_pace, 1)
SITE(monster_pace, 0x006cb648, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "e8 {MonsterMode} 83 f8 ff 74 08 ff 75 08 e8 {=0x46fda0} e9 {=0x46ff3a}")
SITE(monster_pace, 0x0046ff31, "8b 55 08 52 e8 66 fe ff ff", "e9 {=0x6cb648} 90 90 90 90")
SITE(monster_pace, 0x0047036b, "81 c1 58 02 00 00", "81 c1 64 00 00 00")

// src/plugy/stash.cpp, install_stash (issue #175; PlugY's stash, GPL-3.0: src/plugy/). PlugY's sites for a
// character's pages in single player, each in the form compiled code can follow (src/plugy/PORTING.md):
// 0x53447a (after the game's own load of a character: PlugY's LoadSPCustomData when that gave 0) and 0x539a20
// (the player entering: the page shown told to the client) jump to stubs and back; 0x45ec97, the client's
// "no such function" branch for packet 0x9d, goes to a stub that asks the native; the others are calls whose
// target is a native that makes the game's call itself. The stubs are in .text's slack from 0x6cbd40, one after the other (the sprite frames' map has what is before).
NATIVE(PlugyLoadSP, 1)
NATIVE(PlugySaveSP, 2)
NATIVE(PlugyFreePlayerData, 3)
NATIVE(PlugyNextItemServer, 1)
NATIVE(PlugyNextItemClient, 1)
NATIVE(PlugyUpdateItem, 1)
NATIVE(PlugyOnLoading, 1)
NATIVE(PlugyClientUpdate, 1)
NATIVE(PlugyCarry1, 4)
NATIVE(PlugyInStash, 1)
NATIVE(PlugySetFirstItem, 1)
NATIVE(PlugySetNextItem, 1)
NATIVE(PlugyItemUnplaced, 0)
// 0x54bd29, in the server's handler of the button packet 0x3a (0x54bd10; ebx the player's unit): PlugY's
// handleServerUpdate (issue #178, the commands of a console in a network game). The code written loads the
// packet's word into esi as the game's does and asks the native, which answers 0x100 for a command of
// PlugY's, done (the handler's way out past its pop of edi, 0x54bd67), or the word's low byte, the game's
// stat, which the code then puts in edi, with esi the count plus one, as the game's own code left them. A
// native's word to the code is eax alone: the other registers are the code's to set.
NATIVE(PlugyServerUpdate, 0)
// A character's .d2x between a console and its host in a network game (issue #178; PlugY's LoadPlayerData.cpp
// and SavePlayerData.cpp, src/plugy/stash.cpp): 0x47807d the client's upload beside its .d2s, 0x53f114 the
// server's taking of it, 0x534572 the server's load of the pages (three stubs: no unit, the native, its
// result), 0x532398 the server's save queued for the client, 0x52e13e its pieces sent before the .d2s's,
// 0x44c70c the client's taking of them, 0x45c565 the client's write when the .d2s is whole (two stubs).
// The stubs are in the padding after eight functions' returns (fifteen int3 each). A native answers in eax
// alone, so where PlugY's stub leaves a value in another register the stub here moves it there.
NATIVE(PlugySendFiles, 0)
NATIVE(PlugyReceiveFiles, 0)
NATIVE(PlugyLoadMP, 1)
NATIVE(PlugySaveMP, 0)
NATIVE(PlugySendNext, 0)
NATIVE(PlugyReceive, 0)
NATIVE(PlugySaveClient, 0)
GROUP(plugy_stash, 1)
SITE(plugy_stash, 0x0047807d, "e8 ce ef f8 ff", "e8 {PlugySendFiles}")
SITE(plugy_stash, 0x004048b1, "cc cc cc cc cc cc cc cc cc cc cc cc", "8b 1e e8 {PlugyReceiveFiles} e9 {=0x53f11a}")
SITE(plugy_stash, 0x0053f114, "8b 1e 0f b6 46 04", "e9 {=0x4048b1} 90")
SITE(plugy_stash, 0x004013b1, "cc cc cc cc cc cc cc cc cc cc cc cc cc cc", "83 3f 00 0f 84 {=0x534594} e9 {=0x4016b1}")
SITE(plugy_stash, 0x004016b1, "cc cc cc cc cc cc cc cc cc cc cc cc cc cc", "ff 37 e8 {PlugyLoadMP} 85 c0 e9 {=0x403f51}")
SITE(plugy_stash, 0x00403f51, "cc cc cc cc cc cc cc cc cc cc cc", "0f 84 {=0x534577} e9 {=0x534567}")
SITE(plugy_stash, 0x00534572, "83 3f 00 74 1d", "e9 {=0x4013b1}")
SITE(plugy_stash, 0x00406031, "cc cc cc cc cc cc cc cc cc cc cc cc", "e8 {PlugySaveMP} 8b f8 e9 {=0x53239e}")
SITE(plugy_stash, 0x00532398, "8b bd f8 df ff ff", "e9 {=0x406031} 90")
SITE(plugy_stash, 0x00406dd1, "cc cc cc cc cc cc cc cc cc cc cc cc", "e8 {PlugySendNext} 8b c8 e9 {=0x52e144}")
SITE(plugy_stash, 0x0052e13e, "8b 8e 7c 01 00 00", "e9 {=0x406dd1} 90")
SITE(plugy_stash, 0x0044c70c, "e8 3f 01 01 00", "e8 {PlugyReceive}")
SITE(plugy_stash, 0x00404751, "cc cc cc cc cc cc cc cc cc cc", "e8 {PlugySaveClient} e9 {=0x404841}")
SITE(plugy_stash, 0x00404841, "cc cc cc cc cc cc cc cc cc cc cc", "81 f9 55 aa 55 aa e9 {=0x45c56b}")
SITE(plugy_stash, 0x0045c565, "81 f9 55 aa 55 aa", "e9 {=0x404751} 90")
SITE(plugy_stash, 0x0054bd29, "0f b7 40 01 0f b7 c0 56 8b f0 25 ff 00 00 00 c1 ee 08 57 8b f8 83 c6 01 83 ff 0f 77 35", "0f b7 40 01 56 8b f0 e8 {PlugyServerUpdate} f6 c4 01 75 2d 57 8b f8 c1 ee 08 46 83 ff 0f 77 35")
SITE(plugy_stash, 0x006cbd40, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "8b f8 85 ff 0f 85 {=0x534493} ff 74 24 18 e8 {PlugyLoadSP} 8b f8 85 ff 0f 85 {=0x534493} e9 {=0x534480}")
SITE(plugy_stash, 0x0053447a, "8b f8 85 ff 75 13", "e9 {=0x6cbd40} 90")
SITE(plugy_stash, 0x006cbd62, "00 00 00 00 00 00 00 00 00 00", "54 e8 {PlugyClientUpdate} 8b e5 5d c3")
SITE(plugy_stash, 0x0045ec97, "0f 87 ce 00 00 00", "0f 87 {=0x6cbd62}")
SITE(plugy_stash, 0x006cbd6c, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "ff 74 24 10 e8 {PlugyOnLoading} 5f 5e 33 c0 5b e9 {=0x539a25}")
SITE(plugy_stash, 0x00539a20, "5f 5e 33 c0 5b", "e9 {=0x6cbd6c}")
SITE(plugy_stash, 0x005324eb, "e8 50 fd ff ff", "e8 {PlugySaveSP}")
SITE(plugy_stash, 0x006220dc, "e8 9f 93 de ff", "e8 {PlugyFreePlayerData}")
SITE(plugy_stash, 0x00555b33, "e8 68 84 0e 00", "e8 {PlugyNextItemServer}")
SITE(plugy_stash, 0x00466d01, "e8 9a 72 1d 00", "e8 {PlugyNextItemClient}")
SITE(plugy_stash, 0x005978f2, "e8 69 b6 fb ff", "e8 {PlugyUpdateItem}")
SITE(plugy_stash, 0x00597942, "e8 19 b6 fb ff", "e8 {PlugyUpdateItem}")
// The inventory's remove of an item gives the item though it was not in the inventory (PlugY's "already
// removed" patch, PlayerCustomData.cpp): the items of the pages not shown are freed with the character's
// (PlugyNextItemServer, PlugyNextItemClient), and the game stops on a remove that gives none (0x555c7d).
SITE(plugy_stash, 0x0063adb4, "74 0e", "74 07")
// One of a unique charm carried, the stash not counted (InfinityStash.cpp's carry1 sites). Each is a jump
// to a stub and back, the game's call made there; a stub that refuses leaves by the function's own way out
// (PlugY's return past its caller, which compiled code cannot follow).
//   0x54ac7e, the call of 0x628280 (set an item's page; esi the character, the item and the page pushed).
//   0x54b178, the call of 0x628250 (an item's page, at a swap; edi the character, the item's id at [ebp-0xc]).
//   0x563a88, the call of 0x63b950 (room in the inventory, at a pick up; ebx the character, esi the item).
//   0x55cadd, in the game's check of the inventory (mov edi,[ebp-4]; test edi,edi): an item in the stash passed over.
SITE(plugy_stash, 0x006cbd7f, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "57 6a 00 50 56 e8 {PlugyCarry1} 85 c0 74 0a 83 c4 08 33 c0 e9 {=0x54acbe} e8 {=0x628280} e9 {=0x54ac83}")
SITE(plugy_stash, 0x006cbda1, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "50 ff 75 f4 6a 00 57 e8 {PlugyCarry1} 85 c0 74 08 83 c4 04 e9 {=0x54b1ce} e8 {=0x628250} e9 {=0x54b17d}")
SITE(plugy_stash, 0x006cbdc3, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "6a 00 6a 00 56 53 e8 {PlugyCarry1} 85 c0 74 0a 83 c4 1c 33 c0 e9 {=0x563a8d} e8 {=0x63b950} e9 {=0x563a8d}")
SITE(plugy_stash, 0x006cbde6, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "56 e8 {PlugyInStash} 85 c0 0f 85 {=0x55cc5f} 8b 7d fc 85 ff e9 {=0x55cae2}")
SITE(plugy_stash, 0x0054ac7e, "e8 fd d5 0d 00", "e9 {=0x6cbd7f}")
SITE(plugy_stash, 0x0054b178, "e8 d3 d0 0d 00", "e9 {=0x6cbda1}")
SITE(plugy_stash, 0x00563a88, "e8 c3 7e 0d 00", "e9 {=0x6cbdc3}")
SITE(plugy_stash, 0x0055cadd, "8b 7d fc 85 ff", "e9 {=0x6cbde6}")
// A set's items the character has, for their names in green: counted through the pages not shown too
// (Interface_Stash.cpp; the client's calls of 0x63b2c0 and 0x63dfa0 in its walk of the inventory).
SITE(plugy_stash, 0x00486773, "e8 48 4b 1b 00", "e8 {PlugySetFirstItem}")
SITE(plugy_stash, 0x00486806, "e8 95 77 1b 00", "e8 {PlugySetNextItem}")
// Beyond PlugY: the loader's call of 0x555600 for an item it could not place (an item in the big stash's
// squares, the big stash off) is counted, and the single-player load's native then makes the load fail:
// the game destroys such an item and says nothing.
SITE(plugy_stash, 0x005336c5, "e8 36 1f 02 00", "e8 {PlugyItemUnplaced}")

// PlugY's extra options and its points a level (src/plugy/extras.h, issue #175). An option PlugY turns on
// by other bytes is a stub that reads a byte of the port's (0x6cbfe0 on, in .text's last bytes: 0 off, the
// game's own way), each a jump to the stub and back.
NATIVE(PlugyItemLevel, 2)
NATIVE(PlugyLevelStats, 4)
NATIVE(PlugyLevelSkills, 4)
NATIVE(PlugyRunesTxt, 0)
NATIVE(PlugyExperienceTxt, 0)
NATIVE(PlugyTownFile, 3)
NATIVE(PlugyInventoryTxt, 0)
NATIVE(PlugyModFile, 1)
GROUP(plugy_extras, 1)
// A new map at each single-player game: the seed kept from the save (cmp [ebp+0xc],0; je) is not taken.
SITE(plugy_extras, 0x006cbdfe, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "83 7d 0c 00 0f 84 {=0x56a21a} 80 3d e0 bf 6c 00 00 0f 85 {=0x56a21a} e9 {=0x56a211}")
SITE(plugy_extras, 0x0056a20b, "83 7d 0c 00 74 09", "e9 {=0x6cbdfe} 90")
// The cow level's portal though the Cow King was killed: the quest's flag read as 0 (PlugY: test to xor).
SITE(plugy_extras, 0x006cbe1a, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d e1 bf 6c 00 00 74 02 33 c0 85 c0 0f 85 {=0x59424b} e9 {=0x594181}")
SITE(plugy_extras, 0x00594179, "85 c0 0f 85 ca 00 00 00", "e9 {=0x6cbe1a} 90 90 90")
// Nihlathak's portal stays open: the branch that closes it not taken (PlugY: six nops).
SITE(plugy_extras, 0x006cbe32, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d e2 bf 6c 00 00 75 08 85 c0 0f 85 {=0x58baa2} e9 {=0x58b9dd}")
SITE(plugy_extras, 0x0058b9d5, "85 c0 0f 85 c5 00 00 00", "e9 {=0x6cbe32} 90 90 90")
// Life and mana written over their globes always, not under the cursor alone.
SITE(plugy_extras, 0x006cbe48, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "0f 85 {=0x4981ac} 80 3d e3 bf 6c 00 00 0f 85 {=0x4981ac} 8d 46 e2 e9 {=0x498188}")
SITE(plugy_extras, 0x00498183, "75 27 8d 46 e2", "e9 {=0x6cbe48}")
SITE(plugy_extras, 0x006cbe63, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d e3 bf 6c 00 00 0f 85 {=0x498285} 8d 79 91 3b f7 e9 {=0x498262}")
SITE(plugy_extras, 0x0049825d, "8d 79 91 3b f7", "e9 {=0x6cbe63}")
// An item's level in its popup, and in a set item's: the text added before the game's push of 0x100.
SITE(plugy_extras, 0x006cbe7a, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "51 50 51 8d 85 cc db ff ff 50 e8 {PlugyItemLevel} 58 59 68 00 01 00 00 e9 {=0x48e988}")
SITE(plugy_extras, 0x0048e983, "68 00 01 00 00", "e9 {=0x6cbe7a}")
SITE(plugy_extras, 0x006cbe95, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "51 52 51 8d 85 c8 de ff ff 50 e8 {PlugyItemLevel} 5a 59 68 00 01 00 00 e9 {=0x48d779}")
SITE(plugy_extras, 0x0048d774, "68 00 01 00 00", "e9 {=0x6cbe95}")
// Stat and skill points a level: the game's two calls of 0x6272b0 at a level gained.
SITE(plugy_extras, 0x005709c5, "e8 e6 68 0b 00", "e8 {PlugyLevelStats}")
SITE(plugy_extras, 0x005709d0, "e8 db 68 0b 00", "e8 {PlugyLevelSkills}")
// Tables changed where the game has just compiled them (Runes.txt: no rune word the ladder's alone;
// Experience.txt: no less experience from level 70 on): the native is in the place of the game's store of
// the table and does it (PlugY takes the compiler's call; a native that calls the compiler is cut short by
// Box86). And Harrogath's map file as it is read (Cain beside the waypoint).
SITE(plugy_extras, 0x00639c44, "39 3d 98 ca 96 00 a3 9c ca 96 00", "e8 {PlugyRunesTxt} 39 3d 98 ca 96 00")
SITE(plugy_extras, 0x00613e46, "a3 a8 c8 96 00", "e8 {PlugyExperienceTxt}")
SITE(plugy_extras, 0x00665971, "e8 03 17 eb ff", "e8 {PlugyTownFile}")
// Battle.net's button on the main menu does nothing (PlugY's ActiveDisableBattleNet): its handler
// (0x435330) leaves before its frame is made.
SITE(plugy_extras, 0x006cbeb0, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d e4 bf 6c 00 00 74 02 5d c3 81 ec 00 04 00 00 e9 {=0x435341}")
SITE(plugy_extras, 0x0043533b, "81 ec 00 04 00 00", "e9 {=0x6cbeb0} 90")
// The stash ten squares by ten (BigStash.cpp): Inventory.txt's two stash rows as it is compiled; the stash
// panel's picture asked for as PlugY\TradeStash (the two texts are data in .text's last bytes) when the
// byte at 0x6cbfe8 says so; and a file of PlugY's folder opened from the disk (Storm's own "direct" way).
SITE(plugy_extras, 0x0065c0fc, "83 3d f0 d4 96 00 20 a3 f4 d4 96 00", "e8 {PlugyInventoryTxt} 83 3d f0 d4 96 00 20")
SITE(plugy_extras, 0x006cbf80, "00 00 00 00 00 00", "50 6c 75 67 59 00")
SITE(plugy_extras, 0x006cbf90, "00 00 00 00 00 00 00 00 00 00 00 00 00 00", "25 73 5c 54 72 61 64 65 53 74 61 73 68 00")
SITE(plugy_extras, 0x006cbee4, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d e8 bf 6c 00 00 74 0f c7 44 24 04 80 bf 6c 00 c7 04 24 90 bf 6c 00 68 04 01 00 00 e9 {=0x489eba}")
SITE(plugy_extras, 0x00489eb5, "68 04 01 00 00", "e9 {=0x6cbee4}")
SITE(plugy_extras, 0x006cbf06, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "52 53 e8 {PlugyModFile} 5a 85 c0 74 05 ba 01 00 00 00 8d 85 f8 fe ff ff e9 {=0x41936f}")
SITE(plugy_extras, 0x00419369, "8d 85 f8 fe ff ff", "e9 {=0x6cbf06} 90")
// Shift on a stat's button gives five points at most (PlugY's limit): edi, the points to give, before the
// game's call of GetKeyState.
SITE(plugy_extras, 0x006cbf22, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d e5 bf 6c 00 00 74 0a 83 ff 05 7c 05 bf 05 00 00 00 ff 15 5c c4 6c 00 e9 {=0x4a79f2}")
SITE(plugy_extras, 0x004a79ec, "ff 15 5c c4 6c 00", "e9 {=0x6cbf22} 90")

// gold_pickup.cpp, install_gold_pickup (issue #173, a gameplay option): the
// server's frame calls the expiry sweep 0x52d310 at 0x52d96c, with the game
// in edi; the native makes that call and then, with the option on, looks
// for gold near the player.
// PlugY's World Event (src/plugy/world_event.h, issue #175): the game's calls of 0x5a09e0 (a super unique
// spawned), 0x6280a0 (an item sold to a merchant tested), 0x52e860 (a client's game looked up as its
// messages are read) and 0x52c550 (a client added).
NATIVE(PlugyWorldEvent, 0)
NATIVE(PlugySpawnClone, 6)
NATIVE(PlugyItemSold, 4)
NATIVE(PlugyAddClient, 0)
GROUP(plugy_world_event, 1)
SITE(plugy_world_event, 0x005a4a4e, "e8 8d bf ff ff", "e8 {PlugySpawnClone}")
SITE(plugy_world_event, 0x00579666, "e8 35 ea 0a 00", "e8 {PlugyItemSold}")
SITE(plugy_world_event, 0x0052feec, "e8 6f e9 ff ff", "e8 {PlugyWorldEvent}")
SITE(plugy_world_event, 0x0053f2d1, "e8 7a d2 fe ff", "e8 {PlugyAddClient}")

// PlugY's Uber Quest (src/plugy/uber_quest.h, issue #175). The game's two functions that open the
// Pandemonium portals (xor eax,eax; ret off Battle.net) and its three uber AIs (ret 4) are natives, written
// in the functions' own bytes and their pad; the game's call of 0x542b40 for a room spawns the bosses first.
NATIVE(PlugyPandPortal, 0)
NATIVE(PlugyPandFinalPortal, 0)
NATIVE(PlugySpawnUber, 0)
NATIVE(PlugyUberMeph, 1)
NATIVE(PlugyUberDiablo, 1)
NATIVE(PlugyUberBaal, 1)
GROUP(plugy_uber_quest, 1)
SITE(plugy_uber_quest, 0x00594270, "33 c0 c3 cc cc cc", "e8 {PlugyPandPortal} c3")
SITE(plugy_uber_quest, 0x00594280, "33 c0 c3 cc cc cc", "e8 {PlugyPandFinalPortal} c3")
SITE(plugy_uber_quest, 0x005fd200, "c2 04 00 cc cc cc cc cc cc cc cc cc", "ff 74 24 04 e8 {PlugyUberBaal} c2 04 00")
SITE(plugy_uber_quest, 0x005f81c0, "c2 04 00 cc cc cc cc cc cc cc cc cc", "ff 74 24 04 e8 {PlugyUberMeph} c2 04 00")
SITE(plugy_uber_quest, 0x005e9df0, "c2 04 00 cc cc cc cc cc cc cc cc cc", "ff 74 24 04 e8 {PlugyUberDiablo} c2 04 00")
SITE(plugy_uber_quest, 0x0052d1db, "e8 60 59 01 00", "e8 {PlugySpawnUber}")

// PlugY's commands (src/plugy/commands.h, issue #175): a line typed into the chat that is not the game's
// first command (0x47c548, after its compare: add esp,8; test eax,eax) is offered to the native; taken (0),
// the game goes on as if the line were done with (0x47c554).
NATIVE(PlugyCommand, 1)
GROUP(plugy_commands, 1)
SITE(plugy_commands, 0x006cbec6, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "83 c4 08 85 c0 0f 84 {=0x47c54f} 57 e8 {PlugyCommand} 85 c0 0f 85 {=0x47c559} e9 {=0x47c554}")
SITE(plugy_commands, 0x0047c548, "83 c4 08 85 c0", "e9 {=0x6cbec6}")

// PlugY's stash interface (src/plugy/stash_ui.h, issue #175; Interface_Stash.cpp): its buttons drawn at the
// game's call of 0x454600 in the stash's drawing, the page's name printed where the game prints the gold
// limit (its call of 0x502320), and the stash's handlers of the left button down (0x4925b7) and up
// (0x489b62) asked first: a click on one of PlugY's buttons leaves the handler by its own way out.
NATIVE(PlugyStashButtons, 0)
NATIVE(PlugyStashPageName, 3)
NATIVE(PlugyStashDown, 1)
NATIVE(PlugyStashUp, 1)
GROUP(plugy_stash_ui, 1)
SITE(plugy_stash_ui, 0x0048f307, "e8 f4 52 fc ff", "e8 {PlugyStashButtons}")
SITE(plugy_stash_ui, 0x0048f2e4, "e8 37 30 07 00", "e8 {PlugyStashPageName}")
SITE(plugy_stash_ui, 0x006cbf40, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "53 e8 {PlugyStashDown} 85 c0 74 05 e9 {=0x4925ef} e8 {=0x489980} e9 {=0x4925bc}")
SITE(plugy_stash_ui, 0x004925b7, "e8 c4 73 ff ff", "e9 {=0x6cbf40}")
SITE(plugy_stash_ui, 0x006cbf59, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "53 e8 {PlugyStashUp} 85 c0 74 05 e9 {=0x489b59} e8 {=0x489980} e9 {=0x489b67}")
SITE(plugy_stash_ui, 0x00489b62, "e8 19 fe ff ff", "e9 {=0x6cbf59}")

// PlugY's buttons on the character's and the skills' pages (src/plugy/panel_ui.h, issue #175;
// StatsPoints.cpp, Interface_Stats.cpp, Interface_Skills.cpp). Each page's drawing ends through a stub
// that asks a native first; the character's page's handlers of the left button ask a native where they
// ask for the client's player (0 from it: the click was PlugY's); the skills' page's handler of a click
// on no skill (mov [esi+0x18],0) and its call of 0x420290 at the button's release are natives; and the
// skills' page's "Skill Choices Remaining" label is not drawn while the byte at 0x6cbfe6 says so (PlugY's
// button has its place).
NATIVE(PlugyStatsDraw, 0)
NATIVE(PlugyStatsDown, 0)
NATIVE(PlugyStatsUp, 0)
NATIVE(PlugySkillsDraw, 0)
NATIVE(PlugySkillsDown, 1)
NATIVE(PlugySkillsUp, 1)
GROUP(plugy_panel_ui, 1)
SITE(plugy_panel_ui, 0x006cbfb5, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "e8 {PlugyStatsDraw} 5f 5e 5b 8b e5 e9 {=0x4a894e}")
SITE(plugy_panel_ui, 0x004a8949, "5f 5e 5b 8b e5", "e9 {=0x6cbfb5}")
SITE(plugy_panel_ui, 0x004a77d3, "e8 f8 c5 fb ff", "e8 {PlugyStatsDown}")
SITE(plugy_panel_ui, 0x004a7962, "e8 69 c4 fb ff", "e8 {PlugyStatsUp}")
SITE(plugy_panel_ui, 0x006cbf72, "00 00 00 00 00 00 00 00 00", "e8 {PlugySkillsDraw} 5f 5e 5b c3")
SITE(plugy_panel_ui, 0x004ab7a5, "5f 5e 5b c3 cc", "e9 {=0x6cbf72}")
SITE(plugy_panel_ui, 0x006cbf9e, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d e6 bf 6c 00 00 0f 85 {=0x4aad7c} b9 83 10 00 00 e9 {=0x4aace5}")
SITE(plugy_panel_ui, 0x004aace0, "b9 83 10 00 00", "e9 {=0x6cbf9e}")
SITE(plugy_panel_ui, 0x004abc1a, "c7 46 18 00 00 00 00", "56 e8 {PlugySkillsDown} 90")
SITE(plugy_panel_ui, 0x004abc95, "e8 f6 45 f7 ff", "e8 {PlugySkillsUp}")

NATIVE(GoldSweep, 0)
GROUP(gold_pickup, 1)
SITE(gold_pickup, 0x0052d96c, "e8 9f f9 ff ff", "e8 {GoldSweep}")

// player_modes.cpp, install_player_modes: 0x470350's call of the walk of
// the units near the player (0x470070) goes to a native, which makes the
// call and then asks for one of the player's modes.
NATIVE(PlayerModes, 0)
GROUP(player_modes, 1)
SITE(player_modes, 0x00470377, "e8 f4 fc ff ff", "e8 {PlayerModes}")

// sprite_headers.cpp, install_sprite_headers: 0x5fe990 (a sprite's file
// record) has 0x60bf20 read a DCC file's header at 0x5fea79; a native fills
// the record from the headers kept, or has 0x60bf20 read it.
NATIVE(SpriteHeader, 0)
GROUP(sprite_headers, 1)
SITE(sprite_headers, 0x005fea79, "e8 a2 d4 00 00", "e8 {SpriteHeader}")

// sound_defer.cpp, install_sound_defer: 0x481950 (the sound tables' load)
// reads the record count at 0x482173, the records filled; a native returns
// it, and gives each record that isn't a stream sounds.txt's Defer Inst.
// 0x482b40 (the tick's scan of the records, which finds a load finished)
// asks a native at 0x482b64 whether it is due, in place of its 25 ticks; and
// natives count a load in (0x482b1d, in 0x482970) and out (0x481772, in
// 0x481720) as the game does, timing it.
NATIVE(SoundTable, 0)
NATIVE(SoundAsked, 0)
NATIVE(SoundLoaded, 0)
NATIVE(SoundScanDue, 0)
GROUP(sound_defer, 1)
SITE(sound_defer, 0x00482173, "a1 a4 c9 7b 00", "e8 {SoundTable}")
SITE(sound_defer, 0x00482b64, "8b c1 2b 05 c0 c9 7b 00 83 f8 19 0f 82 9d 00 00 00", "e8 {SoundScanDue} 83 f8 01 0f 82 {=0x482c12} 90 90 90")
SITE(sound_defer, 0x00482b1d, "01 3d c8 c9 7b 00", "e8 {SoundAsked} 90")
// And 0x4824a0, which frees sounds to make room for a load, asks a native in place of its "is it
// playing?" (0x482535: mov ecx, esi; call 0x4df9d0): a sound still loading is as busy as one playing.
NATIVE(SoundBusy, 0)
SITE(sound_defer, 0x00482535, "8b ce e8 94 d4 05 00", "e8 {SoundBusy} 90 90")
SITE(sound_defer, 0x00481772, "83 2d c8 c9 7b 00 01", "e8 {SoundLoaded} 90 90")

// cinematics.cpp, install_cinematics: the GDI renderer's three video entries
// (0x6c7cc0: "return 0", "ret 4", "return 0", 16 bytes each) become the play
// loop (fastcall: ecx the name, edx the mode, one stack argument popped):
// VideoOpen(name, mode), then VideoStep and Sleep (through the game's import
// slot, 0x6cc258) until the video ends. The renderer's table gets the loop
// and two natives in the three slots (data, written by the install code).
NATIVE(VideoOpen, 2)
NATIVE(VideoStep, 0)
GROUP(cinematics, 1)
SITE(cinematics, 0x006c7cc0, "33 c0 c3 cc cc cc cc cc cc cc cc cc cc cc cc cc c2 04 00 cc cc cc cc cc cc cc cc cc cc cc cc cc 33 c0 c3 cc cc cc cc cc cc cc cc cc cc cc cc cc", "52 51 e8 {VideoOpen} 85 c0 74 13 e8 {VideoStep} 83 f8 ff 74 09 50 ff 15 58 c2 6c 00 eb ed 31 c0 c2 04 00 cc cc cc cc cc cc cc cc cc cc cc cc cc")

// d2_memory.cpp, set_sprite_cache_floor: 0x457300's floor for the sprite
// cache (mov edx, 0x01800000 at 0x4573e7) becomes the data dword's at
// 0x6cb644, through a stub in .text's slack. Applied on every run: with no
// floor asked for, the dword holds the game's own.
GROUP(sprite_cache_floor, 1)
SITE(sprite_cache_floor, 0x006cb620, "00 00 00 00 00 00 00 00 00 00 00", "8b 15 44 b6 6c 00 e9 {=0x4573ec}")
SITE(sprite_cache_floor, 0x004573e7, "ba 00 00 80 01", "e9 {=0x6cb620}")

// d2_native.cpp, install_floor_queue: the world's draw in 0x476bc0 calls two
// natives where it called the floor's draw (0x476cdc, to 0x4ded10) and the
// function after it (0x476ce1, to 0x473c00); each goes on to the call's own
// target. Applied on every run: with the queue off they do nothing else.
NATIVE(FloorQueueArm, 0)
NATIVE(FloorQueueEnd, 0)
GROUP(floor_queue, 1)
SITE(floor_queue, 0x00476cdc, "e8 2f 80 06 00", "e8 {FloorQueueArm}")
SITE(floor_queue, 0x00476ce1, "e8 1a cf ff ff", "e8 {FloorQueueEnd}")

// sprite_trace.cpp, install_sprite_trace: the sprite cache's uses (0x600350,
// in 0x6001f0) and removals (0x5ff53c, in 0x5ff4a0) go through stubs in
// .text's zero slack, each: cmp byte [0x6cb6e0], 0 (the trace's flag); je
// over; push eax, ecx, edx; (the use: its argument, eax with bit 0 set when
// [ebp+0xc] is 0, pushed); call the native; pop them; over: the bytes the
// jump replaced; jmp back. Compiled with them, so the AOT build traces too.
NATIVE(SpriteTraceUse, 1)
NATIVE(SpriteTraceRemove, 0)
GROUP(sprite_trace, 1)
SITE(sprite_trace, 0x006cb6f0, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d e0 b6 6c 00 00 74 1a 50 51 52 89 c1 83 7d 0c 00 0f 94 c2 0f b6 d2 09 d1 51 e8 {SpriteTraceUse} 5a 59 58 8b 58 20 85 db e9 {=0x600355}")
SITE(sprite_trace, 0x006cb720, "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00", "80 3d e0 b6 6c 00 00 74 0b 50 51 52 e8 {SpriteTraceRemove} 5a 59 58 8b 4f 04 29 4e 08 e9 {=0x5ff542}")
SITE(sprite_trace, 0x00600350, "8b 58 20 85 db", "e9 {=0x6cb6f0}")
SITE(sprite_trace, 0x005ff53c, "8b 4f 04 29 4e 08", "e9 {=0x6cb720} 90")

#ifdef NATIVE_SITES_TABLE_DEFAULTS
#undef NATIVE
#undef GROUP
#undef SITE
#undef NATIVE_SITES_TABLE_DEFAULTS
#endif
