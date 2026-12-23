# Stereo lane: the 3D experiment's scaler and depth tags (src/game/stereo.h,
# stereo_draw.h, depth_tags.h) under qemu's ARM11 MPCore model. Run through
# `scripts/docker.sh test stereo`. Its pictures go to build/stereo.
CXX     := arm-linux-gnueabi-g++
QEMU    := qemu-arm -cpu arm11mpcore
ROOT    := ../..
OUT     := $(ROOT)/build/stereo
CXXFLAGS := -std=gnu++17 -O1 -g -Wall -Wextra -Werror -Wno-unused-parameter -Wno-psabi -march=armv6k -marm -I$(ROOT)/src -I$(ROOT)/tests/m4

.PHONY: run clean
run: $(OUT)/stereo-tests
	cd $(OUT) && $(QEMU) ./stereo-tests

$(OUT)/stereo-tests: stereo_test.cpp $(ROOT)/src/game/stereo.h $(ROOT)/src/game/stereo_draw.h $(ROOT)/src/game/depth_tags.h $(ROOT)/src/game/depth_tags.cpp
	@mkdir -p $(OUT)
	$(CXX) $(CXXFLAGS) -o $@ stereo_test.cpp $(ROOT)/src/game/depth_tags.cpp -static

clean:
	rm -rf $(OUT)
