#!/usr/bin/env bash
# Fetch upstream datasets for StoryBarge into experiments/raw/ (gitignored)
# pinned to exact commit SHAs for full reproducibility.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RAW_DIR="$ROOT_DIR/experiments/raw"
mkdir -p "$RAW_DIR"

FT_REPO="https://github.com/uci-soe/FairytaleQAData.git"
FT_SHA="a24ddc17364666b7c13a425b9970c87368b03417"

SS_REPO="https://github.com/neuhai/StorySparkQA.git"
SS_SHA="ad161e9cd2ecc1a926adc144ce39a5416996aea9"

fetch_pinned() {
  local name="$1"
  local url="$2"
  local sha="$3"
  local target="$RAW_DIR/$name"

  if [ -d "$target/.git" ]; then
    local current
    current="$(git -C "$target" rev-parse HEAD 2>/dev/null || true)"
    if [ "$current" = "$sha" ]; then
      echo "[OK] $name already present at pinned commit $sha"
      return 0
    fi
    echo "[UPDATE] $name exists at ${current:-unknown}; fetching pinned commit $sha"
    git -C "$target" fetch --depth 1 origin "$sha"
    git -C "$target" checkout --detach "$sha"
  else
    echo "[CLONE] $name -> $target (pinned to $sha)"
    mkdir -p "$target"
    git -C "$target" init -q
    git -C "$target" remote add origin "$url"
    git -C "$target" fetch --depth 1 origin "$sha"
    git -C "$target" checkout --detach "$sha"
  fi
}

fetch_pinned "FairytaleQAData" "$FT_REPO" "$FT_SHA"
fetch_pinned "StorySparkQA" "$SS_REPO" "$SS_SHA"

echo "Done. Both raw datasets are ready in $RAW_DIR"
