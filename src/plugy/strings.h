// PlugY's own strings in English, by name (strings.inc, made by
// scripts/docker.sh plugy-strings from PlugY's LocalizedStrings.ini).
// A text may hold the two characters \\ and n for a new line, as the file does.
#ifndef D2_PLUGY_STRINGS_H
#define D2_PLUGY_STRINGS_H

namespace plugy {

enum Str : int {
#define PLUGY_STR(name, text) name,
#define PLUGY_TYPE(code, text, item)
#define PLUGY_STAT_LINE(name, page, stat, x, y, colour, font)
#include "plugy/strings.inc"
#undef PLUGY_STR
};
inline constexpr const char *kStr[] = {
#define PLUGY_STR(name, text) text,
#include "plugy/strings.inc"
#undef PLUGY_STR
#undef PLUGY_TYPE
#undef PLUGY_STAT_LINE
};

}  // namespace plugy

#endif
