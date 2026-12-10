# 数字人语音基准 v0.1

状态：评测协议草案。百炼北京 API 已完成整段与原生流式开发测试；正式留出集、重复试验和真人录音尚未运行，开发测试结果不能当作最终基准。

课程 C8 的三组打断／记忆实验已另行完成六题合成语音预实验；条件、gold、逐题结果和限制见 [C8_EXPERIMENT.md](C8_EXPERIMENT.md)。本文件下面保留的是早期 ASR/TTS/响应流水线基准规划，与 C8 的 A/B/C 交互策略是不同实验变量。

## 第一阶段目标

单个 Live2D 人物，按键录音与持续通话，真实 ASR、文本 LLM、可返回音频的 TTS、实际播放音量嘴型、逐轮时间记录与结果导出。整段链路、LLM SSE + CosyVoice WebSocket 双向流均已接入；full-duplex-v1 通话增加实时 ASR、本地能量 VAD、附和白名单与语音打断。暂不加入多人调度、长期情感记忆。

不预设某一模型为“最好”。先固定一个可运行版本建立参考，再按相同数据比较候选。高完成度 Demo 是工程交付；课程研究仍需一个可检验的改动及其对照。

## 模型候选与复现信息

- ASR：Qwen3-ASR（https://github.com/QwenLM/Qwen3-ASR），与 Whisper 或 SenseVoice 的一个固定版本比较。
- TTS：CosyVoice（https://github.com/QwenAudio/CosyVoice）与 Qwen3-TTS（https://github.com/QwenLM/Qwen3-TTS）。固定具体 checkpoint、声线及推理实现后再测试。
- Apple Silicon 的 MLX 适配属于单独推理实现，须记录适配仓库 commit、量化方式，不能将上游 GPU 成绩视为本机成绩。
- LLM：部署地点确定后再选。ASR/TTS 实验中固定 LLM；调度实验中所有模型固定。
- 托管 API：记录服务商、region、准确模型 ID、日期、参数和是否与公开 checkpoint 对应；无法确认时不称其为开源权重的复现实验。

## 数据与划分

先用 12 条开发样本排除录音、格式、模型调用及播放问题。开发样本不用于最终结论。

正式测试准备 60 条短语音（每条约 3–15 秒），普通中文、专名/数字、中英混说各 20 条。至少三位说话人，每人覆盖三类；保存逐字转录、说话人编号、采样率和来源同意。同一句话的噪音版本不得分别进入开发/测试集。

TTS 准备 30 段固定文字，覆盖短答、叙事、数字和专名；所有候选使用相同文字和可比的音色条件。不同模型未必能复用同一系统音色，须报告这一混杂因素。用有明确可使用范围的参考音频时，可固定参考录音与转录。

端到端使用 30 个固定短任务，包括显式信息问答、约束遵循、已知事实的多轮纠正，每项先写答案或验收规则。开放闲聊不能用关键词命中率代替成功率。

## 时间与指标

客户端使用单调时钟记录录音提交、首个可听回应、最后音频播放完成；服务端独立记录 ASR、LLM、TTS 耗时。不可直接相减不同机器的时钟。

- ASR：合并编辑距离 / 合并参考字符数（micro CER），保留原文；标准化规则固定为 Unicode NFKC、小写、去标点和空白，不进行数字改写。报告识别耗时及失败率。
- TTS：请求至首个音频块时间；完整生成耗时 / 生成音频时长（RTF）；漏读、重复与截断。盲听自然度、可懂度和偏好，随机顺序。用另一 ASR 回转写只能作为辅助指标。
- 端到端：录音提交至首个可听回答 p50/p95；任务成功率；播放断流次数；失败/超时率；每轮资源与 API 成本。网络/浏览器缓冲计入用户感知延迟。
- 成功样本的延迟与所有请求的失败率一起报告；失败延迟不得填成零。取消、ASR失败、LLM失败、TTS失败、播放失败分开记录。

## 对照实验

先固定模型，比较 A：LLM 完整输出后整段 TTS；B：短语切分与逐段 TTS；C：所选后端实际支持的文本输入流 + 音频输出流。若不支持 C，明确标记不支持，不模拟成原生双流。

各条件固定提示词、录音、声音、生成参数与回答长度预算，随机交错运行。每项重复 3 次，冷启动与预热运行分开。不要因某种条件表现差就删样本。选择阈值只用开发集。

主图建议：每个条件的端到端 p95 延迟与任务成功率；TTS另附盲听质量。实现流式不保证音质或成功率提高，需要由实验检验。

## 逐请求日志与汇总

