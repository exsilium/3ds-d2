# Redivivus' game code for 32-bit ARM, on Linux (issue #206): its headless server (d2host) built
# with the cross GCC of the hosttest image, for the 3DS's processor (ARM11 MPCore: ARMv6K, VFPv2,
# hard float). A measurement, not a release: does the source compile and link at 32 bits on ARM,
# what does not, and how large it is.
#
#   scripts/docker.sh redivivus-arm32
#
# Redivivus' own Linux build (cmake/linux-modern.cmake) knows x86_64 and arm64 and stops at any
# other processor's name. Nothing in it then reads the name it accepted, so the name given here
# is "aarch64" and the compiler is what says the target.
# The source is the submodule's with this repository's patches on it (source.sh).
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
# (The source knows a 32-bit ARM by tools/redivivus/patches/0001: the first builds here told its
# architecture header "X86" from outside.)
# The 32-bit time and the layer's 48-bit address, which the first builds here got past with
# flags, are put right in the source by the same patch. What is left:
#   - Files are 64-bit, said for clang, which has not GCC's default here: with 32-bit ones
#     readdir() gives no entry of a file system whose numbers do not fit in 32 bits, and the game
#     then finds no MPQ in a folder that has them all.
#   - clang's -fmax-type-align=1: above, at D2_COMPILER.
if(D2_COMPILER STREQUAL "clang")
    string(APPEND _cpu " -D_FILE_OFFSET_BITS=64 -fmax-type-align=1")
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
