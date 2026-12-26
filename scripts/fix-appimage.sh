#!/usr/bin/env bash
# Take libwayland-client out of a built AppImage.
#
# The bundled copy is as old as the build system. The graphics driver always comes
# from the user's system, and a newer one does not work with the older library:
# the page process aborts with "Could not create default EGL display:
# EGL_BAD_PARAMETER" and the window stays empty. Every system with a graphics
# driver has its own copy.
#
# Usage: fix-appimage.sh <file.AppImage>   (replaces the file)
set -euo pipefail

[ $# -eq 1 ] || { echo "error: expected exactly one file, got $#" >&2; exit 1; }
image=$(readlink -f "$1")
# The packer Tauri downloaded to build this same file.
packer=${APPIMAGE_PACKER:-$HOME/.cache/tauri/linuxdeploy-plugin-appimage.AppImage}
[ -f "$packer" ] || { echo "error: no AppImage packer at $packer" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$packer" "$work/packer"
chmod +x "$work/packer" "$image"

cd "$work"
"$image" --appimage-extract > /dev/null
[ -n "$(find squashfs-root -name 'libwayland-client.so*')" ] || {
  echo "error: no libwayland-client in the AppImage; is this script still needed?" >&2; exit 1; }
find squashfs-root -name 'libwayland-client.so*' -print -delete

# Newer runtimes extract folders readable for the owner only; the packer refuses those.
chmod -R a+rX squashfs-root
ARCH=x86_64 LDAI_OUTPUT="$work/new.AppImage" OUTPUT="$work/new.AppImage" \
  ./packer --appimage-extract-and-run --appdir squashfs-root

# Check the new file itself before it replaces the old one.
mkdir check
(cd check && ../new.AppImage --appimage-extract > /dev/null)
[ -x check/squashfs-root/AppRun ] || { echo "error: the new AppImage has no AppRun" >&2; exit 1; }
[ -z "$(find check/squashfs-root -name 'libwayland-client.so*')" ] || {
  echo "error: libwayland-client is still in the AppImage" >&2; exit 1; }
diff -r --no-dereference squashfs-root check/squashfs-root
mv new.AppImage "$image"
chmod 755 "$image"
