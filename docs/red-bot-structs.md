# What the bot reads on red (#206, J2)

Most links in the unit, room and stat walks have the same layout. Three
exceptions matter before a controller can play.

* **NPC menus need repacking.** D2BS advances 39 bytes. On 3DS patch
  0014 aligns static pointers for relocation. The row is 44 bytes and
  its first callback moves from 0x12 to 0x14. Even the NPC id will be
  wrong after row zero if the controller walks the native table.
* **Item ownership needs a lookup.** The mercenary click path reads a
  pointer at item data +0x84. The entire red item record is 116 bytes.
  Resolve the inventory owner or fail the click. Never read past it.
* **Readiness needs a client check.** The server arm of the unit union
  has the expected update pointer. On the client its first byte is a
  sound flag. A nonzero word here can keep the controller waiting.

## How to read the measurements

I traced the reads in `tools/lab/src/d2bs/api` at 0edc8d3. The scripts
ask the lab's implementation of D2BS. The original C++ bot is not
running on the console. `10-game.ts` supplies the views, direct stat,
quest and pet reads and readiness checks. `20-unit.ts` walks units,
skills, inventories, menus and handlers. `30-game.ts` adds selection,
dialogs, equipment, party, handlers and base stats. `40-map.ts` walks
the dungeon and `90-probe.ts` samples unit buckets. This includes
conditional and diagnostic paths, irrespective of which character or
script would reach them. Arbitrary future address requests have no
fixed list of fields.

The left side uses the lab's `loadHeaders` in `headers.ts` on D2BS
37fafb093b61 (D2Structs.h and D2Ptrs.h), including array counts and
bit positions. For literal reads the expression in the controller sets
the width. Array widths below are the whole declared member. The code
reads three characters of the four-byte item code, up to 40 of the
level name, three 16-bit affix ids per array and nine enchantment bytes.
The hover message and automap cell fields include write destinations.

The right side comes from a temporary translation unit against
`build/redivivus/src/Source` after `tools/redivivus/source.sh`
(1aa07350f355 and patches 0001–0019). I ran a temporary case in
`scripts/docker.sh` with its redivivus-ctr image. No game link or run.
To repeat, include the defining headers from D2Common, D2Client,
Storm and globals, then emit the following pair for each named member
(including the full nested designator) and sizeof for each row type.

```cpp
static_assert(sizeof(void*) == 4);
#define FIELD(T, m) offsetof(T, m), sizeof(((T*)0)->m)
extern "C" const unsigned int results[] __attribute__((section(".probe"))) = {
    FIELD(D2UnitStrc, pPath), FIELD(D2NpcMenuOptions, nOptionCallback[0]),
    0, sizeof(D2NpcMenuOptions)
};
```

Compile with `arm-none-eabi-g++ -std=gnu++20 -march=armv6k -mfloat-abi=hard -mfpu=vfp -D__3DS__ -DD2_OS_LINUX=1 -DD2_ARCH_ARM32=1 -fpermissive -idirafter tools/redivivus/ctr-compat/include -include ctype.h -Ibuild/redivivus/src -I/opt/devkitpro/libctru/include -c`.
Extract with `arm-none-eabi-objcopy -O binary -j .probe` and read pairs
of little-endian 32-bit integers. The probe covered 67 types and 2,342
member expressions. For bitfields I measured the enclosing storage.
An absent row records a declaration search and a check of the enclosing
size or separate variables. There is no member to take offsetof on.

**Hex offset / decimal bytes** throughout. `=` means the same byte
range. `diff` means offset or width differs. `alias` means the client
uses another arm of a union. Equal storage alone cannot establish
meaning, pointer lifetime or availability at a particular address.
For example, the dialog selectable test uses a callback parameter,
the preset number uses Def and the collision room sizes use RECT's
right and bottom. Check those values during play.

## Fixed fields

