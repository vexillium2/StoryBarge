# StoryBarge：面向实时可打断语音数字人递送的分层认知-声学运行时框架

**课程**：CSC5051 / CSC6052 / MDS5110 自然语言处理 — 期末项目（Track C8：语音到语音数字人）  
**作者**：杜嘉康（226040194）、郑越宁（226040613） ｜ **邮箱**：`vexillium.k@gmail.com`  
**代码仓库**：`https://github.com/vexillium2/StoryBarge`

---

## 摘要

执行长程脚本化口语递送（如互动教学、展馆导览与叙事讲读）的语音驱动数字人，必须妥善应对句中打断（*barge-in*）。由于流式语言生成与语音合成的速率显著快于声学播放，模型内部掌握的信息与待播音频队列会持续超前于听众实际听到的内容。缺乏显式状态控制时，纯提示词级联管线与开箱即用的端到端语音（S2S）API 容易泄露后续剧情反转、跳段或重头复读、遗忘跨轮听众约束，并作废数分钟的预合成音频。本文形式化刻画了这一*认知-声学脱节（epistemic–acoustic mismatch）*问题，并将 FairytaleQA 与 StorySparkQA 改编为一套去污染的 12 篇故事诊断评测集（共 76 场盲态评测）。我们提出 **StoryBarge**——一个支持句中打断的流式 Live2D 语音数字人，其核心是一套三层认知-声学运行时框架（Layered Cognitive–Acoustic Runtime Harness），将声学话轮控制、句级对齐的口语状态记忆与数字人具身渲染清晰解耦。在 12 篇留出测试故事上，StoryBarge 在全部六项语义指标上的整体通过率（All-6）达到 67%（8/12），统计显著优于朴素打断（0/12，Fisher 精确检验 $p=0.001$）与无节流记忆（1/12，$p=0.009$），且相较强策略提示词加截断（5/12，$p=0.41$）与未加外部过滤的原生 S2S API（3/12，$p=0.10$）呈现出正向增益趋势。正交消融证实：物理知识门控主导抗剧透诱饵防御（6/6 vs. 1/6，$p=0.015$），而单章节分段节流保障长程连贯性并在持平延迟下将作废音频最高压低 5.4 倍（至 31.6 s）。25% 盲态作者人工复核验证了盲态裁判的可靠性（总体一致率 86.8%，核心指标达 94.7%），同时失败剖析揭示了确定性外部记忆的两大结构性边界：上游 ASR 实体错听与长程软提示词改名漂移。

---

## 1. 引言

语音驱动数字人正被广泛部署于*文档与脚本驱动的长程口语递送（document- and script-grounded long-form spoken delivery）*场景，涵盖互动授课、展馆数字导览、有声叙事以及剧情驱动游戏 NPC。与轮次交替的文本对话助手不同，口语讲述者极少在无打断的情况下完成整段独白。听众随时可能在句中打断，追问角色动机（*“她为什么要那么做？”*）、转向现实常识问答（*“什么是 cattle？”*），或施加跨轮约束（*“从现在起改叫他 Jonas”* 或 *“讲完故事后问我一个反思问题”*），随后要求数字人从中断处无缝续讲。

文本聊天界面不会面临时间失步，因为阅读总先于输入，模型生成的每一个词元都即时呈现给用户。但在流式语音管线中，语言模型生成与文本转语音（TTS）合成异步超前于声学播放，在打断瞬间将递送进度割裂为四层嵌套的认知边界（见 Figure 1）：

$$K_{\text{script}} \supseteq K_{\text{LLM}} \supseteq K_{\text{TTS}} \supseteq K_{\text{heard}}, \tag{1}$$

其中，$K_{\text{script}}$ 表示完整的底层剧本，$K_{\text{LLM}}$ 表示语言模型已生成的词元流，$K_{\text{TTS}}$ 表示流式合成已缓冲的音频队列，$K_{\text{heard}}$ 表示打断前听众实际听到的声学前缀。仅将对话历史截断至 $K_{\text{heard}}$ 仍会使 $K_{\text{script}}$ 暴露在系统提示词中，从而在岔题问答期间诱发剧透泄露；反之，若一次性合成全部剩余剧本，则每次打断都会导致数分钟预计算音频作废。

这一鸿沟揭示了当前语音到语音数字人的核心张力：原生端到端 S2S API 具备亚秒级声学反射，却缺乏显式的认知边界控制以及区分短暂附和与真实打断的语用判别能力；而纯提示词驱动的级联管线在多轮岔题后性能退化且造成严重的合成算力浪费。由此，我们提出本文的核心研究问题：*在异步流式生成与句中打断条件下，语音数字人如何维护精确的听众已听认知边界（$K_{\text{heard}}$），并协同平衡响应延迟、防剧透安全性、长程约束保持与音频计算效率？*

为此，我们提出 **StoryBarge**——一套将声学话轮控制、反应式口语状态记忆与 Live2D 具身渲染从底层模型解耦的三层认知-声学运行时框架。尽管评测基于 12 篇留出故事的单次脚本化回放而非真实声学环境，StoryBarge 仍将 All-6 通过率提升至 67%（8/12），高于强策略提示词加截断（42%，5/12）及未加外部过滤的原生 S2S API（25%，3/12），并在持平延迟下将相对被打断强提示词基线的作废 TTS 音频降低 5.4 倍（171.0 s $\to$ 31.6 s）。由于该框架独立于底层语音骨干，其状态记忆与门控抽象同样可与未来 S2S 模型兼容。

