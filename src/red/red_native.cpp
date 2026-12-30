// Source hooks replace the calls that apply_sites patches in the AOT build.
#include "game/native_sites.h"
#include "runtime/cpu.h"
#include "runtime/rt_host.h"
#include "red/red_native.h"

#include <map>

namespace {
struct Native {
    uint32_t id, words;
    std::function<uint32_t(d2rt::Cpu &)> call;
};
std::map<std::string, Native> entries;
}

uint32_t rt::native_entry(const char *name, uint32_t words, std::function<uint32_t(d2rt::Cpu &)> fn)
{
    auto &entry = entries[name];
    if (!entry.id) entry.id = entries.size();
    entry.words = words;
    entry.call = std::move(fn);
    return entry.id;
}

bool game::apply_sites(d2rt::Cpu &, const char *, std::initializer_list<SiteNative>) { return true; }

uint32_t red::Frame::invoke(const char *name, std::initializer_list<uint32_t> args)
{
    const auto it = entries.find(name);
    if (it == entries.end() || args.size() != it->second.words || args.size() > 8) {
        rt::logf("red: bad native call %s (%u words)", name, unsigned(args.size()));
        std::abort();
    }
    unsigned i = 1;
    for (auto arg : args) stack[i++] = arg;
    const auto result = it->second.call(cpu);
    cpu.set_reg(d2rt::R_EAX, result);
    return result;
}
