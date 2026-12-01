# PlugY's save files

From `ExtendedSaveFile.cpp`, `SharedSaveFile.cpp` and `InfinityStash.cpp` (PlugY v14.03). The natives here read and write the same bytes, so a save goes between this port and a PC with PlugY. All numbers little-endian.

Both files sit beside the character's `.d2s`, in the game's save folder. The `.d2s` itself is the game's own: PlugY writes it with the stash's current page as the stash.

## `<name>.d2x`: a character's own pages

| Offset | Size | What |
|---|---|---|
| 0 | 4 | `CSTM` (0x4D545343) |
| 4 | 2 | `01` (0x3130), the version |
| 6 | 4 | In its low byte, the `/players` setting less one (0 for none); the rest 0 |
| 10 | | A stash list (below) |

A character with no `.d2x` is read as this header with a list of no stashes (14 bytes).

## `_LOD_SharedStashSave.sss`: the shared stash

`_LOD_HC_SharedStashSave.sss` for hardcore characters when PlugY's `SeparateHardcoreAndSoftcoreStash` is on. The name's middle is `PlugY.ini`'s `SharedStashFilename` (`SharedStashSave`).

| Offset | Size | What |
|---|---|---|
| 0 | 4 | `SSS\0` (0x00535353) |
| 4 | 2 | `02` (0x3230) with shared gold, `01` (0x3130) without |
| 6 | 4 | The shared gold, only with `02` |
| 6 or 10 | | A stash list |

Written as `01` when the shared gold is 0.

## A stash list

| Size | What |
|---|---|
| 4 | The number of stashes |
| | That many stashes |

A stash:

| Size | What |
|---|---|
| 2 | `ST` (0x5453) |
| 4 | The flags: bit 0 shared, bit 1 an index page, bit 2 a main index page, bit 3 reserved (the swap command). **Absent in files of older PlugY versions**: when the two bytes after the name's terminator, the name read as starting right after `ST`, are `JM`, there are no flags. |
| | The page's name, zero-terminated (at most 20 characters written; none: the one zero byte) |
| | The page's items as the game saves an inventory: `JM`, a 16-bit count, then each item in the game's own saved form (`D2SaveItem`, the same as in a `.d2s`) |

Writing ends the list at the last stash that has an item or a name: empty unnamed pages at the end are not written. Reading gives ids in order from 0. A list with no page flagged as an index gets them set: the first page both, then every 10th an index and every 100th a main index.

Temporary names while writing: `<name>.d2~` and `_LOD_SharedStashSave.ss~`, then renamed over the old file.
