# Network play

Issue #178. The game's own TCP/IP games (Other Multiplayer, TCP/IP Game) between consoles, over a Wi-Fi access point or over local wireless with none. The AOT build only: the x86 build's sockets stay off.

## What the game does

Game.exe 1.14d uses TCP alone, from WS2_32 by ordinal: `socket`, `bind`, `listen`, `accept`, `connect`, `send`, `recv`, `select`, `ioctlsocket`, `setsockopt`, the names, and `gethostname` / `gethostbyname` for the address its TCP/IP menu shows. The server's port is 4000.

- **Hosting.** The game listens on 4000 and its own client connects to its own server over TCP. The server's network thread (entry 0x6c3470) loops on a `select` of 100 ms and steps the connections.
- **Joining.** The client connects once to ask about the game, closes, and connects again once a character is chosen. Its save goes to the host in packets of 0x6c (255 bytes of it each), and the host sends it back at each save in 0xb3.
- **Leaving.** At Save and Exit Game the host sets its network thread's stop flag and waits two seconds for it, then frees the server's memory whether or not the thread ended. The thread ends by `ExitThread`.

## The sockets (`src/runtime/rt_net_core.cpp`, `src/runtime/rt_shims_net.cpp`)

`rt::net_enable` makes the game's sockets the host's (libctru's soc:U on the console, POSIX in the lane). The socket service and its 1 MiB buffer are taken at the first socket the game asks for.

The sockets and all the port adds to them are `rt_net_core` (`rt::net`): the table by the game's handle, the connection inside the process, the streams' ends, the hello, the count of live sockets, the trace and the counts. It knows nothing of a guest: handles, the host's `sockaddr_in`, the host's buffers, and a value with Winsock's error for each call; the clock, the log and the wait inside a call are given to it (`rt::net::Host`). `rt_shims_net.cpp` is the compiled Game.exe's side of it: the 31 WS2_32 entry points, their arguments read from the guest and their results written back, the guest's last error, and the wait (`wait_guest`).

- A host socket never blocks. A call the game means to block asks without waiting and gives up the core between tries.
- **A wait inside a shim.** A sleep asked of the scheduler from a shim only marks the thread; it leaves the core when the shim returns. Under the compiled code's CPU a waiting call switches away from inside the shim (`cpu_aot_yield_inside`) and goes on when the scheduler runs the thread again. Without it a `select` of 100 ms made its tries at once: 7,200 host calls a second, the server's thread on the core seven seconds of every ten, and the two seconds at Save and Exit Game not enough for it to see its stop flag (a data abort on a New 3DS XL).
- **A hosted game's own client** is connected inside the process: two ends and their bytes in memory. The console's sockets gave the server's end an end of file at once, and the host would pay the network for every packet of its own.
- **`select`** asks the host once a pass for all its sockets, every 4 ms.
- **A thread that ended by `ExitThread`** leaves no fiber for the next thread at its TIB (`cpu_aot_thread_ends`).

`nettrace=1` in settings.txt logs every call (`net: ...`) and, every ten seconds, the counts of calls.

## Local wireless (`src/runtime/rt_net_link.cpp`, `src/app/ctr_uds.cpp`)

GAMEPLAY's "TCP/IP games over local wireless" (`play=wireless`). No access point is needed, and no socket is the host's then.

- `rt_net_link` makes streams of bytes, whole and in order, of datagrams that may be lost, doubled or late: connect, listen, accept. Go-back-N, 80 ms to 1 s between resends, a stream lost after 15 s of silence. `scripts/docker.sh test link` runs it over a carrier that loses 15% of its datagrams.
- The game is given `10.255.0.<node>` for each console's address. The console that hosts is always node 1, so the address to join is `10.255.0.1`.
- `ctr_uds.cpp` is the carrier over UDS. Host Game makes a network; Join Game scans, enters the one found, or lists several on the bottom screen to choose from. A node that leaves is told to the streams at once.

## A network game's GAMEPLAY rows

The host's rows are the game's rules. Beside the game's port (4001) a host says one line of itself, its **hello**: `3ds-d2 1 play=<rows>`. A console about to join asks for it once. Joined, it takes the host's rows for what the server decides and keeps its own for what is its screen's alone; a host that answers nothing is not this port, and none of those rows are on.

| Row | In a network game |
|---|---|
| PlugY's points, stash pages, commands; gold pickup | the host's row, for every player |
| The item pickup helper; item level, life and mana shown; the character's extra pages | each console's own |
| The host's rules (cow portal, World Event, ...) | the host's |
| PlugY's shared stash | off: single player's |
| PlugY's big stash | no network game with it on |

PlugY's commands go to the host in the game's button packet (0x3a) and a character's `.d2x` with its save, as PlugY sends them ([src/plugy/PORTING.md](../src/plugy/PORTING.md)). A console sends no `.d2x` unless the host's hello has the stash: the packet is fatal to a host without the hook.

## HOME and sleep

While the game has a live socket (it listens, is connected or is connecting) the console does not sleep and does not leave for the HOME menu: either stops this console's part of the game for the others, and local wireless does not outlast them. A HOME press gets a notice on the bottom screen.

## Testing

| Command | What runs |
|---|---|
| `scripts/docker.sh test link` | the streams over a bad carrier |
| `scripts/docker.sh test net <game> <save>` | two games in one container, the second joining the first (Box86) |
| `... NET_BIN=<a test aot run's folder>` | the two as compiled code, with PlugY's sites |
| `... NET_LINK=1` | the two over the streams, the radio stood in by UDP |
| `... NET_HOST_ONLY=1` | the host alone, ports 4000 and 4001 published, for the CIA in Azahar to join at 127.0.0.1 |
| `... NET_ADDR=host.docker.internal` | the joiner alone, to a CIA hosting in Azahar |
| `test aot` with `AOT_RUNS=net-host-exit net-points net-stash net-stash-pages net-gold net-items` | a hosted game's scripts in the compiled lane (`RUN_NETWORK=bridge`, `D2_NET=1` in `AOT_ENV`) |

Two Azahar instances over local wireless need a multiplayer room joined from each one's menu (`azahar --room` serves one).
