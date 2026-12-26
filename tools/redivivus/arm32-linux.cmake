# Redivivus' game code for 32-bit ARM, on Linux (issue #206): its headless server (d2host) built
# with the cross GCC of the hosttest image, for the 3DS's processor (ARM11 MPCore: ARMv6K, VFPv2,
# hard float). A measurement, not a release: does the source compile and link at 32 bits on ARM,
# what does not, and how large it is.
#
#   scripts/docker.sh redivivus-arm32
#
# Redivivus' own Linux build (third_party/redivivus/cmake/linux-modern.cmake) knows x86_64 and
# arm64 and stops at any other processor's name. Nothing in it then reads the name it accepted,
# so the name given here is "aarch64" and the compiler is what says the target. (The submodule
# is not changed for this.)
set(D2_LINUX_MODERN ON CACHE BOOL "The native Linux build (cmake/linux-modern.cmake)" FORCE)
set(CMAKE_SYSTEM_NAME Linux)
set(CMAKE_SYSTEM_PROCESSOR aarch64)

set(_triple arm-linux-gnueabihf)
# D2_COMPILER: gcc (the cross GCC), or clang with the cross GCC's libraries and linker. clang
# is Redivivus' own compiler for Linux, and has what GCC has not: -fmax-type-align=1, which has
# every pointer taken as one that may be unaligned. The game's records are packed as the
# original's are, a float in one can sit at any address, and the source reads it through a plain
# pointer: x86 and arm64 load that as it is, a 32-bit ARM's VFP load faults (the first run in a
# game ended there, in the sound's positions). With the flag a float is loaded through the
# integer registers, which take any address.
set(D2_COMPILER "gcc" CACHE STRING "gcc or clang")
list(APPEND CMAKE_TRY_COMPILE_PLATFORM_VARIABLES D2_COMPILER)
if(D2_COMPILER STREQUAL "clang")
    set(CMAKE_C_COMPILER   clang)
    set(CMAKE_CXX_COMPILER clang++)
    set(CMAKE_ASM_COMPILER clang)
    set(CMAKE_C_COMPILER_TARGET   ${_triple})
    set(CMAKE_CXX_COMPILER_TARGET ${_triple})
    set(CMAKE_ASM_COMPILER_TARGET ${_triple})
else()
    set(CMAKE_C_COMPILER   ${_triple}-gcc)
    set(CMAKE_CXX_COMPILER ${_triple}-g++)
    set(CMAKE_ASM_COMPILER ${_triple}-gcc)
endif()
# (Units listed in skip-units.txt are compiled as empty ones: cc-skip.sh says which and why.)
set(CMAKE_CXX_COMPILER_LAUNCHER "${CMAKE_CURRENT_LIST_DIR}/cc-skip.sh")
set(_cpu "-march=armv6k -mtune=mpcore -mfpu=vfp -mfloat-abi=hard -marm")
# Its architecture header (Source/D2Headers/D2Arch.h) knows x86, x86-64, ARM64 and PowerPC, and
# takes one given from outside in place of the compiler's. D2_ARCH names what the source is told
# it is built for: "X86", the nearest of the four (32 bits, the low byte first, the original's
# own layout), is the first thing to try; what then does not compile is where the source means
# the processor and not the layout.
set(D2_ARCH "X86" CACHE STRING "What Redivivus' source is told its target is: X86, or empty for none")
list(APPEND CMAKE_TRY_COMPILE_PLATFORM_VARIABLES D2_ARCH)
if(D2_ARCH)
    string(APPEND _cpu " -DD2_ARCH_${D2_ARCH}=1")
