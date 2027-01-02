# Read by Redivivus' build after its project() line in the 3DS toolchain survey (ctr-build.sh,
# CMAKE_PROJECT_Redivivus_INCLUDE; issue #206). Its build defines the software renderer's and the
# layer's units only where OpenGL and GLU are found beside SDL3, and CMake's own search makes no
# GLU for a system it does not know: the two are given here as empty targets (the OpenGL
# renderer's units are not compiled: skip-units-ctr.txt).
foreach(_t OpenGL::GL OpenGL::GLU)
    if(NOT TARGET ${_t})
        add_library(${_t} INTERFACE IMPORTED GLOBAL)
    endif()
endforeach()

# What the layer asks of a POSIX system that newlib with libctru has not (ctr-compat: the headers
# are on every unit's path, ctr-build.sh): the code behind them, linked into the game. The game's
# own target is defined after this file is read, so the link is said once its directory is done.
enable_language(C)
add_library(redivivus_ctr_compat STATIC "${CMAKE_CURRENT_LIST_DIR}/ctr-compat/compat.c")
target_include_directories(redivivus_ctr_compat PRIVATE "${CMAKE_CURRENT_LIST_DIR}/ctr-compat/include")
# (red-build.h, the build's name and version: ctr-build.sh writes it there.)
target_include_directories(redivivus_ctr_compat PRIVATE "${CMAKE_CURRENT_LIST_DIR}/../../build/redivivus/ctr/gen")
# The port's own units in the red build (issue #206, docs/red-parity.md): its controls, bottom
# screen, auto-target, autoplay and game readers, compiled as they are for the AOT build, and
# src/red, which answers for the game compiled from source what they ask of the runtime
# (src/red/red_rt.cpp says which calls). The renderer adapter reads the game table beside red_input.cpp.
set(_port_root "${CMAKE_CURRENT_LIST_DIR}/../..")
set(_port_units)
foreach(_u bot_port controls osk menu_nav second_screen auto_target autoplay d2_state d2_units d2_menus d2_walk item_pick gold_pickup automap
           cinematics mpq depth_tags sound_defer storm_reads frame_reads tiles_ahead sprites_ahead sprite_headers draw_miss sprite_governor
           monster_pace player_modes)
    list(APPEND _port_units "${_port_root}/src/game/${_u}.cpp")
endforeach()
file(GLOB _bink_units CONFIGURE_DEPENDS "${_port_root}/src/game/bink/*.cpp")   # the port's Bink decoder
list(APPEND _port_units ${_bink_units})
list(APPEND _port_units "${_port_root}/src/app/ctr_present.cpp")   # the app's presentation: the frame to the two screens
list(APPEND _port_units "${_port_root}/src/app/ctr_input.cpp")     # the app's input: the pad to the port's controls
list(APPEND _port_units "${_port_root}/src/app/ctr_video_audio.cpp")   # a cinematic's sound
# The settings file, the bottom screen's view, the INFO tab's figures; the session (the log, the
# crash handler, HOME, screenshots) with the log's writer, the pictures and the problem reports;
# the network game's hello and rows (ctr_netplay.cpp, issue #178); the top screen's modes
# (ctr_top_screen.cpp); the local wireless carrier (ctr_uds.cpp, issue #178, issue #206 row I2).
foreach(_u ctr_settings ctr_bottom ctr_stats ctr_session ctr_writer ctr_screenshot ctr_report ctr_tls ctr_netplay ctr_top_screen ctr_uds ctr_sondiag)
    list(APPEND _port_units "${_port_root}/src/app/${_u}.cpp")
endforeach()
# The stash, panels, extras, World Event, Uber Quest and commands installers are called
# (red_app.cpp and red_panels.cpp); extras also supplies plugy_picture and its embedded DC6s.
foreach(_u stash stash_ui extras panel_ui points pages commands world_event uber_quest)
    list(APPEND _port_units "${_port_root}/src/plugy/${_u}.cpp")
