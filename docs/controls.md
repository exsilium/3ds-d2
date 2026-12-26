# Controls (3DS game app)

The mapping lives in `src/game/controls.cpp`. It follows the ideas D2Vita proved on the Vita, adapted to the 3DS's buttons and two screens:
- an analog stick walks the character;
- touch is a touchpad for the cursor;
- the face and shoulder buttons are the mouse buttons and D2's hotkeys.

## Screens

| Screen | Shows |
| --- | --- |
| Top | The whole frame stretched over the screen, filtered: 640×480 in play (the port's default) and 800×600 in the menus. Normally it is drawn over 400×240 (640×480: 1.6:1 across, 2:1 down; 800×600: 2:1 and 2.5:1). With **top screen 800 wide** on (INFO → OPTIONS), it is drawn over the screen's 800 half-width columns, so every column of the frame is shown and text is much easier to read; the 240 rows are the same. **Select** switches to a 1:1 400×240 window that follows the cursor, for reading small text; it looks the same in both modes. The original 2DS has no wide mode. A second tap on that row (its box turns blue) puts the screen in **3D** instead, 400 columns an eye, by the console's 3D slider: the ground leans away, what stands on it is upright, and the HUD and text stay on the glass. Two rows under it, grey unless the row is at 3D, choose the **3D depth** (0 flat check: both eyes the same picture; 1 tilt: the ground only; 2 cut-outs, the default: characters, monsters, walls and roofs at their own depth; 3 full: labels, text and the cursor over the world at their row's depth too; 4 the depth tags shown in colour) and **3D at most** (4, 8 or 12 pixels between the eyes' pictures with the slider at its top). 3D costs three to four times the drawing of a frame ([#193](https://github.com/exsilium/3ds-d2/issues/193)). In `settings.txt`: `port=…,stereo`, `stereomode=`, `stereomax=`. |
| Bottom | A row of tabs (MAP, KEYS, ZOOM, INFO, and PANEL while a panel is open) over a 320×222 area. See [Bottom screen](#bottom-screen) below. Until the game shows its first frame, it shows the startup messages. |

## Buttons

These tables are the controls with [Pad controls](#pad-controls) off. A new install has it on: the sections from there down say what each of its options changes, and the bottom screen's HELP page shows the buttons as they are with the options set.

| Input | Action |
| --- | --- |
| Circle pad | In menus and with a panel open: move the cursor; with [menu navigation](#menu-navigation) on, a flick moves it one cell, option or button, also on the screens before the game. In the game world: walk. The cursor orbits the character in the stick's direction, the left button is held while the pad is pushed, and a fuller push reaches further. With the [auto-target](#auto-target-a-and-b) on, the walk never acts on anything: its point keeps off NPCs, monsters, objects, items and level warps (cave entrances, stairs, passages: the walk never takes the hero to another level; standing by one, he can walk away from it but not onto it). Let go, and the hero stops where he stands (a one-frame click on the next subtile ahead of him, so he stops facing the way he walked, mostly one or two subtiles on; none beside a warp; "Walk stop" off in CONTROLS > SETTINGS, or `aim_walk_stop=0`, leaves the click out). |
| C-stick (New 3DS) | Move the cursor |
| Touch (bottom screen) | Depends on the tab (see [Bottom screen](#bottom-screen)). On MAP and INFO, a touchpad: drag moves the cursor (one drag across the pad crosses the frame); a short tap clicks where the cursor is |
| A | Left mouse button (held). With the [auto-target](#auto-target-a-and-b) on, in the game world it aims first |
| B | Right mouse button (held): cast the right skill. With the auto-target on, in the game world it aims first, like A. With [menu navigation](#menu-navigation) on, in the game it stays the right button everywhere else too: with a panel, an NPC's menu or the gold dialog open (use or equip an item; Start closes panels; the gold dialog's Cancel is a cell, and the game itself closes the dialog on a right click outside it); only in the game menu (Start) is it Escape, in a submenu of the game menu its Previous, and in Configure Controls Escape; before the game, Escape (back one screen; nothing on the main menu) (see [Menu navigation](#menu-navigation)) |
| X | Inventory (I) |
| Y | Show items on the ground (Alt, held). With a shop open: sells the item under the cursor. With the inventory open (and no other panel on the left): drops it on the ground. If the cursor isn't on an item, nothing happens. |
| L | Stand still (Shift, held) |
| D-pad | Belt potions 1–4 (up, right, down, left). With menu navigation on, with the gold dialog open: its amount; in the game menu (Start) and before the game: one step a press, as a flick (see [Menu navigation](#menu-navigation)) |
| ZL (New 3DS) | Weapon swap (W) |
| ZR (New 3DS) | A layer key (below); alone it does nothing |
| Start | Escape: game menu, closes panels |
| Select | Top screen: whole frame ↔ 1:1 zoom (on release, when no D-pad button was pressed with it) |

**R is a layer key.** While R is held:

| R + | Action |
| --- | --- |
| A | Character screen (C) |
| B | Skill tree (T) |
| X | Automap (Tab) |
| Y | Quests (Q) |
| D-pad | Skill hotkeys F1–F4 (also ZR + A / B / Y / X) |
| Start | Enter: confirm, e.g. OK after typing a character name |
| Select | On-screen keyboard (it also opens by itself when the game focuses a text field) |
| L + Select | Screenshot into the Camera album (see below) |

**ZR is a layer key too** (New 3DS). While ZR is held:

| ZR + | Action |
| --- | --- |
| A | Skill 1 (F1) |
| B | Skill 2 (F2) |
| Y | Skill 3 (F3) |
| X | Skill 4 (F4) |
| D-pad (held) | With the auto-target on, picks up items: up valuables (unique, set, runes), right gold, down everything; left is kept free. See [Auto-target](#auto-target-a-and-b) |

L and ZL do as they always do with ZR held.

**Select is a layer key for the bottom screen.** While Select is held (without R), the D-pad does not use the belt:

| Select + | Action |
| --- | --- |
| D-pad right / left | Next / previous tab along the bar (PANEL included while a panel is open), wrapping around |
| D-pad up | MAP (the map, also from HELP); with the map shown already, its next size (x1 ↔ x1/2) |
| D-pad down | Puts the map's lists away, or back (the places to walk to, the items on the ground), showing MAP: with them away the map itself is seen. Kept as `maplists=` in settings.txt |

## Pad controls

The options of the sections below are one scheme, a pad's, beside the mouse and keyboard reached through layers that the tables above describe. One switch has them all: **Pad controls**, the first row of the bottom screen's CONTROLS page (INFO > OPTIONS > controls; `padcontrols=1` in `settings.txt`). It is on in a new install, with every option under it on but Loot. Off, none of them does anything: the controls are the tables above alone.

Under it each option has a row of its own, set in a little and dim while the switch is off: Auto-target, A preview, Skill buttons, Run by tilt, Game's walk, Map places. ([Menu navigation](#menu-navigation), "Menu flicks", is not one of them: it is a switch of its own, the page's first row, and on in a new install.) In a new install every one of them is on, so the switch alone gives the whole scheme, and each can be turned off by itself for a mix. Turned on with nothing under it on, it turns them all on. A `settings.txt` from before the switch has it on if one of its options was.

The HELP page (MAP's **?**) says the buttons as they are with what is on.

## Auto-target (A and B)

An option under [Pad controls](#pad-controls): its "Auto-target" row (`aim=1`). Off, A and B click where the cursor is and the circle pad walks as described above, and nothing in this section applies. It is Poganyi-Priklad's work (discussion #150, issue #208); [auto-target.md](auto-target.md) is the short version with a picture.

With it on, in the game world (no panel open, or one side panel open with the cursor on the other half; nothing on the cursor), A and B aim before they click (`src/game/auto_target.cpp`; only mouse input, no game code is called):

- The cursor jumps onto the enemy in the circle pad's direction (within a cone, or along the last walking direction while the pad is centred), 30 pixels above its feet. The button goes down once the game shows that enemy under the cursor (its health bar), a frame later. If the game never shows it, another one is tried, else it is a plain click there.
- While the button is held, the cursor follows the target, even out of the cone, and the circle pad only aims: the hero doesn't walk off. The target never changes by itself; a **flick** of the circle pad (a quick push out of the centre; a slow tilt is not one) switches between enemies:
  - a flick the way the hero is fighting (within 30° of the line from the hero to the target), light or strong: the next enemy further away along that line; after the furthest, back to the nearest;
  - a light flick another way: the enemy nearest the target in that direction from it (within 30°), to step sideways;
  - a strong flick another way: the hero turns to the nearest enemy in the button's cone round that direction;
  - nobody there: the target stays. The pad has to come back to the centre between two flicks: one flick, one step. Flicks don't switch away from an NPC, an object or an item.
- Hover first: with the circle pad centred, a press on a unit the game already shows under the cursor (an enemy, an NPC, an object, an item or an item's name) that the button aims at clicks exactly that one. The cursor is not moved, and the rules below don't replace it while the button is held; if it moves out from under the cursor, the cursor follows it. While the pad walks, the cursor is the walk's point, so the rules choose.
- Otherwise the cone (zone I) comes first; with no enemy in it, the nearest enemy within `aim_near` subtiles (a melee hit's reach) all round the hero (zone II, the circle). A monster in either comes before any object, NPC or item.
- The target is kept when you let go and press again, or switch between A and B. It is let go when it dies, leaves the screen, when the hero gets no closer to it for 1.5 s, or 2.5 s after the last attack.
- Nothing in the cone: a plain click where the cursor is, as before.
- With no enemy in the cone or the circle, plain A takes, in this order: an object (shrines, then chests and other containers, waypoints and portals, doors, levers and level warps (cave entrances, stairs, passages to the next area), barrels, and last of all a town's stash; used ones are skipped, exploding barrels never), an NPC (Cain, Tyrael), the nearest item on the ground (gold first with `aim_gold_first=1`). Held, A goes from one to the next. B aims only at enemies and NPCs. An enemy coming into the cone takes over from an NPC, an object or an item.
  Among objects the nearest comes first, a little in favour of the one the pad points at most exactly, and the kind counts as distance: each step down that order is worth 1.5 subtiles. So of two objects about as far as each other the better kind is taken, but a door in front of the hero comes before a chest across the room behind it. (A wall between is not seen: the game's map of what blocks the way is not read.) The stash is always the last.
- **With the items shown** (Y held, or Items latched on the KEYS page): the game takes a click on an item's name for that item, before any unit under it, and an item's own figure is not clickable then. So the auto-target reads the names the game drew (their rectangles, Game.exe's table at `0x7C54A0`, while the UI flag `0x0D` is set): an item is clicked on its own name (that item, no other), and the cursor on an enemy, an object, an NPC or a corpse goes to the first of its heights, then a step to either side, that no name covers. Alt stays down all the time, and while it is held the original game reports no monster under the cursor (no name or life bar, a click only walks or picks up): enemies can't be confirmed, so the auto-target does not attack them. Alt is for highlighting and collecting items; turn it off to fight.
- In town it aims at the NPCs (to talk to) first, then (A) objects and items. The mercenary, summons and other players are never aimed at.
- When the right button's skill is cast on a corpse (Raise Skeleton, Corpse Explosion, Revive, Find Item...), B aims at corpses by itself. The cursor goes just below the corpse's feet (where the game shows a corpse under the cursor); once the skill has been cast on a corpse (the hero's casting mode), it is skipped for 10 minutes and B goes on to the next one.
- **Not offered for now** (issue #208: an item is chosen and then picked, by Y's helper or by ZR's with skills on the buttons; the rules for this are still in the code, and no button asks for them): **ZR + D-pad, held**, picks up the items within A's range all around the hero, one after another: up unique and set items, then runes; right gold; down everything (unique and set, runes, gold, the rest; gold first with `aim_gold_first=1`). An item the hero stands next to and still doesn't pick up (no room in the inventory) is skipped for 30 s. With nothing to pick up, nothing is clicked.
- L (stand still), R+A/B and ZR+A/B are as before: no aiming.
- With the cursor on the game's interface (the bottom bar with its skill buttons, belt and mini-panel, the globes, an open belt), A and B are a plain click there: no aiming, nothing is walked to. game.log says `aim: A on the game's interface at x,y: a plain click`.

Each button has its own mode: `enemies`, `corpses` (for corpse skills such as Raise Skeleton, Corpse Explosion, Find Item) or `off`. The settings are lines in `sdmc:/3ds/3ds-d2/settings.txt`, written there at the first start; a change made there applies at the next start. The bottom screen's CONTROLS page changes most of them at once (and saves them):

| Key | Default | Meaning |
| --- | --- | --- |
| `padcontrols` | `1` | 1: [Pad controls](#pad-controls), the switch the options below hang on; 0: none of them does anything |
| `aim` | `1` | the auto-target, under Pad controls; 0: A and B click where the cursor is, and the walk is the plain one |
| `aim_a_mode`, `aim_b_mode` | `enemies` | `enemies`, `corpses` or `off` |
| `aim_a_cone`, `aim_b_cone` | `45` | degrees each side of the circle pad's direction |
| `aim_a_range`, `aim_b_range` | `20` | subtiles from the hero (a subtile is a third of a floor tile) |
| `aim_near` | `4` | the circle (zone II): with no enemy in the cone, the nearest enemy this close (subtiles), all round the hero |
| `aim_flick_cone` | `30` | degrees each side of a flick's direction |
| `aim_flick_ms` | `150` | a flick gets from the centre to `aim_flick_light` within this time |
| `aim_flick_light` | `40` | percent of the full tilt a flick reaches |
| `aim_flick_strong` | `80` | ...and a strong flick (the hero turns) |
| `aim_objects` | `1` | plain A uses objects with no enemy in the cone |
| `aim_loot` | `0` | "Loot": plain A picks up the nearest item with nothing else in the cone. Off in a new install, where an item is chosen and picked by ZR + D-pad (the skill buttons) or Y + D-pad |
| `aim_gold_first` | `0` | gold before other items (plain A and ZR + down). While GAMEPLAY's gold pickup is on, the auto-target leaves gold alone altogether (plain A, ZR + D-pad, this row): the gold pickup takes it |
| `aim_lost_ms` | `1500` | the hero hasn't attacked or got closer for this long: the target is given up |
| `aim_forget_ms` | `2500` | this long after the last attack the target is forgotten |
| `aim_height` | `30` | pixels above the target's feet for the cursor |
| `aim_confirm` | `4` | frames to wait for the game to show the target under the cursor |
| `panel_walk_ms` | `0` | "Panel walk" on the CONTROLS page's third page: with one side panel open, the circle pad held out this long walks the hero on the free half (the fork had 280); 0: never, and the pad is the menus' alone |
| `menu_repeat_ms` | `150` | "Menu repeat" on the same page: a flick's step in a menu or a panel is made again this often while the pad is held out, after a first wait of 350 ms at least; 0: one step a flick |
| `menunav` | `1` | [menu navigation](#menu-navigation), the menus' flicks: a switch of its own, whatever `padcontrols` is; 0: off |
| `aim_preview` | `1` | 1: [what A will take](#what-a-will-take-before-the-press) is shown before the press |
| `skillpad` | `1` | 1: [skills on the buttons](#skills-on-the-buttons) |
| `runtilt` | `1` | 1: [run by the pad's tilt](#run-by-the-pads-tilt) |
| `walknative` | `1` | 1: [the game's own walk](#the-games-own-walk) |
| `mapplaces` | `1` | 1: [places on the map](#places-on-the-map) |
| `aim_walk_stop` | `1` | the circle pad let go after a walk: a one-frame click on the next subtile ahead of the hero stops him there (CONTROLS > SETTINGS "Walk stop"); 0: no click, he walks on to the walk's last point (up to a few subtiles further) |

With the profiler run's "controls trace" ticked (INFO > profiler run, on the checklist's second page) and a run on, or with `aimtrace=1` in settings.txt for a trace from the start (read, never written), game.log's `aim:` lines say what it chose and why it let go, and every 30 s of use an `aim: stats:` line counts it all; the `walk:` and `menu:` lines of the pad's walk and of the menus' steps are written with them. It is a run to find a fault with, not for play: the lines are many. With it, every ten seconds a `controls: cost:` line says what the pad's part took of the game's thread: the time a pump and in all, the longest, its share of the time, and how much of it was reading the game for targets. The Linux lane always writes them.

### Held out: again, or a walk

Two rows on the CONTROLS page's third page say what the circle pad held out does with a panel open:

- **Menu repeat** (`menu_repeat_ms`, 150 ms in a new install): after a flick has stepped the cursor, the pad still held out steps it again the way it points, this often, as a held key does; the first repeat comes after 350 ms at least. 0: one step a flick. The D-pad held in the screens before the game and in the game's menu repeats its step the same way, and so does the pad held out in the game's menu (a slider goes on moving).
- **Panel walk** (`panel_walk_ms`, off in a new install): with a panel open on one side only, the pad held out this long walks the hero on the free half of the screen, as the fork had it (at 280 ms). While it walks nothing repeats. 0: never.

A slow tilt, which is no flick, moves the cursor freely either way.

### A store's tabs, the stash's pages and the waypoints' acts

With menu navigation on and a store, the stash or the waypoints' panel open, **ZL** goes to the tab, page or act before and **ZR** to the next. The waypoints' act is chosen by the game's own routine, as a store's tab is, and an act the hero has not reached is passed over. A store's tab is chosen as a click on it would be, by the game's own routine (`src/game/d2_walk.cpp`), and a tab with nothing in it is passed over; the stash's pages are PlugY's (its "stash pages" row). ZL acts at its press (it is no weapon swap there); ZR when it is let go with no other button pressed meanwhile, so it is still a layer. L stays Shift, which a store needs (a stack bought, the belt filled).

## Skills on the buttons

An option under [Pad controls](#pad-controls): "Skill buttons" on the CONTROLS page (INFO > OPTIONS > controls; `skillpad=1` in `settings.txt`). Off, every button is what the tables above say. It is this port's own (issue #208), after Sanctuary Pocket's and Diablo II: Resurrected's pads: a skill is a button, not a key chosen first and a click after.

With it on, in the game world (no panel open):

| Button | Does |
| --- | --- |
| A | As before: the left button (with the auto-target on, at what the pad points at) |
| B, Y, X, R | Each chooses a skill and casts it, in one press: the game's skill keys 1 to 4 (F1 to F4), then the right button for as long as the button is held. With the auto-target on, at its target |
| ZL held + B, Y, X, R | Skill keys 5 to 8 |
| ZL, a short press alone | The weapon swap, as before (when it is let go, not when it goes down) |
| L | Stand still (held), as before: L with a skill casts where the hero stands |
| ZR held | **The items**: their names show, the D-pad's **left and right** go round those near the hero, the hand goes to the one chosen and its name alone stays lit, and the D-pad's **up or down picks it up** (with none chosen, the nearest). With GAMEPLAY's item list on, the one chosen is framed in the list too. And it is the layer R was: ZR + A the character sheet, ZR + B the skill tree, ZR + X the inventory, ZR + Y the quests, ZR + Start Enter, ZR + Select the keyboard |

- **Giving a button its skill** is the game's own way: open the list of skills over the right-hand skill's button, put the cursor on a skill and press the button that is to have it. The game keeps it with the character.
- **With a panel open** the buttons are what they always were: B the right button (use, equip), X the inventory's own key, Y sells or drops.
- **Not with it:** Y as the items' key (Y is a skill's): the item pickup helper is ZR's here, on whether or not GAMEPLAY's "item pickup with Y" is. The auto-target's ZR + D-pad (all of a kind picked up) gives way to the D-pad going round the items. The automap's key (R + X before) is the KEYS page's "Map". ZR + A/B/Y/X as skill keys 1 to 4 are not needed.
- The game's skill keys have to be the ones it comes with (F1 to F8 in Configure Controls).

## What A will take, before the press

An option under [Pad controls](#pad-controls), of the auto-target's: "A preview" on the CONTROLS page (`aim_preview=1`; it needs the auto-target on). While the hero stands with the circle pad let go and no button held, the cursor rests on what a press of A would take by the auto-target's rules, asked five times a second. The game then names it itself, as it does under a mouse: an NPC's name, a monster's with its life, a chest, a shrine, a way down. The press that follows takes exactly that one. Nothing is drawn by the port. While the pad is pushed the cursor is the walk's, and the preview comes back when the hero stands again. The C-stick or a touch takes the cursor from it.

A target taken stays the target while the button is held. If the game does not show it under the cursor within a few frames, it is clicked at plainly, and the click made again every 0.6 s a little higher or lower on it; no other unit is tried in its place. Once the button has gone down on an enemy it stays down, whatever the game shows under the cursor from frame to frame. A skill's button (B, Y, X, R with "Skill buttons") presses the right mouse button at once and keeps it down, target shown or not: a skill that needs none (Blessed Hammer, a nova) is cast all the same. With the pad at rest no way is given, and an enemy is taken all round the hero: the nearest within the button's range, a little in favour of the way he faces (NPCs, objects and items stay the cone's). The enemy fought dying under a held button, the next one is found the same way, so A held in a crowd goes from one to the next. With the pad pushed it is the cone that way. Walking too, the pad out: what is in the cone that way is kept under the cursor as the hero goes towards it, and stays so when he stops. With the walk by clicks the walk's button is down on it then, so he goes to that unit. In town an NPC and an object (the waypoint, a portal) are weighed together, each by its distance and how exactly the pad points at it, an NPC 2 subtiles ahead; the stash is still the last. While the game's own walk moves the hero ("Game's walk"), which needs no cursor, the cursor goes ahead of him the way the pad points, where A's cone looks, and stays there when he stops with nothing to rest on; the C-stick and the touch screen keep it while they move it. The cursor stays with what it rests on: that unit is followed every poll as it moves, and it is kept while it is still a target within a quarter more than A's range and half as much again as A's cone. Another unit takes its place when the first is gone, or after being a third nearer for 0.4 s; an enemy takes an NPC's or an object's place at once. Two monsters about as near as each other do not take the cursor from one another. After a fight it starts from the enemy A was held on.

## The game's own walk

An option under [Pad controls](#pad-controls): "Game's walk" on the CONTROLS page (`walknative=1`). The circle pad's walk is then asked of the game itself, in place of a click of the cursor's (`src/game/d2_walk.cpp`): the routine a left click on the ground ends in, called about seven times a second with a place the pad's way and with nothing selected. So a walk can only be a walk: it never talks, opens, picks up, attacks or takes a way to another level, whatever is in its way, and the game's own path search takes the hero round things. The cursor is not used and stays where it is (on what A will take, with the preview on). Let go, the game is asked for the hero's own feet and he stops where he stands. With "Run by tilt" a full push asks for a run, without the Run key.

It is the other way of what the auto-target's walk does by keeping its click off units; with this on, that keeping off, the stop click and the Run key are not used.

## Places on the map

An option under [Pad controls](#pad-controls): "Map places" on the CONTROLS page (`mapplaces=1`). In a game the MAP page lists, over the map's left edge, the level's waypoint and its ways out (cave entrances, stairs, passages: those the level has as places of their own), the waypoint first and then the nearer first, each with how many steps away it is and, for a way out, the way it lies ("Way out NE"). They are read from the level itself, so one not seen yet is listed too.

A tap on a row walks the hero there, and the row is lit while he walks. The circle pad, any button, a panel or a second tap on the row ends the walk; so does arriving (within eight subtiles: A then takes the waypoint or the way out). With "Game's walk" on, the game is asked for the place's own spot and its path search takes him round what stands in the way. Without it the pad is held the place's way for him, as a hand would, and he can stop against a cart or a wall that a straight line runs into.

A town's gate to the wild is not a place of this kind and is not listed; nor are NPCs yet.

## Run by the pad's tilt

An option under [Pad controls](#pad-controls): "Run by tilt" on the CONTROLS page (`runtilt=1`). The circle pad pushed all the way (85% of its reach and more) holds the game's Run key (Ctrl, as the game comes) while it walks; a lighter push walks. Set the game's own Run/Walk switch to walk (the KEYS page's "Run/Walk"): with it at run the hero runs either way.

## Menu navigation

A switch of its own, on in a new install: "Menu flicks", the first row of the bottom screen's CONTROLS page (INFO > OPTIONS > controls; `menunav=0` turns it off). It does not hang on [Pad controls](#pad-controls): menus are stepped through this way with the classic buttons too. Off, the circle pad moves the cursor freely in menus and panels, B is what it was, and nothing in this section applies. It is Poganyi-Priklad's work (discussion #150, issue #208); [menu-nav.md](menu-nav.md) is the short version with a picture.

With it on: in the game with a panel or an NPC's menu open, a **flick** of the circle pad (the auto-target's flick: `aim_flick_ms`, `aim_flick_light`) moves the cursor one cell or option up, down, left or right (`src/game/menu_nav.cpp`). A slow tilt moves the cursor freely, as before. After a flick the cursor stays on its cell until the pad is back in the centre.

- One cell a flick, also over an item that covers several cells.
- The inventory's weapon swap tabs ("I" and "II" over each weapon) are one cell per weapon, over it: a flick up from a weapon reaches its tab, and A there swaps the weapons (either tab does, as W does).
- One rule for every open window: a flick goes to the nearest cell that way, in whichever window it is (a cell off to the side counts twice its distance). So at a window's edge it goes into the window next to it (the inventory and the stash, a shop or the Horadric Cube), and the coins, close buttons and the belt are reached the same way.
- With an item on the cursor and nothing that way, a flick puts the cursor in the middle of the free half of the screen (to drop it there with A). A flick back towards the window puts it back on the cell it left.
- Otherwise, with nothing that way, a flick comes round to the far side, over all the open windows, on the same row or column when a cell is on it, else nearest it (with the stash and the inventory open, right from the inventory's right edge is the stash's left column). From off every window it is the same: the nearest cell that way, else round to the far side (down from under an NPC's menu is its top option).
- The panels' close buttons are cells: under the inventory, the stash or a shop, the Horadric Cube, the mercenary's screen, the character screen, the skill tree, the quest log and the waypoints (A on one closes the panel, as a click does), at 640×480 and moved with their panels at 800×600 (the places are the game's own, read from Game.exe). A trade's and the party screen's are not cells yet (no close button was found for a trade; the party screen doesn't open in single player).
- The quest log's and the waypoints' act tabs (I to V, along the top) are cells for the acts the hero has reached (the game draws no tab for the others): a flick up from the top row reaches them, left and right go along them (round at the ends), and A on one opens that act.
- The gold coins are cells: the stash's over its grid (withdraw), the inventory's under it (drop, or deposit with the stash open), at 640×480 and moved with their panels at 800×600. A on one opens the game's gold dialog.
- **The gold dialog** (drop, deposit, withdraw, trade) is a window of its own over the panels: its OK and Cancel are its cells. While it is open the D-pad does not use the belt; it sets the amount: up +1, down -1, right +100, left -100. A press is one step at once; held, it repeats after 400 ms, the repeats coming faster (from 150 ms down to 40 ms), and every 2 s held the step grows tenfold (up to ×1000). The amount stays between 0 and the most the game lets the field hold (what is carried for a drop or a trade; for a deposit what is carried, up to the stash's room; for a withdrawal what is stashed, up to what the hero may carry). The game's own arrows don't step by one, so the amount is typed over the field (Backspaces, then the digits, as with the on-screen keyboard). A on OK, or R + Start (Enter), moves the gold; A on Cancel closes the dialog (nothing moves). B is the right button here too, as everywhere in the game (the game closes the dialog on a right click outside it, nothing moving). R + D-pad and ZR + D-pad are as before. game.log says `menu: gold dialog (form F): A -> B of at most M` for each step (forms: 1 drop, 2 trade, 3 deposit, 4 withdraw).
- An NPC's menu (and a menu under it, such as Talk's) only goes up and down, and keeps to itself (round at its ends); off the menu, a flick goes onto its nearest option that way (down from under it: round onto its top option).
- With **one** side panel open (the inventory or the skill tree on the right; the character screen, the quest log, the waypoints or the mercenary's screen on the left), the circle pad held out for `panel_walk_ms` (280 ms; `0`: never) starts the same walk as with no panel (the auto-target's: it keeps off units and warps, and stops when the pad is let go). The cursor stays on the free half of the screen while walking, and the walk orbits the hero where the game draws him (the middle of the free half, read from the game's camera). With the cursor on the free half, A and B aim as with no panel, from the hero's real place, at targets on that half only. A shorter flick still moves between cells. With panels open on both sides (or the stash, a shop, a trade, the cube, an NPC's menu, the game menu), holding the pad only moves the cursor, as before. game.log's start says the value (`a panel on one side: the stick held N ms walks`), and `walk: the stick held N ms with a panel open on the left/right: walking` when it starts.
- A is the left button as before, and so is B the right button (to use a potion or a scroll, equip an item, or buy and sell in a shop as a right click does). Start (Escape) closes the panels and the NPC's menus; so does A on a panel's close button. R + B and ZR + B are as before.

The game menu (Start) and its submenus (Options, Sound, Video, Automap) use the game's own keyboard navigation: a push of the circle pad up or down (half way out; back to the centre between two) is the Up or Down arrow key, which moves the game's light past titles and disabled rows and round at the ends, and the cursor then goes onto the lit row, so A takes it. Left and right are the Left and Right keys on a choice or a slider (they do nothing on a button). The circle pad doesn't move the cursor there (the C-stick and touch still do). The D-pad does the same as the circle pad there, a step a press: up and down move the light, left and right change a choice or a slider; no belt potion is drunk while the game menu is open. When a menu opens, the cursor goes onto its lit row. **B in a submenu is its Previous** (one menu back); in the top menu it is Escape (the menu closes). Configure Controls keeps a free cursor: the circle pad moves it, B is Escape (back to Options). These are the only places in the game where B is not the right button. Before the game, B is Escape too: back from the character select to the main menu, from the class screen to the character select, and so on; on the main menu itself it does nothing (Escape there would ask to quit).

Before the game (D2Win's screens: the main menu, the character and class screens, the difficulty choice, the multiplayer screens), a flick moves the cursor onto the next enabled button, text field, list, character slot or hero that way; disabled and hidden controls are skipped. While a popup is up (the difficulty choice, Delete Character's confirmation), only its buttons are stops, and a flick or the D-pad goes round them; the screen under it takes no clicks then. A D-pad press is the same step as a flick that way (holding it doesn't repeat), so the D-pad uses no belt key before the game. The heroes of the class screen are where the game takes their clicks (their first frame, standing). It reads the screen's own control list (`src/game/d2_menus.cpp`).

The character screen with more heroes than fit (four rows of two): flicks never scroll the list. A flick right from the right column of heroes goes onto the scroll bar's up or down button, whichever is nearer in height, but only one that scrolls (up while there are rows above, down while there are rows below; neither for eight heroes or fewer, and a flick right is as before). On the bar, up and down go round its column, up button, down button, Delete, skipping a button that doesn't scroll; right from Delete is OK as before; left from a button goes back to the hero nearest in height. A on a button is a click: the list moves one row (two heroes) a press, holding doesn't repeat. When the list reaches its end the button stops scrolling, and once A is up the cursor goes back to the hero nearest in height. The buttons and the list's position are the scroll bar's own (its top 11 and bottom 9 pixels; its last top row at +0x48, its top row at +0x4C), measured on the lane.

The windows: the inventory with its equipment slots, a shop, the stash, the Horadric Cube, a trade and the mercenary's slots, from the game's `inventory.txt`; the belt's row of four under the screen (with the inventory, a shop, the stash, the cube or a trade), from the game's `belts.txt`, and the worn belt's upper rows too while the game shows them (a belt of more than one row, open while the cursor is on it: a flick up from the row of four goes up the belt, a flick off it closes it; open, its boxes take the place of the inventory cells they cover); an NPC's menu, from the game's memory (found in the frame should that not read); the game menu, the character screen (its four "+" buttons while there are stat points to spend, and its close button), the skill tree with its tabs, the quest log and the waypoints, at the places the game draws them at 640×480, moved at 800×600 as far as `inventory.txt` moves the panels (`src/game/d2_menus.cpp`). With none of them under the cursor and none that way, a flick leaves the cursor where it was. game.log's `menu:` lines say where each flick went.

## Bottom screen

`src/game/second_screen.cpp` draws the bottom screen and handles its touches. The tab bar is the top 18 pixels. Tap a tab to show it. Tap the tab that is already shown to use its second function. The chosen tab, the map size, the map's marker refresh and whether MAP shows HELP are saved in `sdmc:/3ds/3ds-d2/settings.txt`.

| Tab | Shows | Touch in the area |
| --- | --- | --- |
| MAP | The automap, centred on the player and scrolling with them, at 1:1 or half size. Three buttons under the map: how often the crosses and names of others are refreshed while you move (mark .25s, .5s, 1s, 2s, 5s), the size (x1, x1/2; tapping MAP again also switches it), and **?** in the corner. The game's own map on the top screen (Tab) is separate and stays off unless you turn it on. | Touchpad, except the buttons |
| HELP | Shown in the MAP tab by **?**: the controls, one line per button or combination, as the CONTROLS page's options have them now (`src/game/help_rows.h`): with skills on the buttons it names B, Y, X and R as skills and ZR + Select as the keyboard, with the auto-target that A and B aim, and so on. The tab reads HELP and the corner button MAP; tapping either goes back to the map. **?** works before the game too, under "The map shows here in the game." On the first start (no `settings.txt` yet) the tab opens on HELP. | Touchpad, except the MAP button |
| KEYS | 20 buttons: Skill 1–8 (F1–F8), Character, Inventory, Skills, Quests, Party, Merc, Map (Tab), Run/Walk, Swap (W), Items (Alt, latched: tap on, tap off), Chat (Enter), Close all (Space) | Presses the button: the key is held while you touch it |
| ZOOM | The frame at 1:1 around the cursor: readable text and item details | Points at the game (below) |
| INFO | The diagnostics: game time, fps, worst frame gap, draw time per frame, guest heap and VirtualAlloc use against their limits (with peaks), host heap, linear and application memory free, the sprite cache, the JIT's memory (in the AOT build, which has none: the compiled functions, how many differ from the image at the start's check, the natives bound, and the most a game thread has used of its host stack), files and bytes read, the last 10 s's hitches (frames over 100 and 250 ms, the longest; frames not drawn and sound starved; what held up the drawing thread: waiting, ready while another game thread ran, host work on its core, and the last heartbeat's length), then the latest runtime messages. **report** at the bottom (lit as **will report**) asks for a [problem report](../README.md#problem-reports) of this session when the game ends; tap it again to take that back. **profiler run** opens a checklist of what to measure: sprite trace, guest code profile (about 12% slower while on), file-read trace, SD card benchmark (a second's pause), frame timing, sound clipping (the mixer's peaks and the limiter, as game.log's `sondiag` lines). Its last row, **log writes**, steps through batched, every second and at once on each tap (how soon game.log and the traces reach the SD card: at once is for chasing a crash or a freeze), a run on or not ([hardware-test.md](hardware-test.md)). Tap the options, then **start the run**; the button stays lit (and the first line shows PROF) until **stop the run**. The ticks are remembered; they cannot change during a run. A session with a run is offered as a problem report when the game ends | Touchpad, except the buttons (and the checklist while it is open) |
| CONTROLS (INFO > OPTIONS > controls; a page of OPTIONS' as GAMEPLAY is) | The controls' options, on two pages chosen by the buttons at the bottom. **CONTROLS 1/3** to **3/3** (the button goes round them): a row per setting. The first page has the switches (Menu flicks by itself; then Pad controls, and under it Auto-target, A preview, Skill buttons, Run by tilt, Game's walk, Map places), the second the auto-target's own (Objects, Loot, Gold first, Walk stop, and what A and B aim at with their cones and ranges), the third its flicks (the settings are: A aims at, A cone, A range, B aims at, B cone, B range, Flick cone, Flick time, Light flick, Strong flick, Objects, Loot, Gold first, Walk stop) with its value between **-** and **+**; a tap changes it at once, and it is saved like the other settings. **FAQ**: how the auto-target works | SETTINGS: the **-** and **+** buttons. FAQ: dragging scrolls it |
| PANEL | The open panel's half of the frame at 1:1. At 640×480 D2's panels are 320 pixels wide, the width of the screen. It scrolls to follow the cursor, and a bar on the right shows where you are. With panels on both sides (stash and inventory, shop and inventory), it shows the side the cursor is on. Tap PANEL again to move the cursor to the same spot on the other side. | Points at the game (below) With the cursor on an item (or anything else the game describes in a pop-up box: a skill, a stat), PANEL and ZOOM show that description alone while nothing touches the screen: scaled so that the box is as wide as the screen (enlarged at most twice, made smaller at most by half), and one higher than the screen goes down to its foot and up again by itself, a bar on the right showing where. A touch is the panel again, to point at. |

PANEL appears when a panel opens and is shown by itself. Choosing another tab hides it until another panel opens. When the panels close, the bottom screen goes back to your tab.

**Pointing** (ZOOM and PANEL): the cursor goes to the touched spot and follows the finger. A short tap is a left click there; it picks up or drops an item, buys, or walks. Holding still for half a second is a right click; it drinks or uses an item, or casts. Dragging near the edge of the area scrolls it.

The panels are found from the UI table at `0x7A27C0` (see [Telling menus from the game world](#telling-menus-from-the-game-world)): inventory and skill tree on the right; character sheet, shop, socketing, quest log, waypoints, party, trade, stash, cube and mercenary on the left; NPC dialogue in the centre. The game menu (Start) is not offered: it is readable on the top screen as it is.

**The automap** (`src/game/automap.cpp`): the bottom map is drawn in two parts.

- **Tiles** (floors, walls, objects, extras): drawn by 3ds-d2 itself from the game's map data, every time the player moves a pixel, at the player's exact position, so the map scrolls smoothly. The level's map layer (`0x7A5164`) holds a binary tree of cells per kind, ordered by y; each cell names a frame of the map's DC6 cell file (`0x7A5168`) and a position in map pixels (world pixels / 10). The frames are decoded once and kept as runs of pixels. Drawn the way the game draws them (bottom-left corner at the cell's position plus the frame's offsets, opaque), they matched every pixel of a capture of the game's own map in the lane. The game draws the ground as single dots with black between; at 1:1 that turned each pixel on and off as the map moved, so the black around each lone dot takes its colour and the ground shows solid, as at half size. Drawing takes about 2 ms in Azahar, where the game's own map took about 16 ms, 15 of them for the tiles.
- **Units** (the crosses and names of NPCs and other players, waypoint labels): captured from the game. Game.exe's UI pass draws the map with `0x45AD60` when `ui[0x0A]` (Tab) is set. That call site (`0x456F93`) now calls a small stub of guest code in the zero slack after `.text` (`0x6CB5B0`). When a capture is due, the stub runs only the game's map setup (`0x457520`) and units pass (`0x45AC90`, about 1 ms), with the map's offsets and unit bounds set so it draws around the player into a region at the frame's top-left corner, the size of the bottom map plus a margin. That part of the frame is copied aside and cleared to black first; every pixel drawn is kept, and the frame gets its copy back, so the top screen is unaffected. The player's own cross is left out (a filter in front of the per-unit function `0x45A860` skips the player while capturing) and drawn by 3ds-d2 at the centre, in the game's colour for it (`0x7A51B0`). Between captures the unit pixels move with the map. Captures come at the marker refresh set under the map while the player moves, every two seconds standing still (attacking in place included), and at once when MAP is shown, its size changes or the player nears the edge of the last capture. The stub calls the game's functions as ordinary guest code because the map's first draw in a level waits for the game's other threads, which a native `guest_call` cannot do.

On the Linux lane, `M4_BOTTOM=map|help|keys|zoom|info|aim` picks the starting tab. The script event `<ms> touch <x> <y> [ms]` touches the bottom screen, and each `shot` also saves the bottom screen as `b<ms>.png`.


### The bot port (OPTIONS, page 2)

The OPTIONS page (INFO → **options**) holds how the port runs, not how the game plays. Its rows are on two pages, seven to a page; the bottom row has three buttons: **gameplay**, **more (1/2)** to the next page and round to the first, and **back to INFO**.

On its second page is **test: bot port, this session only**, for testing ([bot-lab.md](bot-lab.md), issue #189). While it is on the game listens on TCP port 4777 and a controller on the network can read the game's memory and play the character; the row's note shows the address to connect to. Nobody is asked who they are, so turn it on only on a network that is yours. It is never saved: the game's next start has it off.

## Gameplay options

Changes to how the game plays, for those who want more than the game as it was made. They are apart from the engine's options and **all off unless you switch them on**; with all of them off the game is the vanilla one.

- **Where:** INFO → **options** → **gameplay** (the left-hand button). Tap a row to switch it, at once; **back to OPTIONS** returns. The rows are on several pages, seven to a page: **more (1/5)** in the bottom row goes on to the next.
- **Rows with a number** (PlugY's points a level and `/players`): a tap steps to the next value, round to the first, which is the game's own.
- **A greyed row** needs another row on to do anything; its note says which ("needs: stash pages").
- **Saved** in `settings.txt` as `play=` (the names of those on, a number as `name:value`, or `-`).
- **In the log:** `gameplay options: ...` at the start and at each change, so a problem report shows whether the session was the vanilla game.
- **Saves** are not changed by the first three: a character played with them loads in the vanilla game. PlugY's stash keeps its pages in files of its own beside the save (below).

| Row | What it does |
| --- | --- |
| **item pickup with Y** | Picks one item out of a heap. Hold **Y** (show items): every label shows, as always. **D-pad left / right** choose an item, nearest first: from then on only the chosen item's label shows, under the cursor. **B** picks it up (B with nothing chosen yet: the nearest). Let go of **Y** to cancel. While Y is held in the game world, D-pad left and right are not belt potions 4 and 2 and B is not the right skill. Stand still while choosing: the circle pad moves the cursor too. |
| **item list on the map** | The five nearest items as rows on the right of the MAP tab, nearest first, each name in its quality's colour with the distance in steps; a long name takes two lines. Tap a row to pick that item up. **pick nearest** in the bottom row picks the first. The list shows only while items are near; it covers part of the map, which is why it is a row of its own. With both rows on, the row of the item chosen with the D-pad is framed. Gold is left out while **gold pickup** is on. |
| **gold pickup** | Gold on the ground within three tiles of the character is picked up without walking onto it, five times a second. It goes through the game's own pickup: the limit on carried gold, what is left over and the sound are the game's. A pile behind a wall is left, as the game would make you walk round. Gold you drop yourself from the inventory is left where it falls until you have walked out of its reach and come back. |

### PlugY's rows

The rows named **PlugY: ...** are the features of PlugY, The Survival Kit (v14.03), written for this port (`src/plugy/README.md` has the whole list, what differs from PlugY and what has been run). They are the AOT build's alone: the x86 build has none of them. Single player.

| Row | What it does, and its controls |
| --- | --- |
| **stash pages** | More pages of a character's own stash, kept in `<name>.d2x` beside its save in PlugY's format (a save goes between this port and a PC with PlugY). Read when a character enters a game. PlugY's own buttons are in the stash panel, beside the game's close button: previous and next index, previous and next page (a new page past the last). Click them with the cursor or touch them on the bottom screen's PANEL view. With **L** held: the first page, the last page with an item, the main indexes. The page's name is where the game writes the gold limit; a click on it marks the page an index, a main index, or neither (the name's colour says which). With the row off a character plays with the game's own stash; its pages are kept. |
| **shared stash** | One more list of pages that all your characters share (`_LOD_SharedStashSave.sss`; hardcore characters share another, `_LOD_HC_SharedStashSave.sss`), with gold of its own. The chest button goes between the character's pages and the shared ones; the two buttons beside the gold put the character's gold in and take it out. Needs **stash pages**. |
| **stash opens on shared**, **pages named by content**, **most pages of one's own**, **most shared pages** | The shared pages are shown first in a game. A page with no name of its own is named after what it holds, where that is one unique item, one set or one plain kind. The two numbers limit how many pages a list may have (0: no limit). |
| **big stash, 10 by 10** | The stash is ten squares by ten. Read when the game starts. With items in the new squares and the row off, the character is **not loaded**: the game would destroy those items without a word, so the port goes back to the menu and says why on the bottom screen. To go back to the small stash, load with the row on and move the items out of the extra squares first. |
| **stat points back** | On the character's page hold **Y**: the four stat buttons become PlugY's, there even with no points to spend (greyed for a stat at the class's own). A click takes a point back; with **L** held too, five. |
| **L gives five stat points** | L held on one of the game's own stat buttons spends five points, not all. |
| **skill points back** | On the skill tree, PlugY's button in the place of "Skill Choices Remaining" takes back every skill point; click it twice. **a point back a skill level** gives one point for each level, whatever the level cost. |
| **stat points a level**, **skill points a level** | Numbers: how many points a level gained gives. |
| **/players at a game's start** | A number: monsters as for so many players, set when a game starts. |
| **item level shown** | An item's level in its description. |
| **life and mana shown** | Their numbers over the globes always. |
| **a new map each game** | Single player's maps are not kept from game to game. |
| **cow portal always**, **Nihlathak's portal stays** | The cow level can be opened though the Cow King was killed; Nihlathak's portal is not closed after the quest. |
| **ladder rune words**, **full experience past 70**, **Cain by Harrogath's waypoint** | Read when the game starts. |
| **more character pages** | PlugY's arrow button on the character's page opens its pages, drawn over the character's page: the stats the game's page leaves out (two pages), the class's and the mercenaries' breakpoints, the rune words. Under each: previous page, next page, and close. |
| **chat commands** | PlugY's commands typed into the chat (R+Select opens the chat line and the keyboard, OK sends): `/save`, `/renamechar <name>`, `/renamepage <name>`, `/setindex`, `/setmainindex`, `/resetindex`, `/insertpage` (an empty page after this one), `/deletepage` (this page, if it is empty), `/swappage <n>`, `/togglepage <n>`, `/page <n>`, `/dlm`, `/listcube` (the cube's recipes, to `cube.txt` in the save folder). |
| **World Event** | Stones of Jordan count as sold (your own, and others' as time passes); in a Hell game, once enough are sold, Diablo's clone walks. |
| **Uber Quest** | In a Hell game the keys' and the organs' cube recipes open the red portals in Harrogath. |
| **Battle.net button off** | The main menu's Battle.net button does nothing. |

How they work, and what was checked: `src/game/item_pick.h`, `src/game/gold_pickup.h`, `src/plugy/README.md`. The item helper works at 640×480 in play (the port's default) with no panel open.

## Screenshots

**L + R + Select** saves what the game is showing into the console's Camera album, the way L + R does in Animal Crossing: New Leaf. Hold L and R, then press Select. `src/app/ctr_screenshot.cpp` writes the file.

- **Where:** `sdmc:/DCIM/<NNN>NIN03/HNI_<NNNN>.JPG`, the folder and names the camera uses. The number is one past the highest in the newest folder. A folder holding 100 pictures moves on to the next one.
- **What:** the game's own frame, not the 400×240 screen. In game that is 640×480, the camera's own photo size. Larger frames, such as the 800×600 menus, are scaled to fit 640×480. Cinematics keep their aspect ratio. The zoom setting makes no difference.
- **File:** a baseline JPEG with an EXIF block, holding the date and a 160×120 thumbnail.
- **The bottom screen too:** each screenshot is a pair. The bottom screen, as shown, goes to `sdmc:/3ds/3ds-d2/screenshots/<date>_<time>_bot.jpg` (320×240), not the album. The game lists its newest 16 pairs in `screenshots/pairs.txt`. When a pair drops off the list, its bottom picture is deleted; the album's picture stays.
- **While saving:** the top screen holds the frame for a moment. The bottom screen then shows the path, or why saving failed.

Rosalina's screenshot (Luma3DS menu, L + Down + Select, then *Take screenshot*) still works too. It saves both screens as BMPs in `/luma/screenshots/`, and it works while the game is suspended in the HOME Menu.

Either kind can go with a [problem report](../README.md#problem-reports): **L** on the report's screen chooses up to 4 pairs.

## Problem reports

The top screen shows [problem reports](../README.md#problem-reports) before the game starts (when reports wait to be sent, or with Select held while 3ds-d2 starts) and after it ends (when a report was made for that session).

| Screen | Input | Action |
| --- | --- | --- |
| List | Up / Down, L / R | Choose a report; a page up or down |
| List | A | Open the report |
| List | X | Send every report waiting, oldest first; stops at the first that fails (no Wi-Fi), the rest wait |
| List | Start | Go on (to the game, or out of the app after a session) |
| Report | A | Send it; then its Sentry ID, and A to go on |
| Report | Y | Write or change the description (the system keyboard; the game's own if that does not start) |
| Report | X | Mark it as not to be sent |
| Report | Select, twice | Delete the report and its files |
| Report | B | Back to the list |

## Cinematics

A, B, Start (Escape), R + Start (Enter) or a tap anywhere on the bottom screen skips the video playing, as a key or click does on the PC. The press is held back until it is released, so it does not also act on the next screen. [cinematics.md](cinematics.md) explains the player.

While a video plays, the bottom screen shows its own panel instead of the tabs: the video's title, how far it has played, and how to skip it. The tab shown before comes back with the next screen.

## How input reaches the game

Each poll (every ≥ 16 ms, from the game's own message pump) becomes the window messages Windows would send:
- `WM_MOUSEMOVE`, with consecutive moves merged;
- `WM_LBUTTONDOWN`/`UP` and `WM_RBUTTONDOWN`/`UP`, with lParam = `(y << 16) | x` in game pixels;
- `WM_KEYDOWN`/`UP` with set-1 scan codes. Alt is sent as `WM_SYSKEY*`, and Enter, Escape and Backspace also produce `WM_CHAR`;
- `WM_CHAR` for typed text.

`GetKeyState` and `GetCursorPos` change when the event is queued. `DispatchMessageA` and `SendMessageA` tail-call the window procedure (`rt::tail_call`), so it runs as ordinary guest code that may wait on the game's other threads. When it ran as a nested call, menu clicks were silently lost.

Two timing rules the game needs:
- **Taps:** a tap holds the button for 120 ms. Down and up inside one 40 ms game frame do not count as a click.
- **Walking:** the cursor moves first and the button goes down on the next poll. The game resolves a click against what the cursor hovered in the previous frame.
- **Presses shorter than a frame** (issue #118): the game pumps messages about once a frame (40–80 ms in play, 200 ms at 5 fps), so a press and release between two pumps used to be lost. On a console with a second core, a thread reads the pad every 4 ms (`src/game/pad_history.h`). When a button or the touch screen changed twice between two pumps, the pump replays each change in order, each at its own time. Otherwise it applies the latest reading alone, as before. A mouse button that goes down and up within one pump's replay is released at the next pump, so the game sees a click. Without a second core, the pump reads the pad itself, as before. `scripts/docker.sh test pad` runs D2Vita's bench (`bc968fb`): presses of 80 and 150 ms at 25, 10 and 5 fps. 80 ms presses at 5 fps went from 4 of 12 kept to 12 of 12.

On the Linux lane, `M4_SCRIPT` drives the same `game::Controls` with scripted pad events (`tests/m4/game_main.cpp`). The scripted run below goes from the main menu, through a new Barbarian, into the Rogue Encampment:

`20000 tap 400 307; 26000 tap 400 290; 32000 text Tester; 34000 press R; 34100 press START; 34300 release START; 34400 release R`

The events are listed in `src/game/autoplay.h`. Besides taps, buttons and text, a script can wait for a state (`ingame`, `menus`, `textfield`, `npcmenu`, `menuclosed`, `act1` to `act5`). `tapunit <npc>` clicks an NPC where it stands, read from the game's units (`warriv`, or a monstats class number), and keeps clicking until its menu opens. `tapmenu <line>` then picks a line of that menu, and `units` logs the units near the player. Every tap puts the cursor on its spot 300 ms before it presses, so a slow frame rate still sees the spot hovered. `skipvideos` presses A as each cinematic starts, which skips it. `tests/m4/scripts/act2-east.txt` uses them to go from Act I to Act II.

### The bottom screen in a script (issue #67)

A script touches the bottom screen's own things by name, and the run fails if one is not where the script expects it.

- **Named targets:** `touchbtn <target>` touches the middle of a thing on the screen as it is now. `SecondScreen::target` (`src/game/second_screen.h`) resolves the name from the layout's own constants, so scripts hold no pixels. Examples: `tab:info`, `map:help`, `info:profiler`, `checklist:frames`, `options:gameplay`, `gameplay:next`, `keys:inventory`, `key:a`, `choice:2`.
- **Waits:** `wait bottom:<state>` holds the script until the screen shows `map`, `help`, `keys`, `zoom`, `panel`, `info`, `checklist`, `options`, `gameplay:<page>`, `keyboard` or `video`. It also takes `profiling`, `report`, `paneltab`, `choice`, `notice`, `typed:<n>` and `ticked:<row>`, and any of them with `!` in front.
- **Checks:** every `wait bottom:` is a check that gives up after 10 s, and `expect <state>` checks at once. A target that is not on the screen is a failure too.
- **Typing:** `type <string>` touches the keyboard's keys one after another, with Shift before a capital.
- **Touch kinds:** `padtap` is a touchpad tap (a click where the cursor is); `drag <x0> <y0> <x1> <y1> [ms] [pad]` is a touch that moves.
- **The verdict:** when the script runs out, the log has `autoplay: script done: <n> checks, <m> failed: PASS` (or `FAIL`), on the lane, in Azahar and on the console alike. On the lane the run also ends with `RESULT script PASS` or `FAIL`, and a failure is the run's exit code. A script cut off before its end has not passed.

`tests/m4/scripts/bottom-touch.txt` goes through every tab, starts and stops a profiler run from INFO's checklist, visits OPTIONS, GAMEPLAY and HELP, opens the inventory from KEYS and types a line of chat, with a check after each step. It needs a save with a character:

```sh
M4_SAVE=dist/save/BeforeCh1End/save M4_VIRTUAL_CLOCK=1 WX86_FAKETSC=1 \
    M4_SCRIPT="$(cat tests/m4/scripts/bottom-touch.txt)" scripts/docker.sh test m4 dist/game 90000
```

In Azahar the same file is the `--autoplay` script of `scripts/run-game-azahar.sh`; on the console it is `sdmc:/3ds/3ds-d2/autoplay.txt`.

## On-screen keyboard

When the game focuses a text field, such as the hero name box, a keyboard takes over the bottom screen, under the diagnostics. R + Select opens it at any time. `src/game/osk.cpp` holds the layout and behaviour.

- **Typing:** tap the keys, or click them with the mouse in Azahar. Characters go to the game as `WM_CHAR`.
- **Keys:** `<-` deletes, `Shift` capitalises the next letter, `OK` sends Enter and closes, `Close` just closes.
- **The chat and its commands** (`/players 8`, PlugY's `/save`): in the game world **R + Select** opens the game's chat line and the keyboard together; type the line (`/` is beside Space) and tap **OK**, which sends it. (R + Start alone is Enter.)
  - PlugY's commands are taken only with the GAMEPLAY page's "PlugY: chat commands" on; without it a line such as `/dp` is sent as chat. Its page commands (`/dp`, `/ip`, `/setindex`, `/swappage` …) also need the stash open. `tests/m4/scripts/chat-commands.txt` types `/players 8` and `/save` on the keyboard.
- **Buttons while it is open:** B deletes, Y is shift, Start is OK, Select closes. The button that closed the keyboard is held back from the game until it is released.
- **Field detection:** D2Win's focused-control pointer at `0x7D55C8`; type 1 at the control is an edit box. The field's text is never read: on Battle.net it can be a password.

## Telling menus from the game world

`src/game/d2_state.cpp` reads two locations in Game.exe 1.14d's memory on every input poll (addresses from D2Vita's reverse engineering, used as facts):
- **In game:** the player unit pointer at `0x7A6A70` is non-null.
- **Panel open:** one of the panel entries in the UI table at `0x7A27C0` is non-zero (inventory, character sheet, skill tree, NPC dialogue, game menu, shop, quest log, waypoint, party, stash, and others). Every non-zero entry below `0x28` is logged with each change, for example `game state: in game, panel open (ui 800208003)`.

Before trusting either, it checks that the dword at `0x45B450` is `0x7A5204` (an instruction's operand inside a function, not its first bytes, which a native or the compiled code's hook overwrites with a jump). On any other executable the state stays "menus", so the circle pad only moves the cursor. Transitions are logged, for example `game state: in game, panel open`.

## Azahar's default keyboard mapping

| 3DS | Key | | 3DS | Key |
| --- | --- | --- | --- | --- |
| A | A | | Circle pad | arrow keys |
| B | S | | C-stick | I J K L |
| X | Z | | D-pad | T F G H |
| Y | X | | Start | M |
| L | Q | | Select | N |
| R | W | | ZL / ZR | 1 / 2 |
| Touch | mouse on the bottom screen | | | |

