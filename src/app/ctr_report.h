// The session's and crash's reports (src/app/ctr_report.cpp): kept, offered,
// sent. Declarations moved out of src/app/ctr_game.cpp (issue #206) so the
// session unit (ctr_session.cpp) and the shell can call them.
#ifndef D2_APP_CTR_REPORT_H
#define D2_APP_CTR_REPORT_H

#include <3ds.h>   // PrintConsole (the report's screens are drawn on the startup console)

#include <cstdint>
#include <string>

namespace report {

struct Host {
    PrintConsole *log;
    void (*message)(const char *);
    void (*restore_bottom)();
    const char *app;
    const char *game_files;
};
std::string start_line();
std::string starting_line();   // issue #219: the first line, before the arena
std::string environment(std::string &detail);
const char *closed_line();
std::string keep_unclosed_session();
std::string keep_session(const Host &host, const char *reason, uint32_t before_ms);
bool enabled();
bool offer_one(const Host &host, const std::string &dir);
bool offer_pending(const Host &host);
}  // namespace report

#endif