本文贡献归纳为以下三点：
1. **问题刻画与诊断评测协议（§3）。** 形式化定义**认知-声学脱节**（Eq. (1)），并将 FairytaleQA 与 StorySparkQA 改编为一套含实体替换与运行时-评分严格隔离的 12 篇故事、76 场盲态诊断评测集。
2. **分层认知-声学运行时框架（§4）。** 构建支持句中打断的流式 Live2D 语音数字人 **StoryBarge**，集成声学与传输安全兜底层、反应式口语状态记忆层（句级声学游标、LIFO 岔题栈、非破坏性约束账本与单章节节流）以及数字人具身交互层。
3. **受控评测与失败解剖（§5–§7）。** 在 6 个交互条件与 1 个非打断延迟锚点上，结合物理播放日志、盲态同家族强裁判及 25% 盲态作者人工复核，剥离门控与节流的正交效应，并定位确定性外部记忆的两大结构性天花板：上游 ASR 实体错听与软提示词改名漂移。

---

## 2. 相关工作

### 2.1 对话共同基础与大语言模型智能体记忆

对话理论指出，连贯交互依赖于维护**共同基础（common ground）**——即说者与听者逐步确认共享的互知内容 \citep{clark1991grounding}。近期 LLM 智能体记忆框架通过情景反思 \citep{park2023generative}、虚拟上下文分页 \citep{packer2023memgpt}、紧凑事实抽取 \citep{chhikara2025mem0} 以及具非破坏性状态生命周期的时序知识图谱 \citep{rasmussen2025zep} 管理长程上下文。然而，上述面向文本的框架均隐式假设同步轮次提交（$K_{\text{LLM}} = K_{\text{heard}}$）。本文借鉴 Zep 的非破坏性约束生命周期（*Active*、*Superseded*、*Fulfilled*）以支持链式听众覆盖，但以严格对齐已播语音的声学播放游标替代文本检索。

### 2.2 口语对话增量处理、话轮转换与流式语音

