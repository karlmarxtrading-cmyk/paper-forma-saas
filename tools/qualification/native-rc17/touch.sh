#!/usr/bin/env bash
set -euo pipefail
out="$PWD/observed/ios-touch"
mkdir -p "$out"
cp tools/qualification/native-rc17/native-touch.yaml "$out/touch.yaml"
cp tools/qualification/native-rc17/native-touch-storage.yaml "$out/restore.yaml"
cp native-input/dist.build-manifest.json "$out/"
simulator="$(xcrun simctl list devices available --json | python3 -c 'import json,sys; a=json.load(sys.stdin)["devices"]; print(next(d["udid"] for v in sorted(a,reverse=True) if ".iOS-" in v for d in a[v] if d["name"]=="iPhone 17 Pro"))')"
if ! xcrun simctl list devices booted | grep -Fq "$simulator"; then xcrun simctl boot "$simulator"; fi
xcrun simctl bootstatus "$simulator" -b
link="$(gh api repos/mobile-dev-inc/maestro/releases/tags/cli-2.13.0 --jq '.assets[] | select(.name == "maestro.zip") | .browser_download_url')"
curl --fail --location --retry 2 "$link" -o "$RUNNER_TEMP/maestro.zip"
echo "ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff  $RUNNER_TEMP/maestro.zip" | shasum -a 256 -c
unzip -q "$RUNNER_TEMP/maestro.zip" -d "$RUNNER_TEMP/ios-driver"
driver="$(find "$RUNNER_TEMP/ios-driver" -type f -name maestro | head -1)"
chmod +x "$driver"
cd "$out"
export MAESTRO_CLI_NO_ANALYTICS=1
"$driver" --device "$simulator" test --test-output-dir . --format JUNIT --output native-touch.xml touch.yaml
"$driver" --device "$simulator" test --test-output-dir . --format JUNIT --output native-storage.xml restore.yaml
