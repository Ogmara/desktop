#!/usr/bin/env bash
# Sign the release files for the app's own update and write latest.json.
#
# Runs in the release job after the release was approved. Needs minisign 2 and the secret
# key in UPDATE_SIGNING_KEY. The signature names the version, so an old file can't be
# offered as a new one.
#
# Usage: sign-update.sh <folder with the release files> <version> <suffix> <tag>
set -euo pipefail

[ $# -eq 4 ] || { echo "usage: $0 <folder> <version> <suffix> <tag>" >&2; exit 1; }
dir=$1 version=$2 suffix=$3 tag=$4
keys=$(cd "$(dirname "$0")/../src-tauri/update-keys" && pwd)
[ -n "${UPDATE_SIGNING_KEY:-}" ] || { echo "error: no UPDATE_SIGNING_KEY" >&2; exit 1; }
for name in active standby; do
  [ -s "$keys/$name.pub" ] || { echo "error: $keys/$name.pub is empty" >&2; exit 1; }
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
(umask 077; printf '%s\n' "$UPDATE_SIGNING_KEY" > "$work/key")

# The names used in src-tauri/src/updates.rs (Package::target, Package::file_end).
targets="linux-x86_64-appimage linux-x86_64.AppImage
linux-x86_64-deb linux-amd64.deb
windows-x86_64-nsis windows-setup.exe
windows-x86_64-msi windows.msi
darwin-aarch64-dmg macos-arm64.dmg"

platforms=
while read -r target end; do
  file="ogmara-$version$suffix-$end"
  [ -f "$dir/$file" ] || { echo "error: $file is missing" >&2; exit 1; }
  comment=$(printf 'timestamp:%s\tfile:%s\tversion:%s' "$(date +%s)" "$file" "$version")
  minisign -S -s "$work/key" -m "$dir/$file" -x "$work/sig" -t "$comment" < /dev/null > /dev/null
  # What the app will do; fails when the key is not one of the two built-in ones.
  signed=
  for name in active standby; do
    signed=$(minisign -V -Q -p "$keys/$name.pub" -m "$dir/$file" -x "$work/sig" 2>/dev/null) && break || signed=
  done
  [ "$signed" = "$comment" ] || { echo "error: the signature of $file is not valid in the app" >&2; exit 1; }
  platforms+="${platforms:+,}
    \"$target\": {
      \"signature\": \"$(base64 -w0 "$work/sig")\",
      \"url\": \"https://github.com/Ogmara/desktop/releases/download/$tag/$file\"
    }"
done <<< "$targets"

cat > "$dir/latest.json" <<JSON
{
  "version": "$version",
  "pub_date": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "platforms": {$platforms
  }
}
JSON
echo "wrote latest.json for $version$suffix, signed with the $name key"
