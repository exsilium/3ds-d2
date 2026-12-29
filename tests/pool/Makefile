# Pool lane: src/runtime/pool_fit.h (where a shared pool's VirtualAlloc face
# can place a block without its spare, issue #70) against the backend's
# GuestRegion, under qemu's ARM11 MPCore model. The patched backend tree
# (build/cpu/armv6/winx86) is prepared and built below, delegated to tests/cpu
# as tests/m3 and tests/m4 do, so the lane also runs where nothing is built
# yet (a fresh CI runner: issue #206 took the cpu and m3 steps out of the
# every-push job, which used to prepare the tree first). Run through
# `scripts/docker.sh test pool`.
CXX     := arm-linux-gnueabi-g++
QEMU    := qemu-arm -cpu arm11mpcore
ROOT    := ../..
OUT     := $(ROOT)/build/pool
BACKEND := $(ROOT)/build/cpu/armv6/winx86/src
CXXFLAGS := -std=gnu++17 -O1 -g -Wall -Wextra -Werror -Wno-unused-parameter -march=armv6k -marm -I$(ROOT)/src -I$(BACKEND)

.PHONY: FORCE run clean
run: $(OUT)/pool-tests
	$(QEMU) $(OUT)/pool-tests

# Always delegated: the library build is incremental and knows its own inputs.
$(BACKEND)/runtime/guest_region.h: FORCE
	$(MAKE) -C $(ROOT)/tests/cpu VARIANT=armv6 lib

$(OUT)/pool-tests: pool_test.cpp $(ROOT)/src/runtime/pool_fit.h $(BACKEND)/runtime/guest_region.h $(BACKEND)/runtime/guest_region.cpp
	@mkdir -p $(OUT)
	$(CXX) $(CXXFLAGS) -o $@ pool_test.cpp $(BACKEND)/runtime/guest_region.cpp -static

clean:
	rm -rf $(OUT)
