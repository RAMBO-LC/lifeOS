#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(cat VERSION)
root=$PWD
mkdir -p build dist
work=$(mktemp -d "$root/build/release.XXXXXX")
app="$work/Life OS.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
arch=$(uname -m)
python_bin=${PYTHON:-python3}
export MACOSX_DEPLOYMENT_TARGET=13.0
"$python_bin" -m PyInstaller --noconfirm --clean --onedir --name life-os-cli \
  --workpath "$work/py-build" --specpath "$work" --distpath "$work/engine-dist" \
  --add-data "$root/dashboard:dashboard" "$root/life.py"
mv "$work/engine-dist/life-os-cli" "$app/Contents/Resources/engine"
licenses="$app/Contents/Resources/licenses"
mkdir -p "$licenses"
stdlib=$("$python_bin" -c 'import sysconfig; print(sysconfig.get_path("stdlib"))')
cp "$stdlib/LICENSE.txt" "$licenses/Python.txt"
pyinstaller_license=$("$python_bin" -c 'from importlib.metadata import distribution; d=distribution("pyinstaller"); print(next(d.locate_file(p) for p in d.files if str(p).endswith("/COPYING.txt")))')
cp "$pyinstaller_license" "$licenses/PyInstaller.txt"
cp macos/Info.plist "$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" "$app/Contents/Info.plist"
xcrun swiftc -O -target "$arch-apple-macos13.0" macos/main.swift -o "$app/Contents/MacOS/LifeOS"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
asset="Life-OS-$version-macos-$arch.zip"
ditto --norsrc --noextattr -c -k --keepParent "$app" "$work/$asset"
mv "$work/$asset" "dist/$asset"
(cd dist && shasum -a 256 "$asset" > "$asset.sha256")
echo "$root/dist/$asset"
