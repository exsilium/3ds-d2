#include "red/red_native.h"
#include "red/red_shell.h"
#include "red_core.h"
#include "game/second_screen.h"
#include "plugy/commands.h"
#include "plugy/pages.h"
#include "plugy/panel_ui.h"
#include "plugy/points.h"

namespace {
game::SecondScreen *screen;
void configure()
{
    const auto play = screen->play_options();
    plugy::set_points(play & game::kPlayPlugyStatPoints, play & game::kPlayPlugySkillPoints,
                      play & game::kPlayPlugySkillOneForOne);
    plugy::set_pages(play & game::kPlayPlugyPages);
    plugy::set_commands(play & game::kPlayPlugyCommands);
}
}

void red::install_panels(game::SecondScreen &ss)
{
    screen = &ss;
    d2rt::Cpu cpu;
    if (!plugy::install_panel_ui(cpu) || !plugy::install_commands(cpu)) std::abort();
    configure();
}

int RedStatsPage(void) { return plugy::pages_shown(); }

void RedStatsDraw(void)
{
    configure();
    red::Frame().invoke("PlugyStatsDraw");
}

void *RedStatsClick(void *msg, int down)
{
    red::Frame f;
    // P3 reads ESP+24, P4 reads EBP+8. Neither takes a formal argument.
    f.cpu.set_reg(d2rt::R_EBP, uintptr_t(f.stack + 4));
    f.stack[6] = uintptr_t(msg);
    return (void *)f.invoke(down ? "PlugyStatsDown" : "PlugyStatsUp");
}

int RedSkillButton(void)
{
    configure();
    return plugy::skill_points_on();
}

void RedSkillsDraw(void) { red::Frame().invoke("PlugySkillsDraw"); }
void RedSkillsClick(void *msg, int down)
{
    red::Frame().invoke(down ? "PlugySkillsDown" : "PlugySkillsUp", {uintptr_t(msg)});
}

int RedCommand(const char *text)
{
    configure();
    return !red::Frame().invoke("PlugyCommand", {uintptr_t(text)});
}
