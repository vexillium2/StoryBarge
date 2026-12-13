# StoryBarge

[English](README.md) | [简体中文](README.zh-CN.md)

**带打断与口语状态记忆的实时讲故事语音数字人**  
*(香港中文大学（深圳）CSC5051 NLP 课程期末项目 — C8 赛道)*

StoryBarge 是一套全双工实时语音数字人系统（Live2D + 流式 ASR + LLM + 流式 TTS / Qwen-Omni-Realtime）与受控对比评测基准，专门研究“用户听故事途中随时插话打断”之后发生的三个核心问题：

1. **生成文本与人耳已听脱节（幽灵上下文）**：流式 LLM 与 TTS 的生成速度约为真实播放速度的 5 倍；一旦中途被打断，朴素系统会把未播出的文字留在上下文里，导致后续跳过未听剧情。
2. **口语状态记忆（`c_full`） vs. 强提示词（`barge_strong_prompt`）**：对比外部单调进度账本 + 意图栈 + 约束账本 + 单单元分段节流（`c_full`）及其正交消融（`c_no_gating`、`c_no_pacing`），对比相同共享规则提示词下的全量提示方案（`barge_strong_prompt`）以及端到端原生语音模型（`omni_realtime`）。
3. **延迟与打断浪费权衡**：通过严格可加和的客户端五边界 `T0–T4` 延迟拆解（ASR → LLM → TTS → WebAudio 缓冲）、TTS 音频有效利用率（`已播 / 已合成 %`）、`canceled_tts_audio_ms` 浪费时长，以及 **24 kHz 双声道可听化回放**（`左声道 = 用户，右声道 = AI`）进行全面量化分析。

---

## 实验对比组（Experimental Arms）

| 实验组 ID | 说明 |
|---|---|
| `turn_taking` | 轮流说话基线：重叠语音排队等待当前回复播完（`A`） |
| `barge_naive` | 朴素打断基线：立即停播，但上下文保留完整 LLM 已生成文本（`B0` 幽灵上下文） |
| `barge_only` | 截断打断基线：仅保留客户端确认播出的 `heardText`（`B1`） |
| `barge_strong_prompt` | 与 C 组完全一致的共享规则提示词 + 全量故事文本（`B1+`） |
| `c_full` | 完整 C 组：口语状态记忆控制器（未播物理屏蔽 + 声学游标 + 约束账本 + 分段节流） |
| `c_no_gating` | 消融组：保留单单元分段节流，关闭未播内容物理屏蔽 |
| `c_no_pacing` | 消融组：保留未播物理屏蔽，关闭分段节流（一次合成剩余全文） |
| `omni_realtime` | 端到端全模态语音基线（`qwen3.8-omni-flash-realtime`，`server_vad`） |
| `omni_semantic_vad` | 端到端全模态语音基线（`semantic_vad`） |

---

## 仓库包含内容 vs. 本地忽略内容

- **已直接提交进 Git 仓库（整体 `.git` 约 2.7 MB，无需 Git LFS）**：
  - **Live2D 数字人运行时素材（`assets/avatar/`，约 1.9 MB）**：完整的自制可露希尔（`closure`）运行时模型包（`closure.model3.json`、`closure.moc3`、`closure.cdi3.json`、`closure.4096/texture_00.png`），启动服务后自动挂载在 `/assets/avatar.model3.json`。
  - **已整理好的数据集划分（`experiments/data/`）**：
    - `dev_cases.json`：**5 条 Dev 用例**（4–7 节；包含自然短点播、附和词探测、两条 `spoiler_bait` 诱发剧透问题及 7 节长篇压测用例 `dev_05_king_of_ants`）。
    - `test_cases.json`：**12 条冻结 Held-Out Test 用例**（与 Dev 故事零重叠；正交均衡 **6 条改名 `entity_rename` × 6 条结尾约定 `deferred_commitment`**，**6 条常规问答 × 6 条 `spoiler_bait`**）。
  - **全部前后端源码、57 项离线单元测试（`tests/`）及完整数据处理/评测脚本（`scripts/`、`experiments/tools/`）**。