endif()
# What the first build stopped at, all four of them in the layer under the game and none in the
# game's own code, and what is given here to get past each for the measurement's sake:
#   - time_t is 64 bits in this system's C library (as it is in the 3DS's), and three units pass
#     the 32-bit time's address where time() is called (_time32): the C library's 32-bit time.
#   - Win32Posix's KernelMemory.cpp has a 48-bit address as a constant: let through as a warning.
# A build to run would have these two put right in the source.
set(D2_PAST ON CACHE BOOL "Get past the four units the first 32-bit ARM build stopped at")
list(APPEND CMAKE_TRY_COMPILE_PLATFORM_VARIABLES D2_PAST)
if(D2_PAST)
    # (Files stay 64-bit, said again because this compiler takes the two together: with 32-bit
    # ones readdir() gives no entry of a file system whose numbers do not fit in 32 bits, and the
    # game then finds no MPQ in a folder that has them all.)
    if(D2_COMPILER STREQUAL "clang")
        # (clang has the 32-bit time by itself, and no -fpermissive: the unit with the 48-bit
        # constant is compiled by GCC, gcc-units.txt.)
        string(APPEND _cpu " -D_FILE_OFFSET_BITS=64 -fmax-type-align=1")
    else()
        string(APPEND _cpu " -U_TIME_BITS -D_FILE_OFFSET_BITS=64 -fpermissive")
    endif()
endif()
# Redivivus builds with no optimisation. D2_OPT gives one (-O2, -Os) for the sizes and the speed
# of an optimised build. With it the link lacked nine functions the source defines "inline" in
# one unit and calls from others, which an optimising compiler does not emit by themselves:
# -fkeep-inline-functions has them emitted.
set(D2_OPT "" CACHE STRING "An optimisation level for the whole build (-O2, -Os); empty: as Redivivus has it")
list(APPEND CMAKE_TRY_COMPILE_PLATFORM_VARIABLES D2_OPT)
# (Kept, some of them name data only the client has: each function in a section of its own, and
# the link drops the ones nothing reaches, as a build for a small machine would anyway.)
if(D2_OPT)
    if(D2_COMPILER STREQUAL "clang")
        string(APPEND _cpu " ${D2_OPT} -ffunction-sections -fdata-sections")
    else()
        string(APPEND _cpu " ${D2_OPT} -fkeep-inline-functions -ffunction-sections -fdata-sections")
    endif()
    set(CMAKE_EXE_LINKER_FLAGS_INIT    "-Wl,--gc-sections")
    set(CMAKE_SHARED_LINKER_FLAGS_INIT "-Wl,--gc-sections")
endif()
set(CMAKE_C_FLAGS_INIT   "${_cpu}")
set(CMAKE_CXX_FLAGS_INIT "${_cpu}")
set(CMAKE_ASM_FLAGS_INIT "${_cpu}")

# SDL3, OpenGL and GLU for 32-bit ARM, unpacked in /opt/armhf by the image (the whole game's
# build asks for them; the server's does not).
if(EXISTS /opt/armhf/usr/include)
    string(APPEND CMAKE_C_FLAGS_INIT   " -isystem /opt/armhf/usr/include")
    string(APPEND CMAKE_CXX_FLAGS_INIT " -isystem /opt/armhf/usr/include")
    set(_armhf_lib /opt/armhf/usr/lib/${_triple})
    # (--warn-unresolved-symbols: crashy's Module.cpp calls two functions of its own that it
    # defines for Windows alone, in the reading of a crashed module's debug record. GNU ld stops
    # at them; here they are a warning, and nothing of a run reaches them.)
    string(APPEND CMAKE_EXE_LINKER_FLAGS_INIT " -L${_armhf_lib} -Wl,-rpath-link,${_armhf_lib} -Wl,--warn-unresolved-symbols")
    string(APPEND CMAKE_SHARED_LINKER_FLAGS_INIT " -L${_armhf_lib} -Wl,-rpath-link,${_armhf_lib}")
    list(APPEND CMAKE_PREFIX_PATH /opt/armhf/usr ${_armhf_lib}/cmake)
    set(CMAKE_LIBRARY_ARCHITECTURE ${_triple})
endif()
if(D2_COMPILER STREQUAL "clang")
    # (clang calls libatomic for the 64-bit atomics an ARMv6K has no instruction for.)
    set(CMAKE_CXX_STANDARD_LIBRARIES_INIT "-latomic")
    set(CMAKE_C_STANDARD_LIBRARIES_INIT "-latomic")
endif()
set(CMAKE_FIND_ROOT_PATH /usr/${_triple} /opt/armhf)
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
