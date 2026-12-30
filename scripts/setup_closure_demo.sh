#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

EN_REF="/Users/jacobdu/Downloads/晋升后交谈2-en.wav"
CN_REF="/Users/jacobdu/Downloads/交谈1-cn.wav"

LANG_MODE="zh"
AUDITION_ONLY=0
FORCE_ENROLL=0
NO_PROXY=0
REFRESH_FIXTURES=0
SKIP_AUDITION=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --lang)
      LANG_MODE="${2:-zh}"
      shift 2
      ;;
    --audition-only)
      AUDITION_ONLY=1
      shift
      ;;
    --skip-audition)
      SKIP_AUDITION=1
      shift
      ;;
    --force-enroll)
      FORCE_ENROLL=1
      shift
      ;;
    --no-proxy)
      NO_PROXY=1
      shift
      ;;
    --refresh-fixtures)
      REFRESH_FIXTURES=1
      shift
      ;;
    -h|--help)
      echo "Usage: bash scripts/setup_closure_demo.sh [--lang zh|en] [--audition-only] [--skip-audition] [--force-enroll] [--no-proxy] [--refresh-fixtures]"
      exit 0
      ;;
    *)
      echo "Unknown flag: $1"
      exit 1
      ;;
  esac
done

if [[ "$LANG_MODE" != "zh" && "$LANG_MODE" != "en" ]]; then
  echo "Invalid --lang '$LANG_MODE' (expected zh or en)"
  exit 1
fi

if [[ "$NO_PROXY" -eq 1 ]]; then
  unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy || true
  echo "==> Proxy env vars cleared (--no-proxy)"
fi

echo "==> Checking prerequisites (lang=$LANG_MODE)"
[[ -f ".env" ]] || { echo "Missing .env file. Copy .env.bailian.example to .env first."; exit 1; }

read_env_val() {
  python3 - "$1" <<'PY'
import sys
key = sys.argv[1]
val = ""
for line in open(".env", "r", encoding="utf-8"):
    s = line.strip()
    if not s or s.startswith("#") or "=" not in s:
        continue
    k, v = s.split("=", 1)
    if k.strip() == key:
        val = v.strip()
print(val)
PY
}

CLOSURE_EN_ID="$(read_env_val TTS_VOICE_CLOSURE_EN)"
CLOSURE_CN_ID="$(read_env_val TTS_VOICE_CLOSURE_CN)"

if [[ "$FORCE_ENROLL" -eq 0 && -n "$CLOSURE_EN_ID" && -n "$CLOSURE_CN_ID" ]]; then
  echo "==> Step 1: Reusing already enrolled voices from .env (pass --force-enroll to re-create)"
  echo "    EN=$CLOSURE_EN_ID | CN=$CLOSURE_CN_ID"
else
  [[ -f "$EN_REF" ]] || { echo "Missing English reference WAV: $EN_REF"; exit 1; }
  [[ -f "$CN_REF" ]] || { echo "Missing Chinese reference WAV: $CN_REF"; exit 1; }
  echo "==> Step 1: Enroll Closure EN & CN reference voices on cosyvoice-v3-flash"
  EN_JSON=$(node --env-file=.env scripts/enroll-voice.mjs "$EN_REF" --prefix closureen --lang en | tee /dev/stderr | tail -n 1)
  CN_JSON=$(node --env-file=.env scripts/enroll-voice.mjs "$CN_REF" --prefix closurecn --lang zh | tee /dev/stderr | tail -n 1)

  CLOSURE_EN_ID=$(node -e "console.log(JSON.parse(process.argv[1]).voice_id)" "$EN_JSON")
  CLOSURE_CN_ID=$(node -e "console.log(JSON.parse(process.argv[1]).voice_id)" "$CN_JSON")
  echo "==> Enrolled IDs: EN=$CLOSURE_EN_ID | CN=$CLOSURE_CN_ID"

  python3 - "$CLOSURE_EN_ID" "$CLOSURE_CN_ID" <<'PY'
import sys
en_id, cn_id = sys.argv[1], sys.argv[2]
updates = {
    "TTS_VOICE_EN": en_id,
    "TTS_VOICE_CLOSURE_EN": en_id,
    "TTS_VOICE_CLOSURE_CN": cn_id,
    "TTS_VOICE_USER_MALE": "longanyang",
}
lines = open(".env", "r", encoding="utf-8").read().splitlines()
seen = set()
out = []
for line in lines:
    k = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else None
    if k in updates:
        out.append(f"{k}={updates[k]}")
        seen.add(k)
    else:
        out.append(line)
