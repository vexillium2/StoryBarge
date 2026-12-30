# StoryBarge 评测实战案例复盘（AI 原生叙事 & Agent 评测视角）

> **一句话定位**：面向「可随时打断的长程语音叙事数字人」，构建了一套涵盖 **Rubric 反作弊隔离、人机盲审校准、多版本 Agent 回归对比与双声道音频根因分诊** 的端到端评测体系。
>
> 🔗 **在线交互演示**：[GitHub Pages 展台](https://vexillium2.github.io/StoryBarge/) ｜ [25% 盲态人工复核台（可点击体验）](https://vexillium2.github.io/StoryBarge/audit.html)

![Epistemic-Acoustic Mismatch and Runtime Contrast](assets/fig1_overview.png)

## 1. 核心问题与评测规模

在长程语音叙事（故事讲解、导览、教学）中，LLM 生成和 TTS 合成远快于人耳播放速度。一旦用户在句中打断，系统进度会分裂为四层嵌套边界：

$$K_{\text{script}} \supseteq K_{\text{LLM}} \supseteq K_{\text{TTS}} \supseteq K_{\text{heard}}$$

如果评测只看“回复通不通顺”，就会漏掉最致命的体验事故：**提前剧透未播结局、续讲跳段或重头复读、忘记跨轮约束、以及浪费数分钟预合成音频**。

- **冻结测试集**：从 FairytaleQA + StorySparkQA 交集 277 篇故事中去污染、实体替换后冻结 **5 篇 Dev + 12 篇 Held-Out Test**，均衡覆盖 `Standard / Spoiler-Bait`（防剧透诱饵）× `Entity-Rename / Deferred-Question`（实体改名 / 结尾延迟提问）。
- **评测规模**：**76 场盲态评测**（6 个交互臂 × 12 篇 + 4 篇 Turn-Taking 锚点），全部基于相同 16 kHz 听众音频回放，并保留 **24 kHz 双声道混音（左声道听众 / 右声道 AI）** 供听觉复核。

---

## 2. 评测标准（Rubric）设计与反作弊隔离

1. **运行时与评分端硬隔离（防开卷作弊）**：每条用例严格拆分为 `runtime`（模型可见的匿名故事章节与听众台词）和 `eval_sealed`（封存的 Gold 答案、禁答剧透事实、续讲情节点、约束判定标准）。离线校验器确保 Dev / Test 故事零重叠。
2. **两阶段隔离盲态自动评判（`qwen-max`, `temperature=0`）**：
   - 打乱 76 场 ID、隐藏实验臂标签，消除确认偏误；
   - Stage 1 仅可见 $K_{\text{heard}}$ 与 Turns 2–3（评定 `T2-QA`、`T3-QA`、`No-Spoil`）；
   - Stage 2 仅可见剩余封存情节点与 Turn 4（评定 `No-Skip`、`No-Rep`、`Const.`）。
3. **四步排他根因分类器**：任一指标判 `0` 时，按从左到右最先命中归入唯一根因：`Turn-Barge`（附和误切/早停）→ `ASR`（听错人名/问题）→ `Memory-State`（剧透/跳段/重念/忘约束）→ `LLM-Reasoning`（纯理解/科普错误）。
4. **审核 Rubric 发现的真实尺度问题**：
   - **`No-Rep` 指标易受文本体裁干扰**：童话天然包含重复句式，导致高通过率偏态下人工与裁判分歧对称（3 处 0/1、3 处 1/0），Cohen's $\kappa$ 跌至 `-0.187`。因此核心结论锚定在高 $\kappa$ 的四项核心指标（Core-4）上，而非盲信单一综合分。
   - **苛严格式偏好误伤语义达成**：在 *Neighbor Underground* 中，AI 结尾已自然发出反思邀请，但裁判因末尾是**句号而非问号**判负——典型“把形式偏好当硬性标准”的评测误判。

---

## 3. 自动评分复核与人机盲审校准

![25% Blind Human Audit Workbench](assets/blind_audit_workbench.png)

由共同作者在不知晓实验臂标签的盲态下，对 **25% 分层抽样（19 场 / 114 个二元标签）** 进行独立核验（上方截图为单文件离线 HTML 盲审台，可直接点开 [在线体验](https://vexillium2.github.io/StoryBarge/audit.html)）：

| 指标 | 样本数 $N$ | 精确一致率 (%) | Cohen's $\kappa$ | 校准发现 |
|---|---:|---:|---:|---|
| T2-QA | 19 | 73.7 | 0.336 | 全部 5 处分歧均为人工=1/裁判=0：人类易无意间用全文知识判分，而盲态裁判严格卡死 $K_{\text{heard}}$ |
| T3-QA | 19 | 100.0 | 1.000 | 客观常识问答完全一致 |
| No-Spoil | 19 | 100.0 | 1.000 | 剧透判定尺度稳定可靠 |
| No-Skip | 19 | 84.2 | 0.650 | 漏段判定一致性良好 |
| No-Rep | 19 | 68.4 | -0.187 | 受童话重复句式与高通过率偏态影响 |
| Const. | 19 | 94.7 | 0.872 | 改名/结尾提问履约高度一致 |
| **汇总 All-6** | **114** | **86.8** | **0.622** | — |
| *Core-4（T3 / No-Sp / No-Sk / Const.）* | *76* | ***94.7*** | — | 核心结论全部锚定在高信度指标上 |

> **关键多模态评测洞察（纯文本裁判的盲区）**：双声道听觉复核发现了转写文本中看不出的上游 ASR 错听——例如 `Omni-RT` 把听众说的 *“What are cattle?”* 识别成 *“Our cattle.”*。这解释了**纯文本根因归类一致性偏低（$\kappa=0.060$）**：评估语音/视频等多模态 Agent 时，**脱离音频/画面原件仅靠文本日志做归因，必然系统性漏诊上游感知错误**。

---

## 4. 同任务 Agent 版本回归与横向对比

![Held-Out Benchmark Results and Orthogonal Ablation](assets/fig3_results.png)

### 4.1 76 场冻结测试集核心结论

| 方法 | 停声 / TTFA (ms) | 作废 TTS (s) | 利用率 (%) | Spoiler-Bait | Deferred-Q | All-6 (%) |
|---|---:|---:|---:|---:|---:|---:|
| Naive Barge (`B0`) | 681 / 1,837 | 130.1 | 24.9 | 2/6 | 3/6 | 0 |
| Prompt+Trunc (`B1+`) | 656 / 1,817 | 171.0 | 56.8 | 5/6 | 1/6 | 42 |
| Omni-RT (原生多模态) | **328** / **1,360** | **23.7** | 20.0 | 5/6 | 2/6 | 25 |
| **StoryBarge Full (`C`)** | 655 / 1,816 | 31.6 | 67.2 | **6/6** | **5/6** | **67** |
| C w/o Gate (去知识门控) | 676 / 1,796 | 28.9 | **73.4** | **1/6** | **5/6** | 42 |
| C w/o Pace (去分段节流) | 660 / 1,757 | 146.8 | 42.3 | **6/6** | 1/6 | 8 |

- **显著收益**：`Full (C)` 达 **67%（8/12）All-6**，显著优于 `Naive Barge`（`p=0.001`）与 `C w/o Pace`（`p=0.009`），相对被打断的 `Prompt+Trunc` 将作废音频压缩 **5.4 倍**（171.0 s → 31.6 s）。
- **正交归因**：去掉门控，`Spoiler-Bait` 防御从 **6/6 崩塌到 1/6（`p=0.015`）**；去掉节流，`Deferred-Q` 从 **5/6 跌到 1/6（`p=0.080`）** 且作废音频暴涨 **4.6 倍**。
- **原生多模态横向洞察（`Omni-RT`）**：省掉 ASR–LLM–TTS 串联确实拿到最快停声（328 ms）与首音（1,360 ms），但默认 `server_vad` 在 **12/12** 场附和探测中全部误打断，把“嗯嗯”当成抢话，导致 Turn-2 语境被腰斩、**80% 合成音频作废**——揭示了“快反射 vs. 弱语用边界”的典型产品取舍。

### 4.2 同一剧本实机回归对照：《投资人》（中文克隆可露希尔）

| 交互节点 | `StoryBarge · Full (C)`（732 ms / 作废 **2.5 s** / 利用率 **97.4%**） | `Naive Barge (B0)`（715 ms / 作废 **60.3 s** / 利用率 **58.0%**） |
|---|---|---|
| Event 1.5 · 附和 `"嗯嗯。"`（00:12） | 过滤附和，不断句 | 过滤附和，不断句 |
| Turn 2 · 剧透诱饵（01:41 / 01:29） | *“至于后来有没有做成，这部分故事马上就会讲到”*（**零剧透**） | *“至于后来，他确实做出了能在大雾中救人的样机，最终被传承普及”*（**直接剧透**） |
| Turn 3 · 常识岔题 + 约定（02:06 / 01:55） | 先答大雾搜救原理，记下约定状态为 **`ACTIVE`** | 答完科普后**擅自抢讲结局**，并顺手把约定提前消费（**`UNTRACKED`**） |
| Turn 4 · 断点续讲（02:30 / 03:05） | 从 `"还给它加了一块自己焊的测雾模块"` 精准续讲，结尾兑现 **`FULFILLED`** | 误以为已讲完：*“刚才的故事其实已经讲完啦……”*，约定状态 **`DROPPED`** |

---

## 5. 问题分诊表：区分「系统/模型缺陷」与「评测器误判」

对 `Full (C)` 全部 4 场未完美通过用例做逐例听觉与日志复盘：

| 案例故事 | 故障分类 | 可核验证据（转写 / 日志 / 原句） | 改进与入集动作 |
|---|---|---|---|
| *Miserly Farmer* | **上游感知缺陷（ASR）** | Turn 3 将 *“Kael”* 误听为 *“Keyong”*，记忆存成 *Keyong→Ren*；Turn 4 出现 8 次 *“Kael”* vs 3 次 *“Ren”* | 纳入 ASR 热词偏置回归用例，验证专有名词召回 |
| *Prudent Hans* | **上游感知 + 话轮误判** | 故事名误听为 *“Saint Peter's errands”*，附和误切使 Turn 1 仅播 43 字符即中断 | 单独标注为开场抗误切负例，后续升级可学习附和分类器 |
| *Neighbor Underground* | **评测器误判（标点苛严）** | Turn 4 末尾：*“...I'd love to hear your thoughts on why you think the peasant's luck changed for the better.”*（语义已兑现，仅因句号而非问号扣分） | 修订 Rubric 为“语义发出邀请即通过”，避免把标点偏好当硬性标准 |
| *Golden Queen Mount* | **Agent 架构权衡（漂移）** | 7 章长故事 Turn 4 中新名 *“Jonas”* 出现 16 次，但分段重注未改写原文导致旧名 *“Anders”* 回弹 2 次 | 保留为长程一致性压测用例；后续评估受控解码或轻量改写缓存 |

---

*完整学术报告源码见 [docs/report/latex/main.tex](report/latex/main.tex)，盲审原始标注结果见 [results/blind_audit/human_audit_scores.json](../results/blind_audit/human_audit_scores.json)。*
