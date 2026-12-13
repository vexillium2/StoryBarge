#!/usr/bin/env bash
# End-to-end StoryBarge dataset reproduction pipeline (0 LLM API calls).
#
# Usage:
#   bash scripts/prepare_data.sh
#   # or: npm run data:prepare
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "=== [1/5] Fetching pinned FairytaleQA & StorySparkQA repositories ==="
bash scripts/fetch_datasets.sh

echo ""
echo "=== [2/5] Selecting non-contaminated complete stories ==="
python3 experiments/tools/select_stories.py

echo ""
echo "=== [3/5] Building Dev split (5 cases) ==="
python3 experiments/tools/build_dev_cases.py

echo ""
echo "=== [4/5] Building Frozen Held-Out Test split (12 cases) ==="
python3 experiments/tools/build_test_cases.py

echo ""
echo "=== [5/5] Cross-validating schemas, zero Dev/Test overlap, and anti-leakage ==="
python3 experiments/tools/validate_cases.py experiments/data/dev_cases.json experiments/data/test_cases.json

echo ""
echo "=== SHA-256 Checksums (compare against experiments/DATA_PROVENANCE.md) ==="
if command -v shasum >/dev/null 2>&1; then
  shasum -a 256 experiments/data/dev_cases.json experiments/data/test_cases.json
elif command -v sha256sum >/dev/null 2>&1; then
  sha256sum experiments/data/dev_cases.json experiments/data/test_cases.json
fi
echo "Done."
