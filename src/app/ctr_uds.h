// The console's local wireless (UDS) as the carrier of the game's connections (issue #178,
// issue #206; docs/red-parity.md row I2): play between consoles with no access point.
// src/app/ctr_uds.cpp is the carrier under the sockets' core's streams (rt_net_link.cpp);
// both of the port's game cores compile it and enable it from their own glue.
#ifndef D2_APP_CTR_UDS_H
#define D2_APP_CTR_UDS_H

#include <string>
#include <vector>

namespace uds {

// The game's sockets over local wireless from now on (before the game runs): the carrier
// given to the sockets' core (rt::net_set_link), used when GAMEPLAY's "TCP/IP games over
// local wireless" row is on (rt::net_link_wanted, said by ctr_netplay.cpp).
void enable();

// At the game's end, before anything else needs the radio (the report's upload): the network
// left and the UDS service closed.
void shutdown();

// The games nearby for the player to choose among, while a join waits for that: a title and
// a row each (none: nothing to choose). Set on the bottom screen by the shell's notices hook.
std::vector<std::string> choice_lines();

// The row touched on the bottom screen's list, or -2 for none of them.
void choose(int row);

}  // namespace uds

#endif