endforeach()
set_source_files_properties("${_port_root}/src/plugy/extras.cpp" PROPERTIES COMPILE_OPTIONS "-Wa,-I${_port_root}")
file(GLOB _red_units CONFIGURE_DEPENDS "${_port_root}/src/red/*.cpp")
list(FILTER _red_units EXCLUDE REGEX "/red_(app|depth)\\.cpp$")   # (with the game itself, below: nothing else names it)
list(APPEND _port_units "${_port_root}/src/runtime/rt_read_core.cpp")
add_library(redivivus_ctr_port STATIC ${_port_units} ${_red_units})
set_target_properties(redivivus_ctr_port PROPERTIES CXX_STANDARD 17 CXX_STANDARD_REQUIRED ON CXX_EXTENSIONS ON)
# (src/red/include before src: a header there of a name src has too is the red build's own
# answer to it, as game/automap_mem.h is.)
target_include_directories(redivivus_ctr_port PRIVATE "${_port_root}/src/red/include" "${_port_root}/src" "${CMAKE_CURRENT_LIST_DIR}/ctr-compat/include")
# (red_globals_table.inc, made by ctr-build.sh around the link.)
target_include_directories(redivivus_ctr_port PRIVATE "${_port_root}/build/redivivus/ctr/gen")
target_compile_options(redivivus_ctr_port PRIVATE -w)
# (The report's unit is told the build's name, its version and where reports go by a header
# ctr-build.sh writes, as the AOT build's makefile tells it by -D; libjpeg and zlib are the
# toolchain's own.)
# The game's sockets: the port's own core and its streams over local wireless (src/red/red_net.cpp
# hands the layer's calls to them).
list(APPEND _port_units "${_port_root}/src/runtime/rt_net_core.cpp" "${_port_root}/src/runtime/rt_net_link.cpp")
target_sources(redivivus_ctr_port PRIVATE "${_port_root}/src/runtime/rt_net_core.cpp" "${_port_root}/src/runtime/rt_net_link.cpp")
list(APPEND _port_units "${_port_root}/src/game/report.cpp")
target_sources(redivivus_ctr_port PRIVATE "${_port_root}/src/game/report.cpp")
set_source_files_properties("${_port_root}/src/app/ctr_report.cpp" PROPERTIES COMPILE_OPTIONS "-include;${_port_root}/build/redivivus/ctr/gen/red-report.h")
target_include_directories(redivivus_ctr_port PRIVATE "$ENV{DEVKITPRO}/portlibs/3ds/include")
function(_redivivus_ctr_link)
    if(TARGET d2_modern)
        target_link_libraries(d2_modern PRIVATE redivivus_ctr_port redivivus_ctr_compat)
        target_link_libraries(d2_modern PRIVATE "$ENV{DEVKITPRO}/portlibs/3ds/lib/libjpeg.a" "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../../build/redivivus/ctr/gen/libz-port.a")
        # The port's session around the game's main (src/red/red_main.cpp).
        target_link_options(d2_modern PRIVATE "LINKER:--wrap=main")
        # The port's input into the game: it reads the layer's own header, so it is compiled
        # with the game.
        set(_depth "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../../src/red/red_depth.cpp")
        target_sources(d2_modern PRIVATE "${_depth}")
        set_source_files_properties("${_depth}" TARGET_DIRECTORY d2_modern PROPERTIES
            INCLUDE_DIRECTORIES "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../../src;${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ctr-compat/include;${CMAKE_SOURCE_DIR}"
            COMPILE_DEFINITIONS "D2_TARGET_CLIENT=1")
        target_sources(d2_modern PRIVATE "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ctr-compat/red_input.cpp")
        target_sources(d2_modern PRIVATE "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../../src/red/red_app.cpp")
        set_source_files_properties("${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../../src/red/red_app.cpp" TARGET_DIRECTORY d2_modern
            PROPERTIES INCLUDE_DIRECTORIES "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../../src;${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../../src/red/include;${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ctr-compat/include")
        set_source_files_properties("${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ctr-compat/red_input.cpp" TARGET_DIRECTORY d2_modern
            PROPERTIES INCLUDE_DIRECTORIES "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/ctr-compat/include;${CMAKE_SOURCE_DIR}"
                       # (as the layer's own sources are compiled: cmake/linux-modern.cmake)
                       COMPILE_OPTIONS "-include;${CMAKE_SOURCE_DIR}/Source/D2Headers/d2_platform.h;-fwrapv"
                       COMPILE_DEFINITIONS "D2_TARGET_CLIENT=1")
        # The calls ctr-compat stands in front of (compat.c says why for each): wrapped at the
        # game's own link, not in the flags every link has (CMake's test programs have no compat).
        foreach(_w mkdir getcwd read write lseek __syscall_cond_signal __syscall_cond_broadcast __syscall_cond_wait __syscall_cond_wait_recursive __syscall_thread_create CondVar_Wait sched_yield)
            target_link_options(d2_modern PRIVATE "LINKER:--wrap=${_w}")
        endforeach()
    endif()
endfunction()
cmake_language(DEFER DIRECTORY "${CMAKE_SOURCE_DIR}" CALL _redivivus_ctr_link)

# (A 3DS program opens no library at run time: there is no libdl to link. dlopen and the rest
# are ctr-compat's, which answer that nothing was found.)
set(CMAKE_DL_LIBS "")
