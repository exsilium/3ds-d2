#pragma once
#include <cstdint>
namespace d2rt { class Cpu; }
namespace red {
void start_files(d2rt::Cpu &cpu);
void stop_files();
void scan_files(bool tiles);
void file_lines();
void install_reads(d2rt::Cpu &cpu, bool direct, bool sounds, uint32_t rate);
}
