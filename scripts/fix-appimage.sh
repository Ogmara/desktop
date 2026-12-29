#!/usr/bin/env bash
# Take libwayland-client out of a built AppImage and check that it can play videos.
#
# The bundled copy is as old as the build system. The graphics driver always comes
# from the user's system, and a newer one does not work with the older library:
# the page process aborts with "Could not create default EGL display:
# EGL_BAD_PARAMETER" and the window stays empty. Every system with a graphics
# driver has its own copy.
#
# Without the media plugins the page process crashes as soon as a page contains a video.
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

# The plugin paths are set before the script that finds APPDIR when the AppImage was extracted.
hook=squashfs-root/apprun-hooks/linuxdeploy-plugin-gstreamer.sh
[ -f "$hook" ] || { echo "error: the AppImage has no media plugins" >&2; exit 1; }
sed -i '1a export APPDIR="${APPDIR:-"$(dirname "$(realpath "$0")")"}"' "$hook"

# The licences of the bundled libraries, some of them GPL (FFmpeg), and where their source is.
# All of them are packages of the build system.
docs=squashfs-root/usr/share/doc
mkdir -p "$docs/ogmara/licenses"
{
  echo "This AppImage contains files of these Ubuntu packages. The licence of each is in"
  echo "usr/share/doc/<package>/copyright, the full licence texts are in usr/share/doc/ogmara/licenses."
  echo
  # dpkg fails for the few files that are in no package.
  find squashfs-root/usr/lib -name '*.so*' -printf '*/%f\n' | sort -u | { xargs dpkg -S 2>/dev/null || true; } \
    | sed 's/: .*//' | tr ',' '\n' | tr -d ' ' | grep -v -- '-dev\(:\|$\)' | sort -u \
    | while read -r package; do
        name=${package%%:*}
        [ -e "/usr/share/doc/$name/copyright" ] || continue
        mkdir -p "$docs/$name"
        cp -L "/usr/share/doc/$name/copyright" "$docs/$name/copyright"
        dpkg-query -W -f '${Package} ${Version}  https://launchpad.net/ubuntu/+source/${source:Package}/${source:Version}\n' "$package"
      done
} > "$docs/ogmara/THIRD-PARTY.txt"
cp -L /usr/share/common-licenses/* "$docs/ogmara/licenses/"
grep -q '^libavcodec' "$docs/ogmara/THIRD-PARTY.txt" || { echo "error: the licence list is incomplete" >&2; exit 1; }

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
plugins=check/squashfs-root/usr/lib/gstreamer-1.0
for name in autodetect playback app isomp4 libav aom vpx pulseaudio; do
  [ -f "$plugins/libgst$name.so" ] || { echo "error: video plugin $name is missing" >&2; exit 1; }
done
diff -r --no-dereference squashfs-root check/squashfs-root
mv new.AppImage "$image"
chmod 755 "$image"
