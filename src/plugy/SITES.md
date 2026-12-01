# PlugY's patch sites on Game.exe 1.14d

Made by `scripts/docker.sh plugy-sites <game-dir>` (`tools/plugy/sites`) from PlugY v14.03's source: every `mem_seek` its
source reaches for 1.14d and the writes after it, each checked against the game's bytes. The work list for the
natives in this directory (issue #175): a line here becomes a row of the natives' site table, or is noted as not
needed on this port.

- **ok**: the game's bytes are what PlugY expects there (a byte or a dword), or the address holds the operand
  of a call or a jump (the target is given).
- **DIFFERS** or **?**: to be read by hand.

| File | Sites | Writes |
|---|---|---|
| `BigStash.cpp` | 2 | 3 |
| `Commands.cpp` | 1 | 2 |
| `ExtraOptions.cpp` | 16 | 25 |
| `GlobalVariable.cpp` | 3 | 6 |
| `InfinityStash.cpp` | 4 | 5 |
| `Interface_Skills.cpp` | 4 | 9 |
| `Interface_Stash.cpp` | 7 | 8 |
| `Interface_Stats.cpp` | 3 | 4 |
| `Language.cpp` | 1 | 1 |
| `LoadPlayerData.cpp` | 4 | 9 |
| `MainScreen.cpp` | 2 | 4 |
| `ModifMemory.cpp` | 1 | 1 |
| `NewInterfaces.cpp` | 5 | 10 |
| `OthersFeatures.cpp` | 8 | 8 |
| `PlayerCustomData.cpp` | 8 | 9 |
| `PlugYFiles.cpp` | 6 | 10 |
| `SavePath.cpp` | 2 | 5 |
| `SavePlayerData.cpp` | 5 | 11 |
| `SkillPerLevelUp.cpp` | 1 | 1 |
| `StatPerLevelUp.cpp` | 1 | 1 |
| `StatsPoints.cpp` | 8 | 20 |
| `UberQuest.cpp` | 5 | 6 |
| `UpdateClient.cpp` | 1 | 1 |
| `UpdateServer.cpp` | 1 | 3 |
| `WorldEvent.cpp` | 4 | 4 |

Writes checked: ? 6, ok 148.


## BigStash.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_BigStash | `0x0065c0f8` | 92 | MEMC_REF4 | D2CompileTxtFile = call 006122f0 | `f4 61 fb ff` | ok | caller_modifStashGrid |
| Install_BigStash | `0x00489eb5` | 103 | memt_byte | 68 | `68` | ok | e8 |
| Install_BigStash | `0x00489eb6` | 103 | MEMT_REF4 | 04 01 00 00 | `04 01 00 00` | ok | caller_changeTradeStash |

## Commands.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_Commands | `0x0047c548` | 704 | memt_byte | 83 | `83` | ok | e8 |
| Install_Commands | `0x0047c549` | 704 | MEMT_REF4 | c4 08 85 c0 | `c4 08 85 c0` | ok | caller_Commands_113d |

## ExtraOptions.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_DisplayItemLevel | `0x0048e983` | 174 | memt_byte | 68 | `68` | ok | e8 |
| Install_DisplayItemLevel | `0x0048e984` | 174 | MEMT_REF4 | 00 01 00 00 | `00 01 00 00` | ok | caller_displayItemlevel_114 |
| Install_DisplayItemLevel | `0x0048d774` | 186 | memt_byte | 68 | `68` | ok | e8 |
| Install_DisplayItemLevel | `0x0048d775` | 186 | MEMT_REF4 | 00 01 00 00 | `00 01 00 00` | ok | caller_displayItemlevelSet_114 |
| Install_SendPlayersCommand | `0x0044cb04` | 282 | MEMC_REF4 | D2PrintInterface = call 00456ee0 | `d8 a3 00 00` | ok | caller_SendPlayersCommand |
| Install_AlwaysRegenMapInSP | `0x0056a20f` | 310 | memt_byte | 74 | `74` | ok | eb |
| Install_RunLODs | `0x004f562b` | 335 | memt_byte | 74 | `74` | ok | eb |
| Install_AlwaysDisplayLifeMana | `0x00498183` | 484 | memt_byte | 75 | `75` | ok | e8 |
| Install_AlwaysDisplayLifeMana | `0x00498184` | 484 | MEMT_REF4 | 27 8d 46 e2 | `27 8d 46 e2` | ok | caller_AlwaysDisplayLife_114 |
| Install_AlwaysDisplayLifeMana | `0x0049825d` | 516 | memt_byte | 8d | `8d` | ok | e8 |
| Install_AlwaysDisplayLifeMana | `0x0049825e` | 516 | MEMT_REF4 | 79 91 3b f7 | `79 91 3b f7` | ok | caller_AlwaysDisplayMana_114 |
| Install_EnabledTXTFilesWithMSExcel |  | 584 | not at a fixed address: mem_seek( (DWORD)D2StormMPQOpenFile + (version_Storm >= V114d ? 0xB4 : |  |  |  |  |
| Install_DisplayBaseStatsValue | `0x004a7ffb` | 646 | memt_byte | 8b | `8b` | ok | eb |
| Install_DisplayBaseStatsValue | `0x004a7ffc` | 646 | memt_byte | 4d | `4d` | ok | V8(D2Client, 12, 12, 13, 13, 13, 13, 13, 13, 12) |
| Install_DisplayBaseStatsValue | `0x004a7ffd` | 646 | memt_byte | f8 | `f8` | ok | 90 |
| Install_DisplayBaseStatsValue | `0x004a808c` | 660 | MEMJ_REF4 | D2PrintImage = call 004f6480 | `f0 e3 04 00` | ok | caller_displayBaseStatsValue |
| Install_LadderRunewords | `0x00639c40` | 695 | MEMC_REF4 | D2CompileTxtFile = call 006122f0 | `ac 86 fd ff` | ok | compileRunesTxt |
| Install_EnabledCowPortalWhenCowKingWasKill | `0x00594179` | 721 | memt_byte | 85 | `85` | ok | 33 |
| Install_DoNotCloseNihlathakPortal | `0x0058b9d7` | 747 | memt_byte | 0f | `0f` | ok | 90 |
| Install_DoNotCloseNihlathakPortal | `0x0058b9d8` | 747 | memt_byte | 85 | `85` | ok | 90 |
| Install_DoNotCloseNihlathakPortal | `0x0058b9d9` | 747 | memt_dword | c5 00 00 00 | `c5 00 00 00` | ok | 90909090 |
| Install_MoveCainNearHarrogathWaypoint | `0x00665972` | 896 | MEMC_REF4 | V2ReadFile = call 00517079 | `03 17 eb ff` | ok | updateHarrogath |
| Install_MoveCainNearHarrogathWaypoint | `0x0061e4f7` | 909 | memt_byte | 8d | `8d` | ok | e8 |
| Install_MoveCainNearHarrogathWaypoint | `0x0061e4f8` | 909 | MEMT_REF4 | 45 c0 8b c8 | `45 c0 8b c8` | ok | caller_usePlugYTownWest |
| Install_RemoveExperienceDiminushingReturn | `0x00613e42` | 955 | MEMC_REF4 | D2CompileTxtFile = call 006122f0 | `aa e4 ff ff` | ok | caller_modifExperienceBin |

## GlobalVariable.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_VariableOnRealm | `0x0043533b` | 137 | memt_byte | 81 | `81` | ok | e8 |
| Install_VariableOnRealm | `0x0043533c` | 137 | MEMT_REF4 | ec 00 04 00 | `ec 00 04 00` | ok | caller_BnetBtnPress114 |
| Install_VariableOnRealm | `0x00435340` | 137 | memt_byte | 00 | `00` | ok | 90 |
| Install_VariableOnRealm | `0x0042ffec` | 151 | MEMT_REF4 | b0 b9 00 00 | `b0 b9 00 00` | ok | caller_TCPIPBtnPress114 |
| Install_VariableOnRealm | `0x00430bc9` | 168 | memt_byte | ba | `ba` | ok | e8 |
| Install_VariableOnRealm | `0x00430bca` | 168 | MEMT_REF4 | 00 04 00 00 | `00 04 00 00` | ok | caller_SinglePlayerBtnPress |

## InfinityStash.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_MultiPageStash | `0x0054ac7f` | 1210 | MEMJ_REF4 | D2ItemSetPage = call 00628280 | `fd d5 0d 00` | ok | caller_carry1Limit_114 |
| Install_MultiPageStash | `0x0054b179` | 1221 | MEMJ_REF4 | D2ItemGetPage = call 00628250 | `d3 d0 0d 00` | ok | caller_carry1LimitSwap_114 |
| Install_MultiPageStash | `0x00563a89` | 1234 | MEMJ_REF4 | D2CanPutItemInInv = call 0063b950 | `c3 7e 0d 00` | ok | caller_carry1LimitWhenDrop_114 |
| Install_MultiPageStash | `0x0055cadd` | 1251 | memt_byte | 8b | `8b` | ok | e8 |
| Install_MultiPageStash | `0x0055cade` | 1251 | MEMT_REF4 | 7d fc 85 ff | `7d fc 85 ff` | ok | caller_carry1OutOfStash_114 |

## Interface_Skills.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_InterfaceSkills | `0x004ab7a5` | 160 | memt_byte | 5f | `5f` | ok | e9 |
| Install_InterfaceSkills | `0x004ab7a6` | 160 | MEMT_REF4 | 5e 5b c3 cc | `5e 5b c3 cc` | ok | caller_printSkillsPageBtns_111 |
| Install_InterfaceSkills | `0x004aace0` | 210 | memt_byte | b9 | `b9` | ok | e8 |
| Install_InterfaceSkills | `0x004aace1` | 210 | MEMT_REF4 | 83 10 00 00 | `83 10 00 00` | ok | caller_DontPrintSkillPointsRemaining_114 |
| Install_InterfaceSkills | `0x004abc1a` | 223 | memt_byte | c7 | `c7` | ok | e8 |
| Install_InterfaceSkills | `0x004abc1b` | 223 | MEMT_REF4 | 46 18 00 00 | `46 18 00 00` | ok | caller_skillsPageMouseDown_114 |
| Install_InterfaceSkills | `0x004abc1f` | 223 | memt_byte | 00 | `00` | ok | 90 |
| Install_InterfaceSkills | `0x004abc20` | 223 | memt_byte | 00 | `00` | ok | 90 |
| Install_InterfaceSkills | `0x004abc96` | 237 | MEMJ_REF4 | D2FreeWinMessage = call 00420290 | `f6 45 f7 ff` | ok | caller_skillsPageMouseUp |

## Interface_Stash.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_InterfaceStash | `0x0048f308` | 616 | MEMC_REF4 | D2LoadBuySelBtn = call 00454600 | `f4 52 fc ff` | ok | printBtns |
| Install_InterfaceStash | `0x0048f2e5` | 627 | MEMJ_REF4 | D2PrintString = call 00502320 | `37 30 07 00` | ok | printPageNumber |
| Install_InterfaceStash | `0x004925b8` | 638 | MEMC_REF4 | (DWORD)D2ClickOnStashButton = call 00489980 | `c4 73 ff ff` | ok | caller_manageBtnDown_114 |
| Install_InterfaceStash | `0x00489b63` | 649 | MEMC_REF4 | (DWORD)D2ClickOnStashButton = call 00489980 | `19 fe ff ff` | ok | caller_manageBtnUp_114 |
| Install_InterfaceStash | `0x00489ed5` | 660 | memt_byte | 8b | `8b` | ok | e9 |
| Install_InterfaceStash | `0x00489ed6` | 660 | MEMT_REF4 | e5 5d c3 cc | `e5 5d c3 cc` | ok | initBtnsStates_114 |
| Install_InterfaceStash | `0x00486774` | 684 | MEMJ_REF4 | D2InventoryGetFirstItem = call 0063b2c0 | `48 4b 1b 00` | ok | initGetNextItemForSet |
| Install_InterfaceStash | `0x00486807` | 695 | MEMJ_REF4 | D2UnitGetNextItem = call 0063dfa0 | `95 77 1b 00` | ok | getNextItemForSet |

## Interface_Stats.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_InterfaceStats | `0x004a8949` | 288 | memt_byte | 5f | `5f` | ok | e9 |
| Install_InterfaceStats | `0x004a894a` | 288 | MEMT_REF4 | 5e 5b 8b e5 | `5e 5b 8b e5` | ok | caller_printStatsPageBtns_114 |
| Install_InterfaceStats | `0x004a77d4` | 335 | MEMC_REF4 | D2GetClientPlayer = call 00463dd0 | `f8 c5 fb ff` | ok | caller_statsPageMouseDown_114 |
| Install_InterfaceStats | `0x004a7963` | 340 | MEMC_REF4 | D2GetClientPlayer = call 00463dd0 | `69 c4 fb ff` | ok | caller_statsPageMouseUp_114 |

## Language.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_LanguageManagement |  | 49 | not at a fixed address: mem_seek( (DWORD)D2GetLang + (version_D2Lang == V114d ? 0x4C : version |  |  |  |  |

## LoadPlayerData.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_LoadPlayerData | `0x0053447a` | 525 | memt_byte | 8b | `8b` | ok | e8 |
| Install_LoadPlayerData | `0x0053447b` | 525 | MEMT_REF4 | f8 85 ff 75 | `f8 85 ff 75` | ok | caller_LoadSPPlayerCustomData_114 |
| Install_LoadPlayerData | `0x0053447f` | 525 | memt_byte | 13 | `13` | ok | 90 |
| Install_LoadPlayerData | `0x00534572` | 552 | memt_byte | 83 | `83` | ok | e8 |
| Install_LoadPlayerData | `0x00534573` | 552 | MEMT_REF4 | 3f 00 74 1d | `3f 00 74 1d` | ok | caller_LoadMPPlayerCustomData_114 |
| Install_LoadPlayerData | `0x0047807e` | 571 | MEMJ_REF4 | D2FogGetSavePath = call 00407050 | `ce ef f8 ff` | ok | caller_SendSaveFiles_111 |
| Install_LoadPlayerData | `0x0053f114` | 582 | memt_byte | 8b | `8b` | ok | e8 |
| Install_LoadPlayerData | `0x0053f115` | 582 | MEMT_REF4 | 1e 0f b6 46 | `1e 0f b6 46` | ok | caller_ReceiveSaveFiles_114 |
| Install_LoadPlayerData | `0x0053f119` | 582 | memt_byte | 04 | `04` | ok | 90 |

## MainScreen.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_PrintPlugYVersion | `0x00433798` | 66 | memt_byte | b9 | `b9` | ok | e8 |
| Install_PrintPlugYVersion | `0x00433799` | 66 | MEMT_REF4 | 15 01 00 00 | `15 01 00 00` | ok | caller_printPlugYVersion114 |
| Install_VersionChange | `0x004337ea` | 130 | memt_byte | 8d | `8d` | ok | e8 |
| Install_VersionChange | `0x004337eb` | 130 | MEMT_REF4 | 55 c0 8b ce | `55 c0 8b ce` | ok | caller_VersionChange_114 |

## ModifMemory.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
|  |  | 20 | not at a fixed address: DWORD mem_seek(DWORD newPos) |  |  |  |  |

## NewInterfaces.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_NewInterfaces | `0x00455f24` | 381 | memt_byte | 53 | `53` | ok | e8 |
| Install_NewInterfaces | `0x00455f25` | 381 | MEMT_REF4 | 56 57 8b f9 | `56 57 8b f9` | ok | caller_resetSelected_114 |
| Install_NewInterfaces | `0x00457052` | 454 | MEMC_REF4 | D2PrintStatsPage = call 004a7d00 | `aa 0c 05 00` | ok | printCustomPage |
| Install_NewInterfaces | `0x00498636` | 465 | memt_byte | 6a | `6a` | ok | e8 |
| Install_NewInterfaces | `0x00498637` | 465 | MEMT_REF4 | 48 8d 45 b8 | `48 8d 45 b8` | ok | caller_DontPrintBorder_114 |
| Install_NewInterfaces | `0x004a7731` | 478 | memt_byte | 8d | `8d` | ok | e8 |
| Install_NewInterfaces | `0x004a7732` | 478 | MEMT_REF4 | 88 80 00 00 | `88 80 00 00` | ok | caller_mouseCustomPageLeftDown_114 |
| Install_NewInterfaces | `0x004a7736` | 478 | memt_byte | 00 | `00` | ok | 90 |
| Install_NewInterfaces | `0x004a78da` | 491 | memt_byte | a1 | `a1` | ok | e8 |
| Install_NewInterfaces | `0x004a78db` | 491 | MEMT_REF4 | ptWindowStartX = rel 00c4a137 | `58 28 7a 00` | ? | caller_mouseCustomPageLeftUp_114 |

## OthersFeatures.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
|  |  | 14 | not at a fixed address: mem_seek( offset_D2Game + 0x77080); |  |  |  |  |
| Install_ChangeResolution |  | 28 | not at a fixed address: mem_seek( offset_D2Client + 0x23ED); |  |  |  |  |
| Install_ChangeResolution |  | 31 | not at a fixed address: mem_seek( offset_D2Client + 0x23F7); |  |  |  |  |
| Install_ChangeResolution |  | 36 | not at a fixed address: mem_seek R7(D2gfx, 4B91, 4B91, 4B61, 0000, 0000, 0000, 0000); |  |  |  |  |
| Install_ChangeResolution |  | 39 | not at a fixed address: mem_seek R7(D2gfx, 4B96, 4B96, 4B66, 0000, 0000, 0000, 0000); |  |  |  |  |
| Install_ChangeResolution |  | 44 | not at a fixed address: mem_seek( offset_D2Gdi + 0x118F); |  |  |  |  |
| Install_ChangeResolution |  | 47 | not at a fixed address: mem_seek( offset_D2Gdi + 0x1199); |  |  |  |  |
| Install_Test2 |  | 104 | not at a fixed address: mem_seek( offset_D2Game + 0x1253C); |  |  |  |  |

## PlayerCustomData.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_PlayerCustomData |  | 308 | not at a fixed address: mem_seek(version_D2Client == V114d ? offset_D2Common + 0x221FDD : vers |  |  |  |  |
| Install_PlayerCustomData | `0x005978f3` | 351 | MEMC_REF4 | D2GameGetObject = call 00552f60 | `69 b6 fb ff` | ok | caller_updateItem_114 |
| Install_PlayerCustomData | `0x00597943` | 355 | MEMC_REF4 | D2GameGetObject = call 00552f60 | `19 b6 fb ff` | ok | caller_updateItem_114 |
| Install_PlayerCustomData | `0x00539a20` | 362 | memt_byte | 5f | `5f` | ok | e8 |
| Install_PlayerCustomData | `0x00539a21` | 362 | MEMT_REF4 | 5e 33 c0 5b | `5e 33 c0 5b` | ok | caller_updateClientPlayerOnLoading_114 |
| Install_PlayerCustomData | `0x006220dd` | 395 | MEMJ_REF4 | D2FreeMem = call 0040b480 | `9f 93 de ff` | ok | free_PlayerCustomData |
| Install_PlayerCustomData | `0x00555b34` | 406 | MEMJ_REF4 | D2UnitGetNextItem = call 0063dfa0 | `68 84 0e 00` | ok | callerServer_getNextItemToFree_114 |
| Install_PlayerCustomData | `0x00466d02` | 417 | MEMJ_REF4 | D2UnitGetNextItem = call 0063dfa0 | `9a 72 1d 00` | ok | callerClient_getNextItemToFree_114 |
| Install_PlayerCustomData | `0x0063adb5` | 430 | memt_byte | 0e | `0e` | ok | 07 |

## PlugYFiles.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_PlugYFiles | `0x00419369` | 137 | memt_byte | 8d | `8d` | ok | 90 |
| Install_PlugYFiles | `0x0041936a` | 137 | memt_byte | 85 | `85` | ok | e8 |
| Install_PlugYFiles | `0x0041936b` | 137 | MEMT_REF4 | f8 fe ff ff | `f8 fe ff ff` | ok | caller_isModFile_114 |
| Install_PlugYImagesFiles | `0x0049692f` | 241 | MEMC_REF4 | D2LoadResImage = call 004520c0 | `8d b7 fb ff` | ok | caller_loadCustomImages_114 |
| Install_PlugYImagesFiles | `0x00456ded` | 258 | MEMC_REF4 | D2FreeResImages = call 00496990 | `9f fb 03 00` | ok | caller_freeCustomImages_114 |
| Install_PlugYTxtFiles | `0x0065a560` | 351 | MEMC_REF4 | D2LoadSuperuniques = call 006552e0 | `7c ad ff ff` | ok | caller_loadTxtFiles |
| Install_PlugYTxtFiles | `0x0065a1c8` | 364 | MEMJ_REF4 | D2Fog10212 = call 006bd0b0 | `e4 2e 06 00` | ok | caller_freeTxtFiles |
| Install_PlugYTxtFiles | `0x006122a2` | 378 | memt_byte | 8d | `8d` | ok | 90 |
| Install_PlugYTxtFiles | `0x006122a3` | 378 | memt_byte | 85 | `85` | ok | e8 |
| Install_PlugYTxtFiles | `0x006122a4` | 378 | MEMT_REF4 | f8 fe ff ff | `f8 fe ff ff` | ok | caller_compileExcel_114 |

## SavePath.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_ChangingSavePath | `0x004071a6` | 170 | memt_byte | 83 | `83` | ok | e8 |
| Install_ChangingSavePath | `0x004071a7` | 170 | MEMT_REF4 | f8 ff 75 05 | `f8 ff 75 05` | ok | changeSavePath_114 |
| Install_ChangingSavePath | `0x004071e9` | 200 | memt_byte | 53 | `53` | ok | eb |
| Install_ChangingSavePath | `0x004071ea` | 200 | memt_byte | 6a | `6a` | ok | 10 |
| Install_ChangingSavePath | `0x004071eb` | 200 | memt_byte | 01 | `01` | ok | 90 |

## SavePlayerData.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_SavePlayerData | `0x005324ec` | 719 | MEMC_REF4 | D2SaveSPChar = call 00532240 | `50 fd ff ff` | ok | caller_SaveSPPlayerCustomData_114 |
| Install_SavePlayerData | `0x00532398` | 744 | memt_byte | 8b | `8b` | ok | 90 |
| Install_SavePlayerData | `0x00532399` | 744 | memt_byte | bd | `bd` | ok | e8 |
| Install_SavePlayerData | `0x0053239a` | 744 | MEMT_REF4 | f8 df ff ff | `f8 df ff ff` | ok | caller_SendSaveFilesToSave_114 |
| Install_SavePlayerData | `0x0052e13e` | 762 | memt_byte | 8b | `8b` | ok | 90 |
| Install_SavePlayerData | `0x0052e13f` | 762 | memt_byte | 8e | `8e` | ok | e8 |
| Install_SavePlayerData | `0x0052e140` | 762 | MEMT_REF4 | 7c 01 00 00 | `7c 01 00 00` | ok | caller_ManageNextPacketToSend |
| Install_SavePlayerData | `0x0044c70d` | 782 | MEMC_REF4 | D2ReceivePacket = call 0045c850 | `3f 01 01 00` | ok | caller_ReceivedSaveFilesToSave_114 |
| Install_SavePlayerData | `0x0045c565` | 809 | memt_byte | 81 | `81` | ok | e8 |
| Install_SavePlayerData | `0x0045c566` | 809 | MEMT_REF4 | f9 55 aa 55 | `f9 55 aa 55` | ok | caller_SaveMPPlayerCustomData_111 |
| Install_SavePlayerData | `0x0045c56a` | 809 | memt_byte | aa | `aa` | ok | 90 |

## SkillPerLevelUp.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_SkillPerLevelUp | `0x005709d1` | 46 | MEMJ_REF4 | V2AddPlayerStat = call 006272b0 | `db 68 0b 00` | ok | caller_changeSkillPerLevelUp_114 |

## StatPerLevelUp.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_StatPerLevelUp | `0x005709c6` | 44 | MEMJ_REF4 | V2AddPlayerStat = call 006272b0 | `e6 68 0b 00` | ok | caller_changeStatPerLevelUp_114 |

## StatsPoints.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_StatsPoints | `0x004a7ffb` | 359 | memt_byte | 8b | `8b` | ok | eb |
| Install_StatsPoints | `0x004a7ffc` | 359 | memt_byte | 4d | `4d` | ok | V8(D2Client, 12, 12, 13, 13, 13, 13, 13, 13, 12) |
| Install_StatsPoints | `0x004a7ffd` | 359 | memt_byte | f8 | `f8` | ok | 90 |
| Install_StatsPoints | `0x004a808c` | 374 | MEMJ_REF4 | D2PrintImage = call 004f6480 | `f0 e3 04 00` | ok | caller_printUnassignStatsBtn |
| Install_StatsPoints | `0x004a77e4` | 384 | memt_byte | 74 | `74` | ok | 90 |
| Install_StatsPoints | `0x004a77e5` | 384 | memt_byte | 62 | `62` | ok | 90 |
| Install_StatsPoints | `0x004a7863` | 398 | memt_byte | 8b | `8b` | ok | e8 |
| Install_StatsPoints | `0x004a7864` | 398 | MEMT_REF4 | 45 08 8d 0c | `45 08 8d 0c` | ok | caller_pushDown_114 |
| Install_StatsPoints | `0x004a7868` | 398 | memt_byte | c5 | `c5` | ok | 90 |
| Install_StatsPoints | `0x004a7869` | 398 | memt_dword | 00 00 00 00 | `00 00 00 00` | ok | 90909090 |
| Install_StatsPoints | `0x004a7976` | 440 | memt_byte | 0f | `0f` | ok | 90 |
| Install_StatsPoints | `0x004a7977` | 440 | memt_byte | 84 | `84` | ok | 90 |
| Install_StatsPoints | `0x004a7978` | 440 | memt_dword | bb 00 00 00 | `bb 00 00 00` | ok | 90909090 |
| Install_StatsPoints | `0x004a79f2` | 453 | memt_byte | 66 | `66` | ok | e8 |
| Install_StatsPoints | `0x004a79f3` | 453 | MEMT_REF4 | 85 c0 7c 07 | `85 c0 7c 07` | ok | caller_UnassignStats |
| Install_StatsPoints | `0x004a7a29` | 486 | memt_byte | b1 | `b1` | ok | e8 |
| Install_StatsPoints | `0x004a7a2a` | 486 | MEMT_REF4 | 3a 66 0b 16 | `3a 66 0b 16` | ok | caller_setValue_114 |
| Install_StatsLimitShiftClick | `0x004a79ec` | 533 | memt_byte | ff | `ff` | ok | 90 |
| Install_StatsLimitShiftClick | `0x004a79ed` | 533 | memt_byte | 15 | `15` | ok | e8 |
| Install_StatsLimitShiftClick | `0x004a79ee` | 533 | MEMD_REF4 | GetKeyState = pointer 006cc45c | `5c c4 6c 00` | ok | caller_LimitShift_111 |

## UberQuest.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_UberQuest | `0x006e11d0` | 473 | MEMT_DWORD | D2OpenPandPortal = rel 00c46c64 | `90 5a 56 00` | ? | openPandPortal |
| Install_UberQuest | `0x006e11d4` | 473 | MEMT_DWORD | D2OpenPandFinalPortal = rel 00c46c78 | `a0 5a 56 00` | ? | openPandFinalPortal |
| Install_UberQuest | `0x0073d330` | 487 | MEMT_DWORD | D2UberBaalAI = rel 00d3a534 | `00 d2 5f 00` | ? | uberBaalAI |
| Install_UberQuest | `0x0073d340` | 489 | MEMT_DWORD | D2UberMephAI = rel 00d35504 | `c0 81 5f 00` | ? | uberMephAI |
| Install_UberQuest | `0x0073d350` | 491 | MEMT_DWORD | D2UberDiabloAI = rel 00d27144 | `f0 9d 5e 00` | ? | uberDiabloAI |
| Install_UberQuest | `0x0052d1dc` | 506 | MEMC_REF4 | V2Game235C0 = call 00542b40 | `60 59 01 00` | ok | (DWORD)caller_spawnUber |

## UpdateClient.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_UpdateClient | `0x0045ec99` | 110 | MEMT_REF4 | ce 00 00 00 | `ce 00 00 00` | ok | caller_handleClientUpdate_114 |

## UpdateServer.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_UpdateServer | `0x0054bd38` | 173 | memt_byte | c1 | `c1` | ok | 57 |
| Install_UpdateServer | `0x0054bd39` | 173 | memt_byte | ee | `ee` | ok | e8 |
| Install_UpdateServer | `0x0054bd3a` | 173 | MEMT_REF4 | 08 57 8b f8 | `08 57 8b f8` | ok | caller_handleServerUpdate_114 |

## WorldEvent.cpp

| Install | Address | Line | Write | The game's, as PlugY expects | The game's bytes | Check | PlugY writes |
|---|---|---|---|---|---|---|---|
| Install_WorldEvent | `0x005a4a4f` | 272 | MEMC_REF4 | V2SpawnSuperUnique = call 005a09e0 | `8d bf ff ff` | ok | (DWORD)caller_spawnDClone_114 |
| Install_WorldEvent | `0x00579667` | 283 | MEMJ_REF4 | D2TestFlags = call 006280a0 | `35 ea 0a 00` | ok | verifIfWEItem |
| Install_WorldEvent | `0x0052feed` | 294 | MEMC_REF4 | V2GetGameByClientID = call 0052e860 | `6f e9 ff ff` | ok | (DWORD)caller_WEManagement_114 |
| Install_WorldEvent | `0x0053f2d2` | 306 | MEMC_REF4 | D2AddClient = call 0052c550 | `7a d2 fe ff` | ok | caller_addClientForWE |