| Controller | 1.14d | Red member | ARM | Result |
|---|---|---|---|---|
| UnitAny.dwType | 00/4 | D2UnitStrc.eUnitType | 00/4 | = |
| UnitAny.dwTxtFileNo | 04/4 | D2UnitStrc.nClassId | 04/4 | = |
| UnitAny.dwUnitId | 0c/4 | D2UnitStrc.nUnitGUID | 0c/4 | = |
| UnitAny.dwMode | 10/4 | D2UnitStrc.eAnimMode | 10/4 | = |
| UnitAny.pPlayerData | 14/4 | D2UnitStrc.pUnitData | 14/4 | = |
| UnitAny.pItemData | 14/4 | D2UnitStrc.pUnitData | 14/4 | = |
| UnitAny.pMonsterData | 14/4 | D2UnitStrc.pUnitData | 14/4 | = |
| UnitAny.pObjectData | 14/4 | D2UnitStrc.pUnitData | 14/4 | = |
| UnitAny.dwAct | 18/4 | D2UnitStrc.nAct | 18/1 | diff |
| UnitAny.pAct | 1c/4 | D2UnitStrc.pDrlgAct | 1c/4 | = |
| UnitAny.pPath | 2c/4 | D2UnitStrc.pPath | 2c/4 | = |
| UnitAny.pItemPath | 2c/4 | D2UnitStrc.pPath | 2c/4 | = |
| UnitAny.pStats | 5c/4 | D2UnitStrc.pStatsEx | 5c/4 | = |
| UnitAny.pInventory | 60/4 | D2UnitStrc.pInventory | 60/4 | = |
| UnitAny.pUpdateUnit | 70/4 | D2UnitStrc.uSideData.pClientSide.bUnitSfx | 70/1 | alias |
| UnitAny.dwOwnerType | 94/4 | D2UnitStrc.eOwnerType | 94/4 | = |
| UnitAny.dwOwnerId | 98/4 | D2UnitStrc.nOwnerGUID | 98/4 | = |
| UnitAny.pOMsg | a4/4 | D2UnitStrc.pHoverText | a4/4 | = |
| UnitAny.pInfo | a8/4 | D2UnitStrc.pSkillsList | a8/4 | = |
| UnitAny.dwFlags2 | c8/4 | D2UnitStrc.eUnitFlagsEx | c8/4 | = |
| UnitAny.pListNext | e4/4 | D2UnitStrc.pListNext | e4/4 | = |
| UnitAny.pRoomNext | e8/4 | D2UnitStrc.pRoomNext | e8/4 | = |
| PlayerData.szName | 00/16 | D2UnitDataPlayerStrc.szCharName | 00/16 | = |
| MonsterData.fNormal | 16/1 | D2UnitDataMonsterStrc.eMonsterType | 16/2 | diff |
| MonsterData.fChamp | 16/1 | D2UnitDataMonsterStrc.eMonsterType | 16/2 | diff |
| MonsterData.fBoss | 16/1 | D2UnitDataMonsterStrc.eMonsterType | 16/2 | diff |
| MonsterData.fMinion | 16/1 | D2UnitDataMonsterStrc.eMonsterType | 16/2 | diff |
| MonsterData.anEnchants | 1c/9 | D2UnitDataMonsterStrc.MonUModList | 1c/9 | = |
| MonsterData.wUniqueNo | 26/2 | D2UnitDataMonsterStrc.nBossNo | 26/2 | = |
| ObjectData.pTxt | 00/4 | D2UnitDataObjectStrc.pTxtObjectsLine | 00/4 | = |
| ObjectData.Type | 04/1 | D2UnitDataObjectStrc.nShrineId | 04/1 | = |
| ObjectData.ChestLocked | 04/1 | D2UnitDataObjectStrc.nShrineId | 04/1 | = |
| ObjectData.szOwner | 28/16 | D2UnitDataObjectStrc.szOwnerName | 28/16 | = |
| ItemData.dwQuality | 00/4 | D2UnitDataItemStrc.eQuality | 00/4 | = |
| ItemData.dwFlags | 18/4 | D2UnitDataItemStrc.dwItemFlags | 18/4 | = |
| ItemData.dwItemLevel | 2c/4 | D2UnitDataItemStrc.nItemLevel | 2c/4 | = |
| ItemData.wMagicPrefix | 38/6 | D2UnitDataItemStrc.wMagicPrefix | 38/6 | = |
| ItemData.wMagicSuffix | 3e/6 | D2UnitDataItemStrc.wMagicSuffix | 3e/6 | = |
| ItemData.BodyLocation | 44/1 | D2UnitDataItemStrc.eBodyLoc | 44/1 | = |
| ItemData.ItemLocation | 45/1 | D2UnitDataItemStrc.ePage | 45/1 | = |
| ItemData.bInvGfxIdx | 49/1 | D2UnitDataItemStrc.bVariant | 49/1 | = |
| ItemData.pOwnerInventory | 5c/4 | D2UnitDataItemStrc.sInvNode.pInventory | 5c/4 | = |
| ItemData.pNextInvItem | 64/4 | D2UnitDataItemStrc.sInvNode.pNextItem | 64/4 | = |
| ItemData.GameLocation | 68/1 | D2UnitDataItemStrc.sInvNode.eInventoryGrid | 68/1 | = |
| ItemData.NodePage | 69/1 | D2UnitDataItemStrc.sInvNode.eInventoryGridType | 69/1 | = |
| ItemData.pOwner | 84/4 | — | — | absent |
| ItemTxt.szCode | 80/4 | D2ItemsTxt.dwCode | 80/4 | = |
| ItemTxt.xSize | 10f/1 | D2ItemsTxt.bInvWidth | 10f/1 | = |
| ItemTxt.ySize | 110/1 | D2ItemsTxt.bInvHeight | 110/1 | = |
| ItemTxt.nType | 11e/1 | D2ItemsTxt.wType | 11e/2 | diff |
| ObjectTxt.szName | 00/64 | D2ObjectsTxt.Name | 00/64 | = |
| ObjectTxt.nAutoMap | 1bc/4 | D2ObjectsTxt.AutoMap | 1bc/4 | = |
| Path.xPos | 02/2 | D2DynamicPathStrc.Coords.tSubtile.nPosX | 02/2 | = |
| Path.yPos | 06/2 | D2DynamicPathStrc.Coords.tSubtile.nPosY | 06/2 | = |
| Path.xTarget | 10/2 | D2DynamicPathStrc.tTargetCoord.nX | 10/2 | = |
| Path.yTarget | 12/2 | D2DynamicPathStrc.tTargetCoord.nY | 12/2 | = |
| Path.pRoom1 | 1c/4 | D2DynamicPathStrc.pRoom | 1c/4 | = |
| Path.bDirection | 64/1 | D2DynamicPathStrc.nDirection | 64/1 | = |
| ItemPath.dwPosX | 0c/4 | D2StaticPathStrc.nPosX | 0c/4 | = |
| ItemPath.dwPosY | 10/4 | D2StaticPathStrc.nPosY | 10/4 | = |
| ObjectPath.pRoom1 | 00/4 | D2StaticPathStrc.pRoom | 00/4 | = |
| ObjectPath.dwPosX | 0c/4 | D2StaticPathStrc.nPosX | 0c/4 | = |
| ObjectPath.dwPosY | 10/4 | D2StaticPathStrc.nPosY | 10/4 | = |
| Inventory.pOwner | 08/4 | D2InventoryStrc.pOwner | 08/4 | = |
| Inventory.pFirstItem | 0c/4 | D2InventoryStrc.pFirstItem | 0c/4 | = |
| Inventory.dwItemCount | 28/4 | D2InventoryStrc.nItemCount | 28/4 | = |
| Info.pFirstSkill | 04/4 | D2SkillListStrc.pFirstSkill | 04/4 | = |
| Info.pLeftSkill | 08/4 | D2SkillListStrc.pLeftSkill | 08/4 | = |
| Info.pRightSkill | 0c/4 | D2SkillListStrc.pRightSkill | 0c/4 | = |
| Skill.pSkillInfo | 00/4 | D2SkillStrc.pRecord | 00/4 | = |
| Skill.pNextSkill | 04/4 | D2SkillStrc.pNext | 04/4 | = |
| Skill.dwSkillLevel | 28/4 | D2SkillStrc.nLevel | 28/4 | = |
| Skill.IsCharge | 3c/4 | D2SkillStrc.bItemSkill | 3c/4 | = |
| StatList.pUnit | 04/4 | D2StatListStrc.pUnitAttached | 04/4 | = |
| StatList.dwUnitType | 08/4 | D2StatListStrc.eOwnerType | 08/4 | = |
| StatList.dwUnitId | 0c/4 | D2StatListStrc.nOwnerGUID | 0c/4 | = |
| StatList.dwFlags | 10/4 | D2StatListStrc.nFlags | 10/4 | = |
| StatList.StatVec | 24/8 | D2StatListStrc.sBaseStats | 24/8 | = |
| StatVector.pStats | 00/4 | D2StatInfoStrc.pStatInfo | 00/4 | = |
| StatVector.wCount | 04/2 | D2StatInfoStrc.wStatCount | 04/2 | = |
| Act.dwMapSeed | 0c/4 | D2DrlgActStrc.dwInitSeed | 0c/4 | = |
| Act.pRoom1 | 10/4 | D2DrlgActStrc.pRoom | 10/4 | = |
| Act.dwAct | 14/4 | D2DrlgActStrc.nActNo | 14/1 | diff |
| Act.pMisc | 48/4 | D2DrlgActStrc.pDrlg | 48/4 | = |
| ActMisc.dwStaffTombLevel | 94/4 | D2DrlgStrc.nStaffTombLevel | 94/4 | = |
| ActMisc.pAct | 46c/4 | D2DrlgStrc.pAct | 46c/4 | = |
| ActMisc.pMemPool | 478/4 | D2DrlgStrc.pMemoryPool | 478/4 | = |
| ActMisc.pLevelFirst | 47c/4 | D2DrlgStrc.pLevel | 47c/4 | = |
| Room1.pRoom2 | 10/4 | D2RoomStrc.pRoomEx | 10/4 | = |
| Room1.Coll | 20/4 | D2RoomStrc.pCollisionGrid | 20/4 | = |
| Room1.dwXStart | 4c/4 | D2RoomStrc.sCoords.dwXStart | 4c/4 | = |
| Room1.dwYStart | 50/4 | D2RoomStrc.sCoords.dwYStart | 50/4 | = |
| Room1.dwXSize | 54/4 | D2RoomStrc.sCoords.dwXSize | 54/4 | = |
| Room1.dwYSize | 58/4 | D2RoomStrc.sCoords.dwYSize | 58/4 | = |
| Room1.pUnitFirst | 74/4 | D2RoomStrc.pUnitList | 74/4 | = |
| Room1.pRoomNext | 7c/4 | D2RoomStrc.pDrlgRoomNext | 7c/4 | = |
| Room2.pRoom2Near | 08/4 | D2RoomExStrc.ppDrlgRoomsExNear | 08/4 | = |
| Room2.pType2Info | 20/4 | D2RoomExStrc.pRoomExData | 20/4 | = |
| Room2.pRoom2Next | 24/4 | D2RoomExStrc.pRoomExNext | 24/4 | = |
| Room2.dwRoomsNear | 2c/4 | D2RoomExStrc.nDrlgRoomsExNearCount | 2c/4 | = |
| Room2.pRoom1 | 30/4 | D2RoomExStrc.pRoom | 30/4 | = |
| Room2.dwPosX | 34/4 | D2RoomExStrc.sCoords.WorldPosition.x | 34/4 | = |
| Room2.dwPosY | 38/4 | D2RoomExStrc.sCoords.WorldPosition.y | 38/4 | = |
| Room2.dwSizeX | 3c/4 | D2RoomExStrc.sCoords.WorldSize.x | 3c/4 | = |
| Room2.dwSizeY | 40/4 | D2RoomExStrc.sCoords.WorldSize.y | 40/4 | = |
| Room2.dwPresetType | 48/4 | D2RoomExStrc.nPresetType | 48/4 | = |
| Room2.pRoomTiles | 4c/4 | D2RoomExStrc.pRoomTileNodes | 4c/4 | = |
| Room2.pLevel | 58/4 | D2RoomExStrc.pLevel | 58/4 | = |
| Room2.pPreset | 5c/4 | D2RoomExStrc.pPresetUnit | 5c/4 | = |
| RoomTile.pRoom2 | 00/4 | D2DrlgRoomExRoomTileNodeStrc.pRoomEx | 00/4 | = |
| RoomTile.pNext | 04/4 | D2DrlgRoomExRoomTileNodeStrc.pRoomTileNext | 04/4 | = |
| RoomTile.nNum | 10/4 | D2DrlgRoomExRoomTileNodeStrc.pLvlWarpTxt | 10/4 | = |
| CollMap.dwPosGameX | 00/4 | D2RoomCollisionGridStrc.sCoords.dwXStart | 00/4 | = |
| CollMap.dwPosGameY | 04/4 | D2RoomCollisionGridStrc.sCoords.dwYStart | 04/4 | = |
| CollMap.dwSizeGameX | 08/4 | D2RoomCollisionGridStrc.sCoords.dwXSize | 08/4 | = |
| CollMap.dwSizeGameY | 0c/4 | D2RoomCollisionGridStrc.sCoords.dwYSize | 0c/4 | = |
| CollMap.dwPosRoomX | 10/4 | D2RoomCollisionGridStrc.sCoords.sTileRect.left | 10/4 | = |
| CollMap.dwPosRoomY | 14/4 | D2RoomCollisionGridStrc.sCoords.sTileRect.top | 14/4 | = |
| CollMap.dwSizeRoomX | 18/4 | D2RoomCollisionGridStrc.sCoords.sTileRect.right | 18/4 | = |
| CollMap.dwSizeRoomY | 1c/4 | D2RoomCollisionGridStrc.sCoords.sTileRect.bottom | 1c/4 | = |
| CollMap.pMapStart | 20/4 | D2RoomCollisionGridStrc.pMapStart | 20/4 | = |
| PresetUnit._1 | 00/4 | D2PresetUnitStrc.nMode | 00/4 | = |
| PresetUnit.dwTxtFileNo | 04/4 | D2PresetUnitStrc.nClassId | 04/4 | = |
| PresetUnit.dwPosX | 08/4 | D2PresetUnitStrc.nPosX | 08/4 | = |
| PresetUnit.pPresetNext | 0c/4 | D2PresetUnitStrc.pPresetUnitNext | 0c/4 | = |
| PresetUnit.dwType | 14/4 | D2PresetUnitStrc.eType | 14/4 | = |
| PresetUnit.dwPosY | 18/4 | D2PresetUnitStrc.nPosY | 18/4 | = |
| Level.pRoom2First | 10/4 | D2DrlgLevelStrc.pRoomExFirst | 10/4 | = |
| Level.dwPosX | 1c/4 | D2DrlgLevelStrc.sCoordinatesAndSize.WorldPosition.x | 1c/4 | = |
| Level.dwPosY | 20/4 | D2DrlgLevelStrc.sCoordinatesAndSize.WorldPosition.y | 20/4 | = |
| Level.dwSizeX | 24/4 | D2DrlgLevelStrc.sCoordinatesAndSize.WorldSize.x | 24/4 | = |
| Level.dwSizeY | 28/4 | D2DrlgLevelStrc.sCoordinatesAndSize.WorldSize.y | 28/4 | = |
| Level.pNextLevel | 1ac/4 | D2DrlgLevelStrc.pLevelNext | 1ac/4 | = |
| Level.pMisc | 1b4/4 | D2DrlgLevelStrc.pDrlg | 1b4/4 | = |
| Level.dwLevelNo | 1d0/4 | D2DrlgLevelStrc.eD2LevelId | 1d0/4 | = |
| LevelTxt.szName | f5/40 | D2LevelsTxt.LevelName | f5/40 | = |
| AutomapLayer2.nLayerNo | 08/4 | D2LevelDefsTxt.Layer | 08/4 | = |
| AutomapLayer.pObjects | 10/4 | D2AutomapLayerStrc.pObjects | 10/4 | = |
| AutomapCell.nCellNo | 04/2 | D2AutomapCellStrc.nCellNo | 04/2 | = |
| AutomapCell.xPixel | 06/2 | D2AutomapCellStrc.xPixel | 06/2 | = |
| AutomapCell.yPixel | 08/2 | D2AutomapCellStrc.yPixel | 08/2 | = |
| RosterUnit.szName | 00/16 | D2RosterStrc.szRosterName | 00/16 | = |
| RosterUnit.dwUnitId | 10/4 | D2RosterStrc.nRosterGUID | 10/4 | = |
| RosterUnit.dwPartyLife | 14/4 | D2RosterStrc.nHpPercent | 14/4 | = |
| RosterUnit.dwClassId | 1c/4 | D2RosterStrc.nCharType | 1c/4 | = |
| RosterUnit.wLevel | 20/2 | D2RosterStrc.nUnitLevel | 20/2 | = |
| RosterUnit.wPartyId | 22/2 | D2RosterStrc.nPartyId | 22/2 | = |
| RosterUnit.dwLevelId | 24/4 | D2RosterStrc.eLevelId | 24/4 | = |
| RosterUnit.Xpos | 28/4 | D2RosterStrc.nX | 28/4 | = |
| RosterUnit.Ypos | 2c/4 | D2RosterStrc.nY | 2c/4 | = |
| RosterUnit.dwPartyFlags | 30/4 | D2RosterStrc.nPartyState | 30/4 | = |
| RosterUnit.pNext | 80/4 | D2RosterStrc.pNext | 80/4 | = |
| BnetData.szAccountName | 8d/48 | D2IniConfigStrc.szLastBnetAccount | 8d/24 | diff |
| BnetData.szPlayerName | bd/24 | D2IniConfigStrc.szNAME | bd/24 | = |
| BnetData.szRealmName | d5/8 | D2IniConfigStrc.szREALM | d5/24 | diff |
| BnetData.nCharFlags | 1ef/1 | D2IniConfigStrc.eCTEMP_eD2PlayerStatus | 1ef/2 | diff |
| BnetData.nMaxDiff | 1f0/1 | D2IniConfigStrc.eCTEMP_eD2PlayerStatus | 1ef/2 | diff |
| BnetData.szRealmName2 | 22d/24 | D2IniConfigStrc.szCharacterRealm | 22d/24 | = |
| BnetData.ladderflag | 3c2/1 | D2IniConfigStrc.isLadder | 3c2/1 | = |
| GameStructInfo.szGameName | 1f/24 | D2IniConfigStrc.szGAMENAME | 1f/24 | = |
| GameStructInfo.szGameServerIp | 37/86 | D2IniConfigStrc.szSERVERIP | 37/24 | diff |
| GameStructInfo.szGamePassword | 245/24 | D2IniConfigStrc.szGamePassword | 245/24 | = |
| InventoryLayout.Left | 04/4 | D2InventoryLayout.left | 04/4 | = |
| InventoryLayout.Top | 0c/4 | D2InventoryLayout.top | 0c/4 | = |
| InventoryLayout.SlotPixelWidth | 14/1 | D2InventoryLayout.SlotPixelWidth | 14/1 | = |
| InventoryLayout.SlotPixelHeight | 15/1 | D2InventoryLayout.SlotPixelHeigth | 15/1 | = |
| NPCMenu.dwNPCClassId | 00/4 | D2NpcMenuOptions.nNpcId | 00/4 | = |
| NPCMenu.wEntryId1 | 08/2 | D2NpcMenuOptions.nOptionStringId[0] | 08/2 | = |
| NPCMenu.wEntryId2 | 0a/2 | D2NpcMenuOptions.nOptionStringId[1] | 0a/2 | = |
| NPCMenu.wEntryId3 | 0c/2 | D2NpcMenuOptions.nOptionStringId[2] | 0c/2 | = |
| NPCMenu.wEntryId4 | 0e/2 | D2NpcMenuOptions.nOptionStringId[3] | 0e/2 | = |
| NPCMenu.dwEntryFunc1 | 12/4 | D2NpcMenuOptions.nOptionCallback[0] | 14/4 | diff |
| NPCMenu.dwEntryFunc2 | 16/4 | D2NpcMenuOptions.nOptionCallback[1] | 18/4 | diff |
| NPCMenu.dwEntryFunc3 | 1a/4 | D2NpcMenuOptions.nOptionCallback[2] | 1c/4 | diff |
| NPCMenu.dwEntryFunc4 | 1e/4 | D2NpcMenuOptions.nOptionCallback[3] | 20/4 | diff |
| TransactionDialogsInfo_t.numLines | 50/4 | D2DialogStrc.nSubCounter | 50/4 | = |
| TransactionDialogsInfo_t.dialogLines | 68/2720 | D2DialogStrc.aStringData | 68/2720 | = |
| TransactionDialogsLine_t.text | 00/240 | D2DialogStringData.szString | 00/240 | = |
| TransactionDialogsLine_t.handler | 108/4 | D2DialogStringData.fpOnClick | 108/4 | = |
| TransactionDialogsLine_t.bMaybeSelectable | 10c/4 | D2DialogStringData.nCallbackParam | 10c/4 | = |
| WindowHandlerHashTable.table | 00/4 | — | — | absent |
| WindowHandlerHashTable.length | 04/4 | — | — | absent |
| WindowHandlerList.unk_0 | 00/4 | D2SevtTypeEntryStrc.dwType | 00/4 | = |
| WindowHandlerList.hWnd | 04/4 | D2SevtTypeEntryStrc.dwSubType | 04/4 | = |
| WindowHandlerList.msgHandlers | 0c/4 | D2SevtTypeEntryStrc.pHandlerTable | 0c/4 | = |
| WindowHandlerList.next | 10/4 | D2SevtTypeEntryStrc.pNext | 10/4 | = |
| MessageHandlerHashTable.table | 00/4 | D2SevtHandlerTableStrc.pBuckets | 00/4 | = |
| MessageHandlerHashTable.length | 04/4 | D2SevtHandlerTableStrc.nBucketCount | 04/4 | = |
| MessageHandlerList.message | 00/4 | D2SevtHandlerNodeStrc.dwKey | 00/4 | = |
| MessageHandlerList.unk_4 | 04/4 | D2SevtHandlerNodeStrc.nPriority | 04/4 | = |
| MessageHandlerList.handler | 08/4 | D2SevtHandlerNodeStrc.pfnHandler | 08/4 | = |
| MessageHandlerList.next | 0c/4 | D2SevtHandlerNodeStrc.pNext | 0c/4 | = |
| StatList.SetStatVec | 48/8 | D2StatListExStrc.sFullStats | 48/8 | = |
| StatList.active | 3c/4 | D2StatListExStrc.pActiveHead | 3c/4 | = |
| StatList.inactive | 40/4 | D2StatListExStrc.pInactiveHead | 40/4 | = |
| StatList.owner | 44/4 | D2StatListExStrc.pOwner | 44/4 | = |
| StatList.states | 58/4 | D2StatListExStrc.pStateFlags | 58/4 | = |
| StatList.state | 14/4 | D2StatListStrc.eState | 14/4 | = |
| StatList.previous | 2c/4 | D2StatListStrc.pPrevLink | 2c/4 | = |
| Stat.sub | 00/2 | D2StatStrc.uKey.sKey.wSubIndex | 00/2 | = |
| Stat.stat | 02/2 | D2StatStrc.uKey.sKey.wStatIndex | 02/2 | = |
| Stat.value | 04/4 | D2StatStrc.nStatValue | 04/4 | = |
| Stat.key | 00/4 | D2StatStrc.uKey | 00/4 | = |
| Pet.id | 08/4 | D2RosterPetStrc.nRosterGUID | 08/4 | = |
| Pet.owner | 0c/4 | D2RosterPetStrc.nOwnerGUID | 0c/4 | = |
| Pet.hp | 1c/4 | D2RosterPetStrc.nHpPercent | 1c/4 | = |
| Pet.next | 30/4 | D2RosterPetStrc.pNext | 30/4 | = |
| Inventory.signature | 00/4 | D2InventoryStrc.nSignatureMagic | 00/4 | = |
| SkillInfo.id | 00/2 | D2SkillsTxt.skill | 00/2 | = |
| QuestInfo.buffer | 00/4 | D2BitBufferStrc.pBuffer | 00/4 | = |
| Room2Preset.number | 00/4 | D2DrlgRoomExDataPreset.Def | 00/4 | = |
| Warp.id | 00/4 | D2LvlWarpTxt.Id | 00/4 | = |
| DataTables.states | c4/4 | D2DataTableTxtStrc.nTxtStatesSize | c4/4 | = |
| DataTables.costs | bcc/4 | D2DataTableTxtStrc.pTxtItemStatCost | bcc/4 | = |
| DataTables.costCount | bd4/4 | D2DataTableTxtStrc.nTxtItemStatCostSize | bd4/4 | = |
| ItemStatCost.flagsByte | 05/1 | D2ItemStatCostTxt.aItemStatFlags | 04/4 | diff |
| ItemStatCost.shift | 18/1 | D2ItemStatCostTxt.valshift | 18/1 | = |
| ItemStatCost.min | 2c/4 | D2ItemStatCostTxt.minaccr | 2c/4 | = |
| Collision.cells | 24/2 | D2RoomCollisionGridStrc.aMap | 24/2 | = |
| UI.0 | 00/4 | D2UIFlagStrc.Game | 00/4 | = |
| UI.1 | 04/4 | D2UIFlagStrc.Inventory | 04/4 | = |
| UI.2 | 08/4 | D2UIFlagStrc.CharStat | 08/4 | = |
| UI.3 | 0c/4 | D2UIFlagStrc.QuickSkill | 0c/4 | = |
| UI.4 | 10/4 | D2UIFlagStrc.Skill | 10/4 | = |
| UI.5 | 14/4 | D2UIFlagStrc.ChatInput | 14/4 | = |
| UI.6 | 18/4 | D2UIFlagStrc.EquipmentPane | 18/4 | = |
| UI.7 | 1c/4 | D2UIFlagStrc.NewSkill | 1c/4 | = |
| UI.8 | 20/4 | D2UIFlagStrc.NpcMenu | 20/4 | = |
| UI.9 | 24/4 | D2UIFlagStrc.EscMenu | 24/4 | = |
| UI.10 | 28/4 | D2UIFlagStrc.Automap | 28/4 | = |
| UI.11 | 2c/4 | D2UIFlagStrc.ConfigControls | 2c/4 | = |
| UI.12 | 30/4 | D2UIFlagStrc.NpcShop | 30/4 | = |
| UI.13 | 34/4 | D2UIFlagStrc.AltShowItems | 34/4 | = |
| UI.14 | 38/4 | D2UIFlagStrc.Cash | 38/4 | = |
| UI.15 | 3c/4 | D2UIFlagStrc.Quest | 3c/4 | = |
| UI.16 | 40/4 | D2UIFlagStrc.PartyPane | 40/4 | = |
| UI.17 | 44/4 | D2UIFlagStrc.QuestLogButton | 44/4 | = |
| UI.18 | 48/4 | D2UIFlagStrc.StatusArea | 48/4 | = |
| UI.19 | 4c/4 | D2UIFlagStrc.PartyIcons | 4c/4 | = |
| UI.20 | 50/4 | D2UIFlagStrc.WaypointMenu | 50/4 | = |
| UI.21 | 54/4 | D2UIFlagStrc.MiniPanel | 54/4 | = |
| UI.22 | 58/4 | D2UIFlagStrc.PartyMenu | 58/4 | = |
| UI.23 | 5c/4 | D2UIFlagStrc.TradePrompt | 5c/4 | = |
| UI.24 | 60/4 | D2UIFlagStrc.MessageLog | 60/4 | = |
| UI.25 | 64/4 | D2UIFlagStrc.StashMenu | 64/4 | = |
| UI.26 | 68/4 | D2UIFlagStrc.CubeMenu | 68/4 | = |
| UI.27 | 6c/4 | D2UIFlagStrc.SteegStone | 6c/4 | = |
| UI.28 | 70/4 | D2UIFlagStrc.GuildVault | 70/4 | = |
| UI.29 | 74/4 | D2UIFlagStrc._x1D | 74/4 | = |
| UI.30 | 78/4 | D2UIFlagStrc._x1E | 78/4 | = |
| UI.31 | 7c/4 | D2UIFlagStrc.FullBelt | 7c/4 | = |
| UI.32 | 80/4 | D2UIFlagStrc._x20 | 80/4 | = |
| UI.33 | 84/4 | D2UIFlagStrc.HelpMenu | 84/4 | = |
| UI.34 | 88/4 | D2UIFlagStrc.HelpScreenRedButton | 88/4 | = |
| UI.35 | 8c/4 | D2UIFlagStrc.HireIcons | 8c/4 | = |
| UI.36 | 90/4 | D2UIFlagStrc.MercMenu | 90/4 | = |
| UI.37 | 94/4 | D2UIFlagStrc.UnusedScroll | 94/4 | = |
| BodyClick.0 | 00/4 | D2BodyClickTable.NONE | 00/4 | = |
| BodyClick.1 | 04/4 | D2BodyClickTable.head | 04/4 | = |
| BodyClick.2 | 08/4 | D2BodyClickTable.neck | 08/4 | = |
| BodyClick.3 | 0c/4 | D2BodyClickTable.torso | 0c/4 | = |
| BodyClick.4 | 10/4 | D2BodyClickTable.rightArm | 10/4 | = |
| BodyClick.5 | 14/4 | D2BodyClickTable.leftArm | 14/4 | = |
| BodyClick.6 | 18/4 | D2BodyClickTable.rightRing | 18/4 | = |
| BodyClick.7 | 1c/4 | D2BodyClickTable.leftRing | 1c/4 | = |
| BodyClick.8 | 20/4 | D2BodyClickTable.belt | 20/4 | = |
| BodyClick.9 | 24/4 | D2BodyClickTable.feet | 24/4 | = |
| BodyClick.10 | 28/4 | D2BodyClickTable.gloves | 28/4 | = |
| BodyClick.11 | 2c/4 | D2BodyClickTable.rightSecondary | 2c/4 | = |
| UnitAny.pUpdateUnit (server) | 70/4 | D2UnitStrc.uSideData.pServerSide.pUpdateUnit | 70/4 | = |
| BodyClick.12 | 30/4 | — | — | absent |
| UnitHashTable.table (each side, per type) | 00/512 | CUnit client and server arrays, one row | 00/512 | = |
| Map point X | 00/4 | POINT.x | 00/4 | = |
| Map point Y | 04/4 | POINT.y | 04/4 | = |
| RecentInteractId | bd/4 | D2NpcMenuStateStrc.nCurrentInteractedNpcGUID | bd/4 | = |
| GetQuestInfo / ItemPriceList | db/4 | D2NpcMenuStateStrc.pBitBuffer | db/4 | = |
| TransactionDialog | fb/4 | D2NpcMenuStateStrc.pTradeErrorDialog | fb/4 | = |
| pTransactionDialogsInfo | 1ec/4 | D2NpcMenuStateStrc.pMainMenuDialog (candidate) | 113/4 | diff |
| TransactionDialogs_2 | 1f0/4 | — | — | absent |
| TransactionDialogs | 1f4/4 | — | — | absent |

