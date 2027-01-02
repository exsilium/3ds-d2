# syntax=docker/dockerfile:1
#
# 3ds-d2 build images. Every base is pinned by digest; see containers/toolchain.lock.
# Build only through scripts/docker.sh. Game files must never enter a build context.

# --- 3DS cross toolchain -------------------------------------------------------
# devkitpro/devkitarm:20260610 (multi-arch index; native arm64 and amd64 entries).
# Provides devkitARM (GCC 16.1.0), libctru 2.7.0, citro3d 1.7.1, citro2d 1.7.0,
# 3dstools 1.3.1, picasso 2.7.2, tex3ds 2.3.0. No package updates are run here.
FROM devkitpro/devkitarm@sha256:116afba8df8453961de2936ffab20dd441edf4d682856c1ec8b0e53d7ed0bbf5 AS toolchain
ENV PATH=/opt/devkitpro/devkitARM/bin:/opt/devkitpro/tools/bin:$PATH
WORKDIR /work

# --- CIA packaging tools --------------------------------------------------------
# makerom and ctrtool (3DSGuy/Project_CTR, MIT) and bannertool (carstene1ns fork, MIT),
# built from source at pinned commits inside the toolchain image. Used by
# scripts/package-cia.sh; the game files it packs are bind-mounted at run time
# and never enter this image.
# makerom fix: its version.h defines VER_MAJOR 0 and VER_MINOR 19 (its own
# version), which shadow the title-version indices of the same names in
# user_settings.c, so a title version's minor field (-ver, -minor) is written
# to titleVersion[19] and lost: 0.1.0 came out as 0.0.0. Renaming the
# program-version macros restores the indices.
FROM toolchain AS ctrtools
ARG MAKEROM_COMMIT=e8f5f529c54ff9b22a2491a480ffa69206bf7b19
ARG BANNERTOOL_COMMIT=da573b13418acd0ac1803b43b30e8a155e5f83e2
RUN git clone -q https://github.com/3DSGuy/Project_CTR.git /tmp/pc \
 && git -C /tmp/pc checkout -q "$MAKEROM_COMMIT" \
 && sed -i 's/\bVER_\(MAJOR\|MINOR\|PATCH\)\b/MAKEROM_VER_\1/' /tmp/pc/makerom/src/version.h \
 && sed -i '/APP_NAME, VER_MAJOR/s/VER_\(MAJOR\|MINOR\|PATCH\)/MAKEROM_VER_\1/g' /tmp/pc/makerom/src/user_settings.c \
 && make -C /tmp/pc/makerom deps >/dev/null && make -C /tmp/pc/makerom >/dev/null \
 && install -m 755 "$(find /tmp/pc/makerom -type f -name makerom -perm -u+x | head -1)" /usr/local/bin/makerom \
 && make -C /tmp/pc/ctrtool deps >/dev/null && make -C /tmp/pc/ctrtool >/dev/null \
 && install -m 755 /tmp/pc/ctrtool/bin/ctrtool /usr/local/bin/ctrtool \
 && git clone -q https://github.com/carstene1ns/3ds-bannertool.git /tmp/bt \
 && git -C /tmp/bt checkout -q "$BANNERTOOL_COMMIT" \
 && cmake -S /tmp/bt -B /tmp/bt/build -DCMAKE_BUILD_TYPE=Release >/dev/null \
 && cmake --build /tmp/bt/build -j4 >/dev/null \
 && install -m 755 /tmp/bt/build/bannertool /usr/local/bin/bannertool \
 && rm -rf /tmp/pc /tmp/bt \
 && makerom -version 2>&1 | head -2; bannertool 2>&1 | head -1 || true

