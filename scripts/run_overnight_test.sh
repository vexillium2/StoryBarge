#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export PORT="${PORT:-8877}"
FIXTURE_DIR="${FIXTURE_DIR:-experiments/fixtures/test-en}"
RETRIES="${RETRIES:-2}"
RUN_DIR="experiments/runs"
SERVER_LOG="${RUN_DIR}/server-overnight.log"

mkdir -p "$RUN_DIR"

echo "[$(date '+%F %T')] Starting StoryBarge server on port ${PORT}..."
node --env-file=.env src/server.mjs > "$SERVER_LOG" 2>&1 &
SERVER_PID=$!

cleanup() {
  if kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "[$(date '+%F %T')] Stopping StoryBarge server (PID ${SERVER_PID})..."
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

for _ in $(seq 1 15); do
  if curl -sf "http://127.0.0.1:${PORT}/api/status" >/dev/null; then
    echo "[$(date '+%F %T')] Local server ready."
    break
  fi
  sleep 1
done

curl -sf "http://127.0.0.1:${PORT}/api/status" >/dev/null

echo "=== [1/4] P0 Main: barge_strong_prompt & c_full (24 episodes) ==="
node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --cases experiments/data/test_cases.json \
  --fixture-dir "$FIXTURE_DIR" \
  --arms barge_strong_prompt,c_full \
  --retries "$RETRIES" --resume \
  --run-id test-p0-main || true

echo "=== [2/4] P0 Baselines: barge_naive & omni_realtime (24 episodes) ==="
node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --cases experiments/data/test_cases.json \
  --fixture-dir "$FIXTURE_DIR" \
  --arms barge_naive,omni_realtime \
  --retries "$RETRIES" --resume \
  --run-id test-p0-baselines || true

echo "=== [3/4] P0 Anchor: turn_taking x 4 orthogonal cases ==="
node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --cases experiments/data/test_cases.json \
  --cases-filter test_01_miserly_farmer,test_04_neighbor_underground,test_05_golden_queen_mount,test_08_french_puck \
  --fixture-dir "$FIXTURE_DIR" \
  --arms turn_taking \
  --retries "$RETRIES" --resume \
  --run-id test-p0-anchor || true

echo "=== [4/4] P1 Ablations: c_no_gating & c_no_pacing (24 episodes) ==="
node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --cases experiments/data/test_cases.json \
  --fixture-dir "$FIXTURE_DIR" \
  --arms c_no_gating,c_no_pacing \
  --retries "$RETRIES" --resume \
  --run-id test-p1-ablation || true

for rid in test-p0-main test-p0-baselines test-p0-anchor test-p1-ablation; do
  if [ -f "${RUN_DIR}/${rid}/pilot_result.json" ]; then
    echo "=== Inspecting ${rid} ==="
    python3 experiments/tools/inspect_pilot.py "${RUN_DIR}/${rid}/pilot_result.json" experiments/data/test_cases.json || true
  fi
done

echo "[$(date '+%F %T')] Overnight Held-Out Test suite finished."
