# Link lane: src/runtime/rt_net_link.cpp (streams over datagrams for local
# wireless play, issue #178) over a carrier that loses, doubles and reorders,
# under qemu's ARM11 MPCore model. Run through `scripts/docker.sh test link`.
CXX     := arm-linux-gnueabi-g++
QEMU    := qemu-arm -cpu arm11mpcore
ROOT    := ../..
OUT     := $(ROOT)/build/link
CXXFLAGS := -std=gnu++17 -O1 -g -Wall -Wextra -Werror -Wno-unused-parameter -Wno-psabi -march=armv6k -marm -I$(ROOT)/src

.PHONY: run clean
run: $(OUT)/link-tests
	$(QEMU) $(OUT)/link-tests

$(OUT)/link-tests: link_test.cpp $(ROOT)/src/runtime/rt_net_link.h $(ROOT)/src/runtime/rt_net_link.cpp
	@mkdir -p $(OUT)
	$(CXX) $(CXXFLAGS) -o $@ link_test.cpp $(ROOT)/src/runtime/rt_net_link.cpp -static

clean:
	rm -rf $(OUT)
