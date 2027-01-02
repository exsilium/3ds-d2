# J2 base-stat column reads (#206)

[Probe, results and table roots](red-bot-structs.md#dynamic-columns)

I followed the MPQStats.cpp and MPQStats.h parser and the type switch
in `tools/lab/src/d2bs/api/30-game.ts`. Numbers are zero-based column
indices. End markers supply the stride. Byte helpers read the positive
distance to the next offset capped at four bytes. Zero-length cases
read no column bytes. ASCII lengths are limits. Bit tests fetch a
four-byte word before masking. The bit number is relative to that word.

Each pair is **hex offset / decimal bytes**. The first pair is the
controller read. The second is the compiled offsetof and sizeof of
the red member containing the first byte, including whole arrays and
the byte view of flag unions. `=` covers that member exactly, `part`
stays within it and `span` continues beyond it. This compares storage.
A matching range does not verify the interpretation of a column.

### items · D2ItemsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | flippyfile | 0/31 | szFlippyFile | 0/32 | part |
| 1 | invfile | 20/31 | szInvFile | 20/32 | part |
| 2 | uniqueinvfile | 40/31 | szUniqueInvFile | 40/32 | part |
| 3 | setinvfile | 60/31 | szSetInvFile | 60/32 | part |
| 4 | code | 80/4 | dwCode | 80/4 | = |
| 5 | normcode | 84/4 | dwNormCode | 84/4 | = |
| 6 | ubercode | 88/4 | dwUberCode | 88/4 | = |
| 7 | ultracode | 8c/4 | dwUltraCode | 8c/4 | = |
| 8 | alternategfx | 90/4 | dwAlternateGfx | 90/4 | = |
| 9 | pSpell | 94/4 | dwPSpell | 94/4 | = |
| 10 | state | 98/2 | wState | 98/2 | = |
| 11 | cstate1 | 9a/2 | wCState1 | 9a/2 | = |
| 12 | cstate2 | 9c/2 | wCState2 | 9c/2 | = |
| 13 | stat1 | 9e/2 | wStat | 9e/6 | part |
| 14 | stat2 | a0/2 | wStat | 9e/6 | part |
| 15 | stat3 | a2/2 | wStat | 9e/6 | part |
| 16 | calc1 | a4/4 | dwCalc | a4/12 | part |
| 17 | calc2 | a8/4 | dwCalc | a4/12 | part |
| 18 | calc3 | ac/4 | dwCalc | a4/12 | part |
| 19 | len | b0/4 | dwLen | b0/4 | = |
| 20 | spelldesc | b4/2 | nSpellDesc | b4/1 | span |
| 21 | spelldescstr | b6/2 | wSpellDescStr | b6/2 | = |
| 22 | spelldesccalc | b8/4 | dwSpellDescCalc | b8/4 | = |
| 23 | BetterGem | bc/4 | dwBetterGem | bc/4 | = |
| 24 | wclass | c0/4 | dwWClass | c0/4 | = |
| 25 | 2handedwclass | c4/4 | dw2HandedWClass | c4/4 | = |
| 26 | TMogType | c8/4 | dwTMogType | c8/4 | = |
| 27 | minac | cc/4 | dwMinAc | cc/4 | = |
| 28 | maxac | d0/4 | dwMaxAc | d0/4 | = |
| 29 | gamble cost | d4/4 | dwGambleCost | d4/4 | = |
| 30 | speed | d8/4 | dwSpeed | d8/4 | = |
| 31 | bitfield1 | dc/4 | dwBitfield1 | dc/4 | = |
| 32 | cost | e0/4 | dwCost | e0/4 | = |
| 33 | minstack | e4/4 | dwMinStack | e4/4 | = |
| 34 | maxstack | e8/4 | dwMaxStack | e8/4 | = |
| 35 | spawnstack | ec/4 | dwSpawnStack | ec/4 | = |
| 36 | gemoffset | f0/4 | dwGemOffset | f0/4 | = |
| 37 | namestr | f4/2 | wNameStr | f4/2 | = |
| 38 | version | f6/2 | wVersion | f6/2 | = |
| 39 | auto prefix | f8/2 | wAutoPrefix | f8/2 | = |
| 40 | missiletype | fa/2 | wMissileType | fa/2 | = |
| 41 | rarity | fc/1 | nRarity | fc/1 | = |
| 42 | level | fd/1 | nLevel | fd/1 | = |
| 43 | mindam | fe/1 | nMinDam | fe/1 | = |
| 44 | maxdam | ff/1 | nMaxDam | ff/1 | = |
| 45 | minmisdam | 100/1 | nMinMisDam | 100/1 | = |
| 46 | maxmisdam | 101/1 | nMaxMisDam | 101/1 | = |
| 47 | 2handmindam | 102/1 | n2HandMinDam | 102/1 | = |
| 48 | 2handmaxdam | 103/1 | n2HandMaxDam | 103/1 | = |
| 49 | rangeadder | 104/2 | nRangeAdder | 104/2 | = |
| 50 | strbonus | 106/2 | nStrBonus | 106/2 | = |
| 51 | dexbonus | 108/2 | nDexBonus | 108/2 | = |
| 52 | reqstr | 10a/2 | nReqStr | 10a/2 | = |
| 53 | reqdex | 10c/2 | wReqDex | 10c/2 | = |
| 54 | absorbs | 10e/1 | bAbsorbs | 10e/1 | = |
| 55 | invwidth | 10f/1 | bInvWidth | 10f/1 | = |
| 56 | invheight | 110/1 | bInvHeight | 110/1 | = |
| 57 | block | 111/1 | bBlock | 111/1 | = |
| 58 | durability | 112/1 | bDurability | 112/1 | = |
| 59 | nodurability | 113/1 | bNoDurability | 113/1 | = |
| 60 | missile | 114/1 | bMissile | 114/1 | = |
| 61 | component | 115/1 | bComponent | 115/1 | = |
| 62 | rArm | 116/1 | bRArm | 116/1 | = |
| 63 | lArm | 117/1 | bLArm | 117/1 | = |
| 64 | torso | 118/1 | bTorso | 118/1 | = |
| 65 | legs | 119/1 | bLegs | 119/1 | = |
| 66 | rspad | 11a/1 | bRSPad | 11a/1 | = |
| 67 | lspad | 11b/1 | bLSPad | 11b/1 | = |
| 68 | 2handed | 11c/1 | b2Handed | 11c/1 | = |
| 69 | useable | 11d/1 | bUseable | 11d/1 | = |
| 70 | type | 11e/2 | wType | 11e/2 | = |
| 71 | type2 | 120/2 | wType2 | 120/2 | = |
| 72 | subtype | 122/2 | bSubType | 122/2 | = |
| 73 | dropsound | 124/2 | wDropSound | 124/2 | = |
| 74 | usesound | 126/2 | wUseSound | 126/2 | = |
| 75 | dropsfxframe | 128/1 | bDropSfxFrame | 128/1 | = |
| 76 | unique | 129/1 | bUnique | 129/1 | = |
| 77 | quest | 12a/1 | bQuest | 12a/1 | = |
| 78 | questdiffcheck | 12b/1 | bQuestDiffCheck | 12b/1 | = |
| 79 | transparent | 12c/1 | bTransparent | 12c/1 | = |
| 80 | transtbl | 12d/2 | bTransTbl | 12d/1 | span |
| 81 | lightradius | 12f/1 | bLightRadius | 12f/1 | = |
| 82 | belt | 130/1 | bBelt | 130/1 | = |
| 83 | autobelt | 131/1 | bAutoBelt | 131/1 | = |
| 84 | stackable | 132/1 | bStackable | 132/1 | = |
| 85 | spawnable | 133/1 | bSpawnable | 133/1 | = |
| 86 | spellicon | 134/1 | bSpellIcon | 134/1 | = |
| 87 | durwarning | 135/1 | bDurWarning | 135/1 | = |
| 88 | qntwarning | 136/1 | bQntWarning | 136/1 | = |
| 89 | hasinv | 137/1 | bHasInv | 137/1 | = |
| 90 | gemsockets | 138/1 | bGemSockets | 138/1 | = |
| 91 | Transmogrify | 139/1 | bTransmogrify | 139/1 | = |
| 92 | TMogMin | 13a/1 | bTMogMin | 13a/1 | = |
| 93 | TMogMax | 13b/1 | bTMogMax | 13b/1 | = |
| 94 | hit class | 13c/1 | bHitClass | 13c/1 | = |
| 95 | 1or2handed | 13d/1 | b1or2Handed | 13d/1 | = |
| 96 | gemapplytype | 13e/1 | bGemApplyType | 13e/1 | = |
| 97 | levelreq | 13f/1 | bLevelReq | 13f/1 | = |
| 98 | magic lvl | 140/1 | bMagicLvl | 140/1 | = |
| 99 | Transform | 141/1 | bTransform | 141/1 | = |
| 100 | InvTrans | 142/1 | bInvTrans | 142/1 | = |
| 101 | compactsave | 143/1 | bCompactSave | 143/1 | = |
| 102 | SkipName | 144/1 | bSkipName | 144/1 | = |
| 103 | Nameable | 145/1 | bNameable | 145/1 | = |
| 104 | AkaraMin | 146/1 | bAkaraMin | 146/1 | = |
| 105 | GheedMin | 147/1 | bGheedMin | 147/1 | = |
| 106 | CharsiMin | 148/1 | bCharsiMin | 148/1 | = |
| 107 | FaraMin | 149/1 | bFaraMin | 149/1 | = |
| 108 | LysanderMin | 14a/1 | bLysanderMin | 14a/1 | = |
| 109 | DrognanMin | 14b/1 | bDrognanMin | 14b/1 | = |
| 110 | HraltiMin | 14c/1 | bHraltiMin | 14c/1 | = |
| 111 | AlkorMin | 14d/1 | bAlkorMin | 14d/1 | = |
| 112 | OrmusMin | 14e/1 | bOrmusMin | 14e/1 | = |
| 113 | ElzixMin | 14f/1 | bElzixMin | 14f/1 | = |
| 114 | AshearaMin | 150/1 | bAshearaMin | 150/1 | = |
| 115 | CainMin | 151/1 | bCainMin | 151/1 | = |
| 116 | HalbuMin | 152/1 | bHalbuMin | 152/1 | = |
| 117 | JamellaMin | 153/1 | bJamellaMin | 153/1 | = |
| 118 | MalahMin | 154/1 | bMalahMin | 154/1 | = |
| 119 | LarzukMin | 155/1 | bLarzukMin | 155/1 | = |
| 120 | DrehyaMin | 156/1 | bDrehyaMin | 156/1 | = |
| 121 | AkaraMax | 157/1 | bAkaraMax | 157/1 | = |
| 122 | GheedMax | 158/1 | bGheedMax | 158/1 | = |
| 123 | CharsiMax | 159/1 | bCharsiMax | 159/1 | = |
| 124 | FaraMax | 15a/1 | bFaraMax | 15a/1 | = |
| 125 | LysanderMax | 15b/1 | bLysanderMax | 15b/1 | = |
| 126 | DrognanMax | 15c/1 | bDrognanMax | 15c/1 | = |
| 127 | HraltiMax | 15d/1 | bHraltiMax | 15d/1 | = |
| 128 | AlkorMax | 15e/1 | bAlkorMax | 15e/1 | = |
| 129 | OrmusMax | 15f/1 | bOrmusMax | 15f/1 | = |
| 130 | ElzixMax | 160/1 | bElzixMax | 160/1 | = |
| 131 | AshearaMax | 161/1 | bAshearaMax | 161/1 | = |
| 132 | CainMax | 162/1 | bCainMax | 162/1 | = |
| 133 | HalbuMax | 163/1 | bHalbuMax | 163/1 | = |
| 134 | JamellaMax | 164/1 | bJamellaMax | 164/1 | = |
| 135 | MalahMax | 165/1 | bMalahMax | 165/1 | = |
| 136 | LarzukMax | 166/1 | bLarzukMax | 166/1 | = |
| 137 | DrehyaMax | 167/1 | bDrehyaMax | 167/1 | = |
| 138 | AkaraMagicMin | 168/1 | bAkaraMagicMin | 168/1 | = |
| 139 | GheedMagicMin | 169/1 | bGheedMagicMin | 169/1 | = |
| 140 | CharsiMagicMin | 16a/1 | bCharsiMagicMin | 16a/1 | = |
| 141 | FaraMagicMin | 16b/1 | bFaraMagicMin | 16b/1 | = |
| 142 | LysanderMagicMin | 16c/1 | bLysanderMagicMin | 16c/1 | = |
| 143 | DrognanMagicMin | 16d/1 | bDrognanMagicMin | 16d/1 | = |
| 144 | HraltiMagicMin | 16e/1 | bHraltiMagicMin | 16e/1 | = |
| 145 | AlkorMagicMin | 16f/1 | bAlkorMagicMin | 16f/1 | = |
| 146 | OrmusMagicMin | 170/1 | bOrmusMagicMin | 170/1 | = |
| 147 | ElzixMagicMin | 171/1 | bElzixMagicMin | 171/1 | = |
| 148 | AshearaMagicMin | 172/1 | bAshearaMagicMin | 172/1 | = |
| 149 | CainMagicMin | 173/1 | bCainMagicMin | 173/1 | = |
| 150 | HalbuMagicMin | 174/1 | bHalbuMagicMin | 174/1 | = |
| 151 | JamellaMagicMin | 175/1 | bJamellaMagicMin | 175/1 | = |
| 152 | MalahMagicMin | 176/1 | bMalahMagicMin | 176/1 | = |
| 153 | LarzukMagicMin | 177/1 | bLarzukMagicMin | 177/1 | = |
| 154 | DrehyaMagicMin | 178/1 | bDrehyaMagicMin | 178/1 | = |
| 155 | AkaraMagicMax | 179/1 | bAkaraMagicMax | 179/1 | = |
| 156 | GheedMagicMax | 17a/1 | bGheedMagicMax | 17a/1 | = |
| 157 | CharsiMagicMax | 17b/1 | bCharsiMagicMax | 17b/1 | = |
| 158 | FaraMagicMax | 17c/1 | bFaraMagicMax | 17c/1 | = |
| 159 | LysanderMagicMax | 17d/1 | bLysanderMagicMax | 17d/1 | = |
| 160 | DrognanMagicMax | 17e/1 | bDrognanMagicMax | 17e/1 | = |
| 161 | HraltiMagicMax | 17f/1 | bHraltiMagicMax | 17f/1 | = |
| 162 | AlkorMagicMax | 180/1 | bAlkorMagicMax | 180/1 | = |
| 163 | OrmusMagicMax | 181/1 | bOrmusMagicMax | 181/1 | = |
| 164 | ElzixMagicMax | 182/1 | bElzixMagicMax | 182/1 | = |
| 165 | AshearaMagicMax | 183/1 | bAshearaMagicMax | 183/1 | = |
| 166 | CainMagicMax | 184/1 | bCainMagicMax | 184/1 | = |
| 167 | HalbuMagicMax | 185/1 | bHalbuMagicMax | 185/1 | = |
| 168 | JamellaMagicMax | 186/1 | bJamellaMagicMax | 186/1 | = |
| 169 | MalahMagicMax | 187/1 | bMalahMagicMax | 187/1 | = |
| 170 | LarzukMagicMax | 188/1 | bLarzukMagicMax | 188/1 | = |
| 171 | DrehyaMagicMax | 189/1 | bDrehyaMagicMax | 189/1 | = |
| 172 | AkaraMagicLvl | 18a/1 | bAkaraMagicLvl | 18a/1 | = |
| 173 | GheedMagicLvl | 18b/1 | bGheedMagicLvl | 18b/1 | = |
| 174 | CharsiMagicLvl | 18c/1 | bCharsiMagicLvl | 18c/1 | = |
| 175 | FaraMagicLvl | 18d/1 | bFaraMagicLvl | 18d/1 | = |
| 176 | LysanderMagicLvl | 18e/1 | bLysanderMagicLvl | 18e/1 | = |
| 177 | DrognanMagicLvl | 18f/1 | bDrognanMagicLvl | 18f/1 | = |
| 178 | HraltiMagicLvl | 190/1 | bHraltiMagicLvl | 190/1 | = |
| 179 | AlkorMagicLvl | 191/1 | bAlkorMagicLvl | 191/1 | = |
| 180 | OrmusMagicLvl | 192/1 | bOrmusMagicLvl | 192/1 | = |
| 181 | ElzixMagicLvl | 193/1 | bElzixMagicLvl | 193/1 | = |
| 182 | AshearaMagicLvl | 194/1 | bAshearaMagicLvl | 194/1 | = |
| 183 | CainMagicLvl | 195/1 | bCainMagicLvl | 195/1 | = |
| 184 | HalbuMagicLvl | 196/1 | bHalbuMagicLvl | 196/1 | = |
| 185 | JamellaMagicLvl | 197/1 | bJamellaMagicLvl | 197/1 | = |
| 186 | MalahMagicLvl | 198/1 | bMalahMagicLvl | 198/1 | = |
| 187 | LarzukMagicLvl | 199/1 | bLarzukMagicLvl | 199/1 | = |
| 188 | DrehyaMagicLvl | 19a/2 | bDrehyaMagicLvl | 19a/1 | span |
| 189 | NightmareUpgrade | 19c/4 | dwNightmareUpgrade | 19c/4 | = |
| 190 | HellUpgrade | 1a0/4 | dwHellUpgrade | 1a0/4 | = |
| 191 | PermStoreItem | 1a4/1 | bPermStoreItem | 1a4/1 | = |
| 192 | multibuy | 1a5/3 | bMultibuy | 1a5/1 | span |

### monstats · D2MonStatsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Id | 0/2 | Id | 0/2 | = |
| 1 | BaseId | 2/2 | BaseId | 2/2 | = |
| 2 | NextInClass | 4/2 | NextInClass | 4/2 | = |
| 3 | NameStr | 6/2 | NameStr | 6/2 | = |
| 4 | DescStr | 8/2 | DescStr | 8/2 | = |
| 5 | isSpawn bit 0 | c/4 | aFlagBytes | c/4 | = |
| 6 | isMelee bit 1 | c/4 | aFlagBytes | c/4 | = |
| 7 | noRatio bit 2 | c/4 | aFlagBytes | c/4 | = |
| 8 | opendoors bit 3 | c/4 | aFlagBytes | c/4 | = |
| 9 | SetBoss bit 4 | c/4 | aFlagBytes | c/4 | = |
| 10 | BossXfer bit 5 | c/4 | aFlagBytes | c/4 | = |
| 11 | boss bit 6 | c/4 | aFlagBytes | c/4 | = |
| 12 | primeevil bit 7 | c/4 | aFlagBytes | c/4 | = |
| 13 | npc bit 8 | c/4 | aFlagBytes | c/4 | = |
| 14 | interact bit 9 | c/4 | aFlagBytes | c/4 | = |
| 15 | inTown bit 10 | c/4 | aFlagBytes | c/4 | = |
| 16 | lUndead bit 11 | c/4 | aFlagBytes | c/4 | = |
| 17 | hUndead bit 12 | c/4 | aFlagBytes | c/4 | = |
| 18 | demon bit 13 | c/4 | aFlagBytes | c/4 | = |
| 19 | flying bit 14 | c/4 | aFlagBytes | c/4 | = |
| 20 | killable bit 15 | c/4 | aFlagBytes | c/4 | = |
| 21 | switchai bit 16 | c/4 | aFlagBytes | c/4 | = |
| 22 | nomultishot bit 17 | c/4 | aFlagBytes | c/4 | = |
| 23 | neverCount bit 18 | c/4 | aFlagBytes | c/4 | = |
| 24 | petIgnore bit 19 | c/4 | aFlagBytes | c/4 | = |
| 25 | deathDmg bit 20 | c/4 | aFlagBytes | c/4 | = |
| 26 | genericSpawn bit 21 | c/4 | aFlagBytes | c/4 | = |
| 27 | zoo bit 22 | c/4 | aFlagBytes | c/4 | = |
| 28 | placespawn bit 23 | c/4 | aFlagBytes | c/4 | = |
| 29 | inventory bit 24 | c/4 | aFlagBytes | c/4 | = |
| 30 | enabled bit 25 | c/4 | aFlagBytes | c/4 | = |
| 31 | NoShldBlock bit 26 | c/4 | aFlagBytes | c/4 | = |
| 32 | noaura bit 27 | c/4 | aFlagBytes | c/4 | = |
| 33 | rangedtype bit 28 | c/4 | aFlagBytes | c/4 | = |
| 34 | Code | 10/4 | Code | 10/4 | = |
| 35 | MonSound | 14/2 | MonSound | 14/2 | = |
| 36 | UMonSound | 16/2 | UMonSound | 16/2 | = |
| 37 | MonStatsEx | 18/2 | MonStatsEx | 18/2 | = |
| 38 | MonProp | 1a/2 | MonProp | 1a/2 | = |
| 39 | MonType | 1c/2 | MonType | 1c/2 | = |
| 40 | AI | 1e/2 | AI | 1e/2 | = |
| 41 | spawn | 20/2 | spawn | 20/2 | = |
| 42 | spawnx | 22/1 | spawnx | 22/1 | = |
| 43 | spawny | 23/1 | spawny | 23/1 | = |
| 44 | spawnmode | 24/2 | spawnmode | 24/1 | span |
| 45 | minion1 | 26/2 | minion1 | 26/2 | = |
| 46 | minion2 | 28/2 | minion2 | 28/2 | = |
| 47 | PartyMin | 2c/1 | PartyMin | 2c/1 | = |
| 48 | PartyMax | 2d/1 | PartyMax | 2d/1 | = |
| 49 | Rarity | 2e/1 | Rarity | 2e/1 | = |
| 50 | MinGrp | 2f/1 | MinGrp | 2f/1 | = |
| 51 | MaxGrp | 30/1 | MaxGrp | 30/1 | = |
| 52 | sparsePopulate | 31/1 | sparsePopulate | 31/1 | = |
| 53 | Velocity | 32/2 | Velocity | 32/2 | = |
| 54 | Run | 34/2 | Run | 34/2 | = |
| 55 | MissA1 | 3a/2 | MissA1 | 3a/2 | = |
| 56 | MissA2 | 3c/2 | MissA2 | 3c/2 | = |
| 57 | MissS1 | 3e/2 | MissS1 | 3e/2 | = |
| 58 | MissS2 | 40/2 | MissS2 | 40/2 | = |
| 59 | MissS3 | 42/2 | MissS3 | 42/2 | = |
| 60 | MissS4 | 44/2 | MissS4 | 44/2 | = |
| 61 | MissC | 46/2 | MissC | 46/2 | = |
| 62 | MissSQ | 48/2 | MissSQ | 48/2 | = |
| 63 | Align | 4c/1 | Align | 4c/1 | = |
| 64 | TransLvl | 4d/1 | TransLvl | 4d/1 | = |
| 65 | threat | 4e/1 | threat | 4e/1 | = |
| 66 | aidel | 4f/1 | aidel | 4f/3 | part |
| 67 | aidel(N) | 50/1 | aidel | 4f/3 | part |
| 68 | aidel(H) | 51/1 | aidel | 4f/3 | part |
| 69 | aidist | 52/1 | aidist | 52/3 | part |
| 70 | aidist(N) | 53/1 | aidist | 52/3 | part |
| 71 | aidist(H) | 54/2 | aidist | 52/3 | span |
| 72 | aip1 | 56/2 | aip | 56/48 | part |
| 73 | aip1(N) | 58/2 | aip | 56/48 | part |
| 74 | aip1(H) | 5a/2 | aip | 56/48 | part |
| 75 | aip2 | 5c/2 | aip | 56/48 | part |
| 76 | aip2(N) | 5e/2 | aip | 56/48 | part |
| 77 | aip2(H) | 60/2 | aip | 56/48 | part |
| 78 | aip3 | 62/2 | aip | 56/48 | part |
| 79 | aip3(N) | 64/2 | aip | 56/48 | part |
| 80 | aip3(H) | 66/2 | aip | 56/48 | part |
| 81 | aip4 | 68/2 | aip | 56/48 | part |
| 82 | aip4(N) | 6a/2 | aip | 56/48 | part |
| 83 | aip4(H) | 6c/2 | aip | 56/48 | part |
| 84 | aip5 | 6e/2 | aip | 56/48 | part |
| 85 | aip5(N) | 70/2 | aip | 56/48 | part |
| 86 | aip5(H) | 72/2 | aip | 56/48 | part |
| 87 | aip6 | 74/2 | aip | 56/48 | part |
| 88 | aip6(N) | 76/2 | aip | 56/48 | part |
| 89 | aip6(H) | 78/2 | aip | 56/48 | part |
| 90 | aip7 | 7a/2 | aip | 56/48 | part |
| 91 | aip7(N) | 7c/2 | aip | 56/48 | part |
| 92 | aip7(H) | 7e/2 | aip | 56/48 | part |
| 93 | aip8 | 80/2 | aip | 56/48 | part |
| 94 | aip8(N) | 82/2 | aip | 56/48 | part |
| 95 | aip8(H) | 84/2 | aip | 56/48 | part |
| 96 | TreasureClass1 | 86/2 | TreasureClass | 86/24 | part |
| 97 | TreasureClass2 | 88/2 | TreasureClass | 86/24 | part |
| 98 | TreasureClass3 | 8a/2 | TreasureClass | 86/24 | part |
| 99 | TreasureClass4 | 8c/2 | TreasureClass | 86/24 | part |
| 100 | TreasureClass1(N) | 8e/2 | TreasureClass | 86/24 | part |
| 101 | TreasureClass2(N) | 90/2 | TreasureClass | 86/24 | part |
| 102 | TreasureClass3(N) | 92/2 | TreasureClass | 86/24 | part |
| 103 | TreasureClass4(N) | 94/2 | TreasureClass | 86/24 | part |
| 104 | TreasureClass1(H) | 96/2 | TreasureClass | 86/24 | part |
| 105 | TreasureClass2(H) | 98/2 | TreasureClass | 86/24 | part |
| 106 | TreasureClass3(H) | 9a/2 | TreasureClass | 86/24 | part |
| 107 | TreasureClass4(H) | 9c/2 | TreasureClass | 86/24 | part |
| 108 | TCQuestId | 9e/1 | TCQuestId | 9e/1 | = |
| 109 | TCQuestCP | 9f/1 | TCQuestCP | 9f/1 | = |
| 110 | Drain | a0/1 | aDrain | a0/3 | part |
| 111 | Drain(N) | a1/1 | aDrain | a0/3 | part |
| 112 | Drain(H) | a2/1 | aDrain | a0/3 | part |
| 113 | ToBlock | a3/1 | aToBlock | a3/3 | part |
| 114 | ToBlock(N) | a4/1 | aToBlock | a3/3 | part |
| 115 | ToBlock(H) | a5/1 | aToBlock | a3/3 | part |
| 116 | Crit | a6/2 | Crit | a6/1 | span |
| 117 | SkillDamage | a8/2 | SkillDamage | a8/2 | = |
| 118 | Level | aa/2 | aLevel | aa/6 | part |
| 119 | Level(N) | ac/2 | aLevel | aa/6 | part |
| 120 | Level(H) | ae/2 | aLevel | aa/6 | part |
| 121 | MinHP | b0/2 | aMinHP | b0/6 | part |
| 122 | MinHP(N) | b2/2 | aMinHP | b0/6 | part |
| 123 | MinHP(H) | b4/2 | aMinHP | b0/6 | part |
| 124 | MaxHP | b6/2 | aMaxHP | b6/6 | part |
| 125 | MaxHP(N) | b8/2 | aMaxHP | b6/6 | part |
| 126 | MaxHP(H) | ba/2 | aMaxHP | b6/6 | part |
| 127 | AC | bc/2 | aAC | bc/6 | part |
| 128 | AC(N) | be/2 | aAC | bc/6 | part |
| 129 | AC(H) | c0/2 | aAC | bc/6 | part |
| 130 | A1TH | c2/2 | aA1TH | c2/6 | part |
| 131 | A1TH(N) | c4/2 | aA1TH | c2/6 | part |
| 132 | A1TH(H) | c6/2 | aA1TH | c2/6 | part |
| 133 | A2TH | c8/2 | aA2TH | c8/6 | part |
| 134 | A2TH(N) | ca/2 | aA2TH | c8/6 | part |
| 135 | A2TH(H) | cc/2 | aA2TH | c8/6 | part |
| 136 | S1TH | ce/2 | aS1TH | ce/6 | part |
| 137 | S1TH(N) | d0/2 | aS1TH | ce/6 | part |
| 138 | S1TH(H) | d2/2 | aS1TH | ce/6 | part |
| 139 | Exp | d4/2 | aExp | d4/6 | part |
| 140 | Exp(N) | d6/2 | aExp | d4/6 | part |
| 141 | Exp(H) | d8/2 | aExp | d4/6 | part |
| 142 | A1MinD | da/2 | aA1MinD | da/6 | part |
| 143 | A1MinD(N) | dc/2 | aA1MinD | da/6 | part |
| 144 | A1MinD(H) | de/2 | aA1MinD | da/6 | part |
| 145 | A1MaxD | e0/2 | aA1MaxD | e0/6 | part |
| 146 | A1MaxD(N) | e2/2 | aA1MaxD | e0/6 | part |
| 147 | A1MaxD(H) | e4/2 | aA1MaxD | e0/6 | part |
| 148 | A2MinD | e6/2 | aA2MinD | e6/6 | part |
| 149 | A2MinD(N) | e8/2 | aA2MinD | e6/6 | part |
| 150 | A2MinD(H) | ea/2 | aA2MinD | e6/6 | part |
| 151 | A2MaxD | ec/2 | aA2MaxD | ec/6 | part |
| 152 | A2MaxD(N) | ee/2 | aA2MaxD | ec/6 | part |
| 153 | A2MaxD(H) | f0/2 | aA2MaxD | ec/6 | part |
| 154 | S1MinD | f2/2 | aS1MinD | f2/6 | part |
| 155 | S1MinD(N) | f4/2 | aS1MinD | f2/6 | part |
| 156 | S1MinD(H) | f6/2 | aS1MinD | f2/6 | part |
| 157 | S1MaxD | f8/2 | aS1MaxD | f8/6 | part |
| 158 | S1MaxD(N) | fa/2 | aS1MaxD | f8/6 | part |
| 159 | S1MaxD(H) | fc/2 | aS1MaxD | f8/6 | part |
| 160 | El1Mode | fe/1 | aElMode | fe/3 | part |
| 161 | El2Mode | ff/1 | aElMode | fe/3 | part |
| 162 | El3Mode | 100/1 | aElMode | fe/3 | part |
| 163 | El1Type | 101/1 | aElType | 101/3 | part |
| 164 | El2Type | 102/1 | aElType | 101/3 | part |
| 165 | El3Type | 103/1 | aElType | 101/3 | part |
| 166 | El1Pct | 104/1 | aElPct | 104/9 | part |
| 167 | El1Pct(N) | 105/1 | aElPct | 104/9 | part |
| 168 | El1Pct(H) | 106/1 | aElPct | 104/9 | part |
| 169 | El2Pct | 107/1 | aElPct | 104/9 | part |
| 170 | El2Pct(N) | 108/1 | aElPct | 104/9 | part |
| 171 | El2Pct(H) | 109/1 | aElPct | 104/9 | part |
| 172 | El3Pct | 10a/1 | aElPct | 104/9 | part |
| 173 | El3Pct(N) | 10b/1 | aElPct | 104/9 | part |
| 174 | El3Pct(H) | 10c/2 | aElPct | 104/9 | span |
| 175 | El1MinD | 10e/2 | aEl1MinD | 10e/6 | part |
| 176 | El1MinD(N) | 110/2 | aEl1MinD | 10e/6 | part |
| 177 | El1MinD(H) | 112/2 | aEl1MinD | 10e/6 | part |
| 178 | El2MinD | 114/2 | aEl2MinD | 114/6 | part |
| 179 | El2MinD(N) | 116/2 | aEl2MinD | 114/6 | part |
| 180 | El2MinD(H) | 118/2 | aEl2MinD | 114/6 | part |
| 181 | El3MinD | 11a/2 | aEl3MinD | 11a/6 | part |
| 182 | El3MinD(N) | 11c/2 | aEl3MinD | 11a/6 | part |
| 183 | El3MinD(H) | 11e/2 | aEl3MinD | 11a/6 | part |
| 184 | El1MaxD | 120/2 | aEl1MaxD | 120/6 | part |
| 185 | El1MaxD(N) | 122/2 | aEl1MaxD | 120/6 | part |
| 186 | El1MaxD(H) | 124/2 | aEl1MaxD | 120/6 | part |
| 187 | El2MaxD | 126/2 | aEl2MaxD | 126/6 | part |
| 188 | El2MaxD(N) | 128/2 | aEl2MaxD | 126/6 | part |
| 189 | El2MaxD(H) | 12a/2 | aEl2MaxD | 126/6 | part |
| 190 | El3MaxD | 12c/2 | aEl3MaxD | 12c/6 | part |
| 191 | El3MaxD(N) | 12e/2 | aEl3MaxD | 12c/6 | part |
| 192 | El3MaxD(H) | 130/2 | aEl3MaxD | 12c/6 | part |
| 193 | El1Dur | 132/2 | aEl1Dur | 132/6 | part |
| 194 | El1Dur(N) | 134/2 | aEl1Dur | 132/6 | part |
| 195 | El1Dur(H) | 136/2 | aEl1Dur | 132/6 | part |
| 196 | El2Dur | 138/2 | aEl2Dur | 138/6 | part |
| 197 | El2Dur(N) | 13a/2 | aEl2Dur | 138/6 | part |
| 198 | El2Dur(H) | 13c/2 | aEl2Dur | 138/6 | part |
| 199 | El3Dur | 13e/2 | aEl3Dur | 13e/6 | part |
| 200 | El3Dur(N) | 140/2 | aEl3Dur | 13e/6 | part |
| 201 | El3Dur(H) | 142/2 | aEl3Dur | 13e/6 | part |
| 202 | ResDm | 144/2 | aResDm | 144/6 | part |
| 203 | ResDm(N) | 146/2 | aResDm | 144/6 | part |
| 204 | ResDm(H) | 148/2 | aResDm | 144/6 | part |
| 205 | ResMa | 14a/2 | aResMa | 14a/6 | part |
| 206 | ResMa(N) | 14c/2 | aResMa | 14a/6 | part |
| 207 | ResMa(H) | 14e/2 | aResMa | 14a/6 | part |
| 208 | ResFi | 150/2 | aResFi | 150/6 | part |
| 209 | ResFi(N) | 152/2 | aResFi | 150/6 | part |
| 210 | ResFi(H) | 154/2 | aResFi | 150/6 | part |
| 211 | ResLi | 156/2 | aResLi | 156/6 | part |
| 212 | ResLi(N) | 158/2 | aResLi | 156/6 | part |
| 213 | ResLi(H) | 15a/2 | aResLi | 156/6 | part |
| 214 | ResCo | 15c/2 | aResCo | 15c/6 | part |
| 215 | ResCo(N) | 15e/2 | aResCo | 15c/6 | part |
| 216 | ResCo(H) | 160/2 | aResCo | 15c/6 | part |
| 217 | ResPo | 162/2 | aResPo | 162/6 | part |
| 218 | ResPo(N) | 164/2 | aResPo | 162/6 | part |
| 219 | ResPo(H) | 166/2 | aResPo | 162/6 | part |
| 220 | ColdEffect | 168/1 | aColdEffect | 168/3 | part |
| 221 | ColdEffect(N) | 169/1 | aColdEffect | 168/3 | part |
| 222 | ColdEffect(H) | 16a/2 | aColdEffect | 168/3 | span |
| 223 | SendSkills | 16c/4 | SendSkills | 16c/4 | = |
| 224 | Skill1 | 170/2 | aSkill | 170/16 | part |
| 225 | Skill2 | 172/2 | aSkill | 170/16 | part |
| 226 | Skill3 | 174/2 | aSkill | 170/16 | part |
| 227 | Skill4 | 176/2 | aSkill | 170/16 | part |
| 228 | Skill5 | 178/2 | aSkill | 170/16 | part |
| 229 | Skill6 | 17a/2 | aSkill | 170/16 | part |
| 230 | Skill7 | 17c/2 | aSkill | 170/16 | part |
| 231 | Skill8 | 17e/2 | aSkill | 170/16 | part |
| 232 | Sk1lvl | 198/1 | aSkLvl | 198/8 | part |
| 233 | Sk2lvl | 199/1 | aSkLvl | 198/8 | part |
| 234 | Sk3lvl | 19a/1 | aSkLvl | 198/8 | part |
| 235 | Sk4lvl | 19b/1 | aSkLvl | 198/8 | part |
| 236 | Sk5lvl | 19c/1 | aSkLvl | 198/8 | part |
| 237 | Sk6lvl | 19d/1 | aSkLvl | 198/8 | part |
| 238 | Sk7lvl | 19e/1 | aSkLvl | 198/8 | part |
| 239 | Sk8lvl | 19f/1 | aSkLvl | 198/8 | part |
| 240 | DamageRegen | 1a0/4 | DamageRegen | 1a0/4 | = |
| 241 | SplEndDeath | 1a4/1 | SplEndDeath | 1a4/1 | = |
| 242 | SplGetModeChart | 1a5/1 | SplGetModeChart | 1a5/1 | = |
| 243 | SplEndGeneric | 1a6/1 | SplEndGeneric | 1a6/1 | = |
| 244 | SplClientEnd | 1a7/1 | SplClientEnd | 1a7/1 | = |

### skilldesc · D2SkillDescTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | skilldesc | 0/2 | skilldesc | 0/2 | = |
| 1 | skillpage | 2/1 | skillpage | 2/1 | = |
| 2 | skillrow | 3/1 | skillrow | 3/1 | = |
| 3 | skillcolumn | 4/1 | skillcolumn | 4/1 | = |
| 4 | ListRow | 5/1 | ListRow | 5/1 | = |
| 5 | ListPool | 6/1 | ListPool | 6/1 | = |
| 6 | iconcel | 7/1 | iconcel | 7/1 | = |
| 7 | str name | 8/2 | strName | 8/2 | = |
| 8 | str short | a/2 | strShort | a/2 | = |
| 9 | str long | c/2 | strLong | c/2 | = |
| 10 | str alt | e/2 | strAlt | e/2 | = |
| 11 | str mana | 10/2 | strMana | 10/2 | = |
| 12 | descdam | 12/2 | descdam | 12/2 | = |
| 13 | descatt | 14/2 | descatt | 14/2 | = |
| 14 | ddam calc1 | 18/4 | ddamCalc1 | 18/4 | = |
| 15 | ddam calc2 | 1c/4 | ddamCalc2 | 1c/4 | = |
| 16 | p1dmelem | 20/1 | dmelem | 20/3 | part |
| 17 | p2dmelem | 21/1 | dmelem | 20/3 | part |
| 18 | p3dmelem | 22/2 | dmelem | 20/3 | span |
| 19 | p1dmmin | 24/4 | dmmin | 24/12 | part |
| 20 | p2dmmin | 28/4 | dmmin | 24/12 | part |
| 21 | p3dmmin | 2c/4 | dmmin | 24/12 | part |
| 22 | p1dmmax | 30/4 | dmmax | 30/12 | part |
| 23 | p2dmmax | 34/4 | dmmax | 30/12 | part |
| 24 | p3dmmax | 38/4 | dmmax | 30/12 | part |
| 25 | descmissile1 | 3c/2 | descmissile | 3c/6 | part |
| 26 | descmissile2 | 3e/2 | descmissile | 3c/6 | part |
| 27 | descmissile3 | 40/2 | descmissile | 3c/6 | part |
| 28 | descline1 | 42/1 | descline | 42/6 | part |
| 29 | descline2 | 43/1 | descline | 42/6 | part |
| 30 | descline3 | 44/1 | descline | 42/6 | part |
| 31 | descline4 | 45/1 | descline | 42/6 | part |
| 32 | descline5 | 46/1 | descline | 42/6 | part |
| 33 | descline6 | 47/1 | descline | 42/6 | part |
| 34 | dsc2line1 | 48/1 | dsc2line | 48/4 | part |
| 35 | dsc2line2 | 49/1 | dsc2line | 48/4 | part |
| 36 | dsc2line3 | 4a/1 | dsc2line | 48/4 | part |
| 37 | dsc2line4 | 4b/1 | dsc2line | 48/4 | part |
| 38 | dsc3line1 | 4c/1 | dsc3line | 4c/7 | part |
| 39 | dsc3line2 | 4d/1 | dsc3line | 4c/7 | part |
| 40 | dsc3line3 | 4e/1 | dsc3line | 4c/7 | part |
| 41 | dsc3line4 | 4f/1 | dsc3line | 4c/7 | part |
| 42 | dsc3line5 | 50/1 | dsc3line | 4c/7 | part |
| 43 | dsc3line6 | 51/1 | dsc3line | 4c/7 | part |
| 44 | dsc3line7 | 52/2 | dsc3line | 4c/7 | span |
| 45 | desctexta1 | 54/2 | desctexta | 54/12 | part |
| 46 | desctexta2 | 56/2 | desctexta | 54/12 | part |
| 47 | desctexta3 | 58/2 | desctexta | 54/12 | part |
| 48 | desctexta4 | 5a/2 | desctexta | 54/12 | part |
| 49 | desctexta5 | 5c/2 | desctexta | 54/12 | part |
| 50 | desctexta6 | 5e/2 | desctexta | 54/12 | part |
| 51 | dsc2texta1 | 60/2 | dsc2texta | 60/8 | part |
| 52 | dsc2texta2 | 62/2 | dsc2texta | 60/8 | part |
| 53 | dsc2texta3 | 64/2 | dsc2texta | 60/8 | part |
| 54 | dsc2texta4 | 66/2 | dsc2texta | 60/8 | part |
| 55 | dsc3texta1 | 68/2 | dsc3texta | 68/14 | part |
| 56 | dsc3texta2 | 6a/2 | dsc3texta | 68/14 | part |
| 57 | dsc3texta3 | 6c/2 | dsc3texta | 68/14 | part |
| 58 | dsc3texta4 | 6e/2 | dsc3texta | 68/14 | part |
| 59 | dsc3texta5 | 70/2 | dsc3texta | 68/14 | part |
| 60 | dsc3texta6 | 72/2 | dsc3texta | 68/14 | part |
| 61 | dsc3texta7 | 74/2 | dsc3texta | 68/14 | part |
| 62 | desctextb1 | 76/2 | desctextb | 76/12 | part |
| 63 | desctextb2 | 78/2 | desctextb | 76/12 | part |
| 64 | desctextb3 | 7a/2 | desctextb | 76/12 | part |
| 65 | desctextb4 | 7c/2 | desctextb | 76/12 | part |
| 66 | desctextb5 | 7e/2 | desctextb | 76/12 | part |
| 67 | desctextb6 | 80/2 | desctextb | 76/12 | part |
| 68 | dsc2textb1 | 82/2 | dsc2textb | 82/8 | part |
| 69 | dsc2textb2 | 84/2 | dsc2textb | 82/8 | part |
| 70 | dsc2textb3 | 86/2 | dsc2textb | 82/8 | part |
| 71 | dsc2textb4 | 88/2 | dsc2textb | 82/8 | part |
| 72 | dsc3textb1 | 8a/2 | dsc3textb | 8a/14 | part |
| 73 | dsc3textb2 | 8c/2 | dsc3textb | 8a/14 | part |
| 74 | dsc3textb3 | 8e/2 | dsc3textb | 8a/14 | part |
| 75 | dsc3textb4 | 90/2 | dsc3textb | 8a/14 | part |
| 76 | dsc3textb5 | 92/2 | dsc3textb | 8a/14 | part |
| 77 | dsc3textb6 | 94/2 | dsc3textb | 8a/14 | part |
| 78 | dsc3textb7 | 96/2 | dsc3textb | 8a/14 | part |
| 79 | desccalca1 | 98/4 | desccalca | 98/24 | part |
| 80 | desccalca2 | 9c/4 | desccalca | 98/24 | part |
| 81 | desccalca3 | a0/4 | desccalca | 98/24 | part |
| 82 | desccalca4 | a4/4 | desccalca | 98/24 | part |
| 83 | desccalca5 | a8/4 | desccalca | 98/24 | part |
| 84 | desccalca6 | ac/4 | desccalca | 98/24 | part |
| 85 | dsc2calca1 | b0/4 | dsc2calca | b0/16 | part |
| 86 | dsc2calca2 | b4/4 | dsc2calca | b0/16 | part |
| 87 | dsc2calca3 | b8/4 | dsc2calca | b0/16 | part |
| 88 | dsc2calca4 | bc/4 | dsc2calca | b0/16 | part |
| 89 | dsc3calca1 | c0/4 | dsc3calca | c0/28 | part |
| 90 | dsc3calca2 | c4/4 | dsc3calca | c0/28 | part |
| 91 | dsc3calca3 | c8/4 | dsc3calca | c0/28 | part |
| 92 | dsc3calca4 | cc/4 | dsc3calca | c0/28 | part |
| 93 | dsc3calca5 | d0/4 | dsc3calca | c0/28 | part |
| 94 | dsc3calca6 | d4/4 | dsc3calca | c0/28 | part |
| 95 | dsc3calca7 | d8/4 | dsc3calca | c0/28 | part |
| 96 | desccalcb1 | dc/4 | desccalcb | dc/24 | part |
| 97 | desccalcb2 | e0/4 | desccalcb | dc/24 | part |
| 98 | desccalcb3 | e4/4 | desccalcb | dc/24 | part |
| 99 | desccalcb4 | e8/4 | desccalcb | dc/24 | part |
| 100 | desccalcb5 | ec/4 | desccalcb | dc/24 | part |
| 101 | desccalcb6 | f0/4 | desccalcb | dc/24 | part |
| 102 | dsc2calcb1 | f4/4 | dsc2calcb | f4/16 | part |
| 103 | dsc2calcb2 | f8/4 | dsc2calcb | f4/16 | part |
| 104 | dsc2calcb3 | fc/4 | dsc2calcb | f4/16 | part |
| 105 | dsc2calcb4 | 100/4 | dsc2calcb | f4/16 | part |
| 106 | dsc3calcb1 | 104/4 | dsc3calcb | 104/28 | part |
| 107 | dsc3calcb2 | 108/4 | dsc3calcb | 104/28 | part |
| 108 | dsc3calcb3 | 10c/4 | dsc3calcb | 104/28 | part |
| 109 | dsc3calcb4 | 110/4 | dsc3calcb | 104/28 | part |
| 110 | dsc3calcb5 | 114/4 | dsc3calcb | 104/28 | part |
| 111 | dsc3calcb6 | 118/4 | dsc3calcb | 104/28 | part |
| 112 | dsc3calcb7 | 11c/4 | dsc3calcb | 104/28 | part |

### skills · D2SkillsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | skill | 0/2 | skill | 0/2 | = |
| 1 | decquant bit 0 | 4/4 | aFlagBytes | 4/5 | part |
| 2 | lob bit 1 | 4/4 | aFlagBytes | 4/5 | part |
| 3 | progressive bit 2 | 4/4 | aFlagBytes | 4/5 | part |
| 4 | finishing bit 3 | 4/4 | aFlagBytes | 4/5 | part |
| 5 | passive bit 4 | 4/4 | aFlagBytes | 4/5 | part |
| 6 | aura bit 5 | 4/4 | aFlagBytes | 4/5 | part |
| 7 | periodic bit 6 | 4/4 | aFlagBytes | 4/5 | part |
| 8 | prgstack bit 7 | 4/4 | aFlagBytes | 4/5 | part |
| 9 | InTown bit 8 | 4/4 | aFlagBytes | 4/5 | part |
| 10 | Kick bit 9 | 4/4 | aFlagBytes | 4/5 | part |
| 11 | InGame bit 10 | 4/4 | aFlagBytes | 4/5 | part |
| 12 | repeat bit 11 | 4/4 | aFlagBytes | 4/5 | part |
| 13 | stsuccessonly bit 12 | 4/4 | aFlagBytes | 4/5 | part |
| 14 | stsounddelay bit 13 | 4/4 | aFlagBytes | 4/5 | part |
| 15 | weaponsnd bit 14 | 4/4 | aFlagBytes | 4/5 | part |
| 16 | immediate bit 15 | 4/4 | aFlagBytes | 4/5 | part |
| 17 | noammo bit 16 | 4/4 | aFlagBytes | 4/5 | part |
| 18 | enhanceable bit 17 | 4/4 | aFlagBytes | 4/5 | part |
| 19 | durability bit 18 | 4/4 | aFlagBytes | 4/5 | part |
| 20 | UseAttackRate bit 19 | 4/4 | aFlagBytes | 4/5 | part |
| 21 | TargetableOnly bit 20 | 4/4 | aFlagBytes | 4/5 | part |
| 22 | SearchEnemyXY bit 21 | 4/4 | aFlagBytes | 4/5 | part |
| 23 | SearchEnemyNear bit 22 | 4/4 | aFlagBytes | 4/5 | part |
| 24 | SearchOpenXY bit 23 | 4/4 | aFlagBytes | 4/5 | part |
| 25 | TargetCorpse bit 24 | 4/4 | aFlagBytes | 4/5 | part |
| 26 | TargetPet bit 25 | 4/4 | aFlagBytes | 4/5 | part |
| 27 | TargetAlly bit 26 | 4/4 | aFlagBytes | 4/5 | part |
| 28 | TargetItem bit 27 | 4/4 | aFlagBytes | 4/5 | part |
| 29 | AttackNoMana bit 28 | 4/4 | aFlagBytes | 4/5 | part |
| 30 | ItemTgtDo bit 29 | 4/4 | aFlagBytes | 4/5 | part |
| 31 | leftskill bit 30 | 4/4 | aFlagBytes | 4/5 | part |
| 32 | interrupt bit 31 | 4/4 | aFlagBytes | 4/5 | part |
| 33 | TgtPlaceCheck bit 32 | 4/4 | aFlagBytes | 4/5 | part |
| 34 | ItemCheckStart bit 33 | 4/4 | aFlagBytes | 4/5 | part |
| 35 | ItemCltCheckStart bit 34 | 4/4 | aFlagBytes | 4/5 | part |
| 36 | general bit 35 | 4/4 | aFlagBytes | 4/5 | part |
| 37 | scroll bit 36 | 4/4 | aFlagBytes | 4/5 | part |
| 38 | usemanaondo bit 37 | 4/4 | aFlagBytes | 4/5 | part |
| 39 | warp bit 38 | 4/4 | aFlagBytes | 4/5 | part |
| 40 | charclass | c/4 | charclass | c/1 | span |
| 41 | anim | 10/1 | anim | 10/1 | = |
| 42 | monanim | 11/1 | monanim | 11/1 | = |
| 43 | seqtrans | 12/1 | seqtrans | 12/1 | = |
| 44 | seqnum | 13/1 | seqnum | 13/1 | = |
| 45 | range | 14/1 | range | 14/1 | = |
| 46 | SelectProc | 15/1 | SelectProc | 15/1 | = |
| 47 | seqinput | 16/2 | seqinput | 16/1 | span |
| 48 | itypea1 | 18/2 | itypea1 | 18/2 | = |
| 49 | itypea2 | 1a/2 | itypea2 | 1a/2 | = |
| 50 | itypea3 | 1c/2 | itypea3 | 1c/2 | = |
| 51 | itypeb1 | 1e/2 | itypeb1 | 1e/2 | = |
| 52 | itypeb2 | 20/2 | itypeb2 | 20/2 | = |
| 53 | itypeb3 | 22/2 | itypeb3 | 22/2 | = |
| 54 | etypea1 | 24/2 | etypea1 | 24/2 | = |
| 55 | etypea2 | 26/2 | etypea2 | 26/2 | = |
| 56 | etypeb1 | 28/2 | etypeb1 | 28/2 | = |
| 57 | etypeb2 | 2a/2 | etypeb2 | 2a/2 | = |
| 58 | srvstfunc | 2c/2 | srvstfunc | 2c/2 | = |
| 59 | srvdofunc | 2e/2 | srvdofunc | 2e/2 | = |
| 60 | srvprgfunc1 | 30/2 | srvprgfunc | 30/6 | part |
| 61 | srvprgfunc2 | 32/2 | srvprgfunc | 30/6 | part |
| 62 | srvprgfunc3 | 34/2 | srvprgfunc | 30/6 | part |
| 63 | prgcalc1 | 38/4 | prgcalc | 38/12 | part |
| 64 | prgcalc2 | 3c/4 | prgcalc | 38/12 | part |
| 65 | prgcalc3 | 40/4 | prgcalc | 38/12 | part |
| 66 | prgdam | 44/2 | prgdam | 44/1 | span |
| 67 | srvmissile | 46/2 | srvmissile | 46/8 | part |
| 68 | srvmissilea | 48/2 | srvmissile | 46/8 | part |
| 69 | srvmissileb | 4a/2 | srvmissile | 46/8 | part |
| 70 | srvmissilec | 4c/2 | srvmissile | 46/8 | part |
| 71 | srvoverlay | 4e/2 | srvoverlay | 4e/2 | = |
| 72 | aurafilter | 50/4 | aurafilter | 50/4 | = |
| 73 | aurastat1 | 54/2 | aurastat | 54/12 | part |
| 74 | aurastat2 | 56/2 | aurastat | 54/12 | part |
| 75 | aurastat3 | 58/2 | aurastat | 54/12 | part |
| 76 | aurastat4 | 5a/2 | aurastat | 54/12 | part |
| 77 | aurastat5 | 5c/2 | aurastat | 54/12 | part |
| 78 | aurastat6 | 5e/2 | aurastat | 54/12 | part |
| 79 | auralencalc | 60/4 | auralencalc | 60/4 | = |
| 80 | aurarangecalc | 64/4 | aurarangecalc | 64/4 | = |
| 81 | aurastatcalc1 | 68/4 | aurastatcalc | 68/24 | part |
| 82 | aurastatcalc2 | 6c/4 | aurastatcalc | 68/24 | part |
| 83 | aurastatcalc3 | 70/4 | aurastatcalc | 68/24 | part |
| 84 | aurastatcalc4 | 74/4 | aurastatcalc | 68/24 | part |
| 85 | aurastatcalc5 | 78/4 | aurastatcalc | 68/24 | part |
| 86 | aurastatcalc6 | 7c/4 | aurastatcalc | 68/24 | part |
| 87 | aurastate | 80/2 | aurastate | 80/2 | = |
| 88 | auratargetstate | 82/2 | auratargetstate | 82/2 | = |
| 89 | auraevent1 | 84/2 | auraevent | 84/6 | part |
| 90 | auraevent2 | 86/2 | auraevent | 84/6 | part |
| 91 | auraevent3 | 88/2 | auraevent | 84/6 | part |
| 92 | auraeventfunc1 | 8a/2 | auraeventfunc | 8a/6 | part |
| 93 | auraeventfunc2 | 8c/2 | auraeventfunc | 8a/6 | part |
| 94 | auraeventfunc3 | 8e/2 | auraeventfunc | 8a/6 | part |
| 95 | auratgtevent | 90/2 | auratgtevent | 90/2 | = |
| 96 | auratgteventfunc | 92/2 | auratgteventfunc | 92/2 | = |
| 97 | passivestate | 94/2 | passivestate | 94/2 | = |
| 98 | passiveitype | 96/2 | passiveitype | 96/2 | = |
| 99 | passivestat1 | 98/2 | passivestat | 98/10 | part |
| 100 | passivestat2 | 9a/2 | passivestat | 98/10 | part |
| 101 | passivestat3 | 9c/2 | passivestat | 98/10 | part |
| 102 | passivestat4 | 9e/2 | passivestat | 98/10 | part |
| 103 | passivestat5 | a0/2 | passivestat | 98/10 | part |
| 104 | passivecalc1 | a4/4 | passivecalc | a4/20 | part |
| 105 | passivecalc2 | a8/4 | passivecalc | a4/20 | part |
| 106 | passivecalc3 | ac/4 | passivecalc | a4/20 | part |
| 107 | passivecalc4 | b0/4 | passivecalc | a4/20 | part |
| 108 | passivecalc5 | b4/4 | passivecalc | a4/20 | part |
| 109 | passiveevent | b8/2 | passiveevent | b8/2 | = |
| 110 | passiveeventfunc | ba/2 | passiveeventfunc | ba/2 | = |
| 111 | summon | bc/2 | summon | bc/2 | = |
| 112 | pettype | be/2 | pettype | be/1 | span |
| 113 | summode | bf/1 | summode | bf/1 | = |
| 114 | petmax | c0/4 | petmax | c0/4 | = |
| 115 | sumskill1 | c4/2 | sumskill | c4/10 | part |
| 116 | sumskill2 | c6/2 | sumskill | c4/10 | part |
| 117 | sumskill3 | c8/2 | sumskill | c4/10 | part |
| 118 | sumskill4 | ca/2 | sumskill | c4/10 | part |
| 119 | sumskill5 | cc/2 | sumskill | c4/10 | part |
| 120 | sumsk1calc | d0/4 | sumskcalc | d0/20 | part |
| 121 | sumsk2calc | d4/4 | sumskcalc | d0/20 | part |
| 122 | sumsk3calc | d8/4 | sumskcalc | d0/20 | part |
| 123 | sumsk4calc | dc/4 | sumskcalc | d0/20 | part |
| 124 | sumsk5calc | e0/4 | sumskcalc | d0/20 | part |
| 125 | sumumod | e4/2 | sumumod | e4/2 | = |
| 126 | sumoverlay | e6/2 | sumoverlay | e6/2 | = |
| 127 | cltmissile | e8/2 | cltmissile | e8/8 | part |
| 128 | cltmissilea | ea/2 | cltmissile | e8/8 | part |
| 129 | cltmissileb | ec/2 | cltmissile | e8/8 | part |
| 130 | cltmissilec | ee/2 | cltmissile | e8/8 | part |
| 131 | cltmissiled | f0/2 | cltmissiled | f0/2 | = |
| 132 | cltstfunc | f2/2 | cltstfunc | f2/2 | = |
| 133 | cltdofunc | f4/2 | cltdofunc | f4/2 | = |
| 134 | cltprgfunc1 | f6/2 | cltprgfunc | f6/6 | part |
| 135 | cltprgfunc2 | f8/2 | cltprgfunc | f6/6 | part |
| 136 | cltprgfunc3 | fa/2 | cltprgfunc | f6/6 | part |
| 137 | stsound | fc/2 | stsound | fc/2 | = |
| 138 | stsoundclass | fe/2 | stsoundclass | fe/2 | = |
| 139 | dosound | 100/2 | dosound | 100/2 | = |
| 140 | dosound a | 102/2 | dosounda | 102/2 | = |
| 141 | dosound b | 104/2 | dosoundb | 104/2 | = |
| 142 | castoverlay | 106/2 | castoverlay | 106/2 | = |
| 143 | tgtoverlay | 108/2 | tgtoverlay | 108/2 | = |
| 144 | tgtsound | 10a/2 | tgtsound | 10a/2 | = |
| 145 | prgoverlay | 10c/2 | prgoverlay | 10c/2 | = |
| 146 | prgsound | 10e/2 | prgsound | 10e/2 | = |
| 147 | cltoverlaya | 110/2 | cltoverlaya | 110/2 | = |
| 148 | cltoverlayb | 112/2 | cltoverlayb | 112/2 | = |
| 149 | cltcalc1 | 114/4 | cltcalc | 114/12 | part |
| 150 | cltcalc2 | 118/4 | cltcalc | 114/12 | part |
| 151 | cltcalc3 | 11c/4 | cltcalc | 114/12 | part |
| 152 | ItemTarget | 120/2 | ItemTarget | 120/1 | span |
| 153 | ItemCastSound | 122/2 | ItemCastSound | 122/2 | = |
| 154 | ItemCastOverlay | 124/2 | ItemCastOverlay | 124/2 | = |
| 155 | perdelay | 128/4 | perdelay | 128/4 | = |
| 156 | maxlvl | 12c/2 | maxlvl | 12c/2 | = |
| 157 | ResultFlags | 12e/2 | ResultFlags | 12e/2 | = |
| 158 | HitFlags | 130/4 | HitFlags | 130/4 | = |
| 159 | HitClass | 134/4 | HitClass | 134/4 | = |
| 160 | calc1 | 138/4 | calc | 138/16 | part |
| 161 | calc2 | 13c/4 | calc | 138/16 | part |
| 162 | calc3 | 140/4 | calc | 138/16 | part |
| 163 | calc4 | 144/4 | calc | 138/16 | part |
| 164 | Param1 | 148/4 | Param | 148/32 | part |
| 165 | Param2 | 14c/4 | Param | 148/32 | part |
| 166 | Param3 | 150/4 | Param | 148/32 | part |
| 167 | Param4 | 154/4 | Param | 148/32 | part |
| 168 | Param5 | 158/4 | Param | 148/32 | part |
| 169 | Param6 | 15c/4 | Param | 148/32 | part |
| 170 | Param7 | 160/4 | Param | 148/32 | part |
| 171 | Param8 | 164/4 | Param | 148/32 | part |
| 172 | weapsel | 168/2 | weapsel | 168/1 | span |
| 173 | ItemEffect | 16a/2 | ItemEffect | 16a/2 | = |
| 174 | ItemCltEffect | 16c/2 | ItemCltEffect | 16c/2 | = |
| 175 | skpoints | 170/4 | skpoints | 170/4 | = |
| 176 | reqlevel | 174/2 | reqlevel | 174/2 | = |
| 177 | reqstr | 176/2 | reqstr | 176/2 | = |
| 178 | reqdex | 178/2 | reqdex | 178/2 | = |
| 179 | reqint | 17a/2 | reqint | 17a/2 | = |
| 180 | reqvit | 17c/2 | reqvit | 17c/2 | = |
| 181 | reqskill1 | 17e/2 | reqskill | 17e/6 | part |
| 182 | reqskill2 | 180/2 | reqskill | 17e/6 | part |
| 183 | reqskill3 | 182/2 | reqskill | 17e/6 | part |
| 184 | startmana | 184/2 | startmana | 184/2 | = |
| 185 | minmana | 186/2 | minmana | 186/2 | = |
| 186 | manashift | 188/2 | manashift | 188/2 | = |
| 187 | mana | 18a/2 | mana | 18a/2 | = |
| 188 | lvlmana | 18c/2 | lvlmana | 18c/2 | = |
| 189 | attackrank | 18e/1 | attackrank | 18e/1 | = |
| 190 | lineofsight | 18f/1 | lineofsight | 18f/1 | = |
| 191 | delay | 190/4 | delay | 190/4 | = |
| 192 | skilldesc | 194/2 | skilldesc | 194/2 | = |
| 193 | ToHit | 198/4 | ToHit | 198/4 | = |
| 194 | LevToHit | 19c/4 | LevToHit | 19c/4 | = |
| 195 | ToHitCalc | 1a0/4 | ToHitCalc | 1a0/4 | = |
| 196 | HitShift | 1a4/1 | HitShift | 1a4/1 | = |
| 197 | SrcDam | 1a5/3 | SrcDam | 1a5/1 | span |
| 198 | MinDam | 1a8/4 | MinDam | 1a8/4 | = |
| 199 | MaxDam | 1ac/4 | MaxDam | 1ac/4 | = |
| 200 | MinLevDam1 | 1b0/4 | MinLevDam | 1b0/20 | part |
| 201 | MinLevDam2 | 1b4/4 | MinLevDam | 1b0/20 | part |
| 202 | MinLevDam3 | 1b8/4 | MinLevDam | 1b0/20 | part |
| 203 | MinLevDam4 | 1bc/4 | MinLevDam | 1b0/20 | part |
| 204 | MinLevDam5 | 1c0/4 | MinLevDam | 1b0/20 | part |
| 205 | MaxLevDam1 | 1c4/4 | MaxLevDam | 1c4/20 | part |
| 206 | MaxLevDam2 | 1c8/4 | MaxLevDam | 1c4/20 | part |
| 207 | MaxLevDam3 | 1cc/4 | MaxLevDam | 1c4/20 | part |
| 208 | MaxLevDam4 | 1d0/4 | MaxLevDam | 1c4/20 | part |
| 209 | MaxLevDam5 | 1d4/4 | MaxLevDam | 1c4/20 | part |
| 210 | DmgSymPerCalc | 1d8/4 | DmgSymPerCalc | 1d8/4 | = |
| 211 | EType | 1dc/4 | EType | 1dc/1 | span |
| 212 | EMin | 1e0/4 | EMin | 1e0/4 | = |
| 213 | EMax | 1e4/4 | EMax | 1e4/4 | = |
| 214 | EMinLev1 | 1e8/4 | EMinLev | 1e8/20 | part |
| 215 | EMinLev2 | 1ec/4 | EMinLev | 1e8/20 | part |
| 216 | EMinLev3 | 1f0/4 | EMinLev | 1e8/20 | part |
| 217 | EMinLev4 | 1f4/4 | EMinLev | 1e8/20 | part |
| 218 | EMinLev5 | 1f8/4 | EMinLev | 1e8/20 | part |
| 219 | EMaxLev1 | 1fc/4 | EMaxLev | 1fc/20 | part |
| 220 | EMaxLev2 | 200/4 | EMaxLev | 1fc/20 | part |
| 221 | EMaxLev3 | 204/4 | EMaxLev | 1fc/20 | part |
| 222 | EMaxLev4 | 208/4 | EMaxLev | 1fc/20 | part |
| 223 | EMaxLev5 | 20c/4 | EMaxLev | 1fc/20 | part |
| 224 | EDmgSymPerCalc | 210/4 | EDmgSymPerCalc | 210/4 | = |
| 225 | ELen | 214/4 | ELen | 214/4 | = |
| 226 | ELevLen1 | 218/4 | ELevLen | 218/12 | part |
| 227 | ELevLen2 | 21c/4 | ELevLen | 218/12 | part |
| 228 | ELevLen3 | 220/4 | ELevLen | 218/12 | part |
| 229 | ELenSymPerCalc | 224/4 | ELenSymPerCalc | 224/4 | = |
| 230 | restrict | 228/2 | restrict | 228/1 | span |
| 231 | state1 | 22a/2 | state | 22a/6 | part |
| 232 | state2 | 22c/2 | state | 22a/6 | part |
| 233 | state3 | 22e/2 | state | 22a/6 | part |
| 234 | aitype | 230/2 | aitype | 230/1 | span |
| 235 | aibonus | 232/2 | aibonus | 232/2 | = |
| 236 | cost mult | 234/4 | costmult | 234/4 | = |
| 237 | cost add | 238/4 | costadd | 238/4 | = |

### objects · D2ObjectsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Name | 0/63 | Name | 0/64 | part |
| 1 | Token | c0/2 | Token | c0/2 | = |
| 2 | SpawnMax | c3/1 | SpawnMax | c3/1 | = |
| 3 | Selectable0 | c4/1 | Selectable | c4/8 | part |
| 4 | Selectable1 | c5/1 | Selectable | c4/8 | part |
| 5 | Selectable2 | c6/1 | Selectable | c4/8 | part |
| 6 | Selectable3 | c7/1 | Selectable | c4/8 | part |
| 7 | Selectable4 | c8/1 | Selectable | c4/8 | part |
| 8 | Selectable5 | c9/1 | Selectable | c4/8 | part |
| 9 | Selectable6 | ca/1 | Selectable | c4/8 | part |
| 10 | Selectable7 | cb/1 | Selectable | c4/8 | part |
| 11 | TrapProb | cc/4 | TrapProb | cc/1 | span |
| 12 | SizeX | d0/4 | SizeX | d0/4 | = |
| 13 | SizeY | d4/4 | SizeY | d4/4 | = |
| 14 | FrameCnt0 | d8/4 | FrameCnt | d8/32 | part |
| 15 | FrameCnt1 | dc/4 | FrameCnt | d8/32 | part |
| 16 | FrameCnt2 | e0/4 | FrameCnt | d8/32 | part |
| 17 | FrameCnt3 | e4/4 | FrameCnt | d8/32 | part |
| 18 | FrameCnt4 | e8/4 | FrameCnt | d8/32 | part |
| 19 | FrameCnt5 | ec/4 | FrameCnt | d8/32 | part |
| 20 | FrameCnt6 | f0/4 | FrameCnt | d8/32 | part |
| 21 | FrameCnt7 | f4/4 | FrameCnt | d8/32 | part |
| 22 | FrameDelta0 | f8/2 | FrameDelta | f8/16 | part |
| 23 | FrameDelta1 | fa/2 | FrameDelta | f8/16 | part |
| 24 | FrameDelta2 | fc/2 | FrameDelta | f8/16 | part |
| 25 | FrameDelta3 | fe/2 | FrameDelta | f8/16 | part |
| 26 | FrameDelta4 | 100/2 | FrameDelta | f8/16 | part |
| 27 | FrameDelta5 | 102/2 | FrameDelta | f8/16 | part |
| 28 | FrameDelta6 | 104/2 | FrameDelta | f8/16 | part |
| 29 | FrameDelta7 | 106/2 | FrameDelta | f8/16 | part |
| 30 | CycleAnim0 | 108/1 | CycleAnim | 108/8 | part |
| 31 | CycleAnim1 | 109/1 | CycleAnim | 108/8 | part |
| 32 | CycleAnim2 | 10a/1 | CycleAnim | 108/8 | part |
| 33 | CycleAnim3 | 10b/1 | CycleAnim | 108/8 | part |
| 34 | CycleAnim4 | 10c/1 | CycleAnim | 108/8 | part |
| 35 | CycleAnim5 | 10d/1 | CycleAnim | 108/8 | part |
| 36 | CycleAnim6 | 10e/1 | CycleAnim | 108/8 | part |
| 37 | CycleAnim7 | 10f/1 | CycleAnim | 108/8 | part |
| 38 | Lit0 | 110/1 | Lit | 110/8 | part |
| 39 | Lit1 | 111/1 | Lit | 110/8 | part |
| 40 | Lit2 | 112/1 | Lit | 110/8 | part |
| 41 | Lit3 | 113/1 | Lit | 110/8 | part |
| 42 | Lit4 | 114/1 | Lit | 110/8 | part |
| 43 | Lit5 | 115/1 | Lit | 110/8 | part |
| 44 | Lit6 | 116/1 | Lit | 110/8 | part |
| 45 | Lit7 | 117/1 | Lit | 110/8 | part |
| 46 | BlocksLight0 | 118/1 | BlocksLight | 118/8 | part |
| 47 | BlocksLight1 | 119/1 | BlocksLight | 118/8 | part |
| 48 | BlocksLight2 | 11a/1 | BlocksLight | 118/8 | part |
| 49 | BlocksLight3 | 11b/1 | BlocksLight | 118/8 | part |
| 50 | BlocksLight4 | 11c/1 | BlocksLight | 118/8 | part |
| 51 | BlocksLight5 | 11d/1 | BlocksLight | 118/8 | part |
| 52 | BlocksLight6 | 11e/1 | BlocksLight | 118/8 | part |
| 53 | BlocksLight7 | 11f/1 | BlocksLight | 118/8 | part |
| 54 | HasCollision0 | 120/1 | HasCollision | 120/8 | part |
| 55 | HasCollision1 | 121/1 | HasCollision | 120/8 | part |
| 56 | HasCollision2 | 122/1 | HasCollision | 120/8 | part |
| 57 | HasCollision3 | 123/1 | HasCollision | 120/8 | part |
| 58 | HasCollision4 | 124/1 | HasCollision | 120/8 | part |
| 59 | HasCollision5 | 125/1 | HasCollision | 120/8 | part |
| 60 | HasCollision6 | 126/1 | HasCollision | 120/8 | part |
| 61 | HasCollision7 | 127/1 | HasCollision | 120/8 | part |
| 62 | IsAttackable0 | 128/1 | IsAttackable | 128/1 | = |
| 63 | Start0 | 129/1 | Start | 129/8 | part |
| 64 | Start1 | 12a/1 | Start | 129/8 | part |
| 65 | Start2 | 12b/1 | Start | 129/8 | part |
| 66 | Start3 | 12c/1 | Start | 129/8 | part |
| 67 | Start4 | 12d/1 | Start | 129/8 | part |
| 68 | Start5 | 12e/1 | Start | 129/8 | part |
| 69 | Start6 | 12f/1 | Start | 129/8 | part |
| 70 | Start7 | 130/1 | Start | 129/8 | part |
| 71 | OrderFlag0 | 131/1 | OrderFlag | 131/8 | part |
| 72 | OrderFlag1 | 132/1 | OrderFlag | 131/8 | part |
| 73 | OrderFlag2 | 133/1 | OrderFlag | 131/8 | part |
| 74 | OrderFlag3 | 134/1 | OrderFlag | 131/8 | part |
| 75 | OrderFlag4 | 135/1 | OrderFlag | 131/8 | part |
| 76 | OrderFlag5 | 136/1 | OrderFlag | 131/8 | part |
| 77 | OrderFlag6 | 137/1 | OrderFlag | 131/8 | part |
| 78 | OrderFlag7 | 138/1 | OrderFlag | 131/8 | part |
| 79 | EnvEffect | 139/1 | EnvEffect | 139/1 | = |
| 80 | IsDoor | 13a/1 | IsDoor | 13a/1 | = |
| 81 | BlocksVis | 13b/1 | BlocksVis | 13b/1 | = |
| 82 | Orientation | 13c/1 | Orientation | 13c/1 | = |
| 83 | PreOperate | 13d/1 | PreOperate | 13d/1 | = |
| 84 | Trans | 13e/1 | Trans | 13e/1 | = |
| 85 | Mode0 | 13f/1 | Mode | 13f/8 | part |
| 86 | Mode1 | 140/1 | Mode | 13f/8 | part |
| 87 | Mode2 | 141/1 | Mode | 13f/8 | part |
| 88 | Mode3 | 142/1 | Mode | 13f/8 | part |
| 89 | Mode4 | 143/1 | Mode | 13f/8 | part |
| 90 | Mode5 | 144/1 | Mode | 13f/8 | part |
| 91 | Mode6 | 145/1 | Mode | 13f/8 | part |
| 92 | Mode7 | 146/2 | Mode | 13f/8 | span |
| 93 | Xoffset | 148/4 | Xoffset | 148/4 | = |
| 94 | Yoffset | 14c/4 | Yoffset | 14c/4 | = |
| 95 | Draw | 150/1 | Draw | 150/1 | = |
| 96 | HD | 151/1 | HD | 151/1 | = |
| 97 | TR | 152/1 | TR | 152/1 | = |
| 98 | LG | 153/1 | LG | 153/1 | = |
| 99 | RA | 154/1 | RA | 154/1 | = |
| 100 | LA | 155/1 | LA | 155/1 | = |
| 101 | RH | 156/1 | RH | 156/1 | = |
| 102 | LH | 157/1 | LH | 157/1 | = |
| 103 | SH | 158/1 | SH | 158/1 | = |
| 104 | S1 | 159/1 | S1 | 159/1 | = |
| 105 | S2 | 15a/1 | S2 | 15a/1 | = |
| 106 | S3 | 15b/1 | S3 | 15b/1 | = |
| 107 | S4 | 15c/1 | S4 | 15c/1 | = |
| 108 | S5 | 15d/1 | S5 | 15d/1 | = |
| 109 | S6 | 15e/1 | S6 | 15e/1 | = |
| 110 | S7 | 15f/1 | S7 | 15f/1 | = |
| 111 | S8 | 160/1 | S8 | 160/1 | = |
| 112 | TotalPieces | 161/1 | TotalPieces | 161/1 | = |
| 113 | XSpace | 162/1 | XSpace | 162/1 | = |
| 114 | YSpace | 163/1 | YSpace | 163/1 | = |
| 115 | Red | 164/1 | Red | 164/1 | = |
| 116 | Green | 165/1 | Green | 165/1 | = |
| 117 | Blue | 166/1 | Blue | 166/1 | = |
| 118 | SubClass | 167/1 | SubClass | 167/1 | = |
| 119 | NameOffset | 168/4 | NameOffset | 168/4 | = |
| 120 | MonsterOK | 16d/1 | MonsterOK | 16d/1 | = |
| 121 | OperateRange | 16e/1 | OperateRange | 16e/1 | = |
| 122 | ShrineFunction | 16f/1 | ShrineFunction | 16f/1 | = |
| 123 | Act | 170/1 | Act | 170/1 | = |
| 124 | Lockable | 171/1 | Lockable | 171/1 | = |
| 125 | Gore | 172/1 | Gore | 172/1 | = |
| 126 | Restore | 173/1 | Restore | 173/1 | = |
| 127 | RestoreVirgins | 174/1 | RestoreVirgins | 174/1 | = |
| 128 | Sync | 175/3 | Sync | 175/1 | span |
| 129 | Parm0 | 178/4 | Parm | 178/32 | part |
| 130 | Parm1 | 17c/4 | Parm | 178/32 | part |
| 131 | Parm2 | 180/4 | Parm | 178/32 | part |
| 132 | Parm3 | 184/4 | Parm | 178/32 | part |
| 133 | Parm4 | 188/4 | Parm | 178/32 | part |
| 134 | Parm5 | 18c/4 | Parm | 178/32 | part |
| 135 | Parm6 | 190/4 | Parm | 178/32 | part |
| 136 | Parm7 | 194/4 | Parm | 178/32 | part |
| 137 | nTgtFX | 198/1 | nTgtFX | 198/1 | = |
| 138 | nTgtFY | 199/1 | nTgtFY | 199/1 | = |
| 139 | nTgtBX | 19a/1 | nTgtBX | 19a/1 | = |
| 140 | nTgtBY | 19b/1 | nTgtBY | 19b/1 | = |
| 141 | Damage | 19c/1 | Damage | 19c/1 | = |
| 142 | CollisionSubst | 19d/3 | CollisionSubst | 19d/1 | span |
| 143 | Left | 1a0/4 | Left | 1a0/4 | = |
| 144 | Top | 1a4/4 | Top | 1a4/4 | = |
| 145 | Width | 1a8/4 | Width | 1a8/4 | = |
| 146 | Height | 1ac/4 | Height | 1ac/4 | = |
| 147 | Beta | 1b0/1 | Beta | 1b0/1 | = |
| 148 | InitFn | 1b1/1 | InitFn | 1b1/1 | = |
| 149 | PopulateFn | 1b2/1 | PopulateFn | 1b2/1 | = |
| 150 | OperateFn | 1b3/1 | OperateFn | 1b3/1 | = |
| 151 | ClientFn | 1b4/1 | ClientFn | 1b4/1 | = |
| 152 | Overlay | 1b5/1 | Overlay | 1b5/1 | = |
| 153 | BlockMissile | 1b6/1 | BlockMissile | 1b6/1 | = |
| 154 | DrawUnder | 1b7/1 | DrawUnder | 1b7/1 | = |
| 155 | OpenWarp | 1b8/4 | OpenWarp | 1b8/1 | span |
| 156 | AutoMap | 1bc/4 | AutoMap | 1bc/4 | = |

### missiles · D2MissilesTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Missile | 0/2 | Missile | 0/2 | = |
| 1 | LastCollide bit 0 | 4/4 | aFlagBytes | 4/2 | span |
| 2 | Explosion bit 1 | 4/4 | aFlagBytes | 4/2 | span |
| 3 | Pierce bit 2 | 4/4 | aFlagBytes | 4/2 | span |
| 4 | CanSlow bit 3 | 4/4 | aFlagBytes | 4/2 | span |
| 5 | CanDestroy bit 4 | 4/4 | aFlagBytes | 4/2 | span |
| 6 | ClientSend bit 5 | 4/4 | aFlagBytes | 4/2 | span |
| 7 | GetHit bit 6 | 4/4 | aFlagBytes | 4/2 | span |
| 8 | SoftHit bit 7 | 4/4 | aFlagBytes | 4/2 | span |
| 9 | ApplyMastery bit 8 | 4/4 | aFlagBytes | 4/2 | span |
| 10 | ReturnFire bit 9 | 4/4 | aFlagBytes | 4/2 | span |
| 11 | Town bit 10 | 4/4 | aFlagBytes | 4/2 | span |
| 12 | SrcTown bit 11 | 4/4 | aFlagBytes | 4/2 | span |
| 13 | NoMultiShot bit 12 | 4/4 | aFlagBytes | 4/2 | span |
| 14 | NoUniqueMod bit 13 | 4/4 | aFlagBytes | 4/2 | span |
| 15 | Half2HSrc bit 14 | 4/4 | aFlagBytes | 4/2 | span |
| 16 | MissileSkill bit 15 | 4/4 | aFlagBytes | 4/2 | span |
| 17 | pCltDoFunc | 8/2 | nCltDoFunc | 8/2 | = |
| 18 | pCltHitFunc | a/2 | nCltHitFunc | a/2 | = |
| 19 | pSrvDoFunc | c/2 | nSrvDoFunc | c/2 | = |
| 20 | pSrvHitFunc | e/2 | nSrvHitFunc | e/2 | = |
| 21 | pSrvDmgFunc | 10/2 | nSrvDmgFunc | 10/2 | = |
| 22 | TravelSound | 12/2 | TravelSound | 12/2 | = |
| 23 | HitSound | 14/2 | HitSound | 14/2 | = |
| 24 | ExplosionMissile | 16/2 | ExplosionMissile | 16/2 | = |
| 25 | SubMissile1 | 18/2 | SubMissile1 | 18/2 | = |
| 26 | SubMissile2 | 1a/2 | SubMissile2 | 1a/2 | = |
| 27 | SubMissile3 | 1c/2 | SubMissile3 | 1c/2 | = |
| 28 | CltSubMissile1 | 1e/2 | CltSubMissile1 | 1e/2 | = |
| 29 | CltSubMissile2 | 20/2 | CltSubMissile2 | 20/2 | = |
| 30 | CltSubMissile3 | 22/2 | CltSubMissile3 | 22/2 | = |
| 31 | HitSubMissile1 | 24/2 | HitSubMissile1 | 24/2 | = |
| 32 | HitSubMissile2 | 26/2 | HitSubMissile2 | 26/2 | = |
| 33 | HitSubMissile3 | 28/2 | HitSubMissile3 | 28/2 | = |
| 34 | HitSubMissile4 | 2a/2 | HitSubMissile4 | 2a/2 | = |
| 35 | CltHitSubMissile1 | 2c/2 | CltHitSubMissile1 | 2c/2 | = |
| 36 | CltHitSubMissile2 | 2e/2 | CltHitSubMissile2 | 2e/2 | = |
| 37 | CltHitSubMissile3 | 30/2 | CltHitSubMissile3 | 30/2 | = |
| 38 | CltHitSubMissile4 | 32/2 | CltHitSubMissile4 | 32/2 | = |
| 39 | ProgSound | 34/2 | ProgSound | 34/2 | = |
| 40 | ProgOverlay | 36/2 | ProgOverlay | 36/2 | = |
| 41 | Param1 | 38/4 | Param1 | 38/4 | = |
| 42 | Param2 | 3c/4 | Param2 | 3c/4 | = |
| 43 | Param3 | 40/4 | Param3 | 40/4 | = |
| 44 | Param4 | 44/4 | Param4 | 44/4 | = |
| 45 | Param5 | 48/4 | Param5 | 48/4 | = |
| 46 | sHitPar1 | 4c/4 | sHitPar1 | 4c/4 | = |
| 47 | sHitPar2 | 50/4 | sHitPar2 | 50/4 | = |
| 48 | sHitPar3 | 54/4 | sHitPar3 | 54/4 | = |
| 49 | CltParam1 | 58/4 | CltParam1 | 58/4 | = |
| 50 | CltParam2 | 5c/4 | CltParam2 | 5c/4 | = |
| 51 | CltParam3 | 60/4 | CltParam3 | 60/4 | = |
| 52 | CltParam4 | 64/4 | CltParam4 | 64/4 | = |
| 53 | CltParam5 | 68/4 | CltParam5 | 68/4 | = |
| 54 | cHitPar1 | 6c/4 | cHitPar1 | 6c/4 | = |
| 55 | cHitPar2 | 70/4 | cHitPar2 | 70/4 | = |
| 56 | cHitPar3 | 74/4 | cHitPar3 | 74/4 | = |
| 57 | dParam1 | 78/4 | dParam1 | 78/4 | = |
| 58 | dParam2 | 7c/4 | dParam2 | 7c/4 | = |
| 59 | SrvCalc1 | 80/4 | SrvCalc1 | 80/4 | = |
| 60 | CltCalc1 | 84/4 | CltCalc1 | 84/4 | = |
| 61 | SHitCalc1 | 88/4 | SHitCalc1 | 88/4 | = |
| 62 | CHitCalc1 | 8c/4 | CHitCalc1 | 8c/4 | = |
| 63 | DmgCalc1 | 90/4 | DmgCalc1 | 90/4 | = |
| 64 | HitClass | 94/2 | HitClass | 94/1 | span |
| 65 | Range | 96/2 | Range | 96/2 | = |
| 66 | LevRange | 98/2 | LevRange | 98/2 | = |
| 67 | Vel | 9a/1 | Vel | 9a/1 | = |
| 68 | VelLev | 9b/1 | VelLev | 9b/1 | = |
| 69 | MaxVel | 9c/2 | MaxVel | 9c/1 | span |
| 70 | Accel | 9e/2 | Accel | 9e/2 | = |
| 71 | animrate | a0/2 | animrate | a0/2 | = |
| 72 | xoffset | a2/2 | xoffset | a2/2 | = |
| 73 | yoffset | a4/2 | yoffset | a4/2 | = |
| 74 | zoffset | a6/2 | zoffset | a6/2 | = |
| 75 | HitFlags | a8/4 | HitFlags | a8/4 | = |
| 76 | ResultFlags | ac/2 | ResultFlags | ac/2 | = |
| 77 | KnockBack | ae/2 | KnockBack | ae/1 | span |
| 78 | MinDamage | b0/4 | MinDamage | b0/4 | = |
| 79 | MaxDamage | b4/4 | MaxDamage | b4/4 | = |
| 80 | MinLevDam1 | b8/4 | MinLevDam1 | b8/4 | = |
| 81 | MinLevDam2 | bc/4 | MinLevDam2 | bc/4 | = |
| 82 | MinLevDam3 | c0/4 | MinLevDam3 | c0/4 | = |
| 83 | MinLevDam4 | c4/4 | MinLevDam4 | c4/4 | = |
| 84 | MinLevDam5 | c8/4 | MinLevDam5 | c8/4 | = |
| 85 | MaxLevDam1 | cc/4 | MaxLevDam1 | cc/4 | = |
| 86 | MaxLevDam2 | d0/4 | MaxLevDam2 | d0/4 | = |
| 87 | MaxLevDam3 | d4/4 | MaxLevDam3 | d4/4 | = |
| 88 | MaxLevDam4 | d8/4 | MaxLevDam4 | d8/4 | = |
| 89 | MaxLevDam5 | dc/4 | MaxLevDam5 | dc/4 | = |
| 90 | DmgSymPerCalc | e0/4 | DmgSymPerCalc | e0/4 | = |
| 91 | EType | e4/4 | EType | e4/1 | span |
| 92 | EMin | e8/4 | EMin | e8/4 | = |
| 93 | EMax | ec/4 | EMax | ec/4 | = |
| 94 | MinELev1 | f0/4 | MinELev1 | f0/4 | = |
| 95 | MinELev2 | f4/4 | MinELev2 | f4/4 | = |
| 96 | MinELev3 | f8/4 | MinELev3 | f8/4 | = |
| 97 | MinELev4 | fc/4 | MinELev4 | fc/4 | = |
| 98 | MinELev5 | 100/4 | MinELev5 | 100/4 | = |
| 99 | MaxELev1 | 104/4 | MaxELev1 | 104/4 | = |
| 100 | MaxELev2 | 108/4 | MaxELev2 | 108/4 | = |
| 101 | MaxELev3 | 10c/4 | MaxELev3 | 10c/4 | = |
| 102 | MaxELev4 | 110/4 | MaxELev4 | 110/4 | = |
| 103 | MaxELev5 | 114/4 | MaxELev5 | 114/4 | = |
| 104 | EDmgSymPerCalc | 118/4 | EDmgSymPerCalc | 118/4 | = |
| 105 | ELen | 11c/4 | ELen | 11c/4 | = |
| 106 | ELevLen1 | 120/4 | ELevLen1 | 120/4 | = |
| 107 | ELevLen2 | 124/4 | ELevLen2 | 124/4 | = |
| 108 | ELevLen3 | 128/4 | ELevLen3 | 128/4 | = |
| 109 | CltSrcTown | 12c/1 | CltSrcTown | 12c/1 | = |
| 110 | SrcDamage | 12d/1 | SrcDamage | 12d/1 | = |
| 111 | SrcMissDmg | 12e/1 | SrcMissDmg | 12e/1 | = |
| 112 | Holy | 12f/1 | Holy | 12f/1 | = |
| 113 | Light | 130/1 | Light | 130/1 | = |
| 114 | Flicker | 131/1 | Flicker | 131/1 | = |
| 115 | Red | 132/1 | Red | 132/1 | = |
| 116 | Green | 133/1 | Green | 133/1 | = |
| 117 | Blue | 134/1 | Blue | 134/1 | = |
| 118 | InitSteps | 135/1 | InitSteps | 135/1 | = |
| 119 | Activate | 136/1 | Activate | 136/1 | = |
| 120 | LoopAnim | 137/1 | LoopAnim | 137/1 | = |
| 121 | CelFile | 138/64 | CelFile | 138/64 | = |
| 122 | AnimLen | 178/4 | AnimLen | 178/1 | span |
| 123 | RandStart | 17c/4 | RandStart | 17c/4 | = |
| 124 | SubLoop | 180/1 | SubLoop | 180/1 | = |
| 125 | SubStart | 181/1 | SubStart | 181/1 | = |
| 126 | SubStop | 182/1 | SubStop | 182/1 | = |
| 127 | CollideType | 183/1 | CollideType | 183/1 | = |
| 128 | Collision | 184/1 | Collision | 184/1 | = |
| 129 | ClientCol | 185/1 | ClientCol | 185/1 | = |
| 130 | CollideKill | 186/1 | CollideKill | 186/1 | = |
| 131 | CollideFriend | 187/1 | CollideFriend | 187/1 | = |
| 132 | NextHit | 188/1 | NextHit | 188/1 | = |
| 133 | NextDelay | 189/1 | NextDelay | 189/1 | = |
| 134 | Size | 18a/1 | Size | 18a/1 | = |
| 135 | ToHit | 18b/1 | ToHit | 18b/1 | = |
| 136 | AlwaysExplode | 18c/1 | AlwaysExplode | 18c/1 | = |
| 137 | Trans | 18d/1 | Trans | 18d/1 | = |
| 138 | Qty | 18e/2 | Qty | 18e/1 | span |
| 139 | SpecialSetup | 190/4 | SpecialSetup | 190/4 | = |
| 140 | Skill | 194/2 | Skill | 194/2 | = |
| 141 | HitShift | 196/4 | HitShift | 196/1 | span |
| 142 | DamageRate | 19c/4 | DamageRate | 19c/4 | = |
| 143 | NumDirections | 1a0/1 | NumDirections | 1a0/1 | = |
| 144 | AnimSpeed | 1a1/1 | AnimSpeed | 1a1/1 | = |
| 145 | LocalBlood | 1a2/2 | LocalBlood | 1a2/1 | span |

### monstats2 · D2MonStats2Txt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Id | 0/2 | Id | 0/2 | = |
| 1 | noGfxHitTest bit 0 | 4/4 | aFlagBytes | 4/3 | span |
| 2 | noMap bit 1 | 4/4 | aFlagBytes | 4/3 | span |
| 3 | noOvly bit 2 | 4/4 | aFlagBytes | 4/3 | span |
| 4 | isSel bit 3 | 4/4 | aFlagBytes | 4/3 | span |
| 5 | alSel bit 4 | 4/4 | aFlagBytes | 4/3 | span |
| 6 | noSel bit 5 | 4/4 | aFlagBytes | 4/3 | span |
| 7 | shiftSel bit 6 | 4/4 | aFlagBytes | 4/3 | span |
| 8 | corpseSel bit 7 | 4/4 | aFlagBytes | 4/3 | span |
| 9 | revive bit 8 | 4/4 | aFlagBytes | 4/3 | span |
| 10 | isAtt bit 9 | 4/4 | aFlagBytes | 4/3 | span |
| 11 | small bit 10 | 4/4 | aFlagBytes | 4/3 | span |
| 12 | large bit 11 | 4/4 | aFlagBytes | 4/3 | span |
| 13 | soft bit 12 | 4/4 | aFlagBytes | 4/3 | span |
| 14 | critter bit 13 | 4/4 | aFlagBytes | 4/3 | span |
| 15 | shadow bit 14 | 4/4 | aFlagBytes | 4/3 | span |
| 16 | noUniqueShift bit 15 | 4/4 | aFlagBytes | 4/3 | span |
| 17 | compositeDeath bit 16 | 4/4 | aFlagBytes | 4/3 | span |
| 18 | inert bit 17 | 4/4 | aFlagBytes | 4/3 | span |
| 19 | objCol bit 18 | 4/4 | aFlagBytes | 4/3 | span |
| 20 | deadCol bit 19 | 4/4 | aFlagBytes | 4/3 | span |
| 21 | unflatDead bit 20 | 4/4 | aFlagBytes | 4/3 | span |
| 22 | SizeX | 8/1 | SizeX | 8/1 | = |
| 23 | SizeY | 9/1 | SizeY | 9/1 | = |
| 24 | spawnCol | a/1 | spawnCol | a/1 | = |
| 25 | Height | b/1 | Height | b/1 | = |
| 26 | overlayHeight | c/1 | overlayHeight | c/1 | = |
| 27 | pixHeight | d/1 | pixHeight | d/1 | = |
| 28 | MeleeRng | e/2 | MeleeRng | e/1 | span |
| 29 | BaseW | 10/4 | BaseW | 10/4 | = |
| 30 | HitClass | 14/4 | HitClass | 14/1 | span |
| 31 | HD bit 0 | e8/4 | HD | e8/2 | span |
| 32 | TR bit 1 | e8/4 | HD | e8/2 | span |
| 33 | LG bit 2 | e8/4 | HD | e8/2 | span |
| 34 | RA bit 3 | e8/4 | HD | e8/2 | span |
| 35 | LA bit 4 | e8/4 | HD | e8/2 | span |
| 36 | RH bit 5 | e8/4 | HD | e8/2 | span |
| 37 | LH bit 6 | e8/4 | HD | e8/2 | span |
| 38 | SH bit 7 | e8/4 | HD | e8/2 | span |
| 39 | S1 bit 8 | e8/4 | HD | e8/2 | span |
| 40 | S2 bit 9 | e8/4 | HD | e8/2 | span |
| 41 | S3 bit 10 | e8/4 | HD | e8/2 | span |
| 42 | S4 bit 11 | e8/4 | HD | e8/2 | span |
| 43 | S5 bit 12 | e8/4 | HD | e8/2 | span |
| 44 | S6 bit 13 | e8/4 | HD | e8/2 | span |
| 45 | S7 bit 14 | e8/4 | HD | e8/2 | span |
| 46 | S8 bit 15 | e8/4 | HD | e8/2 | span |
| 47 | TotalPieces | ec/4 | TotalPieces | ec/1 | span |
| 48 | mDT bit 0 | f0/4 | mDT | f0/2 | span |
| 49 | mNU bit 1 | f0/4 | mDT | f0/2 | span |
| 50 | mWL bit 2 | f0/4 | mDT | f0/2 | span |
| 51 | mGH bit 3 | f0/4 | mDT | f0/2 | span |
| 52 | mA1 bit 4 | f0/4 | mDT | f0/2 | span |
| 53 | mA2 bit 5 | f0/4 | mDT | f0/2 | span |
| 54 | mBL bit 6 | f0/4 | mDT | f0/2 | span |
| 55 | mSC bit 7 | f0/4 | mDT | f0/2 | span |
| 56 | mS1 bit 8 | f0/4 | mDT | f0/2 | span |
| 57 | mS2 bit 9 | f0/4 | mDT | f0/2 | span |
| 58 | mS3 bit 10 | f0/4 | mDT | f0/2 | span |
| 59 | mS4 bit 11 | f0/4 | mDT | f0/2 | span |
| 60 | mDD bit 12 | f0/4 | mDT | f0/2 | span |
| 61 | mKB bit 13 | f0/4 | mDT | f0/2 | span |
| 62 | mSQ bit 14 | f0/4 | mDT | f0/2 | span |
| 63 | mRN bit 15 | f0/4 | mDT | f0/2 | span |
| 64 | dDT | f4/1 | byDirDT | f4/16 | part |
| 65 | dNU | f5/1 | byDirDT | f4/16 | part |
| 66 | dWL | f6/1 | byDirDT | f4/16 | part |
| 67 | dGH | f7/1 | byDirDT | f4/16 | part |
| 68 | dA1 | f8/1 | byDirDT | f4/16 | part |
| 69 | dA2 | f9/1 | byDirDT | f4/16 | part |
| 70 | dBL | fa/1 | byDirDT | f4/16 | part |
| 71 | dSC | fb/1 | byDirDT | f4/16 | part |
| 72 | dS1 | fc/1 | byDirDT | f4/16 | part |
| 73 | dS2 | fd/1 | byDirDT | f4/16 | part |
| 74 | dS3 | fe/1 | byDirDT | f4/16 | part |
| 75 | dS4 | ff/1 | byDirDT | f4/16 | part |
| 76 | dDD | 100/1 | byDirDT | f4/16 | part |
| 77 | dKB | 101/1 | byDirDT | f4/16 | part |
| 78 | dSQ | 102/1 | byDirDT | f4/16 | part |
| 79 | dRN | 103/1 | byDirDT | f4/16 | part |
| 80 | A1mv bit 4 | 104/4 | A1mv | 104/2 | span |
| 81 | A2mv bit 5 | 104/4 | A1mv | 104/2 | span |
| 82 | SCmv bit 7 | 104/4 | A1mv | 104/2 | span |
| 83 | S1mv bit 8 | 104/4 | A1mv | 104/2 | span |
| 84 | S2mv bit 9 | 104/4 | A1mv | 104/2 | span |
| 85 | S3mv bit 10 | 104/4 | A1mv | 104/2 | span |
| 86 | S4mv bit 11 | 104/4 | A1mv | 104/2 | span |
| 87 | InfernoLen | 108/1 | byInfernoLen | 108/1 | = |
| 88 | InfernoAnim | 109/1 | byInfernoAnim | 109/1 | = |
| 89 | InfernoRollback | 10a/1 | byInfernoRollback | 10a/1 | = |
| 90 | ResurrectMode | 10b/1 | byResurrectMode | 10b/1 | = |
| 91 | ResurrectSkill | 10c/2 | wResurrectSkill | 10c/2 | = |
| 92 | htTop | 10e/2 | nHtTop | 10e/2 | = |
| 93 | htLeft | 110/2 | nHtLeft | 110/2 | = |
| 94 | htWidth | 112/2 | nHtWidth | 112/2 | = |
| 95 | htHeight | 114/2 | nHtHeight | 114/2 | = |
| 96 | automapCel | 118/4 | nAutomapCel | 118/4 | = |
| 97 | localBlood | 11c/1 | byLocalBlood | 11c/1 | = |
| 98 | bleed | 11d/1 | byBleed | 11d/1 | = |
| 99 | light | 11e/1 | byLight | 11e/1 | = |
| 100 | light-r | 11f/1 | byLgtR | 11f/1 | = |
| 101 | light-g | 120/1 | byLgtG | 120/1 | = |
| 102 | light-b | 121/1 | byLgtB | 121/1 | = |
| 103 | Utrans | 122/1 | byUtrans | 122/3 | part |
| 104 | Utrans(N) | 123/1 | byUtrans | 122/3 | part |
| 105 | Utrans(H) | 124/4 | byUtrans | 122/3 | span |
| 106 | Heart | 128/4 | nHeart | 128/4 | = |
| 107 | BodyPart | 12c/4 | nBodyPart | 12c/4 | = |
| 108 | restore | 130/4 | byRestore | 130/1 | span |

### itemstatcost · D2ItemStatCostTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | stat | 0/2 | stat | 0/2 | = |
| 1 | send other bit 0 | 4/4 | aItemStatFlags | 4/4 | = |
| 2 | signed bit 1 | 4/4 | aItemStatFlags | 4/4 | = |
| 3 | damagerelated bit 2 | 4/4 | aItemStatFlags | 4/4 | = |
| 4 | itemspecific bit 3 | 4/4 | aItemStatFlags | 4/4 | = |
| 5 | direct bit 4 | 4/4 | aItemStatFlags | 4/4 | = |
| 6 | updateanimrate bit 9 | 4/4 | aItemStatFlags | 4/4 | = |
| 7 | fmin bit 10 | 4/4 | aItemStatFlags | 4/4 | = |
| 8 | fcallback bit 11 | 4/4 | aItemStatFlags | 4/4 | = |
| 9 | saved bit 12 | 4/4 | aItemStatFlags | 4/4 | = |
| 10 | csvsigned bit 13 | 4/4 | aItemStatFlags | 4/4 | = |
| 11 | send bits | 8/1 | sendBits | 8/1 | = |
| 12 | send param bits | 9/1 | sendParamBits | 9/1 | = |
| 13 | csvbits | a/1 | csvbits | a/1 | = |
| 14 | csvparam | b/1 | csvparam | b/1 | = |
| 15 | divide | c/4 | divide | c/4 | = |
| 16 | multiply | 10/4 | multiply | 10/4 | = |
| 17 | add | 14/4 | add | 14/4 | = |
| 18 | valshift | 18/1 | valshift | 18/1 | = |
| 19 | save bits | 19/1 | saveBits | 19/2 | part |
| 20 | 1.09-save bits | 1a/2 | saveBits | 19/2 | span |
| 21 | save add | 1c/4 | saveAdd | 1c/8 | part |
| 22 | 1.09-save add | 20/4 | saveAdd | 1c/8 | part |
| 23 | save param bits | 24/4 | saveParamBits | 24/4 | = |
| 24 | minaccr | 2c/4 | minaccr | 2c/4 | = |
| 25 | encode | 30/2 | encode | 30/1 | span |
| 26 | maxstat | 32/2 | maxstat | 32/2 | = |
| 27 | descpriority | 34/2 | descpriority | 34/2 | = |
| 28 | descfunc | 36/1 | descfunc | 36/1 | = |
| 29 | descval | 37/1 | descval | 37/1 | = |
| 30 | descstrpos | 38/2 | descstrpos | 38/2 | = |
| 31 | descstrneg | 3a/2 | descstrneg | 3a/2 | = |
| 32 | descstr2 | 3c/2 | descstr2 | 3c/2 | = |
| 33 | dgrp | 3e/2 | dgrp | 3e/2 | = |
| 34 | dgrpfunc | 40/1 | dgrpfunc | 40/1 | = |
| 35 | dgrpval | 41/1 | dgrpval | 41/1 | = |
| 36 | dgrpstrpos | 42/2 | dgrpstrpos | 42/2 | = |
| 37 | dgrpstrneg | 44/2 | dgrpstrneg | 44/2 | = |
| 38 | dgrpstr2 | 46/2 | dgrpstr2 | 46/2 | = |
| 39 | itemevent1 | 48/2 | itemevent1 | 48/2 | = |
| 40 | itemevent2 | 4a/2 | itemevent2 | 4a/2 | = |
| 41 | itemeventfunc1 | 4c/2 | itemeventfunc1 | 4c/2 | = |
| 42 | itemeventfunc2 | 4e/2 | itemeventfunc2 | 4e/2 | = |
| 43 | keepzero | 50/4 | keepzero | 50/1 | span |
| 44 | op | 54/1 | op | 54/1 | = |
| 45 | op param | 55/1 | opParam | 55/1 | = |
| 46 | op base | 56/2 | opBase | 56/2 | = |
| 47 | op stat1 | 58/2 | opStat1 | 58/2 | = |
| 48 | op stat2 | 5a/2 | opStat2 | 5a/2 | = |
| 49 | op stat3 | 5c/2 | opStat3 | 5c/2 | = |
| 50 | stuff | 140/4 | nChargedSkillLevelBits | 140/4 | = |

### levels · D2LevelsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Id | 0/2 | Id | 0/2 | = |
| 1 | Pal | 2/1 | Pal | 2/1 | = |
| 2 | Act | 3/1 | Act | 3/1 | = |
| 3 | Teleport | 4/1 | Teleport | 4/1 | = |
| 4 | Rain | 5/1 | Rain | 5/1 | = |
| 5 | Mud | 6/1 | Mud | 6/1 | = |
| 6 | NoPer | 7/1 | NoPer | 7/1 | = |
| 7 | IsInside | 8/1 | IsInside | 8/1 | = |
| 8 | DrawEdges | 9/3 | DrawEdges | 9/1 | span |
| 9 | WarpDist | c/4 | WarpDist | c/4 | = |
| 10 | MonLvl1 | 10/2 | MonLvl | 10/6 | part |
| 11 | MonLvl2 | 12/2 | MonLvl | 10/6 | part |
| 12 | MonLvl3 | 14/2 | MonLvl | 10/6 | part |
| 13 | MonLvl1Ex | 16/2 | MonLvlEx | 16/6 | part |
| 14 | MonLvl2Ex | 18/2 | MonLvlEx | 16/6 | part |
| 15 | MonLvl3Ex | 1a/2 | MonLvlEx | 16/6 | part |
| 16 | MonDen | 1c/4 | MonDen | 1c/12 | part |
| 17 | MonDen(N) | 20/4 | MonDen | 1c/12 | part |
| 18 | MonDen(H) | 24/4 | MonDen | 1c/12 | part |
| 19 | MonUMin | 28/1 | MonUMin | 28/3 | part |
| 20 | MonUMin(N) | 29/1 | MonUMin | 28/3 | part |
| 21 | MonUMin(H) | 2a/1 | MonUMin | 28/3 | part |
| 22 | MonUMax | 2b/1 | MonUMax | 2b/3 | part |
| 23 | MonUMax(N) | 2c/1 | MonUMax | 2b/3 | part |
| 24 | MonUMax(H) | 2d/1 | MonUMax | 2b/3 | part |
| 25 | MonWndr | 2e/1 | MonWndr | 2e/1 | = |
| 26 | MonSpcWalk | 2f/1 | MonSpcWalk | 2f/1 | = |
| 27 | Quest | 30/1 | Quest | 30/1 | = |
| 28 | rangedspawn | 31/1 | rangedspawn | 31/1 | = |
| 29 | NumMon | 32/4 | NumMon | 32/1 | span |
| 30 | mon1 | 36/2 | mon | 36/50 | part |
| 31 | mon2 | 38/2 | mon | 36/50 | part |
| 32 | mon3 | 3a/2 | mon | 36/50 | part |
| 33 | mon4 | 3c/2 | mon | 36/50 | part |
| 34 | mon5 | 3e/2 | mon | 36/50 | part |
| 35 | mon6 | 40/2 | mon | 36/50 | part |
| 36 | mon7 | 42/2 | mon | 36/50 | part |
| 37 | mon8 | 44/2 | mon | 36/50 | part |
| 38 | mon9 | 46/2 | mon | 36/50 | part |
| 39 | mon10 | 48/2 | mon | 36/50 | part |
| 40 | mon11 | 4a/2 | mon | 36/50 | part |
| 41 | mon12 | 4c/2 | mon | 36/50 | part |
| 42 | mon13 | 4e/2 | mon | 36/50 | part |
| 43 | mon14 | 50/2 | mon | 36/50 | part |
| 44 | mon15 | 52/2 | mon | 36/50 | part |
| 45 | mon16 | 54/2 | mon | 36/50 | part |
| 46 | mon17 | 56/2 | mon | 36/50 | part |
| 47 | mon18 | 58/2 | mon | 36/50 | part |
| 48 | mon19 | 5a/2 | mon | 36/50 | part |
| 49 | mon20 | 5c/2 | mon | 36/50 | part |
| 50 | mon21 | 5e/2 | mon | 36/50 | part |
| 51 | mon22 | 60/2 | mon | 36/50 | part |
| 52 | mon23 | 62/2 | mon | 36/50 | part |
| 53 | mon24 | 64/2 | mon | 36/50 | part |
| 54 | mon25 | 66/2 | mon | 36/50 | part |
| 55 | nmon1 | 68/2 | nmon | 68/50 | part |
| 56 | nmon2 | 6a/2 | nmon | 68/50 | part |
| 57 | nmon3 | 6c/2 | nmon | 68/50 | part |
| 58 | nmon4 | 6e/2 | nmon | 68/50 | part |
| 59 | nmon5 | 70/2 | nmon | 68/50 | part |
| 60 | nmon6 | 72/2 | nmon | 68/50 | part |
| 61 | nmon7 | 74/2 | nmon | 68/50 | part |
| 62 | nmon8 | 76/2 | nmon | 68/50 | part |
| 63 | nmon9 | 78/2 | nmon | 68/50 | part |
| 64 | nmon10 | 7a/2 | nmon | 68/50 | part |
| 65 | nmon11 | 7c/2 | nmon | 68/50 | part |
| 66 | nmon12 | 7e/2 | nmon | 68/50 | part |
| 67 | nmon13 | 80/2 | nmon | 68/50 | part |
| 68 | nmon14 | 82/2 | nmon | 68/50 | part |
| 69 | nmon15 | 84/2 | nmon | 68/50 | part |
| 70 | nmon16 | 86/2 | nmon | 68/50 | part |
| 71 | nmon17 | 88/2 | nmon | 68/50 | part |
| 72 | nmon18 | 8a/2 | nmon | 68/50 | part |
| 73 | nmon19 | 8c/2 | nmon | 68/50 | part |
| 74 | nmon20 | 8e/2 | nmon | 68/50 | part |
| 75 | nmon21 | 90/2 | nmon | 68/50 | part |
| 76 | nmon22 | 92/2 | nmon | 68/50 | part |
| 77 | nmon23 | 94/2 | nmon | 68/50 | part |
| 78 | nmon24 | 96/2 | nmon | 68/50 | part |
| 79 | nmon25 | 98/2 | nmon | 68/50 | part |
| 80 | umon1 | 9a/2 | umon | 9a/50 | part |
| 81 | umon2 | 9c/2 | umon | 9a/50 | part |
| 82 | umon3 | 9e/2 | umon | 9a/50 | part |
| 83 | umon4 | a0/2 | umon | 9a/50 | part |
| 84 | umon5 | a2/2 | umon | 9a/50 | part |
| 85 | umon6 | a4/2 | umon | 9a/50 | part |
| 86 | umon7 | a6/2 | umon | 9a/50 | part |
| 87 | umon8 | a8/2 | umon | 9a/50 | part |
| 88 | umon9 | aa/2 | umon | 9a/50 | part |
| 89 | umon10 | ac/2 | umon | 9a/50 | part |
| 90 | umon11 | ae/2 | umon | 9a/50 | part |
| 91 | umon12 | b0/2 | umon | 9a/50 | part |
| 92 | umon13 | b2/2 | umon | 9a/50 | part |
| 93 | umon14 | b4/2 | umon | 9a/50 | part |
| 94 | umon15 | b6/2 | umon | 9a/50 | part |
| 95 | umon16 | b8/2 | umon | 9a/50 | part |
| 96 | umon17 | ba/2 | umon | 9a/50 | part |
| 97 | umon18 | bc/2 | umon | 9a/50 | part |
| 98 | umon19 | be/2 | umon | 9a/50 | part |
| 99 | umon20 | c0/2 | umon | 9a/50 | part |
| 100 | umon21 | c2/2 | umon | 9a/50 | part |
| 101 | umon22 | c4/2 | umon | 9a/50 | part |
| 102 | umon23 | c6/2 | umon | 9a/50 | part |
| 103 | umon24 | c8/2 | umon | 9a/50 | part |
| 104 | umon25 | ca/2 | umon | 9a/50 | part |
| 105 | cmon1 | cc/2 | cmon | cc/8 | part |
| 106 | cmon2 | ce/2 | cmon | cc/8 | part |
| 107 | cmon3 | d0/2 | cmon | cc/8 | part |
| 108 | cmon4 | d2/2 | cmon | cc/8 | part |
| 109 | cpct1 | d4/2 | cpct | d4/8 | part |
| 110 | cpct2 | d6/2 | cpct | d4/8 | part |
| 111 | cpct3 | d8/2 | cpct | d4/8 | part |
| 112 | cpct4 | da/2 | cpct | d4/8 | part |
| 113 | camt1 | dc/2 | camt | dc/8 | part |
| 114 | camt2 | dc/2 | camt | dc/8 | part |
| 115 | camt3 | dc/2 | camt | dc/8 | part |
| 116 | camt4 | dc/2 | camt | dc/8 | part |
| 117 | Waypoint | e4/1 | Waypoint | e4/1 | = |
| 118 | ObjGrp0 | e5/1 | ObjGrp | e5/8 | part |
| 119 | ObjGrp1 | e6/1 | ObjGrp | e5/8 | part |
| 120 | ObjGrp2 | e7/1 | ObjGrp | e5/8 | part |
| 121 | ObjGrp3 | e8/1 | ObjGrp | e5/8 | part |
| 122 | ObjGrp4 | e9/1 | ObjGrp | e5/8 | part |
| 123 | ObjGrp5 | ea/1 | ObjGrp | e5/8 | part |
| 124 | ObjGrp6 | eb/1 | ObjGrp | e5/8 | part |
| 125 | ObjGrp7 | ec/1 | ObjGrp | e5/8 | part |
| 126 | ObjPrb0 | ed/1 | ObjPrb | ed/8 | part |
| 127 | ObjPrb1 | ee/1 | ObjPrb | ed/8 | part |
| 128 | ObjPrb2 | ef/1 | ObjPrb | ed/8 | part |
| 129 | ObjPrb3 | f0/1 | ObjPrb | ed/8 | part |
| 130 | ObjPrb4 | f1/1 | ObjPrb | ed/8 | part |
| 131 | ObjPrb5 | f2/1 | ObjPrb | ed/8 | part |
| 132 | ObjPrb6 | f3/1 | ObjPrb | ed/8 | part |
| 133 | ObjPrb7 | f4/1 | ObjPrb | ed/8 | part |
| 134 | LevelName | f5/39 | LevelName | f5/40 | part |
| 135 | LevelWarp | 11d/39 | LevelWarp | 11d/40 | part |
| 136 | EntryFile | 145/39 | EntryFile | 145/40 | part |
| 137 | Themes | 210/4 | Themes | 210/4 | = |
| 138 | FloorFilter | 214/4 | FloorFilter | 214/4 | = |
| 139 | BlankScreen | 218/4 | BlankScreen | 218/4 | = |
| 140 | SoundEnv | 21c/4 | SoundEnv | 21c/1 | span |

### leveldefs · D2LevelDefsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | QuestFlag | 0/4 | QuestFlag | 0/4 | = |
| 1 | QuestFlagEx | 4/4 | QuestFlagEx | 4/4 | = |
| 2 | Layer | 8/4 | Layer | 8/4 | = |
| 3 | SizeX | c/4 | SizeX | c/12 | part |
| 4 | SizeX(N) | 10/4 | SizeX | c/12 | part |
| 5 | SizeX(H) | 14/4 | SizeX | c/12 | part |
| 6 | SizeY | 18/4 | SizeY | 18/12 | part |
| 7 | SizeY(N) | 1c/4 | SizeY | 18/12 | part |
| 8 | SizeY(H) | 20/4 | SizeY | 18/12 | part |
| 9 | OffsetX | 24/4 | OffsetX | 24/4 | = |
| 10 | OffsetY | 28/4 | OffsetY | 28/4 | = |
| 11 | Depend | 2c/4 | Depend | 2c/4 | = |
| 12 | DrlgType | 30/4 | DrlgType | 30/4 | = |
| 13 | LevelType | 34/4 | LevelType | 34/4 | = |
| 14 | SubType | 38/4 | SubType | 38/4 | = |
| 15 | SubTheme | 3c/4 | SubTheme | 3c/4 | = |
| 16 | SubWaypoint | 40/4 | SubWaypoint | 40/4 | = |
| 17 | SubShrine | 44/4 | SubShrine | 44/4 | = |
| 18 | Vis0 | 48/4 | Vis | 48/32 | part |
| 19 | Vis1 | 4c/4 | Vis | 48/32 | part |
| 20 | Vis2 | 50/4 | Vis | 48/32 | part |
| 21 | Vis3 | 54/4 | Vis | 48/32 | part |
| 22 | Vis4 | 58/4 | Vis | 48/32 | part |
| 23 | Vis5 | 5c/4 | Vis | 48/32 | part |
| 24 | Vis6 | 60/4 | Vis | 48/32 | part |
| 25 | Vis7 | 64/4 | Vis | 48/32 | part |
| 26 | Warp0 | 68/4 | Warp | 68/32 | part |
| 27 | Warp1 | 6c/4 | Warp | 68/32 | part |
| 28 | Warp2 | 70/4 | Warp | 68/32 | part |
| 29 | Warp3 | 74/4 | Warp | 68/32 | part |
| 30 | Warp4 | 78/4 | Warp | 68/32 | part |
| 31 | Warp5 | 7c/4 | Warp | 68/32 | part |
| 32 | Warp6 | 80/4 | Warp | 68/32 | part |
| 33 | Warp7 | 84/4 | Warp | 68/32 | part |
| 34 | Intensity | 88/1 | ColorInfo | 88/4 | part |
| 35 | Red | 89/1 | ColorInfo | 88/4 | part |
| 36 | Green | 8a/1 | ColorInfo | 88/4 | part |
| 37 | Blue | 8b/1 | ColorInfo | 88/4 | part |
| 38 | Portal | 8c/4 | Portal | 8c/4 | = |
| 39 | Position | 90/4 | Position | 90/4 | = |
| 40 | SaveMonsters | 94/4 | SaveMonsters | 94/4 | = |
| 41 | LOSDraw | 98/4 | LOSDraw | 98/4 | = |

### lvlmaze · D2LvlMazeTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Level | 0/4 | Level | 0/4 | = |
| 1 | Rooms | 4/4 | Rooms | 4/12 | part |
| 2 | Rooms(N) | 8/4 | Rooms | 4/12 | part |
| 3 | Rooms(H) | c/4 | Rooms | 4/12 | part |
| 4 | SizeX | 10/4 | SizeX | 10/4 | = |
| 5 | SizeY | 14/4 | SizeY | 14/4 | = |
| 6 | Merge | 18/4 | Merge | 18/4 | = |

### lvlsub · D2LvlSubTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Type | 0/4 | Type | 0/4 | = |
| 1 | File | 4/59 | File | 4/60 | part |
| 2 | CheckAll | 40/4 | CheckAll | 40/4 | = |
| 3 | BordType | 44/4 | BordType | 44/4 | = |
| 4 | Dt1Mask | 48/4 | Dt1Mask | 48/4 | = |
| 5 | GridSize | 4c/4 | GridSize | 4c/4 | = |
| 6 | Prob0 | 11c/4 | Prob | 11c/20 | part |
| 7 | Prob1 | 120/4 | Prob | 11c/20 | part |
| 8 | Prob2 | 124/4 | Prob | 11c/20 | part |
| 9 | Prob3 | 128/4 | Prob | 11c/20 | part |
| 10 | Prob4 | 12c/4 | Prob | 11c/20 | part |
| 11 | Trials0 | 130/4 | Trials | 130/20 | part |
| 12 | Trials1 | 134/4 | Trials | 130/20 | part |
| 13 | Trials2 | 138/4 | Trials | 130/20 | part |
| 14 | Trials3 | 13c/4 | Trials | 130/20 | part |
| 15 | Trials4 | 140/4 | Trials | 130/20 | part |
| 16 | Max0 | 144/4 | Max | 144/20 | part |
| 17 | Max1 | 148/4 | Max | 144/20 | part |
| 18 | Max2 | 14c/4 | Max | 144/20 | part |
| 19 | Max3 | 150/4 | Max | 144/20 | part |
| 20 | Max4 | 154/4 | Max | 144/20 | part |
| 21 | Expansion | 158/4 | Expansion | 158/4 | = |

### lvlwarp · D2LvlWarpTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Id | 0/4 | Id | 0/4 | = |
| 1 | SelectX | 4/4 | SelectX | 4/4 | = |
| 2 | SelectY | 8/4 | SelectY | 8/4 | = |
| 3 | SelectDX | c/4 | SelectDX | c/4 | = |
| 4 | SelectDY | 10/4 | SelectDY | 10/4 | = |
| 5 | ExitWalkX | 14/4 | ExitWalkX | 14/4 | = |
| 6 | ExitWalkY | 18/4 | ExitWalkY | 18/4 | = |
| 7 | OffsetX | 1c/4 | OffsetX | 1c/4 | = |
| 8 | OffsetY | 20/4 | OffsetY | 20/4 | = |
| 9 | LitVersion | 24/4 | LitVersion | 24/4 | = |
| 10 | Tiles | 28/4 | Tiles | 28/4 | = |
| 11 | Direction | 2c/1 | Direction | 2c/4 | part |

### lvlprest · D2LvlPrestTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Def | 0/4 | Def | 0/4 | = |
| 1 | LevelId | 4/4 | LevelId | 4/4 | = |
| 2 | Populate | 8/4 | Populate | 8/4 | = |
| 3 | Logicals | c/4 | Logicals | c/4 | = |
| 4 | Outdoors | 10/4 | Outdoors | 10/4 | = |
| 5 | Animate | 14/4 | Animate | 14/4 | = |
| 6 | KillEdge | 18/4 | KillEdge | 18/4 | = |
| 7 | FillBlanks | 1c/4 | FillBlanks | 1c/4 | = |
| 8 | Expansion | 20/4 | Expansion | 20/4 | = |
| 9 | SizeX | 28/4 | SizeX | 28/4 | = |
| 10 | SizeY | 2c/4 | SizeY | 2c/4 | = |
| 11 | AutoMap | 30/4 | AutoMap | 30/4 | = |
| 12 | Scan | 34/4 | Scan | 34/4 | = |
| 13 | Pops | 38/4 | Pops | 38/4 | = |
| 14 | PopPad | 3c/4 | PopPad | 3c/4 | = |
| 15 | Files | 40/4 | Files | 40/4 | = |
| 16 | File1 | 44/59 | File | 44/360 | part |
| 17 | File2 | 80/59 | File | 44/360 | part |
| 18 | File3 | bc/59 | File | 44/360 | part |
| 19 | File4 | f8/59 | File | 44/360 | part |
| 20 | File5 | 134/59 | File | 44/360 | part |
| 21 | File6 | 170/59 | File | 44/360 | part |
| 22 | Dt1Mask | 1ac/4 | Dt1Mask | 1ac/4 | = |

### lvltypes · D2LvlTypesTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | File 1 | 0/59 | File | 0/1920 | part |
| 1 | File 2 | 3c/59 | File | 0/1920 | part |
| 2 | File 3 | 78/59 | File | 0/1920 | part |
| 3 | File 4 | b4/59 | File | 0/1920 | part |
| 4 | File 5 | f0/59 | File | 0/1920 | part |
| 5 | File 6 | 12c/59 | File | 0/1920 | part |
| 6 | File 7 | 168/59 | File | 0/1920 | part |
| 7 | File 8 | 1a4/59 | File | 0/1920 | part |
| 8 | File 9 | 1e0/59 | File | 0/1920 | part |
| 9 | File 10 | 21c/59 | File | 0/1920 | part |
| 10 | File 11 | 258/59 | File | 0/1920 | part |
| 11 | File 12 | 294/59 | File | 0/1920 | part |
| 12 | File 13 | 2d0/59 | File | 0/1920 | part |
| 13 | File 14 | 30c/59 | File | 0/1920 | part |
| 14 | File 15 | 348/59 | File | 0/1920 | part |
| 15 | File 16 | 384/59 | File | 0/1920 | part |
| 16 | File 17 | 3c0/59 | File | 0/1920 | part |
| 17 | File 18 | 3fc/59 | File | 0/1920 | part |
| 18 | File 19 | 438/59 | File | 0/1920 | part |
| 19 | File 20 | 474/59 | File | 0/1920 | part |
| 20 | File 21 | 4b0/59 | File | 0/1920 | part |
| 21 | File 22 | 4ec/59 | File | 0/1920 | part |
| 22 | File 23 | 528/59 | File | 0/1920 | part |
| 23 | File 24 | 564/59 | File | 0/1920 | part |
| 24 | File 25 | 5a0/59 | File | 0/1920 | part |
| 25 | File 26 | 5dc/59 | File | 0/1920 | part |
| 26 | File 27 | 618/59 | File | 0/1920 | part |
| 27 | File 28 | 654/59 | File | 0/1920 | part |
| 28 | File 29 | 690/59 | File | 0/1920 | part |
| 29 | File 30 | 6cc/59 | File | 0/1920 | part |
| 30 | File 31 | 708/59 | File | 0/1920 | part |
| 31 | File 32 | 744/59 | File | 0/1920 | part |
| 32 | Act | 780/4 | Act | 780/1 | span |
| 33 | Expansion | 784/4 | Expansion | 784/4 | = |

### charstats · D2CharStatsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | wclass | 0/32 | wszClass | 0/32 | = |
| 1 | class | 20/15 | szClass | 20/16 | part |
| 2 | str | 30/1 | str | 30/1 | = |
| 3 | dex | 31/1 | dex | 31/1 | = |
| 4 | int | 32/1 | _int | 32/1 | = |
| 5 | vit | 33/1 | vit | 33/1 | = |
| 6 | stamina | 34/1 | stamina | 34/1 | = |
| 7 | hpadd | 35/1 | hpadd | 35/1 | = |
| 8 | PercentStr | 36/1 | PercentStr | 36/1 | = |
| 9 | PercentInt | 37/1 | PercentInt | 37/1 | = |
| 10 | PercentDex | 38/1 | PercentDex | 38/1 | = |
| 11 | PercentVit | 39/1 | PercentVit | 39/1 | = |
| 12 | ManaRegen | 3a/2 | ManaRegen | 3a/1 | span |
| 13 | ToHitFactor | 3c/4 | ToHitFactor | 3c/4 | = |
| 14 | WalkVelocity | 40/1 | WalkVelocity | 40/1 | = |
| 15 | RunVelocity | 41/1 | RunVelocity | 41/1 | = |
| 16 | RunDrain | 42/1 | RunDrain | 42/1 | = |
| 17 | LifePerLevel | 43/1 | LifePerLevel | 43/1 | = |
| 18 | StaminaPerLevel | 44/1 | StaminaPerLevel | 44/1 | = |
| 19 | ManaPerLevel | 45/1 | ManaPerLevel | 45/1 | = |
| 20 | LifePerVitality | 46/1 | LifePerVitality | 46/1 | = |
| 21 | StaminaPerVitality | 47/1 | StaminaPerVitality | 47/1 | = |
| 22 | ManaPerMagic | 48/1 | ManaPerMagic | 48/1 | = |
| 23 | BlockFactor | 49/3 | BlockFactor | 49/1 | span |
| 24 | basewclass | 4c/4 | basewclass | 4c/4 | = |
| 25 | StatPerLevel | 50/2 | StatPerLevel | 50/1 | span |
| 26 | StrAllSkills | 52/2 | StrAllSkills | 52/2 | = |
| 27 | StrSkillTab1 | 54/2 | StrSkillTab1 | 54/2 | = |
| 28 | StrSkillTab2 | 56/2 | StrSkillTab2 | 56/2 | = |
| 29 | StrSkillTab3 | 58/2 | StrSkillTab3 | 58/2 | = |
| 30 | StrClassOnly | 5a/2 | StrClassOnly | 5a/2 | = |
| 31 | item1 | 5c/4 | sItem | 5c/80 | part |
| 32 | item1loc | 60/1 | sItem | 5c/80 | part |
| 33 | item1count | 61/3 | sItem | 5c/80 | part |
| 34 | item2 | 64/4 | sItem | 5c/80 | part |
| 35 | item2loc | 68/1 | sItem | 5c/80 | part |
| 36 | item2count | 69/3 | sItem | 5c/80 | part |
| 37 | item3 | 6c/4 | sItem | 5c/80 | part |
| 38 | item3loc | 70/1 | sItem | 5c/80 | part |
| 39 | item3count | 71/3 | sItem | 5c/80 | part |
| 40 | item4 | 74/4 | sItem | 5c/80 | part |
| 41 | item4loc | 78/1 | sItem | 5c/80 | part |
| 42 | item4count | 79/3 | sItem | 5c/80 | part |
| 43 | item5 | 7c/4 | sItem | 5c/80 | part |
| 44 | item5loc | 80/1 | sItem | 5c/80 | part |
| 45 | item5count | 81/3 | sItem | 5c/80 | part |
| 46 | item6 | 84/4 | sItem | 5c/80 | part |
| 47 | item6loc | 88/1 | sItem | 5c/80 | part |
| 48 | item6count | 89/3 | sItem | 5c/80 | part |
| 49 | item7 | 8c/4 | sItem | 5c/80 | part |
| 50 | item7loc | 90/1 | sItem | 5c/80 | part |
| 51 | item7count | 91/3 | sItem | 5c/80 | part |
| 52 | item8 | 94/4 | sItem | 5c/80 | part |
| 53 | item8loc | 98/1 | sItem | 5c/80 | part |
| 54 | item8count | 99/3 | sItem | 5c/80 | part |
| 55 | item9 | 9c/4 | sItem | 5c/80 | part |
| 56 | item9loc | a0/1 | sItem | 5c/80 | part |
| 57 | item9count | a1/3 | sItem | 5c/80 | part |
| 58 | item10 | a4/4 | sItem | 5c/80 | part |
| 59 | item10loc | a8/1 | sItem | 5c/80 | part |
| 60 | item10count | a9/3 | sItem | 5c/80 | part |
| 61 | StartSkill | ac/2 | StartSkill | ac/2 | = |
| 62 | Skill 1 | ae/2 | Skill | ae/20 | part |
| 63 | Skill 2 | b0/2 | Skill | ae/20 | part |
| 64 | Skill 3 | b2/2 | Skill | ae/20 | part |
| 65 | Skill 4 | b4/2 | Skill | ae/20 | part |
| 66 | Skill 5 | b6/2 | Skill | ae/20 | part |
| 67 | Skill 6 | b8/2 | Skill | ae/20 | part |
| 68 | Skill 7 | ba/2 | Skill | ae/20 | part |
| 69 | Skill 8 | bc/2 | Skill | ae/20 | part |
| 70 | Skill 9 | be/2 | Skill | ae/20 | part |
| 71 | Skill 10 | c0/2 | Skill | ae/20 | part |

### setitems · D2SetItemsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | index | 0/2 | nId | 0/2 | = |
| 1 | name | 2/31 | index | 2/32 | part |
| 2 | version | 22/2 | version | 22/2 | = |
| 3 | namestr | 24/2 | stringId | 24/2 | = |
| 4 | item | 28/4 | dwItemCode | 28/4 | = |
| 5 | set | 2c/2 | set | 2c/2 | = |
| 6 | lvl | 30/2 | lvl | 30/2 | = |
| 7 | lvl req | 32/2 | lvlReq | 32/2 | = |
| 8 | rarity | 34/4 | rarity | 34/4 | = |
| 9 | cost mult | 38/4 | costMult | 38/4 | = |
| 10 | cost add | 3c/4 | costAdd | 3c/4 | = |
| 11 | chrtransform | 40/1 | chrtransform | 40/1 | = |
| 12 | invtransform | 41/1 | invtransform | 41/1 | = |
| 13 | flippyfile | 42/31 | flippyfile | 42/32 | part |
| 14 | invfile | 62/31 | invfile | 62/32 | part |
| 15 | dropsound | 82/2 | dropsound | 82/2 | = |
| 16 | usesound | 84/2 | usesound | 84/2 | = |
| 17 | dropsfxframe | 86/1 | dropsfxframe | 86/1 | = |
| 18 | add func | 87/1 | addFunc | 87/1 | = |
| 19 | prop1 | 88/4 | sEntry | 88/144 | part |
| 20 | par1 | 8c/4 | sEntry | 88/144 | part |
| 21 | min1 | 90/4 | sEntry | 88/144 | part |
| 22 | max1 | 94/4 | sEntry | 88/144 | part |
| 23 | prop2 | 98/4 | sEntry | 88/144 | part |
| 24 | par2 | 9c/4 | sEntry | 88/144 | part |
| 25 | min2 | a0/4 | sEntry | 88/144 | part |
| 26 | max2 | a4/4 | sEntry | 88/144 | part |
| 27 | prop3 | a8/4 | sEntry | 88/144 | part |
| 28 | par3 | ac/4 | sEntry | 88/144 | part |
| 29 | min3 | b0/4 | sEntry | 88/144 | part |
| 30 | max3 | b4/4 | sEntry | 88/144 | part |
| 31 | prop4 | b8/4 | sEntry | 88/144 | part |
| 32 | par4 | bc/4 | sEntry | 88/144 | part |
| 33 | min4 | c0/4 | sEntry | 88/144 | part |
| 34 | max4 | c4/4 | sEntry | 88/144 | part |
| 35 | prop5 | c8/4 | sEntry | 88/144 | part |
| 36 | par5 | cc/4 | sEntry | 88/144 | part |
| 37 | min5 | d0/4 | sEntry | 88/144 | part |
| 38 | max5 | d4/4 | sEntry | 88/144 | part |
| 39 | prop6 | d8/4 | sEntry | 88/144 | part |
| 40 | par6 | dc/4 | sEntry | 88/144 | part |
| 41 | min6 | e0/4 | sEntry | 88/144 | part |
| 42 | max6 | e4/4 | sEntry | 88/144 | part |
| 43 | prop7 | e8/4 | sEntry | 88/144 | part |
| 44 | par7 | ec/4 | sEntry | 88/144 | part |
| 45 | min7 | f0/4 | sEntry | 88/144 | part |
| 46 | max7 | f4/4 | sEntry | 88/144 | part |
| 47 | prop8 | f8/4 | sEntry | 88/144 | part |
| 48 | par8 | fc/4 | sEntry | 88/144 | part |
| 49 | min8 | 100/4 | sEntry | 88/144 | part |
| 50 | max8 | 104/4 | sEntry | 88/144 | part |
| 51 | prop9 | 108/4 | sEntry | 88/144 | part |
| 52 | par9 | 10c/4 | sEntry | 88/144 | part |
| 53 | min9 | 110/4 | sEntry | 88/144 | part |
| 54 | max9 | 114/4 | sEntry | 88/144 | part |
| 55 | aprop1a | 118/4 | sEntryEx | 118/160 | part |
| 56 | apar1a | 11c/4 | sEntryEx | 118/160 | part |
| 57 | amin1a | 120/4 | sEntryEx | 118/160 | part |
| 58 | amax1a | 124/4 | sEntryEx | 118/160 | part |
| 59 | aprop1b | 128/4 | sEntryEx | 118/160 | part |
| 60 | apar1b | 12c/4 | sEntryEx | 118/160 | part |
| 61 | amin1b | 130/4 | sEntryEx | 118/160 | part |
| 62 | amax1b | 134/4 | sEntryEx | 118/160 | part |
| 63 | aprop2a | 138/4 | sEntryEx | 118/160 | part |
| 64 | apar2a | 13c/4 | sEntryEx | 118/160 | part |
| 65 | amin2a | 140/4 | sEntryEx | 118/160 | part |
| 66 | amax2a | 144/4 | sEntryEx | 118/160 | part |
| 67 | aprop2b | 148/4 | sEntryEx | 118/160 | part |
| 68 | apar2b | 14c/4 | sEntryEx | 118/160 | part |
| 69 | amin2b | 150/4 | sEntryEx | 118/160 | part |
| 70 | amax2b | 154/4 | sEntryEx | 118/160 | part |
| 71 | aprop3a | 158/4 | sEntryEx | 118/160 | part |
| 72 | apar3a | 15c/4 | sEntryEx | 118/160 | part |
| 73 | amin3a | 160/4 | sEntryEx | 118/160 | part |
| 74 | amax3a | 164/4 | sEntryEx | 118/160 | part |
| 75 | aprop3b | 168/4 | sEntryEx | 118/160 | part |
| 76 | apar3b | 16c/4 | sEntryEx | 118/160 | part |
| 77 | amin3b | 170/4 | sEntryEx | 118/160 | part |
| 78 | amax3b | 174/4 | sEntryEx | 118/160 | part |
| 79 | aprop4a | 178/4 | sEntryEx | 118/160 | part |
| 80 | apar4a | 17c/4 | sEntryEx | 118/160 | part |
| 81 | amin4a | 180/4 | sEntryEx | 118/160 | part |
| 82 | amax4a | 184/4 | sEntryEx | 118/160 | part |
| 83 | aprop4b | 188/4 | sEntryEx | 118/160 | part |
| 84 | apar4b | 18c/4 | sEntryEx | 118/160 | part |
| 85 | amin4b | 190/4 | sEntryEx | 118/160 | part |
| 86 | amax4b | 194/4 | sEntryEx | 118/160 | part |
| 87 | aprop5a | 198/4 | sEntryEx | 118/160 | part |
| 88 | apar5a | 19c/4 | sEntryEx | 118/160 | part |
| 89 | amin5a | 1a0/4 | sEntryEx | 118/160 | part |
| 90 | amax5a | 1a4/4 | sEntryEx | 118/160 | part |
| 91 | aprop5b | 1a8/4 | sEntryEx | 118/160 | part |
| 92 | apar5b | 1ac/4 | sEntryEx | 118/160 | part |
| 93 | amin5b | 1b0/4 | sEntryEx | 118/160 | part |
| 94 | amax5b | 1b4/4 | sEntryEx | 118/160 | part |

### uniqueitems · D2UniqueItemsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | index | 0/2 | wId | 0/2 | = |
| 1 | name | 2/31 | index | 2/32 | part |
| 2 | namestr | 22/2 | wNameStr | 22/2 | = |
| 3 | version | 24/2 | version | 24/2 | = |
| 4 | code | 28/4 | dwItemCode | 28/4 | = |
| 5 | enabled bit 0 | 2c/4 | aFlagBytes | 2c/1 | span |
| 6 | nolimit bit 1 | 2c/4 | aFlagBytes | 2c/1 | span |
| 7 | carry1 bit 2 | 2c/4 | aFlagBytes | 2c/1 | span |
| 8 | ladder bit 3 | 2c/4 | aFlagBytes | 2c/1 | span |
| 9 | rarity | 30/2 | rarity | 30/4 | part |
| 10 | lvl | 34/2 | lvl | 34/2 | = |
| 11 | lvl req | 36/2 | lvlReq | 36/2 | = |
| 12 | chrtransform | 38/1 | chrtransform | 38/1 | = |
| 13 | invtransform | 39/1 | invtransform | 39/1 | = |
| 14 | flippyfile | 3a/31 | flippyfile | 3a/32 | part |
| 15 | invfile | 5a/31 | invfile | 5a/32 | part |
| 16 | cost mult | 7c/4 | costMult | 7c/4 | = |
| 17 | cost add | 80/4 | costAdd | 80/4 | = |
| 18 | dropsound | 84/2 | dropsound | 84/2 | = |
| 19 | usesound | 86/2 | usesound | 86/2 | = |
| 20 | dropsfxframe | 88/4 | dropsfxframe | 88/1 | span |
| 21 | prop1 | 8c/4 | sEntry | 8c/192 | part |
| 22 | par1 | 90/4 | sEntry | 8c/192 | part |
| 23 | min1 | 94/4 | sEntry | 8c/192 | part |
| 24 | max1 | 98/4 | sEntry | 8c/192 | part |
| 25 | prop2 | 9c/4 | sEntry | 8c/192 | part |
| 26 | par2 | a0/4 | sEntry | 8c/192 | part |
| 27 | min2 | a4/4 | sEntry | 8c/192 | part |
| 28 | max2 | a8/4 | sEntry | 8c/192 | part |
| 29 | prop3 | ac/4 | sEntry | 8c/192 | part |
| 30 | par3 | b0/4 | sEntry | 8c/192 | part |
| 31 | min3 | b4/4 | sEntry | 8c/192 | part |
| 32 | max3 | b8/4 | sEntry | 8c/192 | part |
| 33 | prop4 | bc/4 | sEntry | 8c/192 | part |
| 34 | par4 | c0/4 | sEntry | 8c/192 | part |
| 35 | min4 | c4/4 | sEntry | 8c/192 | part |
| 36 | max4 | c8/4 | sEntry | 8c/192 | part |
| 37 | prop5 | cc/4 | sEntry | 8c/192 | part |
| 38 | par5 | d0/4 | sEntry | 8c/192 | part |
| 39 | min5 | d4/4 | sEntry | 8c/192 | part |
| 40 | max5 | d8/4 | sEntry | 8c/192 | part |
| 41 | prop6 | dc/4 | sEntry | 8c/192 | part |
| 42 | par6 | e0/4 | sEntry | 8c/192 | part |
| 43 | min6 | e4/4 | sEntry | 8c/192 | part |
| 44 | max6 | e8/4 | sEntry | 8c/192 | part |
| 45 | prop7 | ec/4 | sEntry | 8c/192 | part |
| 46 | par7 | f0/4 | sEntry | 8c/192 | part |
| 47 | min7 | f4/4 | sEntry | 8c/192 | part |
| 48 | max7 | f8/4 | sEntry | 8c/192 | part |
| 49 | prop8 | fc/4 | sEntry | 8c/192 | part |
| 50 | par8 | 100/4 | sEntry | 8c/192 | part |
| 51 | min8 | 104/4 | sEntry | 8c/192 | part |
| 52 | max8 | 108/4 | sEntry | 8c/192 | part |
| 53 | prop9 | 10c/4 | sEntry | 8c/192 | part |
| 54 | par9 | 110/4 | sEntry | 8c/192 | part |
| 55 | min9 | 114/4 | sEntry | 8c/192 | part |
| 56 | max9 | 118/4 | sEntry | 8c/192 | part |
| 57 | prop10 | 11c/4 | sEntry | 8c/192 | part |
| 58 | par10 | 120/4 | sEntry | 8c/192 | part |
| 59 | min10 | 124/4 | sEntry | 8c/192 | part |
| 60 | max10 | 128/4 | sEntry | 8c/192 | part |
| 61 | prop11 | 12c/4 | sEntry | 8c/192 | part |
| 62 | par11 | 130/4 | sEntry | 8c/192 | part |
| 63 | min11 | 134/4 | sEntry | 8c/192 | part |
| 64 | max11 | 138/4 | sEntry | 8c/192 | part |
| 65 | prop12 | 13c/4 | sEntry | 8c/192 | part |
| 66 | par12 | 140/4 | sEntry | 8c/192 | part |
| 67 | min12 | 144/4 | sEntry | 8c/192 | part |
| 68 | max12 | 148/4 | sEntry | 8c/192 | part |

### sets · D2SetsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | index | 0/2 | index | 0/2 | = |
| 1 | name | 2/2 | name | 2/2 | = |
| 2 | version | 4/2 | version | 4/2 | = |
| 3 | pcode2a | 10/4 | aPartialBonus | 10/128 | part |
| 4 | pparam2a | 14/4 | aPartialBonus | 10/128 | part |
| 5 | pmin2a | 18/4 | aPartialBonus | 10/128 | part |
| 6 | pmax2a | 1c/4 | aPartialBonus | 10/128 | part |
| 7 | pcode2b | 20/4 | aPartialBonus | 10/128 | part |
| 8 | pparam2b | 24/4 | aPartialBonus | 10/128 | part |
| 9 | pmin2b | 28/4 | aPartialBonus | 10/128 | part |
| 10 | pmax2b | 2c/4 | aPartialBonus | 10/128 | part |
| 11 | pcode3a | 30/4 | aPartialBonus | 10/128 | part |
| 12 | pparam3a | 34/4 | aPartialBonus | 10/128 | part |
| 13 | pmin3a | 38/4 | aPartialBonus | 10/128 | part |
| 14 | pmax3a | 3c/4 | aPartialBonus | 10/128 | part |
| 15 | pcode3b | 40/4 | aPartialBonus | 10/128 | part |
| 16 | pparam3b | 44/4 | aPartialBonus | 10/128 | part |
| 17 | pmin3b | 48/4 | aPartialBonus | 10/128 | part |
| 18 | pmax3b | 4c/4 | aPartialBonus | 10/128 | part |
| 19 | pcode4a | 50/4 | aPartialBonus | 10/128 | part |
| 20 | pparam4a | 54/4 | aPartialBonus | 10/128 | part |
| 21 | pmin4a | 58/4 | aPartialBonus | 10/128 | part |
| 22 | pmax4a | 5c/4 | aPartialBonus | 10/128 | part |
| 23 | pcode4b | 60/4 | aPartialBonus | 10/128 | part |
| 24 | pparam4b | 64/4 | aPartialBonus | 10/128 | part |
| 25 | pmin4b | 68/4 | aPartialBonus | 10/128 | part |
| 26 | pmax4b | 6c/4 | aPartialBonus | 10/128 | part |
| 27 | pcode5a | 70/4 | aPartialBonus | 10/128 | part |
| 28 | pparam5a | 74/4 | aPartialBonus | 10/128 | part |
| 29 | pmin5a | 78/4 | aPartialBonus | 10/128 | part |
| 30 | pmax5a | 7c/4 | aPartialBonus | 10/128 | part |
| 31 | pcode5b | 80/4 | aPartialBonus | 10/128 | part |
| 32 | pparam5b | 84/4 | aPartialBonus | 10/128 | part |
| 33 | pmin5b | 88/4 | aPartialBonus | 10/128 | part |
| 34 | pmax5b | 8c/4 | aPartialBonus | 10/128 | part |
| 35 | fcode1 | 90/4 | aFullBonus | 90/128 | part |
| 36 | fparam1 | 94/4 | aFullBonus | 90/128 | part |
| 37 | fmin1 | 98/4 | aFullBonus | 90/128 | part |
| 38 | fmax1 | 9c/4 | aFullBonus | 90/128 | part |
| 39 | fcode2 | a0/4 | aFullBonus | 90/128 | part |
| 40 | fparam2 | a4/4 | aFullBonus | 90/128 | part |
| 41 | fmin2 | a8/4 | aFullBonus | 90/128 | part |
| 42 | fmax2 | ac/4 | aFullBonus | 90/128 | part |
| 43 | fcode3 | b0/4 | aFullBonus | 90/128 | part |
| 44 | fparam3 | b4/4 | aFullBonus | 90/128 | part |
| 45 | fmin3 | b8/4 | aFullBonus | 90/128 | part |
| 46 | fmax3 | bc/4 | aFullBonus | 90/128 | part |
| 47 | fcode4 | c0/4 | aFullBonus | 90/128 | part |
| 48 | fparam4 | c4/4 | aFullBonus | 90/128 | part |
| 49 | fmin4 | c8/4 | aFullBonus | 90/128 | part |
| 50 | fmax4 | cc/4 | aFullBonus | 90/128 | part |
| 51 | fcode5 | d0/4 | aFullBonus | 90/128 | part |
| 52 | fparam5 | d4/4 | aFullBonus | 90/128 | part |
| 53 | fmin5 | d8/4 | aFullBonus | 90/128 | part |
| 54 | fmax5 | dc/4 | aFullBonus | 90/128 | part |
| 55 | fcode6 | e0/4 | aFullBonus | 90/128 | part |
| 56 | fparam6 | e4/4 | aFullBonus | 90/128 | part |
| 57 | fmin6 | e8/4 | aFullBonus | 90/128 | part |
| 58 | fmax6 | ec/4 | aFullBonus | 90/128 | part |
| 59 | fcode7 | f0/4 | aFullBonus | 90/128 | part |
| 60 | fparam7 | f4/4 | aFullBonus | 90/128 | part |
| 61 | fmin7 | f8/4 | aFullBonus | 90/128 | part |
| 62 | fmax7 | fc/4 | aFullBonus | 90/128 | part |
| 63 | fcode8 | 100/4 | aFullBonus | 90/128 | part |
| 64 | fparam8 | 104/4 | aFullBonus | 90/128 | part |
| 65 | fmin8 | 108/4 | aFullBonus | 90/128 | part |
| 66 | fmax8 | 10c/4 | aFullBonus | 90/128 | part |

### itemtypes · D2ItemTypesTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | code | 0/4 | code | 0/4 | = |
| 1 | equiv1 | 4/2 | equiv1 | 4/2 | = |
| 2 | equiv2 | 6/2 | equiv2 | 6/2 | = |
| 3 | repair | 8/1 | repair | 8/1 | = |
| 4 | body | 9/1 | body | 9/1 | = |
| 5 | bodyloc1 | a/1 | bodyloc1 | a/1 | = |
| 6 | bodyloc2 | b/1 | bodyloc2 | b/1 | = |
| 7 | shoots | c/2 | shoots | c/2 | = |
| 8 | quiver | e/2 | quiver | e/2 | = |
| 9 | throwable | 10/1 | throwable | 10/1 | = |
| 10 | reload | 11/1 | reload | 11/1 | = |
| 11 | reequip | 12/1 | reequip | 12/1 | = |
| 12 | autostack | 13/1 | autostack | 13/1 | = |
| 13 | magic | 14/1 | magic | 14/1 | = |
| 14 | rare | 15/1 | rare | 15/1 | = |
| 15 | normal | 16/1 | normal | 16/1 | = |
| 16 | charm | 17/1 | charm | 17/1 | = |
| 17 | gem | 18/1 | gem | 18/1 | = |
| 18 | beltable | 19/1 | beltable | 19/1 | = |
| 19 | maxsock1 | 1a/1 | maxsock1 | 1a/1 | = |
| 20 | maxsock25 | 1b/1 | maxsock25 | 1b/1 | = |
| 21 | maxsock40 | 1c/1 | maxsock40 | 1c/1 | = |
| 22 | treasureclass | 1d/1 | treasureclass | 1d/1 | = |
| 23 | rarity | 1e/1 | rarity | 1e/1 | = |
| 24 | staffmods | 1f/1 | staffmods | 1f/1 | = |
| 25 | costformula | 20/1 | costformula | 20/1 | = |
| 26 | class | 21/1 | _class | 21/1 | = |
| 27 | storepage | 22/1 | storepage | 22/1 | = |
| 28 | varinvgfx | 23/1 | varinvgfx | 23/1 | = |
| 29 | invgfx1 | 24/31 | invgfx | 24/192 | part |
| 30 | invgfx2 | 44/31 | invgfx | 24/192 | part |
| 31 | invgfx3 | 64/31 | invgfx | 24/192 | part |
| 32 | invgfx4 | 84/31 | invgfx | 24/192 | part |
| 33 | invgfx5 | a4/31 | invgfx | 24/192 | part |
| 34 | invgfx6 | c4/31 | invgfx | 24/192 | part |

### runes · D2RunesTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | name | 0/63 | name | 0/64 | part |
| 1 | rune name | 40/63 | rune_name | 40/64 | part |
| 2 | complete | 80/1 | complete | 80/1 | = |
| 3 | server | 81/4 | server | 81/1 | span |
| 4 | itype1 | 86/2 | itype1 | 86/2 | = |
| 5 | itype2 | 88/2 | itype2 | 88/2 | = |
| 6 | itype3 | 8a/2 | itype3 | 8a/2 | = |
| 7 | itype4 | 8c/2 | itype4 | 8c/2 | = |
| 8 | itype5 | 8e/2 | itype5 | 8e/2 | = |
| 9 | itype6 | 90/2 | itype6 | 90/2 | = |
| 10 | etype1 | 92/2 | etype1 | 92/2 | = |
| 11 | etype2 | 94/2 | etype2 | 94/2 | = |
| 12 | etype3 | 96/2 | etype3 | 96/2 | = |
| 13 | rune1 | 98/4 | rune1 | 98/4 | = |
| 14 | rune2 | 9c/4 | rune2 | 9c/4 | = |
| 15 | rune3 | a0/4 | rune3 | a0/4 | = |
| 16 | rune4 | a4/4 | rune4 | a4/4 | = |
| 17 | rune5 | a8/4 | rune5 | a8/4 | = |
| 18 | rune6 | ac/4 | rune6 | ac/4 | = |
| 19 | t1code1 | b0/4 | t1code1 | b0/4 | = |
| 20 | t1param1 | b4/4 | t1param1 | b4/4 | = |
| 21 | t1min1 | b8/4 | t1min1 | b8/4 | = |
| 22 | t1max1 | bc/4 | t1max1 | bc/4 | = |
| 23 | t1code2 | c0/4 | t1code2 | c0/4 | = |
| 24 | t1param2 | c4/4 | t1param2 | c4/4 | = |
| 25 | t1min2 | c8/4 | t1min2 | c8/4 | = |
| 26 | t1max2 | cc/4 | t1max2 | cc/4 | = |
| 27 | t1code3 | d0/4 | t1code3 | d0/4 | = |
| 28 | t1param3 | d4/4 | t1param3 | d4/4 | = |
| 29 | t1min3 | d8/4 | t1min3 | d8/4 | = |
| 30 | t1max3 | dc/4 | t1max3 | dc/4 | = |
| 31 | t1code4 | e0/4 | t1code4 | e0/4 | = |
| 32 | t1param4 | e4/4 | t1param4 | e4/4 | = |
| 33 | t1min4 | e8/4 | t1min4 | e8/4 | = |
| 34 | t1max4 | ec/4 | t1max4 | ec/4 | = |
| 35 | t1code5 | f0/4 | t1code5 | f0/4 | = |
| 36 | t1param5 | f4/4 | t1param5 | f4/4 | = |
| 37 | t1min5 | f8/4 | t1min5 | f8/4 | = |
| 38 | t1max5 | fc/4 | t1max5 | fc/4 | = |
| 39 | t1code6 | 100/4 | t1code6 | 100/4 | = |
| 40 | t1param6 | 104/4 | t1param6 | 104/4 | = |
| 41 | t1min6 | 108/4 | t1min6 | 108/4 | = |
| 42 | t1max6 | 10c/4 | t1max6 | 10c/4 | = |
| 43 | t1code7 | 110/4 | t1code7 | 110/4 | = |
| 44 | t1param7 | 114/4 | t1param7 | 114/4 | = |
| 45 | t1min7 | 118/4 | t1min7 | 118/4 | = |
| 46 | t1max7 | 11c/4 | t1max7 | 11c/4 | = |

### cubemain · D2CubeMainTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | enabled | 0/1 | nEnabled | 0/1 | = |
| 1 | ladder | 1/1 | nLadder | 1/1 | = |
| 2 | min diff | 2/1 | nMinDiff | 2/1 | = |
| 3 | class | 3/1 | nClass | 3/1 | = |
| 4 | op | 4/4 | nOp | 4/1 | span |
| 5 | param | 8/4 | nOpParam | 8/4 | = |
| 6 | value | c/4 | nValue | c/4 | = |
| 7 | numinputs | 10/2 | nNumInputs | 10/1 | span |
| 8 | version | 12/2 | wVersion | 12/2 | = |
| 9 | input item 1 item code flag bit 0 | 14/4 | pInputItem | 14/56 | part |
| 10 | input item 1 item class flag bit 1 | 14/4 | pInputItem | 14/56 | part |
| 11 | input item 1 any flag bit 2 | 14/4 | pInputItem | 14/56 | part |
| 12 | input item 1 socket flag bit 3 | 14/4 | pInputItem | 14/56 | part |
| 13 | input item 1 no ethereal flag bit 4 | 14/4 | pInputItem | 14/56 | part |
| 14 | input item 1 repair flag bit 5 | 14/4 | pInputItem | 14/56 | part |
| 15 | input item 1 unique item name flag bit 6 | 14/4 | pInputItem | 14/56 | part |
| 16 | input item 1 upg flag bit 7 | 14/4 | pInputItem | 14/56 | part |
| 17 | input 1 item type | 15/1 | pInputItem | 14/56 | part |
| 18 | input 1 item | 16/2 | pInputItem | 14/56 | part |
| 19 | input 1 item id | 18/2 | pInputItem | 14/56 | part |
| 20 | input 1 quality | 1a/1 | pInputItem | 14/56 | part |
| 21 | input 1 quantity | 1b/1 | pInputItem | 14/56 | part |
| 22 | input item 2 item code flag bit 0 | 1c/4 | pInputItem | 14/56 | part |
| 23 | input item 2 item class flag bit 1 | 1c/4 | pInputItem | 14/56 | part |
| 24 | input item 2 any flag bit 2 | 1c/4 | pInputItem | 14/56 | part |
| 25 | input item 2 socket flag bit 3 | 1c/4 | pInputItem | 14/56 | part |
| 26 | input item 2 no ethereal flag bit 4 | 1c/4 | pInputItem | 14/56 | part |
| 27 | input item 2 repair flag bit 5 | 1c/4 | pInputItem | 14/56 | part |
| 28 | input item 2 unique item name flag bit 6 | 1c/4 | pInputItem | 14/56 | part |
| 29 | input item 2 upg flag bit 7 | 1c/4 | pInputItem | 14/56 | part |
| 30 | input 2 item type | 1d/1 | pInputItem | 14/56 | part |
| 31 | input 2 item | 1e/2 | pInputItem | 14/56 | part |
| 32 | input 2 item id | 20/2 | pInputItem | 14/56 | part |
| 33 | input 2 quality | 22/1 | pInputItem | 14/56 | part |
| 34 | input 2 quantity | 23/1 | pInputItem | 14/56 | part |
| 35 | input item 3 item code flag bit 0 | 24/4 | pInputItem | 14/56 | part |
| 36 | input item 3 item class flag bit 1 | 24/4 | pInputItem | 14/56 | part |
| 37 | input item 3 any flag bit 2 | 24/4 | pInputItem | 14/56 | part |
| 38 | input item 3 socket flag bit 3 | 24/4 | pInputItem | 14/56 | part |
| 39 | input item 3 no ethereal flag bit 4 | 24/4 | pInputItem | 14/56 | part |
| 40 | input item 3 repair flag bit 5 | 24/4 | pInputItem | 14/56 | part |
| 41 | input item 3 unique item name flag bit 6 | 24/4 | pInputItem | 14/56 | part |
| 42 | input item 3 upg flag bit 7 | 24/4 | pInputItem | 14/56 | part |
| 43 | input 3 item type | 25/1 | pInputItem | 14/56 | part |
| 44 | input 3 item | 26/2 | pInputItem | 14/56 | part |
| 45 | input 3 item id | 28/2 | pInputItem | 14/56 | part |
| 46 | input 3 quality | 2a/1 | pInputItem | 14/56 | part |
| 47 | input 3 quantity | 2b/1 | pInputItem | 14/56 | part |
| 48 | input item 4 item code flag bit 0 | 2c/4 | pInputItem | 14/56 | part |
| 49 | input item 4 item class flag bit 1 | 2c/4 | pInputItem | 14/56 | part |
| 50 | input item 4 any flag bit 2 | 2c/4 | pInputItem | 14/56 | part |
| 51 | input item 4 socket flag bit 3 | 2c/4 | pInputItem | 14/56 | part |
| 52 | input item 4 no ethereal flag bit 4 | 2c/4 | pInputItem | 14/56 | part |
| 53 | input item 4 repair flag bit 5 | 2c/4 | pInputItem | 14/56 | part |
| 54 | input item 4 unique item name flag bit 6 | 2c/4 | pInputItem | 14/56 | part |
| 55 | input item 4 upg flag bit 7 | 2c/4 | pInputItem | 14/56 | part |
| 56 | input 4 item type | 2d/1 | pInputItem | 14/56 | part |
| 57 | input 4 item | 2e/2 | pInputItem | 14/56 | part |
| 58 | input 4 item id | 30/2 | pInputItem | 14/56 | part |
| 59 | input 4 quality | 32/1 | pInputItem | 14/56 | part |
| 60 | input 4 quantity | 33/1 | pInputItem | 14/56 | part |
| 61 | input item 5 item code flag bit 0 | 34/4 | pInputItem | 14/56 | part |
| 62 | input item 5 item class flag bit 1 | 34/4 | pInputItem | 14/56 | part |
| 63 | input item 5 any flag bit 2 | 34/4 | pInputItem | 14/56 | part |
| 64 | input item 5 socket flag bit 3 | 34/4 | pInputItem | 14/56 | part |
| 65 | input item 5 no ethereal flag bit 4 | 34/4 | pInputItem | 14/56 | part |
| 66 | input item 5 repair flag bit 5 | 34/4 | pInputItem | 14/56 | part |
| 67 | input item 5 unique item name flag bit 6 | 34/4 | pInputItem | 14/56 | part |
| 68 | input item 5 upg flag bit 7 | 34/4 | pInputItem | 14/56 | part |
| 69 | input 5 item type | 35/1 | pInputItem | 14/56 | part |
| 70 | input 5 item | 36/2 | pInputItem | 14/56 | part |
| 71 | input 5 item id | 38/2 | pInputItem | 14/56 | part |
| 72 | input 5 quality | 3a/1 | pInputItem | 14/56 | part |
| 73 | input 5 quantity | 3b/1 | pInputItem | 14/56 | part |
| 74 | input item 6 item code flag bit 0 | 3c/4 | pInputItem | 14/56 | part |
| 75 | input item 6 item class flag bit 1 | 3c/4 | pInputItem | 14/56 | part |
| 76 | input item 6 any flag bit 2 | 3c/4 | pInputItem | 14/56 | part |
| 77 | input item 6 socket flag bit 3 | 3c/4 | pInputItem | 14/56 | part |
| 78 | input item 6 no ethereal flag bit 4 | 3c/4 | pInputItem | 14/56 | part |
| 79 | input item 6 repair flag bit 5 | 3c/4 | pInputItem | 14/56 | part |
| 80 | input item 6 unique item name flag bit 6 | 3c/4 | pInputItem | 14/56 | part |
| 81 | input item 6 upg flag bit 7 | 3c/4 | pInputItem | 14/56 | part |
| 82 | input 6 item type | 3d/1 | pInputItem | 14/56 | part |
| 83 | input 6 item | 3e/2 | pInputItem | 14/56 | part |
| 84 | input 6 item id | 40/2 | pInputItem | 14/56 | part |
| 85 | input 6 quality | 42/1 | pInputItem | 14/56 | part |
| 86 | input 6 quantity | 43/1 | pInputItem | 14/56 | part |
| 87 | input item 7 item code flag bit 0 | 44/4 | pInputItem | 14/56 | part |
| 88 | input item 7 item class flag bit 1 | 44/4 | pInputItem | 14/56 | part |
| 89 | input item 7 any flag bit 2 | 44/4 | pInputItem | 14/56 | part |
| 90 | input item 7 socket flag bit 3 | 44/4 | pInputItem | 14/56 | part |
| 91 | input item 7 no ethereal flag bit 4 | 44/4 | pInputItem | 14/56 | part |
| 92 | input item 7 repair flag bit 5 | 44/4 | pInputItem | 14/56 | part |
| 93 | input item 7 unique item name flag bit 6 | 44/4 | pInputItem | 14/56 | part |
| 94 | input item 7 upg flag bit 7 | 44/4 | pInputItem | 14/56 | part |
| 95 | input 7 item type | 45/1 | pInputItem | 14/56 | part |
| 96 | input 7 item | 46/2 | pInputItem | 14/56 | part |
| 97 | input 7 item id | 48/2 | pInputItem | 14/56 | part |
| 98 | input 7 quality | 4a/1 | pInputItem | 14/56 | part |
| 99 | input 7 quantity | 4b/1 | pInputItem | 14/56 | part |
| 100 | output item flags | 4c/1 | pOutputItem | 4c/252 | part |
| 101 | output item type | 4d/1 | pOutputItem | 4c/252 | part |
| 102 | output item | 4e/2 | pOutputItem | 4c/252 | part |
| 103 | output item id | 50/2 | pOutputItem | 4c/252 | part |
| 104 | output item quality | 52/1 | pOutputItem | 4c/252 | part |
| 105 | output item quantity | 53/1 | pOutputItem | 4c/252 | part |
| 106 | output type | 54/1 | pOutputItem | 4c/252 | part |
| 107 | lvl | 55/1 | pOutputItem | 4c/252 | part |
| 108 | plvl | 56/1 | pOutputItem | 4c/252 | part |
| 109 | ilvl | 57/1 | pOutputItem | 4c/252 | part |
| 110 | output item prefix id | 58/2 | pOutputItem | 4c/252 | part |
| 111 | output item unknown | 5a/4 | pOutputItem | 4c/252 | part |
| 112 | output item suffix id | 5e/2 | pOutputItem | 4c/252 | part |
| 113 | unknown field | 60/4 | pOutputItem | 4c/252 | part |
| 114 | mod 1 | 64/4 | pOutputItem | 4c/252 | part |
| 115 | mod 1 param | 68/2 | pOutputItem | 4c/252 | part |
| 116 | mod 1 min | 6a/2 | pOutputItem | 4c/252 | part |
| 117 | mod 1 max | 6c/2 | pOutputItem | 4c/252 | part |
| 118 | mod 1 chance | 6e/2 | pOutputItem | 4c/252 | part |
| 119 | mod 2 | 70/4 | pOutputItem | 4c/252 | part |
| 120 | mod 2 param | 74/2 | pOutputItem | 4c/252 | part |
| 121 | mod 2 min | 76/2 | pOutputItem | 4c/252 | part |
| 122 | mod 2 max | 78/2 | pOutputItem | 4c/252 | part |
| 123 | mod 2 chance | 7a/2 | pOutputItem | 4c/252 | part |
| 124 | mod 3 | 7c/4 | pOutputItem | 4c/252 | part |
| 125 | mod 3 param | 80/2 | pOutputItem | 4c/252 | part |
| 126 | mod 3 min | 82/2 | pOutputItem | 4c/252 | part |
| 127 | mod 3 max | 84/2 | pOutputItem | 4c/252 | part |
| 128 | mod 3 chance | 86/2 | pOutputItem | 4c/252 | part |
| 129 | mod 4 | 88/4 | pOutputItem | 4c/252 | part |
| 130 | mod 4 param | 8c/2 | pOutputItem | 4c/252 | part |
| 131 | mod 4 min | 8e/2 | pOutputItem | 4c/252 | part |
| 132 | mod 4 max | 90/2 | pOutputItem | 4c/252 | part |
| 133 | mod 4 chance | 92/2 | pOutputItem | 4c/252 | part |
| 134 | mod 5 | 94/4 | pOutputItem | 4c/252 | part |
| 135 | mod 5 param | 98/2 | pOutputItem | 4c/252 | part |
| 136 | mod 5 min | 9a/2 | pOutputItem | 4c/252 | part |
| 137 | mod 5 max | 9c/2 | pOutputItem | 4c/252 | part |
| 138 | mod 5 chance | 9e/4 | pOutputItem | 4c/252 | part |
| 139 | b lvl | a9/1 | pOutputItem | 4c/252 | part |
| 140 | b plvl | aa/1 | pOutputItem | 4c/252 | part |
| 141 | b ilvl | ab/4 | pOutputItem | 4c/252 | part |
| 142 | b mod 1 | b8/4 | pOutputItem | 4c/252 | part |
| 143 | b mod 1 param | bc/2 | pOutputItem | 4c/252 | part |
| 144 | b mod 1 min | be/2 | pOutputItem | 4c/252 | part |
| 145 | b mod 1 max | c0/2 | pOutputItem | 4c/252 | part |
| 146 | b mod 1 chance | c2/2 | pOutputItem | 4c/252 | part |
| 147 | b mod 2 | c4/4 | pOutputItem | 4c/252 | part |
| 148 | b mod 2 param | c8/2 | pOutputItem | 4c/252 | part |
| 149 | b mod 2 min | ca/2 | pOutputItem | 4c/252 | part |
| 150 | b mod 2 max | cc/2 | pOutputItem | 4c/252 | part |
| 151 | b mod 2 chance | ce/2 | pOutputItem | 4c/252 | part |
| 152 | b mod 3 | d0/4 | pOutputItem | 4c/252 | part |
| 153 | b mod 3 param | d4/2 | pOutputItem | 4c/252 | part |
| 154 | b mod 3 min | d6/2 | pOutputItem | 4c/252 | part |
| 155 | b mod 3 max | d8/2 | pOutputItem | 4c/252 | part |
| 156 | b mod 3 chance | da/2 | pOutputItem | 4c/252 | part |
| 157 | b mod 4 | dc/4 | pOutputItem | 4c/252 | part |
| 158 | b mod 4 param | e0/2 | pOutputItem | 4c/252 | part |
| 159 | b mod 4 min | e2/2 | pOutputItem | 4c/252 | part |
| 160 | b mod 4 max | e4/2 | pOutputItem | 4c/252 | part |
| 161 | b mod 4 chance | e6/2 | pOutputItem | 4c/252 | part |
| 162 | b mod 5 | e8/4 | pOutputItem | 4c/252 | part |
| 163 | b mod 5 param | ec/2 | pOutputItem | 4c/252 | part |
| 164 | b mod 5 min | ee/2 | pOutputItem | 4c/252 | part |
| 165 | b mod 5 max | f0/2 | pOutputItem | 4c/252 | part |
| 166 | b mod 5 chance | f2/4 | pOutputItem | 4c/252 | part |
| 167 | c lvl | fd/1 | pOutputItem | 4c/252 | part |
| 168 | c plvl | fe/1 | pOutputItem | 4c/252 | part |
| 169 | c ilvl | ff/4 | pOutputItem | 4c/252 | part |
| 170 | c mod 1 | 10c/4 | pOutputItem | 4c/252 | part |
| 171 | c mod 1 param | 110/2 | pOutputItem | 4c/252 | part |
| 172 | c mod 1 min | 112/2 | pOutputItem | 4c/252 | part |
| 173 | c mod 1 max | 114/2 | pOutputItem | 4c/252 | part |
| 174 | c mod 1 chance | 116/2 | pOutputItem | 4c/252 | part |
| 175 | c mod 2 | 118/4 | pOutputItem | 4c/252 | part |
| 176 | c mod 2 param | 11c/2 | pOutputItem | 4c/252 | part |
| 177 | c mod 2 min | 11e/2 | pOutputItem | 4c/252 | part |
| 178 | c mod 2 max | 120/2 | pOutputItem | 4c/252 | part |
| 179 | c mod 2 chance | 122/2 | pOutputItem | 4c/252 | part |
| 180 | c mod 3 | 124/4 | pOutputItem | 4c/252 | part |
| 181 | c mod 3 param | 128/2 | pOutputItem | 4c/252 | part |
| 182 | c mod 3 min | 12a/2 | pOutputItem | 4c/252 | part |
| 183 | c mod 3 max | 12c/2 | pOutputItem | 4c/252 | part |
| 184 | c mod 3 chance | 12e/2 | pOutputItem | 4c/252 | part |
| 185 | c mod 4 | 130/4 | pOutputItem | 4c/252 | part |
| 186 | c mod 4 param | 134/2 | pOutputItem | 4c/252 | part |
| 187 | c mod 4 min | 136/2 | pOutputItem | 4c/252 | part |
| 188 | c mod 4 max | 138/2 | pOutputItem | 4c/252 | part |
| 189 | c mod 4 chance | 13a/2 | pOutputItem | 4c/252 | part |
| 190 | c mod 5 | 13c/4 | pOutputItem | 4c/252 | part |
| 191 | c mod 5 param | 140/2 | pOutputItem | 4c/252 | part |
| 192 | c mod 5 min | 142/2 | pOutputItem | 4c/252 | part |
| 193 | c mod 5 max | 144/2 | pOutputItem | 4c/252 | part |
| 194 | c mod 5 chance | 146/2 | pOutputItem | 4c/252 | part |

### gems · D2GemsTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | name | 0/31 | name | 0/32 | part |
| 1 | letter | 20/5 | letter | 20/6 | part |
| 2 | code | 28/4 | code | 28/4 | = |
| 3 | nummods | 2e/1 | nummods | 2e/1 | = |
| 4 | transform | 2f/1 | transform | 2f/1 | = |
| 5 | weaponmod1code | 30/4 | aWeaponMods | 30/48 | part |
| 6 | weaponmod1param | 34/4 | aWeaponMods | 30/48 | part |
| 7 | weaponmod1min | 38/4 | aWeaponMods | 30/48 | part |
| 8 | weaponmod1max | 3c/4 | aWeaponMods | 30/48 | part |
| 9 | weaponmod2code | 40/4 | aWeaponMods | 30/48 | part |
| 10 | weaponmod2param | 44/4 | aWeaponMods | 30/48 | part |
| 11 | weaponmod2min | 48/4 | aWeaponMods | 30/48 | part |
| 12 | weaponmod2max | 4c/4 | aWeaponMods | 30/48 | part |
| 13 | weaponmod3code | 50/4 | aWeaponMods | 30/48 | part |
| 14 | weaponmod3param | 54/4 | aWeaponMods | 30/48 | part |
| 15 | weaponmod3min | 58/4 | aWeaponMods | 30/48 | part |
| 16 | weaponmod3max | 5c/4 | aWeaponMods | 30/48 | part |
| 17 | helmmod1code | 60/4 | aHelmMods | 60/48 | part |
| 18 | helmmod1param | 64/4 | aHelmMods | 60/48 | part |
| 19 | helmmod1min | 68/4 | aHelmMods | 60/48 | part |
| 20 | helmmod1max | 6c/4 | aHelmMods | 60/48 | part |
| 21 | helmmod2code | 70/4 | aHelmMods | 60/48 | part |
| 22 | helmmod2param | 74/4 | aHelmMods | 60/48 | part |
| 23 | helmmod2min | 78/4 | aHelmMods | 60/48 | part |
| 24 | helmmod2max | 7c/4 | aHelmMods | 60/48 | part |
| 25 | helmmod3code | 80/4 | aHelmMods | 60/48 | part |
| 26 | helmmod3param | 84/4 | aHelmMods | 60/48 | part |
| 27 | helmmod3min | 88/4 | aHelmMods | 60/48 | part |
| 28 | helmmod3max | 8c/4 | aHelmMods | 60/48 | part |
| 29 | shieldmod1code | 90/4 | aShieldMods | 90/48 | part |
| 30 | shieldmod1param | 94/4 | aShieldMods | 90/48 | part |
| 31 | shieldmod1min | 98/4 | aShieldMods | 90/48 | part |
| 32 | shieldmod1max | 9c/4 | aShieldMods | 90/48 | part |
| 33 | shieldmod2code | a0/4 | aShieldMods | 90/48 | part |
| 34 | shieldmod2param | a4/4 | aShieldMods | 90/48 | part |
| 35 | shieldmod2min | a8/4 | aShieldMods | 90/48 | part |
| 36 | shieldmod2max | ac/4 | aShieldMods | 90/48 | part |
| 37 | shieldmod3code | b0/4 | aShieldMods | 90/48 | part |
| 38 | shieldmod3param | b4/4 | aShieldMods | 90/48 | part |
| 39 | shieldmod3min | b8/4 | aShieldMods | 90/48 | part |
| 40 | shieldmod3max | bc/4 | aShieldMods | 90/48 | part |

### experience · D2ExperienceTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Amazon | 0/4 | Class | 0/28 | part |
| 1 | Sorceress | 4/4 | Class | 0/28 | part |
| 2 | Necromancer | 8/4 | Class | 0/28 | part |
| 3 | Paladin | c/4 | Class | 0/28 | part |
| 4 | Barbarian | 10/4 | Class | 0/28 | part |
| 5 | Druid | 14/4 | Class | 0/28 | part |
| 6 | Assassin | 18/4 | Class | 0/28 | part |

### pettable · D2PetTypeTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | pet type | 0/2 | petType | 0/4 | part |
| 1 | warp bit 0 | 4/4 | aFlagBytes | 4/1 | span |
| 2 | range bit 1 | 4/4 | aFlagBytes | 4/1 | span |
| 3 | partysend bit 2 | 4/4 | aFlagBytes | 4/1 | span |
| 4 | unsummon bit 3 | 4/4 | aFlagBytes | 4/1 | span |
| 5 | automap bit 4 | 4/4 | aFlagBytes | 4/1 | span |
| 6 | drawhp bit 5 | 4/4 | aFlagBytes | 4/1 | span |
| 7 | group | 8/2 | group | 8/2 | = |
| 8 | basemax | a/2 | basemax | a/2 | = |
| 9 | name | c/2 | name | c/2 | = |
| 10 | icontype | e/1 | icontype | e/1 | = |
| 11 | baseicon | f/32 | baseicon | f/32 | = |
| 12 | micon1 | 2f/32 | micon | 2f/128 | part |
| 13 | micon2 | 4f/32 | micon | 2f/128 | part |
| 14 | micon3 | 6f/32 | micon | 2f/128 | part |
| 15 | micon4 | 8f/32 | micon | 2f/128 | part |
| 16 | mclass1 | b2/2 | mclass | b2/8 | part |
| 17 | mclass2 | b4/2 | mclass | b2/8 | part |
| 18 | mclass3 | b6/2 | mclass | b2/8 | part |
| 19 | mclass4 | b8/2 | mclass | b2/8 | part |

### superuniques · D2SuperUniquesTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | Superunique | 0/2 | Superunique | 0/2 | = |
| 1 | Name | 2/2 | Name | 2/2 | = |
| 2 | Class | 4/4 | Class | 4/4 | = |
| 3 | hcIdx | 8/4 | hcIdx | 8/4 | = |
| 4 | Mod1 | c/4 | Mod | c/12 | part |
| 5 | Mod2 | 10/4 | Mod | c/12 | part |
| 6 | Mod3 | 14/4 | Mod | c/12 | part |
| 7 | MonSound | 18/4 | MonSound | 18/4 | = |
| 8 | MinGrp | 1c/4 | MinGrp | 1c/4 | = |
| 9 | MaxGrp | 20/4 | MaxGrp | 20/4 | = |
| 10 | AutoPos | 24/1 | AutoPos | 24/1 | = |
| 11 | EClass | 25/1 | EClass | 25/1 | = |
| 12 | Stacks | 26/1 | Stacks | 26/1 | = |
| 13 | Replaceable | 27/1 | Replaceable | 27/1 | = |
| 14 | Utrans | 28/1 | Utrans | 28/3 | part |
| 15 | Utrans(N) | 29/1 | Utrans | 28/3 | part |
| 16 | Utrans(H) | 2a/2 | Utrans | 28/3 | span |
| 17 | TC | 2c/2 | TC | 2c/6 | part |
| 18 | TC(N) | 2e/2 | TC | 2c/6 | part |
| 19 | TC(H) | 30/2 | TC | 2c/6 | part |

### monlvl · D2MonLvlTxt

| # | Column | Read | Red member | Storage | Fit |
|---:|---|---|---|---|---|
| 0 | AC | 0/4 | AC | 0/12 | part |
| 1 | AC(N) | 4/4 | AC | 0/12 | part |
| 2 | AC(H) | 8/4 | AC | 0/12 | part |
| 3 | L-AC | c/4 | L_AC | c/12 | part |
| 4 | L-AC(N) | 10/4 | L_AC | c/12 | part |
| 5 | L-AC(H) | 14/4 | L_AC | c/12 | part |
| 6 | TH | 18/4 | TH | 18/12 | part |
| 7 | TH(N) | 1c/4 | TH | 18/12 | part |
| 8 | TH(H) | 20/4 | TH | 18/12 | part |
| 9 | L-TH | 24/4 | L_TH | 24/12 | part |
| 10 | L-TH(N) | 28/4 | L_TH | 24/12 | part |
| 11 | L-TH(H) | 2c/4 | L_TH | 24/12 | part |
| 12 | HP | 30/4 | HP | 30/12 | part |
| 13 | HP(N) | 34/4 | HP | 30/12 | part |
| 14 | HP(H) | 38/4 | HP | 30/12 | part |
| 15 | L-HP | 3c/4 | L_HP | 3c/12 | part |
| 16 | L-HP(N) | 40/4 | L_HP | 3c/12 | part |
| 17 | L-HP(H) | 44/4 | L_HP | 3c/12 | part |
| 18 | DM | 48/4 | DM | 48/12 | part |
| 19 | DM(N) | 4c/4 | DM | 48/12 | part |
| 20 | DM(H) | 50/4 | DM | 48/12 | part |
| 21 | L-DM | 54/4 | L_DM | 54/12 | part |
| 22 | L-DM(N) | 58/4 | L_DM | 54/12 | part |
| 23 | L-DM(H) | 5c/4 | L_DM | 54/12 | part |
| 24 | XP | 60/4 | XP | 60/12 | part |
| 25 | XP(N) | 64/4 | XP | 60/12 | part |
| 26 | XP(H) | 68/4 | XP | 60/12 | part |
| 27 | L-XP | 6c/4 | L_XP | 6c/12 | part |
| 28 | L-XP(N) | 70/4 | L_XP | 6c/12 | part |
| 29 | L-XP(H) | 74/4 | L_XP | 6c/12 | part |
