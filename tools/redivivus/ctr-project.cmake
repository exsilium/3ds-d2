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
function(_redivivus_ctr_link)
    if(TARGET d2_modern)
        target_link_libraries(d2_modern PRIVATE redivivus_ctr_compat)
    endif()
endfunction()
cmake_language(DEFER DIRECTORY "${CMAKE_SOURCE_DIR}" CALL _redivivus_ctr_link)

# (A 3DS program opens no library at run time: there is no libdl to link. dlopen and the rest
# are ctr-compat's, which answer that nothing was found.)
set(CMAKE_DL_LIBS "")
