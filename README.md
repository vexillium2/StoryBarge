# StoryBarge

**Real-Time Spoken Storytelling Digital Human with Barge-In and Spoken-State Memory**  
*(CUHK-Shenzhen CSC5051 Final Project — Track C8)*

StoryBarge is a full-duplex streaming voice digital human (Live2D + streaming ASR + LLM + streaming TTS) and controlled benchmark suite built to study what happens *after* a user interrupts a voice storyteller mid-sentence:
1. **Generated-vs-Heard Desync (Phantom Context)** when streaming LLM/TTS outpaces playback;
2. **Narrative Boundary & Mid-Section Resumption** across multi-turn real-world digressions (combining [FairytaleQA](https://github.com/uci-soe/FairytaleQAData) and [StorySparkQA](https://github.com/neuhai/StorySparkQA));
3. **Latency vs. Cancellation Waste Trade-Offs**, measured with strictly additive `T0–T4` client-clock latency breakdowns and unplayed TTS audio waste (`canceled_tts_audio_ms`), plus **24 kHz stereo audible replays** (`L = User`, `R = AI`).

---

## Quick Start

### 1. Setup Environment
```bash
npm install
cp .env.bailian.example .env
# Fill in your DashScope / Bailian API key and model IDs inside .env (never committed)
```

### 2. Run Offline Checks (Zero API Calls)
```bash
npm run check
```
Runs all 43 Node unit tests (`npm test`), case schema & anti-leakage validation (`bench:validate`), pilot dry-run & stereo WAV mixer self-test (`bench:dry`), and offline inspector self-test (`bench:selftest`).

### 3. Start Local Digital Human Server
```bash
npm start
# Open http://127.0.0.1:8876
```

### 4. Fetch Raw Datasets & Re-Run Curation (Optional)
```bash
bash scripts/fetch_datasets.sh
python3 experiments/tools/select_stories.py
python3 experiments/tools/build_dev_cases.py
```

### 5. Run Dev Pilot Experiment (Paid Live API)
```bash
# With local server running in another terminal:
node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --arms barge_naive,barge_only,barge_strong_prompt \
  --run-id dev-pilot

# Generate physical summary & human audit sheet:
python3 experiments/tools/inspect_pilot.py \
  experiments/runs/dev-pilot/pilot_result.json \
  experiments/data/dev_cases.json
```

---

## Repository Structure

```text
StoryBarge/
├── src/                  # Node backend: server, providers, streaming SSE/TTS, realtime ASR, future C memory/
├── public/               # Browser full-duplex voice client, AudioWorklet, CallSession, Live2D UI
├── assets/avatar/        # Runtime Live2D avatar bundle (.model3.json / .moc3 / textures)
├── tests/                # 43 offline Node unit tests (VAD, backchannel, barge-in, T0-T4, streaming)
├── scripts/              # Dataset fetcher (pinned SHAs), voice enrollment, API smoke checks
├── experiments/          # C8 storytelling benchmark (schema, provenance, dev/test cases, tools; raw/fixtures/runs gitignored)
├── results/              # Curated final summary tables & audio clips for report/poster
└── docs/                 # Benchmark methodology, report & poster materials
```

---

## License & Provenance

- Code in this repository is intended for academic research & course reproducibility.
- Story cases derive from **FairytaleQA** (ACL 2022) and **StorySparkQA** (EMNLP 2024); see `experiments/DATA_PROVENANCE.md` for pinned commit SHAs, licenses, and adaptation steps.
