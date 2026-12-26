# Redivivus' source compiled with the 3DS's own toolchain (issue #206): devkitARM's GCC, newlib
# and libctru, through devkitPro's 3DS.cmake, with SDL3 built for the 3DS in the image. Not a
# build to run: every unit is compiled, whatever the ones before it did, and what does not
# compile is the list of what the layer under the game asks of a system that a 3DS does not give.
#
#   scripts/docker.sh redivivus-ctr
#
# The source is told it is on Linux and for X86 (arm32-linux.cmake says why X86): its headers
# take both from outside, and "Linux" is the nearest of the three systems it knows, the one whose
# layer (Win32Posix) is plain POSIX and SDL3.
include(/opt/devkitpro/cmake/3DS.cmake)
set(D2_LINUX_MODERN ON CACHE BOOL "The native Linux build (cmake/linux-modern.cmake)" FORCE)
# (linux-modern.cmake stops at a processor's name it does not know and reads the one it accepts
# nowhere else.)
set(CMAKE_SYSTEM_PROCESSOR aarch64)
set(CMAKE_CXX_COMPILER_LAUNCHER "${CMAKE_CURRENT_LIST_DIR}/cc-skip.sh")
string(APPEND CMAKE_C_FLAGS_INIT   " -DD2_OS_LINUX=1 -DD2_ARCH_X86=1 -fpermissive")
string(APPEND CMAKE_CXX_FLAGS_INIT " -DD2_OS_LINUX=1 -DD2_ARCH_X86=1 -fpermissive")
list(APPEND CMAKE_PREFIX_PATH /opt/ctr-sdl3)
list(APPEND CMAKE_FIND_ROOT_PATH /opt/ctr-sdl3)
