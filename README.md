# StoryBarge

[English](README.md) | [简体中文](README.zh-CN.md)

**Real-Time Spoken Storytelling Digital Human with Barge-In and Spoken-State Memory**  
*(CUHK-Shenzhen CSC5051/CSC6052/MDS5110 NLP Final Project — Track C8)*

> **Research Question:** Under asynchronous streaming generation and mid-sentence barge-in, how can a speech-driven digital human maintain an exact listener epistemic boundary ($K_{\text{heard}}$) while jointly balancing turn latency, spoiler safety, long-horizon constraints, and audio efficiency?

📄 **Showcase & Docs:** [🌐 Online Interactive Showcase](https://vexillium2.github.io/StoryBarge/) · [🔍 25% Blind Audit Workbench](https://vexillium2.github.io/StoryBarge/audit.html) · [📊 Evaluation Case Study](docs/EVALUATION_CASE_STUDY.md) · [Report Draft (EN)](docs/report/StoryBarge_Report_Draft.md) · [Report Draft (ZH)](docs/report/StoryBarge_Report_Draft.zh-CN.md) · [LaTeX Source](docs/report/latex/main.tex)

## Live Demo & Evaluation Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/demo_live2d_chibi.png" alt="StoryBarge Live2D Chibi Closure in mid-detour state with zero spoilers" width="100%" />
      <br />
      <sub><b>Live2D Chibi Closure · Full (C)</b> — <code>66% 已听</code>, <code>Sec 5</code> locked, Turn-2 zero-spoiler answer &amp; <code>ACTIVE</code> constraint (2.5 s wasted / 97.4% util.)</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/demo_spine_fullbody.png" alt="StoryBarge Spine 3.8 Closure showing Naive Barge failure contrast" width="100%" />
      <br />
      <sub><b>Spine 3.8 Closure · Naive Barge (B0)</b> — Same-script failure contrast: phantom context, <code>DROPPED</code> constraint &amp; 60.3 s wasted TTS (58% util.)</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/blind_audit_workbench.png" alt="25% Stratified Blind Human Audit Workbench" width="100%" />
      <br />
      <sub><b>25% Stratified Blind Human Audit</b> — Hidden arm IDs, heard cutoff bookmark, gold card &amp; 4-step root-cause rubric (<a href="https://vexillium2.github.io/StoryBarge/audit.html">try live</a>)</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/fig3_results.png" alt="Held-out benchmark results and orthogonal ablation chart" width="100%" />
      <br />
      <sub><b>76-Episode Held-Out Results</b> — Efficiency vs. All-6 frontier &amp; orthogonal gating (6/6 vs. 1/6) / pacing (5/6 vs. 1/6) ablations</sub>
    </td>
  </tr>
</table>

## Headline Held-Out Results (76 Blinded Episodes, 12 Frozen Stories)

| Method | Stop / TTFA (ms) | Canc. TTS (s) | Util. (%) | Spoiler-Bait (No-Spoil) | Deferred-Q (Const.) | All-6 (%) |
|---|---:|---:|---:|---:|---:|---:|
| Naive Barge (`B0`) | 681 / 1,837 | 130.1 | 24.9 | 2/6 | 3/6 | 0 |
| Prompt+Trunc (`B1+`) | 656 / 1,817 | 171.0 | 56.8 | 5/6 | 1/6 | 42 |
| Omni-RT (`qwen3.8-omni-flash-realtime`) | **328** / **1,360** | **23.7** | 20.0 | 5/6 | 2/6 | 25 |
| **StoryBarge Full (`C`)** | 655 / 1,816 | 31.6 | 67.2 | **6/6** | **5/6** | **67** |
| C w/o Gate | 676 / 1,796 | 28.9 | **73.4** | **1/6** | **5/6** | 42 |
| C w/o Pace | 660 / 1,757 | 146.8 | 42.3 | **6/6** | 1/6 | 8 |
| *Turn-Taking (`A`, anchor $n=4$)* | *— / 157,643* | *—* | *100.0* | *—* | *—* | *0* |

- **Main gain:** `Full (C)` reaches **67% (8/12) All-6**, significantly beating `Naive Barge` (0/12, Fisher $p=0.001$) and `C w/o Pace` (1/12, $p=0.009$), and cutting canceled TTS **5.4×** vs. interrupted `Prompt+Trunc` runs (171.0 s → 31.6 s) at matched latency.
- **Orthogonal ablations:** Physical epistemic gating drives **Spoiler-Bait** defense (**6/6 vs. 1/6**, $p=0.015$); single-section pacing drives **Deferred-Question** adherence (**5/6 vs. 1/6**, $p=0.080$) and cuts canceled TTS **4.6×**.
- **Blind author audit:** 25% stratified slice (19 episodes, 114 binary labels) achieves **86.8%** pooled All-6 agreement ($\kappa=0.622$) and **94.7%** on the four core metrics (T3-QA, No-Spoil, No-Skip, Const.).

StoryBarge is a full-duplex voice digital human (Live2D + streaming ASR + LLM + streaming TTS / Qwen-Omni-Realtime) and a controlled benchmark suite studying what breaks *after* a listener interrupts an AI storyteller mid-sentence:

1. **Phantom Context (Generated vs. Heard Desync)**: Streaming LLM + TTS runs ~5× faster than playback; when interrupted, naive pipelines keep unplayed text in context and skip unheard story sections.
2. **Spoken-State Memory (`c_full`) vs. Prompt Engineering (`barge_strong_prompt`)**: We compare an external monotonic horizon ledger + LIFO detour stack + non-destructive constraint store + single-unit windowed pacing (`c_full`) and its orthogonal ablations (`c_no_gating`, `c_no_pacing`) against strong prompting (`barge_strong_prompt`) and an end-to-end speech model (`omni_realtime`).
3. **Latency vs. Cancellation Waste Trade-Offs**: Measured with strictly additive client-clock breakdowns (`T0–T4`: ASR → LLM → TTS → WebAudio buffer), TTS audio utilization (`played / synthesized %`), `canceled_tts_audio_ms`, and **24 kHz stereo audible replays** (`L = User`, `R = AI`).

---

## Experimental Arms

| Arm ID | Description |
|---|---|
| `turn_taking` | Overlap is queued until current narration finishes (`A`) |
| `barge_naive` | Full-duplex barge-in, keeps full generated text in history (`B0` phantom-context baseline) |
| `barge_only` | Full-duplex barge-in, truncates history to confirmed `heardText` (`B1`) |
| `barge_strong_prompt` | Shared strict storytelling policy rules with full story text in prompt (`B1+`) |
| `c_full` | Spoken-State Memory controller: epistemic gating + acoustic bookmark + constraint store + windowed pacing (`C`) |
| `c_no_gating` | Ablation: windowed pacing enabled, epistemic hiding disabled (`C - gating`) |
| `c_no_pacing` | Ablation: epistemic gating enabled, unpaced whole-story synthesis (`C - pacing`) |
| `omni_realtime` | Native end-to-end speech-to-speech (`qwen3.8-omni-flash-realtime`, `server_vad`) |
| `omni_semantic_vad` | Native end-to-end speech-to-speech with `semantic_vad` |

---

## What Is Tracked in Git vs. Local-Only

- **Included directly in Git (~2.7 MB total `.git`, no Git LFS needed)**:
  - **Live2D Digital Human Assets (`assets/avatar/`, ~1.9 MB)**: Complete runtime bundle (`closure.model3.json`, `closure.moc3`, `closure.cdi3.json`, `closure.4096/texture_00.png`) loaded automatically at `/assets/avatar.model3.json`.
  - **Curated Benchmark Splits (`experiments/data/`)**:
    - `dev_cases.json`: **5 Dev cases** (4–7 sections; includes short Turn-1 prompts, backchannel probes, two `spoiler_bait` Turn-2 probes, and a 7-section stress case `dev_05_king_of_ants`).
    - `test_cases.json`: **12 Frozen Held-Out Test cases** (zero overlap with Dev; balanced 6 `entity_rename` × 6 `deferred_commitment`, 6 standard × 6 `spoiler_bait`).
  - **All source code, UI, offline unit tests (`tests/`), and data-processing scripts (`scripts/`, `experiments/tools/`)**.
- **Gitignored (never committed)**:
  - `.env` / `.env.*` (your Bailian / DashScope API credentials)
  - `experiments/raw/` (upstream FairytaleQA & StorySparkQA clones, fetched cleanly by script)
  - `experiments/fixtures/` (16 kHz synthesized user probe WAVs, generated on demand when running live pilots)
  - `experiments/runs/` (live run JSONL logs, review sheets, and 24 kHz stereo `.wav` replays)

---

## Quick Start for Collaborators

### Prerequisites
- **Node.js** `>= 20`
- **Python** `>= 3.10`
- **Git**

### 1. Clone, Install, and Configure `.env`
```bash
git clone https://github.com/vexillium2/StoryBarge.git
cd StoryBarge
npm install
cp .env.bailian.example .env
```
Edit `.env` locally (never commit it) with your Alibaba Cloud Model Studio (Bailian, Beijing region) key and model settings:
- `HOSTED_API_KEY`: your Bailian API key
- `ASR_URL` / `ASR_REALTIME_MODEL` (`qwen3-asr-flash-realtime`)
- `LLM_URL` / `LLM_MODEL` (`qwen3.8-flash`, `LLM_ENABLE_THINKING=false`)
- `TTS_URL` / `TTS_MODEL` (`cosyvoice-v3-flash`) + `TTS_VOICE`
- Optional Omni comparison overrides: `OMNI_MODEL` (`qwen3.8-omni-flash-realtime`), `OMNI_VOICE` (`Tina`), `OMNI_VAD_TYPE` (`server_vad`)

### 2. Run Offline Verification Suite (0 API Calls)
Always run this after pulling or editing code:
```bash
npm run check
```
This runs:
- `npm test`: **57 offline Node unit tests** (VAD, backchannel policy, barge-in clocks, `T0–T4` breakdown, Condition C horizon ledger & working memory, shared policy, and `OmniRealtimeClient`).
- `npm run bench:validate`: schema validation, `eval_sealed` isolation check, `start_story` conciseness check (`<= 140` chars), and cross-split non-overlap across `dev_cases.json` (5 cases) and `test_cases.json` (12 cases).
- `npm run bench:dry`: offline dry-run verifying prompt caps (`<= 12000` chars), zero leakage, and 24 kHz stereo WAV mixer self-test.
- `npm run bench:selftest`: offline `inspect_pilot.py` summary & human audit sheet self-test.

### 3. Start the Local Digital Human Web Demo
```bash
npm start
# Open http://127.0.0.1:8876
```

---

## Reproducing the Dataset Pipeline from Scratch

Both `dev_cases.json` and `test_cases.json` are already committed for fast collaboration, and you can regenerate & cross-verify them from pinned upstream FairytaleQA and StorySparkQA commits with one command (**0 LLM API calls**):

```bash
npm run data:prepare
# equivalent to: bash scripts/prepare_data.sh
```

What `scripts/prepare_data.sh` executes step-by-step:
1. `bash scripts/fetch_datasets.sh` — clones `uci-soe/FairytaleQAData` (`a24ddc17...`) and `neuhai/StorySparkQA` (`ad161e9c...`) into `experiments/raw/`.
2. `python3 experiments/tools/select_stories.py` — intersects all stories (277 overlapping), removes 30 well-known classics to limit memorization, and outputs 21 complete short stories into `experiments/data/candidates.json` & `experiments/CANDIDATE_STORIES.md`.
3. `python3 experiments/tools/build_dev_cases.py` — builds the 5-case Dev split (`experiments/data/dev_cases.json`).
4. `python3 experiments/tools/build_test_cases.py` — builds the 12-case Frozen Held-Out Test split (`experiments/data/test_cases.json`).
5. `python3 experiments/tools/validate_cases.py experiments/data/dev_cases.json experiments/data/test_cases.json` — enforces schema, zero Dev/Test story overlap, and strict `runtime` vs. `eval_sealed` separation, then prints SHA-256 checksums to match `experiments/DATA_PROVENANCE.md`.

> **Held-Out Rule**: Never tune prompts, rules, or deterministic regexes by inspecting `test_cases.json`. Develop strictly on `dev_cases.json`, then evaluate once on `test_cases.json`.

---

## Running Live Experiments & Auditing Replays

Make sure the local server is running (`npm start`) in Terminal 1, then run in Terminal 2:

```bash
# Quick Dev comparison (uses a fresh fixture dir matching the concise Turn-1 prompts)
node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --cases experiments/data/dev_cases.json \
  --fixture-dir experiments/fixtures/dev-en-v2 \
  --arms barge_strong_prompt,c_full,omni_realtime \
  --run-id dev-check

# Held-Out Test run (with automatic retry on transient ASR errors & --resume checkpointing)
node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --cases experiments/data/test_cases.json \
  --fixture-dir experiments/fixtures/test-en \
  --arms barge_naive,barge_only,barge_strong_prompt,c_full,c_no_gating,c_no_pacing,omni_realtime \
  --retries 1 \
  --resume \
  --run-id test-final-v1
```

Inspect metrics and generate the `0/1` human audit sheet + stereo `.wav` replays:
```bash
python3 experiments/tools/inspect_pilot.py \
  experiments/runs/dev-check/pilot_result.json \
  experiments/data/dev_cases.json
```
Listen to any generated `experiments/runs/<run-id>/*-replay.wav` (`Left = User`, `Right = AI`, hard-clipped on barge-in) to audit real interruption feel and cut boundaries.

---

## Repository Structure

```text
StoryBarge/
├── src/
│   ├── server.mjs                    # Local HTTP + WebSocket server (/assets/, /api/*)
│   ├── providers.mjs                 # Bailian ASR / LLM / TTS HTTP adapters
│   ├── streaming.mjs                 # LLM SSE + bidirectional CosyVoice TTS pipeline
│   ├── realtime-asr.mjs              # Local WebSocket proxy for qwen3-asr-flash-realtime
│   ├── omni-realtime.mjs             # Qwen-Omni-Realtime WebSocket client & /api/call/omni proxy
│   ├── story-policy.mjs              # Shared behavioral rules enforced identically across arms
│   └── memory/                       # Condition C: Spoken-State Memory
│       ├── horizon-ledger.mjs        # Domain-general unit ledger, sub-sentence cursor & 3-zone partition
│       ├── working-memory.mjs        # LIFO IntentStack, Zep-style ConstraintStore & intent classifier
│       └── spoken-memory-controller.mjs  # State machine, epistemic lock, pacing & ablation switches
├── public/                           # Browser Live2D voice client, AudioWorklet, CallSession, AudioOutput
├── assets/avatar/                    # Committed Live2D runtime assets (1.9 MB closure bundle)
├── tests/                            # 57 offline Node unit tests (*.test.mjs)
├── scripts/                          # Dataset fetcher, one-command prepare_data.sh, smoke scripts
├── experiments/
│   ├── DATA_PROVENANCE.md            # Pinned SHAs, anti-contamination protocol & split checksums
│   ├── CASE_SPEC_SCHEMA.md           # Benchmark JSON schema specification
│   ├── data/                         # candidates.json, dev_cases.json (5), test_cases.json (12)
│   └── tools/                        # select_stories.py, build_{dev,test}_cases.py, validate_cases.py,
│                                     # run_story_pilot.mjs, inspect_pilot.py, benchmark_summary.py
├── docs/                             # Condition C architecture diagrams & design notes
├── results/                          # Curated summary tables & clips for poster/report
├── .env.bailian.example              # Safe environment variable template
└── package.json                      # npm start / npm test / npm run check / npm run data:prepare
```

---

## Collaboration Guidelines

1. Work on feature branches (`git checkout -b feat/<name>`) and run `npm run check` before committing or opening a PR.
2. Never commit `.env`, API keys, or large temporary `experiments/runs/` / `experiments/fixtures/` directories.
3. Do not modify `experiments/data/test_cases.json` once frozen; log only final evaluation tables/clips in `results/`.