### Roots and special cases

* NPC offsets above are relative to 0x7c0c68. The last three are beyond
  the 352-byte record. See `src/red/red_globals.txt` for the unresolved
  dialog root. The quest pointer is also passed as an item price list.
  Check the callee before treating the two roles as equivalent.
* The unit tables at 0x7a5270 and 0x7a5e70 are six arrays of 128 pointers
  each. I asserted both row sizes in D2Client.globals.h. Missiles use
  the client table. Hash buckets and near-room lists use four-byte
  pointers. The controller reads two-byte cells through pMapStart,
  four-byte state words and individual quest bytes through their pointers.
  The UI index is decimal and addresses 38 words from 0x7a27c0.
* Selection uses offsets 08, 1c, 24 and 28 from 0x7a6a70. They are
  independent globals in Game/Select.data.h. I asserted four bytes each
  for nSelectedUnitGUID, eSelectedUnitType, bHasSelectedUnit and
  bCanSelectUnit. Bind each by name and check the hold flag's polarity.
* Storm/Source/SEVT.cpp has separate static gpEventHashBuckets and
  gaEventRegistryHead. Expose a pair or ask whether the close-talk
  handler is registered. Inv.cpp keeps BodyClickTable local. Its last
  slot is index 11 and null. Reject out-of-range indices, including 12
  which the controller allows.