- **已在 `.gitignore` 中忽略（绝不上传）**：
  - `.env` / `.env.*`（百炼 / DashScope API 密钥等本地凭据）
  - `experiments/raw/`（上游 FairytaleQA 与 StorySparkQA 原始仓库，可通过脚本一键拉取）
  - `experiments/fixtures/`（跑真实验时按需合成的 16 kHz 用户探测 WAV）
  - `experiments/runs/`（真实验日志 JSONL、人工核查表及双声道 `.wav` 回放文件）

---

## 协作者 5 分钟快速上手

### 环境要求
- **Node.js** `>= 20`
- **Python** `>= 3.10`
- **Git**

### 1. 克隆仓库、安装依赖并配置 `.env`
```bash
git clone <YOUR_GITHUB_REPO_URL>
cd StoryBarge
npm install
cp .env.bailian.example .env
```
在本地编辑 `.env`（切勿提交到 Git），填入阿里云百炼（北京地域）API Key 与模型配置：
- `HOSTED_API_KEY`：百炼 API Key
- `ASR_URL` / `ASR_REALTIME_MODEL`（`qwen3-asr-flash-realtime`）
- `LLM_URL` / `LLM_MODEL`（`qwen3.8-flash`，`LLM_ENABLE_THINKING=false`）
- `TTS_URL` / `TTS_MODEL`（`cosyvoice-v3-flash`）+ `TTS_VOICE`
- 可选端到端 Omni 对照组配置：`OMNI_MODEL`（`qwen3.8-omni-flash-realtime`）、`OMNI_VOICE`（`Tina`）、`OMNI_VAD_TYPE`（`server_vad`）

### 2. 运行全量离线校验（0 次 API 调用，不花钱）
每次拉取代码或修改后，先运行：
```bash
npm run check
```
它会自动执行：
- `npm test`：**57 项离线 Node 单元测试**（VAD、附和白名单、打断时钟、`T0–T4` 延迟拆解、C 组进度账本与工作记忆、共享规则策略、`OmniRealtimeClient`）。
- `npm run bench:validate`：校验 `dev_cases.json`（5 条）与 `test_cases.json`（12 条）的字段完整性、`eval_sealed` 防泄漏、`start_story` 简洁度（≤ 140 字符）及跨划分零重叠。
- `npm run bench:dry`：离线空跑检查（系统提示词 ≤ 12,000 字符上限、C 组防剧透隔离、24 kHz 双声道混音自测）。
- `npm run bench:selftest`：`inspect_pilot.py` 指标汇总与人工复核表生成器自测。

### 3. 启动本地 Live2D 数字人网页 Demo
```bash
npm start
# 浏览器打开 http://127.0.0.1:8876
```

---

## 一键从零复现全部数据集

为了方便拉取即跑，仓库里已经直接提交了 `dev_cases.json` 和 `test_cases.json`；同时你也可以用一条命令从锁定的上游 FairytaleQA 与 StorySparkQA 提交重新生成并核验全套数据（**0 次 LLM API 调用**）：

```bash
npm run data:prepare
# 等价于：bash scripts/prepare_data.sh
```

`scripts/prepare_data.sh` 会依次完成以下 5 步：
1. `bash scripts/fetch_datasets.sh` — 按固定 Commit SHA 克隆 `uci-soe/FairytaleQAData`（`a24ddc17...`）和 `neuhai/StorySparkQA`（`ad161e9c...`）到 `experiments/raw/`。
2. `python3 experiments/tools/select_stories.py` — 对两个数据集求交集（277 篇），剔除 30 篇经典名著以降低预训练记忆污染，输出 21 篇完整短篇故事到 `experiments/data/candidates.json` 与 `experiments/CANDIDATE_STORIES.md`。
3. `python3 experiments/tools/build_dev_cases.py` — 构建 5 条 Dev 用例（`experiments/data/dev_cases.json`）。
4. `python3 experiments/tools/build_test_cases.py` — 构建 12 条冻结 Held-Out Test 用例（`experiments/data/test_cases.json`）。
5. `python3 experiments/tools/validate_cases.py experiments/data/dev_cases.json experiments/data/test_cases.json` — 完成跨集零重叠与防泄漏校验，并打印 SHA-256 校验码（可与 `experiments/DATA_PROVENANCE.md` 对照）。

> **测试集冻结纪律**：请勿对着 `test_cases.json` 调试提示词或规则；所有开发调整只在 `dev_cases.json` 上进行，定型后再在 `test_cases.json` 上跑最终评测。

