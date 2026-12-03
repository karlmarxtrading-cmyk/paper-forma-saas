#!/bin/sh
set -eu
for lock in composer.lock package-lock.json; do
    if [ ! -s "$lock" ]; then
        echo "Missing or empty release lock: $lock" >&2
        exit 1
    fi
done
