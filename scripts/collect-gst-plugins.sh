#!/usr/bin/env bash
# Collect the GStreamer plugins the AppImage needs to play videos.
#
# Without them the page process crashes as soon as a page contains a video. The
# bundler would take every plugin of the build system; most are never used and
# pull in many more libraries.
#
# Usage: collect-gst-plugins.sh <target dir>
# Then build with GSTREAMER_PLUGINS_DIR=<target dir>.
set -euo pipefail

[ $# -eq 1 ] || { echo "error: expected exactly one folder, got $#" >&2; exit 1; }
source_dir=/usr/lib/$(uname -m)-linux-gnu/gstreamer-1.0
plugins=(
  # base parts WebKit builds its player from
  coreelements typefindfunctions playback app gio pbtypes autodetect debugutilsbad
  # sound
  audioconvert audioresample audiorate audiomixer audiofx audioparsers volume level
  interleave pulseaudio alsa
  # picture
  videoconvert videoscale videorate videofilter videoparsersbad deinterlace opengl
  # files and codecs; libav has H.264, H.265 and AAC, its AV1 needs special hardware, so aom
  isomp4 matroska ogg wavparse id3demux icydemux apetag libav aom vpx opus opusparse vorbis
  mpg123 flac
  # subtitles
  subparse subenc
)

mkdir -p "$1"
for name in "${plugins[@]}"; do
  cp "$source_dir/libgst$name.so" "$1/"
done
echo "collected ${#plugins[@]} plugins"
