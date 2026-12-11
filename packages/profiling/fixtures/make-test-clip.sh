#!/usr/bin/env bash
# Generates a synthetic H.264/AAC test clip for the profiling harness so it doesn't depend
# on user-supplied media. Moving test pattern + audible tone, representative of typical footage.
set -euo pipefail
cd "$(dirname "$0")/.."

DURATION="${1:-30}"
OUT="public/${2:-sample.mp4}"
FREQ="${3:-440}"

ffmpeg -y \
  -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=${DURATION}" \
  -f lavfi -i "sine=frequency=${FREQ}:duration=${DURATION}" \
  -c:v libx264 -preset veryfast -pix_fmt yuv420p \
  -c:a aac \
  -shortest \
  "${OUT}"

echo "wrote ${OUT}"