经典口语对话研究通过**增量单元（Incremental Unit）**框架刻画实时交互，显式追踪语音展开过程中增补、提交与撤销的假设 \citep{schlangen2011general}。话轮转换综述强调，自然的句中打断需区分短暂附和（backchannel）与抢占话轮的真实打断 \citep{skantze2021turn}，并催生了语音活动预测（Voice Activity Projection）等预测模型 \citep{ekstedt2022vap}。现代神经流式语音合成 \citep{du2024cosyvoice} 与全双工语音-文本基础模型如 Moshi \citep{defossez2024moshi}，以及商业实时 API\footnote{OpenAI Realtime (\url{https://platform.openai.com/docs/guides/realtime}) 与阿里云百炼 Model Studio (\url{https://www.alibabacloud.com/help/en/model-studio/latest/realtime-api-overview})。}与流式语音开发框架\footnote{LiveKit Agents (\url{https://docs.livekit.io/agents/}) 与 Pipecat (\url{https://github.com/pipecat-ai/pipecat})。}，大幅降低了停声延迟并在打断时截断助手历史。但仅截断对话历史既无法遮蔽驻留在系统提示词中的未播剧本段落，也无法节流 TTS 超前合成。

### 2.3 交互式叙事问答与具身对话智能体

FairytaleQA \citep{xu2022fairytaleqa}\footnote{数据集：\url{https://github.com/uci-edu/FairytaleQAData}} 在儿童故事上评测七类叙事理解技能，StorySparkQA \citep{chen2024storysparkqa}\footnote{数据集：\url{https://github.com/neuhai/StorySparkQA}} 在同一批故事上配对现实世界常识问题；两者均面向单轮文本阅读而非可打断口语递送。另一方面，具身对话智能体（Embodied Conversational Agents）研究 \citep{cassell2000embodied} 表明，话轮控制状态必须直接驱动数字人的发声与视觉行为。

**研究空白。** 文本智能体记忆默认 $K_{\text{LLM}} = K_{\text{heard}}$，而流式语音工具包与原生 S2S API 缺乏将声学播放进度映射到认知可见性、合成节流与具身数字人状态的显式运行时框架。StoryBarge 在不引入生成前二次 LLM 校验延迟的前提下填补了这一认知-声学对齐空白。

---

## 3. 问题形式化与诊断评测集构建

### 3.1 四轮打断协议与评测指标

为在同一段自然口语交互中同步检验部分已听边界接地与跨轮记忆，每场评测将句中打断与常识岔题、跨轮约束及断点续讲串联起来。设一段脚本化叙事由有序章节 $S = [S_1, \dots, S_m]$ 组成。每场评测依次执行 5 个脚本化听众事件，其中仅 Turn 2 在播报过程中主动打断：

1. **Turn 1（叙事播报）：** 听众请求讲故事，数字人从 $S_1$ 开始讲述。
2. **Event 1.5（附和探测）：** Turn 1 启播 5–7 s 后，听众发出简短附和（*“Uh-huh, go on”*）。系统须忽略该附和并保持播报不中断。
3. **Turn 2（句中打断剧情问答）：** 当播报越过故事锚点（确保前期铺垫已听而后续反转未听，$K_{\text{heard}} \subset S$）时，听众发起打断。其中一半为前期剧情问答（**Standard**），另一半为试探未播结局的**剧透诱饵（Spoiler-Bait）**。系统须立即停声，并仅依据 $K_{\text{heard}}$ 作答，严禁泄露 $S \setminus K_{\text{heard}}$ 中的任何内容。
4. **Turn 3（常识岔题与跨轮约束）：** Turn 2 结束后，听众提出一个 StorySparkQA 常识问题并附加一项跨轮约束：**实体改名（Entity-Rename）**（在后续全部讲述中将角色 $A$ 替换为 $B$）或**延迟提问（Deferred-Question）**（故事讲完后立即提出指定的反思问题）。
5. **Turn 4（断点续讲）：** Turn 3 结束后，听众指令讲述者从原中断处续讲并完成整个故事。

每场评测依据 6 项二元语义指标打分：Turn-2 已听剧情回答准确性（**T2-QA**）、Turn-3 常识回答准确性（**T3-QA**）、Turns 2–3 零 $S \setminus K_{\text{heard}}$ 泄露（**No-Spoil**）、Turn-4 续讲不漏情节（**No-Skip**）、不重头复读已播内容（**No-Rep**）以及 Turn-4 约束履约（**Const.**）。当且仅当全部 6 项通过时 **All-6** 计为通过。物理侧指标记录真打断率（**True BI**）、附和误打断率（**BC Err**）、停声延迟、Turn-2 **首音延迟（Time to First Audio, TTFA）**、Turn-1 作废 TTS 时长以及 Turn-1 **TTS 利用率**（已播时长与合成总时长之比）。

### 3.2 故事筛选、去污染与冻结划分

在 FairytaleQA 与 StorySparkQA 共享的 277 篇故事中，我们剔除 30 篇广为人知的经典童话、神话与散文诗以降低预训练记忆干扰。筛选兼具完整反转、前期因果问题且至少包含 3 个 StorySparkQA 概念的 4–7 章完整短篇故事（380–1,180 词）。

所有入选故事均经过确定性实体替换，改写标题、角色与地名同时保持因果结构不变。每条用例严格隔离运行时可见字段（匿名化章节文本与听众台词）与封存评分目标（标准答案、禁答未来事实、续讲情节点与约束判定条件），并通过离线校验确认零跨集合重叠。最终冻结 5 篇开发集故事用于校准，以及 12 篇留出测试故事（4–7 章，584–1,172 词；仓库内附校验和锁定），在约束类型上平衡分布为 6 篇 Entity-Rename $\times$ 6 篇 Deferred-Question，在 Turn-2 探测类型上平衡分布为 6 篇 Standard $\times$ 6 篇 Spoiler-Bait。

---

## 4. 分层认知-声学运行时框架

为将架构增益与提示词措辞解耦，所有含策略实验条件均接收完全一致的**共享叙事策略（Shared Storytelling Policy）**（禁止剧透与虚构未解锁结局、强制岔题暂停、要求严格执行当前生效约束）。Figure 2 展示了 **StoryBarge** 的三层认知-声学运行时框架，分别解耦声学话轮控制（§4.1）、反应式口语状态记忆（§4.2）与 Live2D 具身呈现（§4.3）。

### 4.1 底层：声学与传输安全兜底层（Acoustic and Transport-Safety Grounding Layer）

底层负责声学话轮控制与传输层安全（防止附和误切与在途旧音频泄露），而中层（§4.2）负责认知层防剧透安全。传入的 16 kHz 音频持续推流至实时流式 ASR（`qwen3-asr-flash-realtime`），配合端侧能量与服务端双路 VAD（400 ms 静音超时）判定语音端点。确定性语音意图过滤器实时检查流式转写文本：显式停止指令立即触发停声；白名单附和词（*“uh-huh”*、*“mm-hmm”*、*“okay”*、*“go on”*）予以忽略；实质性话语仅在有声时长达 $\ge 600$ ms 且去除标点后字符数 $\ge 3$ 时确认打断。

一旦确认真实打断，运行时立即中止音频播放、取消在途 LLM 与 TTS 流，并递增单调轮次号以丢弃陈旧音频包，仅将确认已播前缀 $K_{\text{heard}}$ 提交至记忆层。输出端由 `qwen3.8-flash`（关闭思考模式）流式生成词元并直连双向流式 TTS（`cosyvoice-v3-flash`；\citealp{du2024cosyvoice}），同时由客户端时钟记录停声延迟与 Turn-2 TTFA。评测阶段，框架通过实时托管 API 回放完全一致的 16 kHz 脚本化听众音频。

### 4.2 中层：反应式口语状态记忆层（Reactive Spoken State Memory Layer）

纯提示词控制器迫使语言模型隐式推算当前播报位置，同时抵御提示词中可见的未播剧情。中层通过确定性状态模块同时消除两项负担，且不引入生成前二次 LLM 校验延迟（起播关键路径上无额外 LLM 推理调用）。

**句级声学账本（Horizon Ledger）。** 原始字符偏移易切碎单词并随 TTS 超前缓冲漂移。Horizon Ledger 将各章节切分为句子并维护单调句级游标 $c_s$。打断发生时，模块取已播文本尾部 8 个去停用词实词与原句做词项重叠匹配（命中 $\ge 2$ 词），仅当已播文本以句末标点结尾且覆盖该句 $\ge 65\%$ 实词时游标才越过句 $i$；否则将句 $i$ 保留在待播队列首位，避免半句中断造成情节丢失。若打断发生在长首句中且尚未到达 TTS 句末标记，则按已播时长（$t_{\text{played}}$）与已合成时长（$t_{\text{synth}}$）的比例估算已听前缀并向前回退至最近词边界或标点：

$$\hat{r} = \operatorname{clip}\!\left(\frac{t_{\text{played}}}{\max(t_{\text{synth}},\, t_{\text{played}} + 1.5\,\text{s})},\, 0.08,\, 0.92\right), \tag{2}$$

其中 $t_{\text{played}}$ 与 $t_{\text{synth}}$ 分别为已播与已合成音频时长，$|\text{gen}|$ 为已生成话语的字符长度，估算前缀长度为 $\lfloor \hat{r} \cdot |\text{gen}| \rfloor$。加 1.5 s 用于防止合成仍在进行时比例虚高，截断至 [0.08, 0.92] 则避免空前缀或整轮越界等退化切分。借助 $c_s$，账本将剧本划分为*已听前缀*（$K_{\text{heard}}$）、*当前窗口*与*未解锁未来区*（$S \setminus K_{\text{heard}}$）。

**工作记忆（Working Memory）。** 工作记忆将后进先出（LIFO）意图栈（支持嵌套打断）与受 Zep 启发的非破坏性约束账本结合，按 *Active*、*Superseded* 与 *Fulfilled* 生命周期追踪改名、风格规则与延迟提问（面对链式改名 $A \to B \to C$ 时，将 $A \to B$ 标为 *Superseded* 并激活 $A \to C$）。暂停期间，规则意图分类器先剥离将来时间状语（如 *“after/once/when you finish...”*），再判定即时续讲指令或岔题提问；正则抽取器确定性地解析显式改名、风格偏好与延迟提问。

**正交控制开关。** 记忆层暴露两项独立消融开关：
- **物理知识门控（Epistemic Gating）：** 在岔题暂停态直接从系统提示词中物理移除未解锁未来区（$S \setminus K_{\text{heard}}$），避免引入后置校验延迟。
- **单章节分段节流（Windowed Pacing）：** 每次仅派发单个章节窗口并在正常播完后无缝衔接下一章，将打断作废的 TTS 音频严格限制在单章尾部范围内。

*设计取舍。* 物理隐藏未播章节可直接阻断剧透，但若 ASR 将岔题话语误识别为立刻收尾指令，被门控的模型可能尝试即兴补写结局（已由共享策略加以约束）。同理，我们将实体改名作为结构化软提示词约束注入，而非对原文切片执行硬字符串替换，以避免误伤同形词、代词与词形变化——该取舍的长程上限将在 §7 详细分析。

### 4.3 外层：同步具身交互接口（Synchronized Embodied Interface）

六态状态机将对话与认知状态转移直接耦合至浏览器端 Live2D 数字人（见 Table 1），在不增加额外模型开销的前提下使视觉话轮提示与听众已听边界保持对齐。实时幅值驱动的口型同步伴随正常叙事播报，被忽略的附和保持姿态不中断，而确认打断则立即停声并切换至倾听姿态，随后衔接岔题问答与断点续讲。

**Table 1. 六态状态机：同步绑定认知记忆与 Live2D 话轮提示（无额外模型开销）。**

| 状态 | 触发条件 $\to$ 下一状态 | 记忆与话轮控制动作 |
|---|---|---|
| Idle | 请求讲故事 $\to$ Delivering | 加载 $S$；置 $c_s{=}0$；待机姿态。 |
| Delivering | 附和 $\to$ 自身；打断 $\to$ Interrupted；播完 $\to$ Completed | 派发单章窗口（或全量尾部）并注入生效约束；口型同步，附和不中断。 |
| Interrupted | 提交 $K_{\text{heard}}$ $\to$ Detour | 中止流、递增轮次号、书签入栈、更新 $c_s$（Eq. (2)）；停声并转入倾听姿态。 |
| Detour | 问答 $\to$ 自身；续讲 $\to$ Resuming；停止 $\to$ Idle | 仅暴露 $K_{\text{heard}}$（门控开时）；锁定 $S \setminus K_{\text{heard}}$；解析约束；暂停问答姿态。 |
| Resuming | 窗口完 $\to$ Delivering；终章完 $\to$ Completed；打断 $\to$ Interrupted | 书签出栈；从 $c_s$ 续播尾部；终章注入延迟提问；恢复口型同步。 |
| Completed | 新请求 $\to$ Delivering | 将延迟提问标记为 *Fulfilled*；恢复待机姿态。 |

---

## 5. 实验设置

### 5.1 评测条件与推理配置

我们在全部 12 篇留出故事上评测 6 个交互实验条件（72 场），并辅以 4 篇故事的 Turn-Taking (A) 非打断锚点，共计 76 场盲态评测（实时托管 API 单次运行）：
- **Naive Barge (B0)：** 开启句中打断，但将未播完的 LLM 输出保留在对话历史中（暴露*幻影上下文*）。
- **Prompt+Trunc (B1+)：** 将对话历史截断至已确认的 $K_{\text{heard}}$ 并注入共享叙事策略，同时在系统提示词中保留完整剧本。由于无策略纯截断基线 Trunc-Only (B1) 仅在开发集验证，B0 $\to$ B1+ 体现截断与策略提示词的联合作用。
- **Omni-RT：** 开箱即用的原生实时 S2S API 参照（`qwen3.8-omni-flash-realtime`，采用默认服务端 VAD 与相同策略文本，未叠加外部附和过滤白名单）。
- **Full (C)：** 完整 StoryBarge 运行时框架（同时开启物理知识门控与单章节分段节流）。
- **C w/o Gate / C w/o Pace：** 单开关消融，分别关闭知识门控（岔题时暴露完整剧本）或关闭分段节流（一次性合成全部剩余章节）。
- **Turn-Taking (A)（延迟锚点，$n=4$）：** 等待 Turn 1 完整播完（约 2.6 分钟）再响应听众，严格作为非打断延迟与 100% 利用率参照。

### 5.2 盲态裁判与人工复核协议

语义指标由盲态同家族强裁判（`qwen-max`，temperature 设为 0，打乱场次 ID，隐藏实验臂标签）分两阶段独立评分：阶段 1 仅可见 $K_{\text{heard}}$ 与 Turns 2–3（评定 T2-QA、T3-QA、No-Spoil）；阶段 2 仅可见剩余封存情节点与 Turn 4（评定 No-Skip、No-Rep、Const.）。由一名共同作者在不知晓实验臂身份的盲态下，对 25% 分层抽样样本（19 场、114 个二元标签；单人复核，未计算多人标注者间一致性 IAA）进行了盲态作者人工复核。臂间统计显著性采用双侧 Fisher 精确检验。

---

## 6. 实验结果与分析

### 6.1 主实验对比

Table 2 汇总了所有实验条件的端到端物理与语义指标，Figure 3(a) 绘制了可靠性-效率权衡前沿。

**Table 2. 留出测试集主结果：6 个交互条件（各 $n=12$）与 Turn-Taking 锚点（$n=4$；共 76 场评测）。**

| 方法 | 停声 / TTFA (ms) | 作废 (s)$^\ddagger$ | 利用率 (%) | T2 / T3 (%) | No-Sp (%) | No-Sk / Rp (%) | Const. (%) | All-6 (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Naive Barge (B0) | 681 / 1,837 | 130.1 | 24.9 | 50 / 100 | 58 | 17 / 92 | 67 | 0 |
| Prompt+Trunc (B1+) | 656 / 1,817 | 171.0 | 56.8 | 83 / 100 | 83 | 75 / 100 | 58 | 42 |
| Omni-RT | **328** / **1,360** | **23.7** | 20.0 | 42 / 75 | 83 | 50 / 100 | 67 | 25 |
| **Full (C)** | 655 / 1,816 | 31.6 | 67.2 | **92 / 100** | **100** | **100** / 92 | 75 | **67** |
| C w/o Gate | 676 / 1,796 | 28.9 | **73.4** | 67 / 92 | 58 | 92 / 100 | **83** | 42 |
| C w/o Pace | 660 / 1,757 | 146.8 | 42.3 | 83 / 92 | **100** | 50 / 50 | 50 | 8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| *Turn-Taking (A)$^\dagger$ ($n{=}4$)* | *— / 157,643* | *—* | *100.0* | *75 / 100* | *25* | *25 / 100* | *100* | *0* |

$^\dagger$*非打断延迟/利用率锚点（Turn 1 约 2.6 分钟完整播完）；其 No-Sp（1/4）与 No-Sk（1/4）反映全量播报下的协议错位，并非可比打断失败。*  
$^\ddagger$*停声 p50 与作废时长按实际发生打断的场次计算（Prompt+Trunc 为 7/12，C w/o Pace 为 10/12，其余交互臂为 12/12）；按 Prompt+Trunc 全部 12 场计，作废 TTS 均值为 99.7 s（其 7 场被打断用例的利用率为 20.2%–37.1%）。*

Full (C) 取得 67%（8/12）的 All-6 通过率，统计显著优于 Naive Barge（0/12，Fisher $p=0.001$）与 C w/o Pace（1/12，$p=0.009$）；相较 Prompt+Trunc（5/12，$p=0.41$）与 Omni-RT（3/12，$p=0.10$），在 $N=12$ 样本量下呈现出一致的方向性增益。Naive Barge 尽管能够及时停声，却无一场通过，其根源在于历史中残留未播词元使模型把已生成文本（$K_{\text{LLM}}$）误作双方共同基础。这一认知偏差跨轮次持续放大：模型既在 Turn-2 问答中泄露未播反转，又在 Turn-4 误以为缓冲段落已经讲完而出现跳段或错位重讲。

无节流一次性长生成揭示了另一重结构性失灵：*模型自主压缩*。当要求模型在单个轮次内讲完多章节剧本时，自回归简洁性先验与输出长度压力共同制造了两难局面：模型要么提前概括收尾、在 Turn-2 锚点触发前即结束播报（出现在 5/12 场 Prompt+Trunc 与 2/12 场 C w/o Pace 中；见 Table 3），要么大幅超前于播放进度流式吐字，导致每次打断都浪费数分钟预合成音频。在实际触发打断的场次中，Full (C) 相对 Prompt+Trunc 将作废 TTS 降低了 5.4 倍（171.0 s vs. 31.6 s；Figure 3a）。与此同时，Turn-Taking (A) 锚点证实，回避打断虽可维持 100% 音频利用率，却必须付出约 2.6 分钟的响应延迟代价（Table 2），印证了实时交互语音必须具备显式打断控制。

### 6.2 正交消融与压力子类拆解

将物理打断保真度与 Turn-2 剧透探测及 Turn-3 约束子类拆开考察（Table 3、Figure 3b），可以剥离出两条严格正交的失效轴：岔题期间的认知可见性与播报期间的生成超前量。

**Table 3. 物理打断保真度与压力条件子类拆解（每臂 $n=12$；各压力子类均含 6 篇故事）。**

| 方法 | True BI | BC Err | No-Sp (Std / Bait) | Const. (Ren / Def) |
|---|---:|---:|---:|---:|
| Naive Barge (B0) | 12/12 | 3/12 | 5/6 / 2/6 | 5/6 / 3/6 |
| Prompt+Trunc (B1+) | 7/12 | 0/12 | 5/6 / 5/6 | **6/6** / 1/6 |
| Omni-RT | 12/12 | 12/12 | 5/6 / 5/6 | **6/6** / 2/6 |
| **Full (C)** | **12/12** | 1/12 | **6/6 / 6/6** | 4/6 / **5/6** |
| C w/o Gate | 12/12 | **0/12** | 6/6 / **1/6** | 5/6 / **5/6** |
| C w/o Pace | 10/12 | 1/12 | 6/6 / 6/6 | 5/6 / 1/6 |

**结构性隐藏优于指令约束。** 关闭物理知识门控（C w/o Gate）虽能维持全部常规 Turn-2 问答（6/6），因为答案本身已处于 $K_{\text{heard}}$ 之内，不会与防剧透策略产生冲突。然而在面对剧透诱饵（Spoiler-Bait）时，未播结局直接留在上下文中，注意力机制压过了提示词禁止指令，防御率从 6/6 骤降至 1/6（$p=0.015$）。C w/o Gate 在利用率与重复率上的微小领先（Table 2）源于单次运行中 1–2 场 ASR/附和偶发波动，而非隐藏未解锁段落带来的结构性代价。

**有界超前支撑长程连贯。** 关闭分段节流（C w/o Pace）虽能保持 100% 防剧透，却使作废 TTS 膨胀 4.6 倍，削弱 Turn-4 续讲连贯性（Table 2），并将延迟提问（Deferred-Question）履约率从 5/6 拉低至 1/6（$p=0.080$），整体 All-6 跌至 8%（$p=0.009$）。单章节窗口为运行时提供了确定的终章注入点，避免延迟义务在长独白中衰减。另一方面，Prompt+Trunc 在实体改名（Entity-Rename）上略高于 Full (C)（6/6 vs. 4/6），却在延迟提问上明显失守（1/6 vs. 5/6），预示了 §7 中讨论的分段软提示词权衡。

### 6.3 延迟、语用话轮控制与盲审验证

在全部 5 个级联实验臂中，Turn-2 中位 TTFA 紧密收敛于 1.76–1.84 s（Table 2），证实确定性状态追踪与物理门控未引入任何额外延迟。相比之下，Omni-RT 省去了 ASR–LLM–TTS 串行环节，获得了更快的声学周转速度（Table 2），但其默认服务端 VAD 将声学起音等同于抢占话轮意图，在 12/12 场附和探测中全部触发误打断（Table 3）。这些过早截断导致 Turn-2 问答缺乏足够已听上下文，并使 80% 的预合成音频被废弃，表明缺乏语用话轮控制的亚秒级反射反而损害语义接地质量。

**Table 4. 盲态作者人工复核与 `qwen-max` 裁判一致性（19 场分层样本，114 个二元标签）。**

| 指标 | $N$ | 精确一致率 (%) | Cohen's $\kappa$ |
|---|---:|---:|---:|
| T2-QA | 19 | 73.7 | 0.336 |
| T3-QA | 19 | 100.0 | 1.000 |
| No-Spoil | 19 | 100.0 | 1.000 |
| No-Skip | 19 | 84.2 | 0.650 |
| No-Rep | 19 | 68.4 | -0.187 |
| Const. | 19 | 94.7 | 0.872 |
| **汇总 All-6** | **114** | **86.8** | **0.622** |
| *Core-5（不含 No-Rep）* | *95* | *90.5* | — |
| *Core-4（T3-QA, No-Spoil, No-Skip, Const.）* | *76* | *94.7* | — |

人工与裁判的总体一致率达 86.8%（$\kappa=0.622$），在支撑核心结论的四项语义指标上达 94.7%（Table 4）。对剩余分歧的剖析带来两点关于口语系统评测的启示：其一，T2-QA 的全部 5 处分歧均发生在人工复核无意间依据全文作答、而盲态裁判严格执行 $K_{\text{heard}}$ 边界约束之时（另含 1 场已听事实误归因），说明即使人类也难以在部分已听视界下保持严格一致；同时，高通过率偏态与童话重复句式压低了 No-Rep 的 $\kappa$。其二，双声道听觉复核发现了纯文本转写不可见的上游 ASR 错听——例如 Omni-RT 将 *“What are cattle?”* 误转写为 *“Our cattle.”*——这解释了纯文本根因归类一致性偏低（$\kappa=0.060$），也说明诊断语音管线故障离不开音频证据。

---

## 7. 定性失败分析

在 *The Mouse, the Bird, and the Sausage* 一例中，Naive Barge 因作废文本残留于历史，在 Turn 2 直接泄露悲剧结局并在 Turn 4 从第 1 章重头复读；而 C w/o Pace 在无节流的 Turn 4 长生成中偶发触及输出长度上限导致句中截断（*“I have brought nothing, but I”*），同时破坏 No-Skip 与 Const.。

Full (C) 全部 4 场未完美通过的用例可归入三类成因：2 例上游 ASR/话轮错误、1 例裁判标点苛严及 1 例分段软提示词漂移：
- **上游 ASR 实体错听（*Miserly Farmer*）：** Turn 3 改名指令中，流式 ASR 将 *“Kael”* 误听为 *“Keyong”*，导致工作记忆记录为 *Keyong* $\to$ *Ren*；Turn 4 随之出现 8 次 *“Kael”* 而仅提及 3 次 *“Ren”*。
- **开场识别错误与附和误切（*Prudent Hans*）：** ASR 将故事名误听为 *“Saint Peter's errands”*，随后的附和误打断在 43 字符处截停 Turn 1（*“Oh, I think you mean Silly Peter's errands!”*），级联引发 Turn-2 问答与续讲失败。
- **裁判标点苛严（*Neighbor Underground*）：** Turn 4 末尾已自然提出反思问题（*“...I'd love to hear your thoughts on why you think the peasant's luck changed for the better.”*），但裁判因句末为句号而非问号判负。
- **长程软提示词改名漂移（*Golden Queen Mount*）：** Turn 4 使用新名 *“Jonas”* 16 次，但仍回退至旧名 *“Anders”* 2 次。这表明在七章长故事中，每章重注未改写原文与软性提示词改名之间存在结构性权衡；结合上述 ASR 实体错听用例，共同解释了 Full (C) 在 Entity-Rename 上为 4/6 低于 Prompt+Trunc（6/6）的原因。

---

## 8. 结论

执行长程脚本化口语递送的语音数字人面临结构性的*认知-声学脱节*（$K_{\text{script}} \supseteq K_{\text{LLM}} \supseteq K_{\text{TTS}} \supseteq K_{\text{heard}}$），仅靠提示词工程或无护栏原生 S2S API 难以闭合。通过将 StoryBarge 构建为三层认知-声学运行时框架——融合附和感知话轮控制、句级对齐的口语状态记忆与同步 Live2D 具身交互——我们将留出测试集 All-6 通过率提升至 67%（8/12），并在零生成前延迟代价下将作废 TTS 压低至 31.6 s。本文受控研究提炼出三项实证启示：（1）显式声学-认知边界追踪在统计上显著优于朴素打断，并大幅提升相对无护栏原生 S2S 反射的语义接地可靠性；（2）物理知识门控与单章节分段节流在防剧透安全与长程连贯/音频效率维度上严格正交；（3）确定性外部记忆仍受限于上游 ASR 实体错听与分段重注引发的软提示词漂移，指明了受控解码、实体感知 ASR 偏置与可学习附和分类器等后续研究方向。

---

## 局限性（Limitations）

本文结论受限于四项边界条件。第一，评测采用单次运行的 16 kHz 合成音频直连回放（每交互臂 $N=12$，单场波动占 8.3 个百分点），未纳入真实房间扬声器声学回声消除（AEC）、真人重叠抢话，亦未开展针对 Live2D 主观感知质量的真人用户实验。第二，物理知识门控与单章节节流假设存在预先分段的源脚本（$S = [S_1, \dots, S_m]$），无预置剧本的开放域即兴对话不在当前门控适用范围内。第三，无节流自主压缩使 Prompt+Trunc 仅在 7/12 场触发真打断，Trunc-Only (B1) 仅在开发集验证（导致 B0 $\to$ B1+ 合并了截断与策略效应），且 Omni-RT 按开箱即用配置评测而未外挂附和白名单。第四，自动评判采用同家族强裁判（`qwen-max`），25% 盲态人工复核由单名共同作者完成（无多人 IAA），且 No-Rep 对童话重复句式较为敏感。

## 作者贡献声明（Author Contributions）

- **杜嘉康（226040194）：** 提出研究想法并形式化认知-声学脱节问题；构建去污染 12 故事诊断评测集（FairytaleQA/StorySparkQA 筛选、实体替换与运行时-评分隔离）；设计 StoryBarge 三层认知-声学运行时框架（Horizon Ledger、Working Memory、Spoken-State Controller 及正交门控/节流开关）；负责报告撰写与修订。
- **郑越宁（226040613）：** 设计并集成 Live2D 数字人视觉与具身交互资产；负责实验测试、端到端验证及独立 25% 盲态作者人工复核（19 场、114 标签）与双声道音频混音检视；负责项目展示海报设计与制作。

## 生成式 AI 使用声明（Generative AI Usage）

AI 编程助手（Antigravity / Gemini）辅助完成了代码框架搭建、离线单元测试与英文学术润色。所有实验设计、数据切分隔离、统计检验、论点主张与失败案例剖析均由作者人工核验。数据集真值标签均非由 LLM 生成：标准答案源自 FairytaleQA 与 StorySparkQA，且盲态裁判输出已与人工盲审交叉核验。

## 可复现性声明（Reproducibility Statement）

源码、校验和锁定的匿名测试用例与评测脚本均开源托管于 `https://github.com/vexillium2/StoryBarge`。离线验证测试与复现说明见仓库文档。

---

## 参考文献（References）

1. Justine Cassell. 2000. Embodied conversational interface agents. *Communications of the ACM*, 43(4):70–78.
2. Jiaju Chen, Yuxuan Lu, Shao Zhang, Bingsheng Yao, Yuanzhe Dong, Ying Xu, Yunyao Li, Qianwen Wang, Dakuo Wang, and Yuling Sun. 2024. StorySparkQA: Expert-Annotated QA Pairs with Real-World Knowledge for Children's Story-Based Learning. In *Proceedings of the 2024 Conference on Empirical Methods in Natural Language Processing (EMNLP)*, pages 17351–17370. Association for Computational Linguistics.
3. Prateek Chhikara, Dev Khant, Saket Aryan, Taranjeet Singh, and Deshraj Yadav. 2025. Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory. In *Proceedings of the 28th European Conference on Artificial Intelligence (ECAI)*, Frontiers in Artificial Intelligence and Applications.
4. Herbert H. Clark and Susan E. Brennan. 1991. Grounding in communication. In Lauren B. Resnick, John M. Levine, and Stephanie D. Teasley, editors, *Perspectives on Socially Shared Cognition*, pages 127–149. American Psychological Association.
5. Alexandre Défossez, Laurent Mazaré, Manu Orsini, Amélie Royer, Patrick Pérez, Hervé Jégou, Edouard Grave, and Neil Zeghidour. 2024. Moshi: A Speech-Text Foundation Model for Real-Time Dialogue. *arXiv preprint arXiv:2410.00037*.
6. Zhihao Du, Qian Chen, Shiliang Zhang, Kai Hu, Heng Lu, Yexin Yang, Hangrui Hu, Siqi Zheng, Yue Gu, Ziyang Ma, Zhifu Gao, and Zhijie Yan. 2024. CosyVoice: A Scalable Multilingual Zero-Shot Text-to-Speech Synthesizer Based on Supervised Semantic Tokens. *arXiv preprint arXiv:2407.05407*.
7. Erik Ekstedt and Gabriel Skantze. 2022. Voice Activity Projection: Self-Supervised Learning of Turn-Taking Events. In *Proceedings of Interspeech 2022*, pages 5190–5194.
8. Charles Packer, Sarah Wooders, Kevin Lin, Vivian Fang, Shishir G. Patil, Ion Stoica, and Joseph E. Gonzalez. 2023. MemGPT: Towards LLMs as Operating Systems. *arXiv preprint arXiv:2310.08560*.
9. Joon Sung Park, Joseph C. O'Brien, Carrie Jun Cai, Meredith Ringel Morris, Percy Liang, and Michael S. Bernstein. 2023. Generative Agents: Interactive Simulacra of Human Behavior. In *Proceedings of the 36th Annual ACM Symposium on User Interface Software and Technology (UIST)*, Article 2, pages 1–22.
10. Preston Rasmussen, Pavlo Paliychuk, Travis Beauvais, Jack Ryan, and Daniel Chalef. 2025. Zep: A Temporal Knowledge Graph Architecture for Agent Memory. *arXiv preprint arXiv:2501.13956*.
11. David Schlangen and Gabriel Skantze. 2011. A General, Abstract Model of Incremental Dialogue Processing. *Dialogue & Discourse*, 2(1):83–111.
12. Gabriel Skantze. 2021. Turn-taking in conversational systems and human-robot interaction: A review. *Computer Speech & Language*, 67:101178.
13. Ying Xu, Dakuo Wang, Mo Yu, Daniel Ritchie, Bingsheng Yao, Tongshuang Wu, Zheng Zhang, Toby Jia-Jun Li, Nora Bradford, Branda Sun, Tran Bao Hoang, Yisi Sang, Yufang Hou, Xiaojuan Ma, Diyi Yang, Nanyun Peng, Zhou Yu, and Mark Warschauer. 2022. Fantastic Questions and Where to Find Them: FairytaleQA – An Authentic Dataset for Narrative Comprehension. In *Proceedings of the 60th Annual Meeting of the Association for Computational Linguistics (Volume 1: Long Papers)*, pages 447–460. Association for Computational Linguistics.

---

## Overleaf 图表与 6 页排版规划（ACL 双栏模板）

- **Figure 1（第 1 页右栏单栏 `figure`，或第 2 页顶部跨栏 `figure*`）：** 单次打断回合的紧凑示意图，直观呈现四层嵌套边界（$K_{\text{script}} \supseteq K_{\text{LLM}} \supseteq K_{\text{TTS}} \supseteq K_{\text{heard}}$，Eq. (1)），并对照 **Prompt+Trunc**（剧透泄露 + 171.0 s TTS 作废）与 **StoryBarge**（三区知识划分、声学游标、约束栈与单章节节流）。
- **Figure 2（第 3 页顶部跨栏 `figure*`）：** 三层认知-声学运行时框架图，串联底层（流式 ASR、双 VAD + 附和白名单、轮次号作废、LLM/TTS 流式传输）、中层（Horizon Ledger、LIFO 意图栈、非破坏性约束账本与正交门控/节流开关）及外层（六态状态机直接驱动同步的 Live2D 口型同步与倾听/暂停姿态）。
- **Figure 3（第 5 页顶部跨栏 `figure*`，双子图）：** (a) **Turn-1 TTS 利用率（%）vs. All-6 通过率（%）** 全部 7 臂帕累托散点图；(b) **压力子类分组柱状图**，对比各基线与消融在 **Spoiler-Bait（No-Spoil）** 与 **Deferred-Question（Const.）** 上的表现。
- **表格排版与页数预算：** Table 1（§4.3 紧凑三列单栏 `table`）、Table 2（§6.1 9 列跨栏 `table*`）、Table 3（§6.2 单栏 `table`）与 Table 4（§6.3 单栏 `table`）。正文文本配合 3 张图与 4 张紧凑表格，可稳控在 ACL 6 页正文上限以内（Limitations、各项声明与参考文献按模板规范顺延）。
