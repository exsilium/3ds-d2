#!/bin/sh
# The red build as a CIA (issue #206): build/redivivus/ctr/b/diablo2.elf packed for a New 3DS,
# to dist/cia/3ds-d2-red-<version>-<id>.cia. Run in the ctrtools image by
# `scripts/docker.sh redivivus-ctr-cia`, after `scripts/docker.sh redivivus-ctr`.
#
# A title of its own beside the AOT build's (0xD2D3D): the one the Box86 build had until
# v0.6.0 (unique id 0xD2D3E, issue #116), named as the AOT build's with "(RED)" after it. An
# install of that old build is replaced by this one. Both builds read the game's files from
# sdmc:/3ds/3ds-d2/game and keep their characters in sdmc:/3ds/3ds-d2/save/Diablo II/Save;
# the red build's other files are its own (sdmc:/3ds/3ds-d2/red). Nothing of the game is in the CIA: the icon and banner are the drawn
# ones (packaging/cia/make_art.py).
#
# Memory: the New 3DS's 124 MB mode, which a title starts in with no restart of the console
# (the AOT build's 178 MB needs one). It is what an ELF is given in Azahar, where the game
# was measured to its first steps in the world with room to spare (docs/redivivus.md).
set -eu
cd /work
elf="${RED_ELF:-build/redivivus/ctr/b/diablo2.elf}"
[ -f "$elf" ] || { echo "ctr-cia.sh: no $elf (scripts/docker.sh redivivus-ctr)" >&2; exit 1; }
work=build/redivivus/ctr/cia out=dist/cia
rm -rf "$work"; mkdir -p "$work/romfs" "$out"
echo "3ds-d2 (RED): the game files are read from sdmc:/3ds/3ds-d2/game/" > "$work/romfs/README.txt"
# The TLS module for problem reports (src/tls/tls_module.h), as scripts/package-cia.sh packs it:
# loaded from the RomFS only to send one.
tls=build/cpu/ctr-aot/tls.bin
[ -f "$tls" ] || { echo "ctr-cia.sh: $tls missing (scripts/docker.sh redivivus-ctr-cia makes it)" >&2; exit 1; }
cp "$tls" "$work/romfs/tls.bin"
version=0.7.0   # (as scripts/package-cia.sh's: the title version FBI and the HOME menu show)
python3 -I packaging/cia/make_art.py "$work"
bannertool makebanner -i "$work/banner.png" -a "$work/banner.wav" -o "$work/banner.bnr" >/dev/null
bannertool makesmdh -s "3ds-d2 (RED)" -l "Diablo II LoD 1.14d on the n3DS (RED)" -p "https://github.com/exsilium/3ds-d2" \
    -f visible,allow3d,recordusage -i "$work/icon.png" -o "$work/icon.icn" >/dev/null
id="${D2_BUILD_ID:-$(sh scripts/build-id.sh 2>/dev/null || echo unversioned)}"
cia="$out/3ds-d2-red-${D2_VERSION:-$version-dev}-$id.cia"
IFS=. read -r v_major v_minor v_micro <<EOF_VERSION
$version
EOF_VERSION
makerom -f cia -o "$cia" -target t -elf "$elf" -rsf packaging/cia/3ds-d2.rsf \
    -ver $(( (v_major << 10) | (v_minor << 4) | v_micro )) \
    -icon "$work/icon.icn" -banner "$work/banner.bnr" \
    -DAPP_TITLE=3ds-d2 -DAPP_PRODUCT_CODE=CTR-H-D2DX -DAPP_UNIQUE_ID=0xD2D3E -DAPP_ROMFS="$work/romfs" \
    -DAPP_MEMORY_EXT=124MB
verify="$(ctrtool -p --verify "$cia" 2>&1)"
echo "$verify" | grep -q "Hash: (GOOD)" && echo "$verify" | grep -q "Exheader hash: (GOOD)" &&
    ! echo "$verify" | grep -q "Hash: (FAIL)\|hash: (FAIL)" ||
    { echo "ctr-cia.sh: hash verification FAILED for $cia" >&2; echo "$verify" | grep -i hash >&2; exit 1; }
cp "$elf" "${cia%.cia}.elf"   # the exact code of this CIA
echo "$cia: hashes verified"
# The size in bytes and the sums, not du's allocated blocks (which vary between runs of the same
# file on APFS): two runs of one commit compare byte-for-byte, and the packing's determinism is settled.
echo "size: $(stat -c %s "$cia")"
echo "sha256: $(sha256sum "$cia" | cut -d' ' -f1)"
echo "elf_sha256: $(sha256sum "$elf" | cut -d' ' -f1)"
