# Controls lane: the pad's options that turn buttons into other keys (skills on the buttons, run by
# the pad's tilt: issue #208), against the keys and buttons the game would be sent, under qemu's
# ARM11 MPCore model. Run through `scripts/docker.sh test controls`.
CXX     := arm-linux-gnueabi-g++
QEMU    := qemu-arm -cpu arm11mpcore
ROOT    := ../..
OUT     := $(ROOT)/build/controls
CXXFLAGS := -std=gnu++17 -O1 -g -Wall -Wextra -Werror -Wno-unused-parameter -Wno-psabi -march=armv6k -marm -I$(ROOT)/src

.PHONY: run clean
run: $(OUT)/controls-tests
	$(QEMU) $(OUT)/controls-tests

$(OUT)/controls-tests: controls_test.cpp $(wildcard $(ROOT)/src/game/controls.*) $(wildcard $(ROOT)/src/game/auto_target.*) \
                       $(wildcard $(ROOT)/src/game/menu_nav.*) $(wildcard $(ROOT)/src/game/*.h)
	@mkdir -p $(OUT)
	$(CXX) $(CXXFLAGS) -o $@ controls_test.cpp $(ROOT)/src/game/controls.cpp $(ROOT)/src/game/auto_target.cpp $(ROOT)/src/game/menu_nav.cpp -static

clean:
	rm -rf $(OUT)
