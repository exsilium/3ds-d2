#pragma once
#include "app/ctr_session.h"
#include "app/ctr_settings.h"
#include "game/bot_port.h"
#include "game/port_options.h"
#include "game/second_screen.h"
#include <3ds.h>
#include <cstdio>
#include <string>
#include <unistd.h>

namespace tls { int console_sockets_acquire(); }

namespace bot {
inline void follow(game::SecondScreen &screen, bool want)
{
    static bool on = false, tried = false;
    if (want == on && (want || !tried))
        return;
    if (!want) {
        game::bot_port_stop();
        screen.set_port_note(game::kPortBotPort, "");
        on = tried = false;
        return;
    }
    if (tried)
        return;
    tried = true;
    game::bot_port_set_thread_start([](void (*main)()) {
        static void (*entry)() = nullptr;
        entry = main;
        s32 prio = 0x30;
        svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
        for (int core : {2, 1})
            if (threadCreate([](void *) { entry(); }, nullptr, 32 * 1024, prio + 2, core, true))
                return true;
        return false;
    });
    const uint16_t port = (uint16_t)(settings::knobs().bot_port ? settings::knobs().bot_port : 4777);
    if (tls::console_sockets_acquire() || !game::bot_port_listen(port)) {
        session::logline("bot port: not listening (the socket service, or the port)");
        screen.set_port_note(game::kPortBotPort, "no network: not listening");
        return;
    }
    on = true;
    const uint32_t ip = (uint32_t)gethostid();
    char note[40];
    std::snprintf(note, sizeof note, "listening: %u.%u.%u.%u:%u", (unsigned)(ip & 255), (unsigned)(ip >> 8 & 255),
                  (unsigned)(ip >> 16 & 255), (unsigned)(ip >> 24), (unsigned)port);
    screen.set_port_note(game::kPortBotPort, note);
    session::logline((std::string("bot port: ") + note + " (the OPTIONS page's row; this session only)").c_str());
}

}  // namespace bot