# --- Host-test lane ------------------------------------------------------------
# Runs portable ARMv6 code (emitter, JIT probe logic) under qemu-arm with an
# ARM11 MPCore CPU model. armel is used because Debian's armel baseline (ARMv5TE)
# executes on that model; armhf libraries require ARMv7.
# Also hosts the x86 reference lane: i686 fixtures run on qemu-i386, an
# executor independent of every CPU backend under test.
# Packages come from a fixed snapshot.debian.org timestamp so rebuilds resolve
# identical versions.
FROM debian@sha256:a29215f6a35e51e22adffa17f89e9d2ef06214e64a2bad10d765c46aea49f11f AS hosttest
ARG DEBIAN_SNAPSHOT=20261001T000000Z
RUN rm -f /etc/apt/sources.list.d/* \
 && echo "deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/${DEBIAN_SNAPSHOT} trixie main" > /etc/apt/sources.list \
 && apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get install -y --no-install-recommends \
      gcc-arm-linux-gnueabi libc6-dev-armel-cross qemu-user make ca-certificates \
      gcc-i686-linux-gnu libc6-dev-i386-cross binutils-i686-linux-gnu \
      g++-arm-linux-gnueabi g++-arm-linux-gnueabihf git patch python3 python3-pip \
      rustc cargo gcc libc6-dev curl \
      gcc-mingw-w64-i686 binutils-mingw-w64-i686 \
 && rm -rf /var/lib/apt/lists/*
# d2d's Game.exe harness (third_party/d2d/tools/emu; issues #105, #108): the
# versions in its tools/emu/uv.lock at the pinned commit, as wheels checked
# against that lock's hashes (Linux arm64 and amd64). Debian's python3-unicorn
# (2.1.1) and python3-capstone (5.0.7) are older than d2d asks for.
RUN printf '%s\n' \
      'unicorn==2.1.4 --hash=sha256:bd1fb0c9af5f57e356d8a96928b4fe045b2e18f308ef23b481d5f970008aa722 --hash=sha256:9d6e6dea140560de4ebd8446661f7ef84a357d428c14a3ef09dacd306ec8c239' \
      'capstone==5.0.9 --hash=sha256:41772ad0c71aa5d3e97d541e802593c2e71fb94ac7e20d4202f97ce2a3eb8ed5 --hash=sha256:273fd8d747d2e35c88f91450be51a603ecfaafb00d96d9f315dcb8689c86193e' \
      'pefile==2024.8.26 --hash=sha256:76f8b485dcd3b1bb8166f1128d395fa3d87af26360c2358fb75b80019b957c6f' \
      > /tmp/emu-requirements.txt \
 && pip install --break-system-packages --no-cache-dir --no-deps --only-binary=:all: \
      --require-hashes -r /tmp/emu-requirements.txt \
 && rm /tmp/emu-requirements.txt \
 && python3 -c "import unicorn, capstone, pefile"
# The AOT recompiler in Rust (tools/aot/recompile, issue #144): the crates in
# its Cargo.lock, each checked against the lock's sha256, as a directory
# source; test containers run with no network, so cargo builds --offline from
# these. A change to the lock changes this list (scripts/docker.sh image).
ENV CARGO_HOME=/opt/cargo
RUN mkdir -p /opt/cargo /opt/cargo-vendor \
 && printf '%s\n' \
      'capstone-sys 0.18.0 a4e8087cab6731295f5a2a2bd82989ba4f41d3a428aab2e7c98d8f4db38aac05' \
      'cc 1.11.2 33ef9e3e8154a45c7a95cff4c1299702106ad94062d7bb85fdc5d3a5afd91d45' \
      'find-msvc-tools 0.1.15 1c66915cc5391097de7a2b0b972e8505aa33c0df401fd3a6811dbdb32881ba48' \
      'shlex 2.0.1 f8fadd59c855ef2080decdef8ff161eb6661b86933c9d82e5ba29dc602a55aba' \
    | while read -r name ver sum; do \
        curl -fsSL -o /tmp/c.crate "https://static.crates.io/crates/$name/$name-$ver.crate" \
        && echo "$sum  /tmp/c.crate" | sha256sum -c - \
        && tar xzf /tmp/c.crate -C /opt/cargo-vendor \
        && printf '{"files":{},"package":"%s"}' "$sum" > "/opt/cargo-vendor/$name-$ver/.cargo-checksum.json" \
        || exit 1; \
      done \
 && rm -f /tmp/c.crate \
 && printf '%s\n' '[source.crates-io]' 'replace-with = "vendored"' '[source.vendored]' 'directory = "/opt/cargo-vendor"' \
      > /opt/cargo/config.toml \
 && chmod -R a+rwX /opt/cargo
WORKDIR /work

# --- Redivivus built from source (issue #206) ------------------------------------
# third_party/redivivus' own CMake build, for the measurements of what a build of the game from
# its source needs: hosttest's cross compilers, and CMake and Ninja to drive them.
FROM hosttest AS redivivus
ARG DEBIAN_SNAPSHOT=20261001T000000Z
RUN apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get install -y --no-install-recommends cmake ninja-build \
 && rm -rf /var/lib/apt/lists/*
# The whole game (its client too) needs SDL3 and, to be configured at all, OpenGL and GLU: the
# 32-bit ARM ones, from the same snapshot. Not installed (their packages ask for a second set of
# the system's own, which this image's first set does not allow): fetched and unpacked beside it,
# in /opt/armhf, for the compiler to read and for qemu to load.
RUN dpkg --add-architecture armhf \
 && apt-get -o Acquire::Check-Valid-Until=false update \
 && mkdir -p /opt/armhf /tmp/debs && cd /tmp/debs \
 && apt-get download \
      libgl-dev:armhf libglx-dev:armhf libgl1:armhf libglx0:armhf libglvnd0:armhf libopengl0:armhf \
      libglu1-mesa-dev:armhf libglu1-mesa:armhf \
      libx11-dev:armhf libx11-6:armhf libxcb1:armhf libxau6:armhf libxdmcp6:armhf libbsd0:armhf libmd0:armhf \
      x11proto-dev xorg-sgml-doctools \
 && for d in *.deb; do dpkg-deb -x "$d" /opt/armhf; done \
 && cd / && rm -rf /tmp/debs /var/lib/apt/lists/* \
 && dpkg --remove-architecture armhf
RUN apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get install -y --no-install-recommends pkgconf clang lld \
 && rm -rf /var/lib/apt/lists/*
# SDL3 for 32-bit ARM, built here as a static library with its dummy video and audio alone: the
# system's own is linked to a desktop's nineteen libraries (X11, Wayland, ALSA, PipeWire...), and a
# build that draws to memory and plays to nothing is what runs under qemu, and is nearer what a
# console's build would have. The source at its release's tag and commit. (Its joysticks stay in:
# without them 3.2.10's static library still names the virtual joystick's driver and does not
# hold it.)
ARG SDL3_TAG=release-3.2.10
ARG SDL3_COMMIT=877399b2b2cf21e67554ed9046410f268ce1d1b2
RUN git clone -q --depth 1 --branch "$SDL3_TAG" https://github.com/libsdl-org/SDL.git /tmp/sdl \
 && [ "$(git -C /tmp/sdl rev-parse HEAD)" = "$SDL3_COMMIT" ] \
 && cmake -S /tmp/sdl -B /tmp/sdl/b -G Ninja -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=arm \
      -DCMAKE_C_COMPILER=arm-linux-gnueabihf-gcc -DCMAKE_CXX_COMPILER=arm-linux-gnueabihf-g++ \
      -DCMAKE_C_FLAGS="-march=armv6k -mfpu=vfp -mfloat-abi=hard -marm" \
      -DCMAKE_FIND_ROOT_PATH=/usr/arm-linux-gnueabihf -DCMAKE_FIND_ROOT_PATH_MODE_PROGRAM=NEVER \
      -DCMAKE_FIND_ROOT_PATH_MODE_LIBRARY=ONLY -DCMAKE_FIND_ROOT_PATH_MODE_INCLUDE=ONLY \
      -DCMAKE_INSTALL_PREFIX=/opt/armhf/usr -DCMAKE_INSTALL_LIBDIR=lib/arm-linux-gnueabihf \
      -DSDL_SHARED=OFF -DSDL_STATIC=ON -DSDL_TESTS=OFF -DSDL_EXAMPLES=OFF -DSDL_UNIX_CONSOLE_BUILD=ON \
      -DSDL_X11=OFF -DSDL_WAYLAND=OFF -DSDL_KMSDRM=OFF -DSDL_OPENGL=OFF -DSDL_OPENGLES=OFF -DSDL_VULKAN=OFF \
      -DSDL_ALSA=OFF -DSDL_PULSEAUDIO=OFF -DSDL_PIPEWIRE=OFF -DSDL_SNDIO=OFF -DSDL_JACK=OFF -DSDL_OSS=OFF \
      -DSDL_LIBUDEV=OFF -DSDL_DBUS=OFF -DSDL_IBUS=OFF -DSDL_CAMERA=OFF -DSDL_LIBURING=OFF \
      -DSDL_HIDAPI=ON -DSDL_HIDAPI_LIBUSB=OFF -DSDL_VIRTUAL_JOYSTICK=ON \
      -DSDL_DUMMYVIDEO=ON -DSDL_OFFSCREEN=OFF -DSDL_DUMMYAUDIO=ON >/dev/null \
 && ninja -C /tmp/sdl/b install >/dev/null \
 && rm -rf /tmp/sdl

# The same source against the 3DS's own toolchain (issue #206): devkitARM with SDL3 built for the
# 3DS (SDL3 has a port to it: video, audio, threads, timers, files), as a static library, at the
# same release as above.
FROM toolchain AS redivivus-ctr
# ccache (issue #206, task 82): a second build of the same sources compiles nothing, and a new
# clone starts from a kept set of objects. The cache directory is mounted at run time
# (scripts/docker.sh redivivus-ctr, CCACHE_DIR); cc-skip.sh routes the compiler through ccache
# where CCACHE_DIR is set.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ccache \
 && rm -rf /var/lib/apt/lists/* \
 && ccache --version | head -1
ARG SDL3_TAG=release-3.2.10
ARG SDL3_COMMIT=877399b2b2cf21e67554ed9046410f268ce1d1b2
RUN git clone -q --depth 1 --branch "$SDL3_TAG" https://github.com/libsdl-org/SDL.git /tmp/sdl \
 && [ "$(git -C /tmp/sdl rev-parse HEAD)" = "$SDL3_COMMIT" ] \
 && cmake -S /tmp/sdl -B /tmp/sdl/b -G Ninja -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_TOOLCHAIN_FILE=/opt/devkitpro/cmake/3DS.cmake -DCMAKE_INSTALL_PREFIX=/opt/ctr-sdl3 \
      -DSDL_SHARED=OFF -DSDL_STATIC=ON -DSDL_TESTS=OFF -DSDL_EXAMPLES=OFF >/tmp/sdl-configure.txt 2>&1 \
 && ninja -C /tmp/sdl/b install >/tmp/sdl-build.txt 2>&1 \
 && rm -rf /tmp/sdl

# --- HOME-menu banner lane ------------------------------------------------------
# packaging/cia/game_art.py: the icon, banner model and tune from the user's
# game files (bind-mounted at run time, never in this image). The banner model
# is converted by pycgfx (skyfloogle/pycgfx; no licence file, so fetched here,
# never copied into the repository) at the commit the hardware-tested ClouDS
# Music FA banner was built with; its converter needs Python 3.12+, Pillow and
# gltflib. Same Debian snapshot as hosttest; the Python packages pinned.
FROM debian@sha256:a29215f6a35e51e22adffa17f89e9d2ef06214e64a2bad10d765c46aea49f11f AS banner
ARG DEBIAN_SNAPSHOT=20261001T000000Z
ARG PYCGFX_COMMIT=1f78850086f3a77c41e07162e842f97a5bf3c18a
RUN rm -f /etc/apt/sources.list.d/* \
 && echo "deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/${DEBIAN_SNAPSHOT} trixie main" > /etc/apt/sources.list \
 && apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get install -y --no-install-recommends python3 python3-pil python3-pip git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && pip install --break-system-packages --ignore-installed --no-cache-dir --no-deps \
      gltflib==1.0.13 dataclasses-json==0.6.7 marshmallow==3.26.2 typing-inspect==0.9.0 \
      mypy-extensions==1.1.0 typing-extensions==4.16.0 packaging==26.3 \
 && git clone -q https://github.com/skyfloogle/pycgfx.git /opt/pycgfx \
 && git -C /opt/pycgfx checkout -q "$PYCGFX_COMMIT" \
 && rm -rf /opt/pycgfx/.git \
 && python3 -c "import sys; sys.path.insert(0, '/opt/pycgfx'); import gltflib, PIL, main"
WORKDIR /work