---

## 运行真 API 对比实验与查看回放

在一个终端保持 `npm start` 运行，在另一个终端执行实验命令：

```bash
# 运行 Dev 集对比（使用全新的 fixture 目录以匹配精简版 Turn 1 录音）
node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --cases experiments/data/dev_cases.json \
  --fixture-dir experiments/fixtures/dev-en-v2 \
  --arms barge_strong_prompt,c_full,omni_realtime \
  --run-id dev-check

# 运行正式冻结 Held-Out Test 集（默认对瞬态错误自动重试 1 次，--resume 可断点续跑）
node --env-file=.env experiments/tools/run_story_pilot.mjs \
  --cases experiments/data/test_cases.json \
  --fixture-dir experiments/fixtures/test-en \
  --arms barge_naive,barge_only,barge_strong_prompt,c_full,c_no_gating,c_no_pacing,omni_realtime \
  --retries 1 \
  --resume \
  --run-id test-final-v1
```

实验结束后生成汇总表与人工 0/1 核查表：
```bash
python3 experiments/tools/inspect_pilot.py \
  experiments/runs/dev-check/pilot_result.json \
  experiments/data/dev_cases.json
```
可直接试听生成的 `experiments/runs/<run-id>/*-replay.wav`（`左声道 = 用户声音，右声道 = AI 声音`，打断时刻硬截断），直观体验真实打断延迟与续讲边界。

---

## 仓库目录结构

```text
StoryBarge/
├── src/
│   ├── server.mjs                    # 本地 HTTP + WebSocket 服务（/assets/、/api/*）
│   ├── providers.mjs                 # 百炼 ASR / LLM / TTS HTTP 适配器
│   ├── streaming.mjs                 # LLM SSE + CosyVoice 双向流式 TTS 管线
│   ├── realtime-asr.mjs              # qwen3-asr-flash-realtime 本地 WebSocket 代理
│   ├── omni-realtime.mjs             # Qwen-Omni-Realtime WebSocket 客户端与 /api/call/omni 代理
│   ├── story-policy.mjs              # 所有实验组逐字共享的行为规则提示词
│   └── memory/                       # Condition C：口语状态记忆引擎
│       ├── horizon-ledger.mjs        # 通用单元账本、亚句级游标与已听/待播/锁定三区划分
│       ├── working-memory.mjs        # LIFO 意图栈、非破坏性约束账本与意图分类器
│       └── spoken-memory-controller.mjs  # 状态机控制器、未播屏蔽、分段节流与消融开关
├── public/                           # 浏览器 Live2D 语音前端、AudioWorklet、CallSession、AudioOutput
├── assets/avatar/                    # 已入库的 Live2D 数字人运行时素材（1.9 MB closure 模型包）
├── tests/                            # 57 项离线 Node 单元测试（*.test.mjs）
├── scripts/                          # 原始数据拉取脚本、一键 prepare_data.sh 与冒烟脚本
├── experiments/
│   ├── DATA_PROVENANCE.md            # 数据源固定 SHA、去重协议与 SHA-256 校验码
│   ├── CASE_SPEC_SCHEMA.md           # 评测数据集 JSON 格式规范
│   ├── data/                         # candidates.json、dev_cases.json（5 条）、test_cases.json（12 条）
│   └── tools/                        # select_stories.py、build_{dev,test}_cases.py、validate_cases.py、
│                                     # run_story_pilot.mjs、inspect_pilot.py、benchmark_summary.py
├── docs/                             # C 组状态机架构设计图与说明文档
├── results/                          # 整理后用于海报与报告的最终结果表和精选音频片段
├── .env.bailian.example              # 安全环境变量模板（不含密钥）
└── package.json                      # npm start / npm test / npm run check / npm run data:prepare
```

---

## 协作开发规范

1. 建议拉取个人开发分支（`git checkout -b feat/<模块名>`），提交代码前务必运行 `npm run check` 确保全绿。
2. 严禁提交 `.env`、API Key 或大型临时目录 `experiments/runs/`、`experiments/fixtures/`。
3. 请勿直接修改已冻结的 `experiments/data/test_cases.json`；最终整理好的图表与精选片段请放进 `results/`。
