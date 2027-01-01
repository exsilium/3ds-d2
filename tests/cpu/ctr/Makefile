# The game app for the 3DS: the Win32 runtime (WinVita's, with the armv6 patch
# series), this project's runtime and game code, and the game's own code
# compiled ahead by tools/aot/recompile (CpuAot), built by devkitARM
# (hard-float, ARMv6K, VFPv2) into the ELF scripts/package-cia.sh packs.
# Run through `scripts/docker.sh package-cia <game-dir>`.
#
# Until v0.6.0 this also built the app with Box86 in it (the dynarec on the
# console: CPU=box86, the .3dsx, the CPU lane's and M3's apps for Azahar). That
# build is gone (issue #205). Box86 is still built for the host's lanes, by
# tests/cpu and tests/m4, from the same tree.
#
# The runtime's sources come from ../../../build/cpu/armv6/winx86, prepared by
# `make -C tests/cpu VARIANT=armv6` (pristine submodule + patch series).
ifeq ($(strip $(DEVKITARM)),)
$(error DEVKITARM is not set; build through scripts/docker.sh)
endif

ROOT   := ../../..
W      := $(ROOT)/build/cpu/armv6/winx86
B86    := $(W)/third_party/box86-dynarec
SHIM   := $(W)/src/dynarec86/shim
CTR    := $(SHIM)/ctr
DYN86  := $(W)/src/dynarec86
RT     := $(W)/src/runtime
# CPU: the game app's CPU backend is CpuAot (src/runtime/rt_cpu_aot.h, issue
# #138, docs/aot.md): the AOT code alone, needing AOT=<dir>. Neither the
# dynarec's objects nor its code pool are in the app, whose memory is then the
# game's. The name is still read, so that a command of before says so.
CPU ?= aot
ifneq ($(CPU),aot)
$(error CPU=$(CPU): the app is built with CPU=aot alone; the Box86 build of it is gone (issue #205))
endif
AOT_OPT ?= -O2 -g
OUT    := $(ROOT)/build/cpu/ctr-aot
CPUDEF := -DD2RT_CPU_AOT
# The functions off the recompiler's hot list (AOT_FNC, src/game/aot_rt.h) for
# size: 81% of the code's bytes ran in none of the profiles (issue #153).
AOTDEF := -DAOT_COLD_SIZE
# AOT_SAMPLE=1: a profile of where compiled code is (src/game/aot_rt.h's
# AOT_SAMPLE_ON), in a build directory of its own.
ifneq ($(AOT_SAMPLE),)
OUT    := $(ROOT)/build/cpu/ctr-aot-sample
CPUDEF += -DAOT_SAMPLE_ON
AOTDEF += -DAOT_SAMPLE_ON
endif
# AOT_OPT: the generated C's optimisation (its 24 MiB of code are the heap's
# loss: docs/aot.md), with AOT_TAG naming a build directory of its own.
ifneq ($(AOT_TAG),)
OUT    := $(OUT)-$(AOT_TAG)
endif
CTRULIB := $(DEVKITPRO)/libctru

PREFIX := $(DEVKITARM)/bin/arm-none-eabi-
CC     := $(PREFIX)gcc
CXX    := $(PREFIX)g++

ARCH   := -marm -march=armv6k -mtune=mpcore -mfloat-abi=hard -mfpu=vfp -mtp=soft
DEFS   := -D__3DS__ -DDYNAREC -DARM -DUSE_MMAP -DTRACE_MEMSTAT \
          '-D__clear_cache(b,e)=dyn86_ctr_clear_cache(b,e)'
INC    := -I$(CTR) -I$(SHIM) -I$(DYN86) -I$(B86)/include -I$(B86) -I$(B86)/dynarec -I$(CTRULIB)/include
# GCC 16 rejects Box86's uint32_t*/uintptr_t* mixing; both are 32-bit on ARM.
CFLAGS := -O2 -g $(ARCH) -std=gnu17 $(DEFS) $(INC) -ffile-prefix-map=$(abspath $(ROOT))=. \
          -Wno-error=incompatible-pointer-types -w
CXXFLAGS := -O2 -g $(ARCH) -std=gnu++17 -D__3DS__ $(CPUDEF) -I$(CTR) -I$(W)/src -I$(DYN86) \
          -I$(SHIM) -I$(B86)/include -I$(B86) -I$(CTRULIB)/include -ffile-prefix-map=$(abspath $(ROOT))=. -w
# Header dependencies (-MMD): without them a changed header (guest_region.h
# gained members) left older objects compiled against the old class layout,
# and the app crashed at its first HeapAlloc.
CFLAGS += -MMD -MP
CXXFLAGS += -MMD -MP
# WinVita's PROF_COUNTERS (run/shim time split, EIP samples per guest
# thread), in every build: counting only while a profiler run's guest code
# profile asks for it (rt::set_profiling, issue #19), a branch per shim call
# and per slice otherwise.
CFLAGS += -DPROF_COUNTERS
CXXFLAGS += -DPROF_COUNTERS
LDFLAGS := -specs=3dsx.specs -g $(ARCH) -L$(CTRULIB)/lib -Wl,-Map,$(OUT)/3ds-d2-game.map

# (Of the backend's own sources the app has two: its memory services, through which the guest's
# arena is mapped, and the 80-bit conversions aot_rt.h uses.)
# The full Win32 runtime: everything build.sh compiles except the native-thread
# scheduler and sockets (not used; they need Linux APIs), and Box86's Cpu.
# (The [ -f ] guard: this is read at parse time, for every target, so one that
# needs none of the runtime — the TLS module, made by scripts/docker.sh
# redivivus-ctr-cia in a clone without the AOT armv6 tree — must not run sed on
# a build.sh that is not there. Where it is, the sed runs as before.)
RTFULL := $(filter-out sched_native.cpp win32_shims_wsock32.cpp,\
          $(notdir $(shell [ -f $(W)/build.sh ] && sed -n '/^RT_SRC="/,/^"/p' $(W)/build.sh | grep -o '\$$RT/[a-z0-9_]*\.cpp')))

M3SRC := $(notdir $(wildcard $(ROOT)/src/runtime/rt_*.cpp))

# The game app (src/app/ctr_game.cpp, the presentation in src/app/ctr_present.cpp, the input in
# src/app/ctr_input.cpp, and the shell's shared units: the settings in ctr_settings.cpp, the bottom
# screen's view in ctr_bottom.cpp, the diagnostics in ctr_stats.cpp, the session in ctr_session.cpp):
# the same runtime plus the controls.
# Its host heap's growth goes through ctr_game.cpp's __wrap__sbrk_r (issue #24), and abort()
# through its __wrap_abort (issue #66).
GAMELDFLAGS := -Wl,--wrap=_sbrk_r -Wl,--wrap=abort
GAMESRC := $(notdir $(wildcard $(ROOT)/src/game/*.cpp))
BINKSRC := $(notdir $(wildcard $(ROOT)/src/game/bink/*.cpp))
# PlugY's features as natives (src/plugy, GPL-3.0, issue #175).
PLUGYSRC := $(notdir $(wildcard $(ROOT)/src/plugy/*.cpp))
GAMECPUOBJ := $(OUT)/shim/mman_ctr.o $(OUT)/core/x87emu_private.o
GAMERT := $(filter-out cpu_box86.cpp,$(RTFULL))
GAMEOBJ := $(GAMECPUOBJ) $(addprefix $(OUT)/rt/,$(GAMERT:.cpp=.o)) $(addprefix $(OUT)/m3/,$(M3SRC:.cpp=.o)) \
           $(addprefix $(OUT)/game/,$(GAMESRC:.cpp=.o)) $(addprefix $(OUT)/game/bink/,$(BINKSRC:.cpp=.o)) $(addprefix $(OUT)/plugy/,$(PLUGYSRC:.cpp=.o)) $(OUT)/game/ctr_game_cia.o $(OUT)/game/ctr_present.o $(OUT)/game/ctr_input.o $(OUT)/game/ctr_settings.o $(OUT)/game/ctr_bottom.o $(OUT)/game/ctr_stats.o $(OUT)/game/ctr_session.o $(OUT)/game/ctr_audio.o $(OUT)/game/ctr_video_audio.o $(OUT)/game/ctr_screenshot.o $(OUT)/game/ctr_writer.o $(OUT)/game/ctr_report.o $(OUT)/game/ctr_tls.o $(OUT)/game/ctr_netplay.o $(OUT)/game/ctr_top_screen.o $(OUT)/game/ctr_uds.o $(OUT)/runner/ctr_stubs.o

# The app's own objects (src/app/ctr_*.cpp), without the runtime, the game
# code or the AOT C: a fast compile check for app-side changes (proposal 35,
# issue #206). Built through `scripts/docker.sh test app-compile`; no link, so
# no AOT C and no Game.exe needed.
APPOBJ := $(OUT)/game/ctr_game_cia.o $(OUT)/game/ctr_present.o $(OUT)/game/ctr_input.o $(OUT)/game/ctr_audio.o \
          $(OUT)/game/ctr_video_audio.o $(OUT)/game/ctr_screenshot.o $(OUT)/game/ctr_writer.o $(OUT)/game/ctr_report.o \
          $(OUT)/game/ctr_tls.o $(OUT)/game/ctr_uds.o $(OUT)/game/ctr_netplay.o $(OUT)/game/ctr_top_screen.o

# AOT=<dir> (scripts/docker.sh package-cia with D2_AOT_BUILD=1): the AOT
# spike's C, generated there from the user's Game.exe (issue #113,
# tools/aot/), in the game app. aot.cfg relinks the app when it changes.
AOT ?=
ifneq ($(AOT),)
AOTSRC := $(sort $(wildcard $(AOT)/aot_spike*.c))   # the tables and the functions' parts (issue #135)
AOTOBJ := $(patsubst $(AOT)/%.c,$(OUT)/aot/d/%.o,$(AOTSRC))
GAMEOBJ += $(AOTOBJ)
endif
$(OUT)/aot/d/%.o: $(AOT)/%.c $(ROOT)/src/game/aot_rt.h
	@mkdir -p $(@D); $(CC) $(AOT_OPT) $(ARCH) -std=gnu17 -I$(ROOT)/src -w $(AOTDEF) -c $< -o $@
$(OUT)/aot.cfg: FORCE
	@mkdir -p $(@D); echo '$(AOT)' | cmp -s - $@ || echo '$(AOT)' > $@
# The AOT objects alone (scripts/docker.sh builds them first at AOT_JOBS:
# each part takes gcc about 1 GB, too many for the app's -j8).
aot-objs: $(AOTOBJ)

# The app's own objects alone (proposal 35, issue #206): a fast compile check
# for app-side changes, without the AOT C, the runtime or a link.
app-objs: $(APPOBJ)

.PHONY: all clean FORCE aot-objs app-objs

# The compile flags: when they change (PROF_COUNTERS joining every build),
# every object is built again instead of old and new ones linked together.
FLAGS_CFG := $(subst ',,$(CFLAGS) | $(CXXFLAGS))
$(OUT)/flags.cfg: FORCE
	@mkdir -p $(@D); echo '$(FLAGS_CFG)' | cmp -s - $@ || echo '$(FLAGS_CFG)' > $@
$(sort $(GAMEOBJ)): $(OUT)/flags.cfg
all: $(OUT)/3ds-d2-game-cia.elf $(OUT)/tls.bin

vpath %.c $(B86)/emu $(CTR)

$(OUT)/core/%.o: %.c
	@mkdir -p $(@D); $(CC) $(CFLAGS) -c $< -o $@
$(OUT)/shim/%.o: %.c
	@mkdir -p $(@D); $(CC) $(CFLAGS) -c $< -o $@
$(OUT)/rt/%.o: $(RT)/%.cpp
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -c $< -o $@
# (What libctru's and newlib's console build leaves for the app to give: in runner/ since the CPU lane's app.)
$(OUT)/runner/ctr_stubs.o: ctr_stubs.c
	@mkdir -p $(@D); $(CC) $(CFLAGS) -c $< -o $@
# (This project's runtime, src/runtime/rt_*.cpp: in m3/ since the app of that milestone.)
$(OUT)/m3/%.o: $(ROOT)/src/runtime/%.cpp $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -I$(ROOT)/src -c $< -o $@

$(OUT)/game/%.o: $(ROOT)/src/game/%.cpp $(wildcard $(ROOT)/src/game/*.h) $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
# -Wa,-I: extras.cpp takes PlugY's stash panel (third_party/PlugY, a file of its installer) in with .incbin.
$(OUT)/plugy/%.o: $(ROOT)/src/plugy/%.cpp $(wildcard $(ROOT)/src/plugy/*.h) $(wildcard $(ROOT)/src/game/*.h) $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -Wa,-I$(ROOT) -c $< -o $@
# The Bink decoder: hot integer code, built for speed like the blitters.
$(OUT)/game/bink/%.o: $(ROOT)/src/game/bink/%.cpp $(wildcard $(ROOT)/src/game/bink/*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
# The app itself, built for the New 3DS's extended memory mode and its RomFS
# (scripts/package-cia.sh packs it): ctr_game_cia.o, below.
$(OUT)/game/ctr_audio.o: $(ROOT)/src/app/ctr_audio.cpp $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
# A cinematic's sound (both cores': the red build compiles it too).
$(OUT)/game/ctr_video_audio.o: $(ROOT)/src/app/ctr_video_audio.cpp $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
# The SD card's writer thread (issue #71).
$(OUT)/game/ctr_writer.o: $(ROOT)/src/app/ctr_writer.cpp $(ROOT)/src/app/ctr_writer.h
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
# Screenshots into the Camera album: libjpeg-turbo from the pinned image's portlibs.
PORTLIBS := $(DEVKITPRO)/portlibs/3ds
$(OUT)/game/ctr_screenshot.o: $(ROOT)/src/app/ctr_screenshot.cpp
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -I$(PORTLIBS)/include -c $< -o $@
# Crash and session reports (issue #26): the build ID, the title version and
# the Sentry DSN go into ctr_report.o only. report.cfg changes when they do,
# so it is rebuilt then. Unless given, they are scripts/build-id.sh's ID (so
# every build of other sources reports as its own), the CIA's title version
# as a -dev build (docker.sh passes scripts/version.sh's, which knows a release
# by its tag; issue #61), and the project's DSN from packaging/cia/report.dsn; D2_REPORT_DSN= (empty)
# builds an app that never offers or sends anything.
# Both report objects are built for size: they never run during play, and
# their code is resident all the same.
ifeq ($(origin BUILD_ID),undefined)
BUILD_ID := $(or $(shell sh $(ROOT)/scripts/build-id.sh 2>/dev/null),unversioned)
endif
ifeq ($(origin D2_VERSION),undefined)
D2_VERSION := $(or $(shell sed -n 's/^version=\([0-9.]*\).*/\1/p' $(ROOT)/scripts/package-cia.sh),0.0.0)-dev
endif
ifeq ($(origin D2_REPORT_DSN),undefined)
D2_REPORT_DSN := $(shell tr -d '\r\n' < $(ROOT)/packaging/cia/report.dsn 2>/dev/null)
endif
REPORT_CFG := $(BUILD_ID) $(D2_VERSION) $(D2_REPORT_DSN)
$(OUT)/game/report.cfg: FORCE
	@mkdir -p $(@D); echo '$(REPORT_CFG)' | cmp -s - $@ || echo '$(REPORT_CFG)' > $@
$(OUT)/game/ctr_report.o: $(ROOT)/src/app/ctr_report.cpp $(wildcard $(ROOT)/src/game/*.h) $(OUT)/game/report.cfg
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -Os -I$(ROOT)/src -I$(PORTLIBS)/include -DD2_BUILD_ID='"$(BUILD_ID)"' \
	    -DD2_VERSION='"$(D2_VERSION)"' -DD2_REPORT_DSN='"$(D2_REPORT_DSN)"' -c $< -o $@
$(OUT)/game/report.o: $(ROOT)/src/game/report.cpp $(ROOT)/src/game/report.h
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -Os -I$(ROOT)/src -c $< -o $@
# Local wireless as the carrier of the game's connections (issue #178).
$(OUT)/game/ctr_uds.o: $(ROOT)/src/app/ctr_uds.cpp $(ROOT)/src/app/ctr_uds.h $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
$(OUT)/game/ctr_tls.o: $(ROOT)/src/app/ctr_tls.cpp $(ROOT)/src/tls/tls_module.h
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -Os -I$(ROOT)/src -c $< -o $@

# The TLS module (src/tls/tls_module.h): mbedTLS and the root certificates,
# kept out of the app and loaded only to send a problem report. It links
# neither newlib nor libctru (-nostdlib; tls_libc.c), and is shipped in the
# RomFS: package-cia.sh copies it into the CIA's.
TLSFLAGS := $(ARCH) -Os -Wall -Wextra -ffunction-sections -fdata-sections -fno-common -I$(ROOT)/src \
            -I$(PORTLIBS)/include -ffile-prefix-map=$(abspath $(ROOT))=.
$(OUT)/tls/tls_module.o: $(ROOT)/src/tls/tls_module.c $(ROOT)/src/tls/tls_module.h $(ROOT)/src/tls/root_ca.inc
	@mkdir -p $(@D); $(CC) $(TLSFLAGS) -c $< -o $@
$(OUT)/tls/tls_libc.o: $(ROOT)/src/tls/tls_libc.c
	@mkdir -p $(@D); $(CC) $(TLSFLAGS) -O2 -ffreestanding -fno-tree-loop-distribute-patterns -c $< -o $@
$(OUT)/tls/tls_module.elf: $(OUT)/tls/tls_module.o $(OUT)/tls/tls_libc.o $(ROOT)/src/tls/module.ld
	$(CC) $(ARCH) -nostdlib -nostartfiles -static -Wl,--gc-sections -Wl,--emit-relocs -Wl,--no-undefined \
	    -Wl,--no-warn-rwx-segments -T $(ROOT)/src/tls/module.ld $(filter %.o,$^) -L$(PORTLIBS)/lib \
	    -lmbedtls -lmbedx509 -lmbedcrypto -lgcc -o $@
$(OUT)/tls.bin: $(OUT)/tls/tls_module.elf $(ROOT)/src/tls/pack_module.py
	python3 -I $(ROOT)/src/tls/pack_module.py $< $@
$(OUT)/game/ctr_game_cia.o: $(ROOT)/src/app/ctr_game.cpp $(wildcard $(ROOT)/src/game/*.h) $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
$(OUT)/game/ctr_present.o: $(ROOT)/src/app/ctr_present.cpp $(ROOT)/src/app/ctr_present.h $(ROOT)/src/game/stereo.h $(ROOT)/src/game/stereo_draw.h $(ROOT)/src/runtime/rt_frame.h
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
# The app's input (issue #206): the pad's sampling and the controls' turn, a unit that knows nothing of the guest.
$(OUT)/game/ctr_input.o: $(ROOT)/src/app/ctr_input.cpp $(ROOT)/src/app/ctr_input.h $(ROOT)/src/app/ctr_present.h $(wildcard $(ROOT)/src/game/*.h) $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
# The shell's shared units (issue #206): the settings file, the bottom screen's view, the
# diagnostics, and the session — each a unit that knows nothing of the guest.
$(OUT)/game/ctr_settings.o: $(ROOT)/src/app/ctr_settings.cpp $(ROOT)/src/app/ctr_settings.h $(ROOT)/src/app/ctr_present.h $(wildcard $(ROOT)/src/game/*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
# The network game's hello and rows (issue #178, issue #206): a unit that knows nothing of the guest.
$(OUT)/game/ctr_netplay.o: $(ROOT)/src/app/ctr_netplay.cpp $(ROOT)/src/app/ctr_netplay.h $(ROOT)/src/app/ctr_session.h $(wildcard $(ROOT)/src/game/*.h) $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
$(OUT)/game/ctr_top_screen.o: $(ROOT)/src/app/ctr_top_screen.cpp $(ROOT)/src/app/ctr_top_screen.h $(ROOT)/src/app/ctr_session.h $(wildcard $(ROOT)/src/game/*.h) $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
$(OUT)/game/ctr_bottom.o: $(ROOT)/src/app/ctr_bottom.cpp $(ROOT)/src/app/ctr_bottom.h $(ROOT)/src/app/ctr_present.h $(ROOT)/src/app/ctr_session.h $(wildcard $(ROOT)/src/game/*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
$(OUT)/game/ctr_stats.o: $(ROOT)/src/app/ctr_stats.cpp $(ROOT)/src/app/ctr_stats.h $(ROOT)/src/app/ctr_present.h $(ROOT)/src/app/ctr_session.h $(ROOT)/src/app/ctr_writer.h $(wildcard $(ROOT)/src/game/*.h) $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
$(OUT)/game/ctr_session.o: $(ROOT)/src/app/ctr_session.cpp $(ROOT)/src/app/ctr_session.h $(ROOT)/src/app/ctr_bottom.h $(ROOT)/src/app/ctr_input.h $(ROOT)/src/app/ctr_report.h $(ROOT)/src/app/ctr_screenshot.h $(ROOT)/src/app/ctr_settings.h $(ROOT)/src/app/ctr_writer.h $(wildcard $(ROOT)/src/game/*.h) $(wildcard $(ROOT)/src/runtime/rt_*.h)
	@mkdir -p $(@D); $(CXX) $(CXXFLAGS) -O2 -I$(ROOT)/src -c $< -o $@
$(OUT)/3ds-d2-game-cia.elf: $(GAMEOBJ) $(OUT)/aot.cfg
	$(CXX) $(LDFLAGS) $(GAMELDFLAGS) $(filter %.o,$^) -L$(PORTLIBS)/lib -ljpeg -lz -lctru -lm -o $@

-include $(shell find $(OUT) -name '*.d' 2>/dev/null)

clean:
	rm -rf $(OUT)