* Monster flags use bits 1–4 in table order. ChestLocked uses bit 7
  of Type. The cost mask reads the second byte of the flags. Preserve
  little-endian slices. Read act numbers as bytes and widen explicitly.
  Keep configuration strings bounded to the smaller extent, especially
  the account name whose next field is a password. Verify the high
  status byte before interpreting it as maximum difficulty.
* Scalar variables and function addresses are separate bindings.
  Resolve D2Ptrs names plus the literal roots in 10-game.ts (difficulty
  0x7a060c, masks 0x6ce268 and 0x6ce270, pets 0x7bb5bc, tables
  0x744304), the item description buffer at 0x841ec8 and its hover
  inputs. FirstControl and Session are tested as words. The controller
  does not traverse control or session records. Packet bytes, strings,
  frame rows, log bytes and call scratch buffers have no game struct
  layout to translate.

## Dynamic columns

[All 2,231 column reads by table and column number](red-bot-columns.md)
include numeric requests, even for names a particular script never uses.
All 27 row strides agree. Of the reads, 846 cover exactly one member,
1,245 use part of a member and 140 extend past the first member.
All fit within their row. A wider read may consume padding or a
neighbouring field. Preserve the controller's byte interpretation.

Pointer and count cells below are four bytes. Relative pairs give the
controller offset followed by the compiled D2DataTableTxtStrc member.
Global addresses are 1.14d keys to bind separately. Experience derives
its count from the maximum of seven class words in row zero plus two.