for k, v in updates.items():
    if k not in seen:
        out.append(f"{k}={v}")
open(".env", "w", encoding="utf-8").write("\n".join(out) + "\n")
print("Updated .env non-secret TTS_VOICE_* fields cleanly.")
PY
fi

if [[ "$SKIP_AUDITION" -eq 1 ]]; then
  echo "==> Step 2: Skipping audition synthesis (--skip-audition)"
else
  echo "==> Step 2: Synthesize audition clips (lang=$LANG_MODE)"
  node --env-file=.env scripts/build_demo_audition.mjs --lang "$LANG_MODE"
fi

if [[ "$AUDITION_ONLY" -eq 1 ]]; then
  echo "==> Audition-only complete! Refresh http://127.0.0.1:8876/demo.html"
  exit 0
fi

if [[ "$LANG_MODE" == "zh" ]]; then
  CASES_PATH="experiments/data/demo_cases_cn.json"
  FIXTURE_DIR="experiments/fixtures/demo-investor-cn-male"
  ASSISTANT_VOICE="$CLOSURE_CN_ID"
  ASSISTANT_INSTRUCTION=""
  SHOWCASE_LABEL="《投资人》· 实机中文双声道对照 (CN克隆可露希尔 · 无指令原声 × 青年男声)"
else
  CASES_PATH="experiments/data/demo_cases.json"
  FIXTURE_DIR="experiments/fixtures/demo-investor-male"
  ASSISTANT_VOICE="$CLOSURE_EN_ID"
  ASSISTANT_INSTRUCTION=""
  SHOWCASE_LABEL="The Investor · 实机英文双声道对照 (EN克隆可露希尔 × 青年男声)"
fi

echo "==> Step 3: Ensure local server is up and record real live-API demo ($CASES_PATH)"
if [[ "$REFRESH_FIXTURES" -eq 1 && -d "$FIXTURE_DIR" ]]; then
  echo "    Clearing cached user WAV fixtures in $FIXTURE_DIR (--refresh-fixtures)"
  rm -rf "$FIXTURE_DIR"
fi
STARTED_SERVER=0
SERVER_PID=""
if ! curl -sf http://127.0.0.1:8876/api/status >/dev/null 2>&1; then
  node --env-file=.env src/server.mjs > experiments/runs/demo-showcase-server.log 2>&1 &
  SERVER_PID=$!
  STARTED_SERVER=1
  trap '[[ "$STARTED_SERVER" -eq 1 && -n "$SERVER_PID" ]] && kill "$SERVER_PID" 2>/dev/null || true' EXIT
  for _ in $(seq 1 25); do
    if curl -sf http://127.0.0.1:8876/api/status >/dev/null 2>&1; then break; fi
    sleep 0.4
  done
fi

EXTRA_PILOT_ARGS=()
if [[ -n "$ASSISTANT_INSTRUCTION" ]]; then
  EXTRA_PILOT_ARGS+=(--assistant-instruction "$ASSISTANT_INSTRUCTION")
fi

node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --cases "$CASES_PATH" \
  --lang "$LANG_MODE" \
  --arms barge_naive,c_full \
  --fixture-dir "$FIXTURE_DIR" \
  --run-id demo-showcase \
  --user-voice longanyang \
  --assistant-voice "$ASSISTANT_VOICE" \
  ${EXTRA_PILOT_ARGS[@]+"${EXTRA_PILOT_ARGS[@]}"}

echo "==> Step 4: Build synchronized Timeline Manifest for Demo Studio"
node scripts/build_demo_timeline.mjs \
  --run-dir experiments/runs/demo-showcase \
  --cases "$CASES_PATH" \
  --out experiments/runs/demo-showcase/demo_manifest.json \
  --url-prefix /api/demo/showcase \
  --label "$SHOWCASE_LABEL"

echo ""
echo "================================================================="
echo "DONE! Closure ($LANG_MODE) + Showcase are ready."
echo "Open or refresh: http://127.0.0.1:8876/demo.html"
echo "If the server was not already running, start it with: npm start"
echo "================================================================="