每条 JSONL 至少包含：`case_id`, `condition`, `repeat`, `status`（ok/error/timeout/cancelled）, `model_ids`。成功请求可包含 `e2e_first_audio_ms`, `asr_ms`, `tts_first_chunk_ms`, `task_success`（布尔）。ASR 测试同时记录 `reference` 和 `transcript`。其他可选字段：`error_stage`, `audio_duration_ms`, `tts_generation_ms`, `region`, `cost`, `client_hardware`, `backend_revision`, `quantization`, `warmup`。

运行 `python3 benchmark_summary.py path/to/real-runs.jsonl` 得到分条件汇总。缺失字段单独计数，不当作零；不要将 fixture 或演示回复混入实测日志。

`native-stream-v1` 新增 `first_text_ms`（客户端首字）、`llm_first_token_ms`（服务端 LLM 首字）、`buffer_underruns`、`max_playback_gap_ms`、`startup_buffer_ms`、`audio_chunks`。启播缓冲80ms；相邻块计划播放间隙超过8ms计一次断流。首音为客户端提交至计划 Web Audio start，涵盖缓冲，不是声学实测。`tts_first_chunk_ms` 从创建上游连接起计，包含等候增量文字；`tts_generation_ms` 同样包含等候文字，不能独立计算纯TTS模型RTF。WebSocket 每轮新建，未连接池化。失败、取消不进入后续上下文，仍保留日志。

`benchmark/stream-smoke.mjs` 是收费 API 开发排错脚本，Node 收到首个音频块的时间字段为 `first_audio_received_ms`，不与浏览器首音字段混用。脚本按整段、流式顺序运行，每种条件三轮记忆和一次故事；未随机化顺序、无重复，不能用该脚本的少量样本报告正式 p95 或改善比例。

## 连续通话开发条件

`full-duplex-v1` 使用实时 ASR（默认 qwen3-asr-flash-realtime）、本地能量阈值0.015、静音候选400ms、有声打断阈值600ms。有效有声帧时长在 ASR item 内累计，静音帧不计入；停止指令可跳过时长要求。ML VAD 与能量 VAD 并行，ML负责确认语音与转写，本地不在 server_vad 模式强行 commit。自然停顿造成的多个 item 在继续讲话时先合并；尚未开口的生成被续说替代，记为 continued_input，不属于 barge-in。

通话逐轮记录 `latency_breakdown` 的四段客户端观测时间：T0→T1 ASR、T1→T2 LLM、T2→T3 TTS、T3→T4 播放缓冲。只有五个边界完整且单调时生成，逐轮四段相加等于该轮 TTFA。汇总脚本提供各段 p50/p95 和基于同一批完整样本的 `latency_stackable_mean_ms`；不要把四个 p50 相加当作 TTFA 的 p50。取消浪费记录 `canceled_llm_tokens`（仅零播放且有服务商 completion_tokens 时精确）、`canceled_llm_chars`（可观测的未确认播出文本字符数）和 `canceled_tts_audio_ms`（客户端队列中未播的 PCM 时长）。缺失值为 null，不填 0；服务商侧尚未送达的生成量和实际账单另查。

只有检测到当前实际播放输出才触发 barge-in。已排期但尚未开始的音频、播放间隙和思考阶段不满足该条件。附和按 ASR 转写白名单过滤，不能声称理解所有赞同表达。通话日志保存用户原始请求，助手仅保留按 TTS 句子元数据与播放样本偏移确认完整播完的句子；被打断的半句不推测。

首音锚点取本地最后一个超过能量阈值的帧，是收音端估算，包含断句等待；缺失则用收到 server speech_end 的时刻并在 latency_anchor 标记。`asr_finalization_ms` 为本地收到 speech_end 到 final 的间隔，不能当作整个 ASR 推理耗时。打断日志提供 voice_onset_to_stop_ms（估算）、decided_at_ms / stopped_at_ms、heard_text 和原始 decision_text。停止决策使用部分转写，最终文本可能更正意图，须保留这一差异。

通话中 status=cancelled 常是成功执行打断、停止、挂断或续说合并，不应自动视为任务失败。通话事件单独导出；按事件与任务验收规则评估打断是否正确。汇总提供 error_timeout_rate 和 cancellation_rate；旧 failure_rate 保留“未完整完成比例”的含义，包含取消，不能直接作为通话错误率。

`benchmark/call-smoke.mjs` 使用合成麦克风输入、真实百炼 ASR/LLM/TTS 与虚拟播放时钟，验证连续收音、附和、纠正、停止、继续对话与挂断。它不覆盖物理设备、AEC实际效果和主观音质，不是留出集性能基准。