| Table | Pointer | Count | Stride | ARM sizeof | Reads | Exact | Part | Span | Gap |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| items | 0x8426F0 global | 0x8426EC global | 424 | 424 | 193 | 179 | 10 | 4 | 0 |
| monstats | a78/4 → pTxtMonStats a78/4 | a80/4 → nTxtMonStatsSize a80/4 | 424 | 424 | 245 | 74 | 166 | 5 | 0 |
| skilldesc | b8c/4 → pTxtSkillDesc b8c/4 | b94/4 → nTxtSkillDescSize b94/4 | 288 | 288 | 113 | 16 | 95 | 2 | 0 |
| skills | b98/4 → pTxtSkills b98/4 | ba0/4 → nTxtSkillsCount ba0/4 | 572 | 572 | 238 | 90 | 138 | 10 | 0 |
| objects | 0x96D470 global | 0x96D474 global | 448 | 448 | 157 | 64 | 88 | 5 | 0 |
| missiles | b64/4 → pTxtMissiles b64/4 | b6c/4 → nTxtMissilesSize b6c/4 | 420 | 420 | 146 | 122 | 0 | 24 | 0 |
| monstats2 | a90/4 → pTxtMonStatsEx a90/4 | a98/4 → nTxtMonStatsExSize a98/4 | 308 | 308 | 109 | 26 | 18 | 65 | 0 |
| itemstatcost | bcc/4 → pTxtItemStatCost bcc/4 | bd4/4 → nTxtItemStatCostSize bd4/4 | 324 | 324 | 51 | 45 | 3 | 3 | 0 |
| levels | c58/4 → pTxtLevels c58/4 | c5c/4 → nTxtLevelsSize c5c/4 | 544 | 544 | 141 | 17 | 121 | 3 | 0 |
| leveldefs | c60/4 → pTxtLevelDefs c60/4 | c5c/4 → nTxtLevelsSize c5c/4 | 156 | 156 | 42 | 16 | 26 | 0 | 0 |
| lvlmaze | 0x96CA08 global | 0x96CA0C global | 28 | 28 | 7 | 4 | 3 | 0 | 0 |
| lvlsub | 0x96CA10 global | 0x96CA14 global | 348 | 348 | 22 | 6 | 16 | 0 | 0 |
| lvlwarp | 0x96CA00 global | 0x96CA04 global | 48 | 48 | 12 | 11 | 1 | 0 | 0 |
| lvlprest | c64/4 → pTxtLvlPrest c64/4 | c68/4 → nTxtLvlPrestSize c68/4 | 432 | 432 | 23 | 17 | 6 | 0 | 0 |
| lvltypes | 0x96C9F0 global | 0x96C9FC global | 1928 | 1928 | 34 | 1 | 32 | 1 | 0 |
| charstats | bc4/4 → pTxtCharStats bc4/4 | bc8/4 → nTxtCharStatsSize bc8/4 | 196 | 196 | 72 | 28 | 41 | 3 | 0 |
| setitems | c18/4 → pTxtSetItems c18/4 | c1c/4 → nTxtSetItemsSize c1c/4 | 440 | 440 | 95 | 16 | 79 | 0 | 0 |
| uniqueitems | c24/4 → pTxtUniqueItems c24/4 | c28/4 → nTxtUniqueItemsSize c28/4 | 332 | 332 | 69 | 12 | 52 | 5 | 0 |
| sets | c0c/4 → pTxtSets c0c/4 | c10/4 → nTxtSetsSize c10/4 | 296 | 296 | 67 | 3 | 64 | 0 | 0 |
| itemtypes | bf8/4 → pTxtItemTypes bf8/4 | bfc/4 → nTxtItemTypesSize bfc/4 | 228 | 228 | 35 | 29 | 6 | 0 | 0 |
| runes | 0x96CA9C global | 0x96CA98 global | 288 | 288 | 47 | 44 | 2 | 1 | 0 |
| cubemain | 0x96D628 global | 0x96D62C global | 328 | 328 | 195 | 7 | 186 | 2 | 0 |
| gems | 0x96CA94 global | 0x96CA90 global | 192 | 192 | 41 | 3 | 38 | 0 | 0 |
| experience | 0x96C8A8 global | row 0 | 32 | 32 | 7 | 0 | 7 | 0 | 0 |
| pettable | be8/4 → pTxtPetType be8/4 | bf0/4 → nTxtPetTypeSize bf0/4 | 224 | 224 | 20 | 5 | 9 | 6 | 0 |
| superuniques | ad4/4 → pTxtSuperUniques ad4/4 | adc/4 → nTxtSuperUniquesSize adc/4 | 52 | 52 | 20 | 11 | 8 | 1 | 0 |
| monlvl | b70/4 → pTxtMonLvl b70/4 | b74/4 → nTxtMonLvlSize b74/4 | 120 | 120 | 30 | 0 | 30 | 0 | 0 |

## Where to attach

Keep TCP 4777 session control, framing, checksums, waits, input, picture
and packet queues in the one bot port. Keep the controller's walkers.
Treat the 1.14d image base as a protocol key. Red already translates
some globals in `red_rt.cpp`. Extend those bindings and serve native
arena pointers through checked reads. For exceptions prefer a small
typed accessor or negotiated field descriptor. A page request alone
cannot tell which type owns a byte.

In particular, op 2 calls Cpu::read, but read_many, read_runs and
read_parts take Cpu::hostptr. Red's hostptr only tests native memory.
Give the shared port one range provider with an AOT direct path and
a red path that can assemble mapped globals into a bounded page,
including pages starting before a symbol. Keep that storage alive
through hashing and sending. Leave holes empty and reject unmapped
requests. Never expose the linked image by casting legacy addresses.

Use `src/red` for the register and stack call adapter, callback tokens,
scratch allocation and a receive hook before packet dispatch. Keep
the x86 site patch on its own side. Route input and held time through
the existing pump and clock seams. Start with held reads of the
player, level and stats, then test free reads and page refresh before
enabling writes or calls. This audit exercised no live attachment.
