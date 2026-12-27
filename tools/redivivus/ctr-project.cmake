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
