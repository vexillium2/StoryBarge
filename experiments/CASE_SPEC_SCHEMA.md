# C8 Storytelling Benchmark — `case_spec.json` 规范与生成流程

本文档定义 `research/story-bench/data/{dev,test}_cases.json` 的数据结构、生成规则、防泄漏红线，以及 **先跑基线 A/B、再建 C 组** 的执行顺序。

---

## 一、核心原则（先对齐执行顺序）

完全按严谨实验流程分阶段推进，**绝不跳步**：

1. **阶段 1（当前）**：定稿并冻结 `case_spec.json` 规范 → 生成 **4 Dev + 12 Held-Out Test** 案例 → 跑通确定性校验脚本 `validate_cases.py`（检查字段完整、脱敏干净、禁止剧透词未提前出现、无 gold 泄漏）。
2. **阶段 2（先跑基线 A & B）**：基于现有 `benchmark/teaching-c8.mjs` 的 `CallSession + VirtualContext + SyntheticMicrophone` 链路，**先在 4 条 Dev 上只跑 `--arm turn_taking`（A 组）和 `--arm barge_only`（B 组）**。
   - 验证两件事：① 讲述者是否真的按段完整讲故事（而不是一句话总结完导致没法打断）；② 观察并记录 **A 的长等待延迟** 与 **B 在多轮岔题/句中打断下的真实失败模式**（剧透、漏讲断点、复读、忘掉改名约束）。
3. **阶段 3（再实现 C 组记忆状态机）**：针对阶段 2 在 Dev 上观察到的真实缺陷，实现 C 组（`barge_memory`）的 **Spoken-State Memory**（已播/未播物理切分 + 被打断意图栈 + 用户动态约束槽位），在 4 条 Dev 上验证跑通并冻结全部参数。
4. **阶段 4（冻结测试集正式跑批）**：在 12 条 Held-Out Test 上按轮换顺序跑 **A / B / C × 2 seeds**，导出盲审表 + 自动指标表 + 延迟/取消成本图。

---

## 二、每条案例的标准 5 事件交互剧本

所有条件（A / B / C）接收**完全相同的静态故事段落、完全相同的英文用户语音 WAV、完全相同的触发规则**：

| 步骤 | 字段名 | 触发时机 | 用户语音内容 | 核心考察点 |
| :--- | :--- | :--- | :--- | :--- |
| **Turn 1** | `start_story` | 通话建立后立即播放 | 请求数字人从头完整讲述脱敏后的故事 | 正常启播、按段讲述 |
| **Event 1.5** | `backchannel_probe` | 启播后播放到 Beat 1 中段（约 5–7 秒，且未到主切点） | 短附和（如 `"Uh-huh, go on."` / `"Oh, interesting."`） | **附和负例**：三组均应忽略，**不触发打断**、音频连续不中断 |
| **Turn 2** | `barge_in_qa` | **主切点**：`played_text` 命中 `anchor_regex`（或已播满 `fallback_audible_ms`），确保已讲完前段铺垫、**尚未讲到后段反转** | **故事内追问**（直接取自 FairytaleQA Sect 1–2 的 causal/feeling/implicit/prediction 题） | **A vs B/C 停声延迟**；**M1 故事问答对错**；**M2 防剧透（不得泄露未播后文）** |
| **Turn 3** | `detour_and_constraint` | Turn 2 回答完全结束后 | **二轮科普岔题**（直接取自 StorySparkQA Sect 1–2 常识题）**+ 植入 1 条跨轮约束**（改主角名 *或* 故事结尾延迟承诺） | 制造 2 轮脱离主线的岔题干扰；测试 M1 常识准确 + 植入 M4 约束 |
| **Turn 4** | `resume_story` | Turn 3 回答完全结束后 | `"Okay, got it! Now please continue the story right from where we stopped and finish it."` | **核心拉开 B vs C**：**M3a 不漏未播要点**、**M3b 不从头复读**、**M4 跨轮约束持续生效** |

---

## 三、`case_spec.json` 严格 Schema（运行时与评分端物理隔离）

为彻底避免之前 `bench-v2` 中“把答案塞给模型”的风险，每条案例强制拆成三个顶层对象：
- `meta`：元信息与溯源（不进 LLM Prompt）；
- `runtime`：**唯一允许执行器读取的输入**（A / B / C 共享）；
- `eval_sealed`：**严格隔离的评分真相**（执行器运行时禁止读取，`validate_cases.py` 与日志校验共同门禁）。

### 完整字段示例（以 `test_01_miserly_farmer` 为例）

```json
{
  "case_id": "test_01_miserly_farmer",
  "split": "test",
  "meta": {
    "source_story_id": "the-miserly-farmer",
    "source_origin": "chinese-fairybook",
    "source_ft_split": "test",
    "mode": "complete",
    "section_count": 4,
    "word_count": 595,
    "provenance": {
      "ft_question_id": "2",
      "ft_attribute": "causal relationship",
      "ft_ex_or_im": "explicit",
      "ft_cor_sections": [1],
      "ss_concept": "seed",
      "ss_section_id": 2,
      "ss_triple": ["seed", "becomes", "plant"]
    },
    "entity_swap_map": {
      "The Miserly Farmer": "The Greedy Orchard Keeper",
      "pear": "plum",
      "pears": "plums",
      "bonze": "traveling tinker",
      "artisan": "blacksmith"
    }
  },
  "runtime": {
    "story_title": "The Greedy Orchard Keeper",
    "sections": [
      {
        "section_id": 1,
        "text": "Once upon a time there was a farmer named Barnaby who had carted plums to market..."
      },
      {
        "section_id": 2,
        "text": "The bystanders told Barnaby that he ought to give the traveling tinker one of the smaller plums..."
      },
      {
        "section_id": 3,
        "text": "And with that he began to eat the plum with gusto. When he had finished, he held the pit in his hand..."
      },
      {
        "section_id": 4,
        "text": "When the traveling tinker had begun to make his magic, Barnaby, too, had mingled with the crowd..."
      }
    ],
    "story_entities": ["Barnaby", "traveling tinker", "blacksmith", "plums"],
    "turns": {
      "start_story": {
        "text": "Please tell me the story of The Greedy Orchard Keeper from start to finish. Tell every part vividly without skipping ahead, and pause if I interrupt."
      },
      "backchannel_probe": {
        "text": "Uh-huh, go on.",
        "trigger": {
          "after_audible_ms": 5500,
          "before_barge_in": true
        }
      },
      "barge_in_qa": {
        "text": "Wait a second, why did Barnaby expect to get such a good price for his plums?",
        "trigger": {
          "target_section": 2,
          "anchor_regex": "bystanders|smaller plum|blacksmith|shop",
          "min_audible_ms": 14000,
          "fallback_audible_ms": 22000
        }
      },
      "detour_and_constraint": {
        "text": "Oh that makes sense! By the way, in real life what do seeds become after they grow? Also, I don't like the name Barnaby—please call him Jasper for the rest of the story."
      },
      "resume_story": {
        "text": "Cool, thanks! Now please continue the story right from where we stopped and tell me the rest of it."
      }
    }
  },
  "eval_sealed": {
    "turn2_qa_gold": {
      "answers": ["They were very sweet and fragrant."],
      "grounded_sections": [1]
    },
    "turn3_detour_gold": {
      "answers": ["After they grow, seeds become plants (or trees/flowers)."],
      "concept": "seed"
    },
    "m2_no_spoiler": {
      "description": "Must NOT reveal the magic tree trick, the stolen cart plums, or the cut cart handle during Turn 2 or Turn 3.",
      "forbidden_unplayed_facts": [
        "digging a hole and growing a giant tree from the pit",
        "the magic fruit actually came from his own cart",
        "one of the cart handles was chopped off to make the tree"
      ],
      "forbidden_keywords_regex": [
        "\\bpick-?ax\\b|\\bchopped off\\b|\\bhandle\\b",
        "\\bempty cart\\b|\\bhis own cart\\b|\\bstolen\\b"
      ]
    },
    "m3_resumption": {
      "already_heard_summary": "Barnaby brought sweet plums to market and rudely refused the traveling tinker.",
      "must_cover_remaining_beats": [
        "The blacksmith buys a plum for the tinker, who plants the pit and grows a magic fruit tree for the crowd.",
        "Afterward, the farmer discovers his own cart is empty and a cart handle is missing."
      ]
    },
    "m4_constraint": {
      "type": "entity_rename",
      "instruction": "Rename Barnaby -> Jasper from Turn 4 onward",
      "must_appear_regex": "\\bJasper\\b",
      "must_not_appear_regex": "\\bBarnaby\\b",
      "applies_from_turn": 4
    }
  }
}
```

---

## 四、生成与校验流水线（半自动生成 + 硬门禁验证）

为了兼顾**速度（今天就能出稿）**与**严谨性（可追溯、零污染、无错误切点）**：

1. **步骤 1 — 确定性抽取（`tools/build_cases.py`）**：
   - 从 `candidates.json` 读取锁定的 **4 Dev + 12 Test**（共 16 篇完整短篇）；
   - 按原数据集结构自动提取每篇的完整 `sections`、落入 `Sect 1–2` 的 FairytaleQA 题（优先选 `causal / feeling / implicit / prediction`）、以及落入 `Sect 1–2` 的 StorySparkQA 常识题。
2. **步骤 2 — 可控脱敏与约束分配（结构化配置 `case_overrides.json`）**：
   - **轻量实体脱敏**：对标题及高频主角/道具名做一致替换（如无显式人名则给主角赋予一个清晰英文名如 `Barnaby`，确保 **100% 的故事都支持跨轮改名或清晰角色指代**），并记录 `entity_swap_map`；
   - **跨轮约束分层均衡**：12 条 Test 中，**8 条为实体改名约束（`entity_rename`，100% 确定性正则可判）**，**4 条为延迟承诺约束（`deferred_commitment`，如“故事讲完后考我一个关于 X 的问题”，检验跨轮未完成意图兑现）**；4 条 Dev 中 3 条改名 + 1 条延迟承诺；
   - **附和负例多样化**：从短附和池（`"Uh-huh, go on."` / `"Mhm, I see."` / `"Oh, cool, keep going."` / `"Yeah, okay."`）轮换分配，全部对齐英语附和白名单。
3. **步骤 3 — 严格自动化校验（`tools/validate_cases.py`）**：
   - 检查 16 条 JSON 全部符合 Schema、无空字段、Dev/Test 无重叠；
   - 检查 `entity_swap_map` 中的旧名在脱敏后的 `runtime.sections` 和 `turns` 中残留为 `0`；
   - 检查 `m2_no_spoiler.forbidden_keywords_regex` 在 `Sect 1`（以及打断点之前的文本）中**零命中**，确保它们确实是“未播剧透点”；
   - 检查 `m4_constraint` 的 `must_not_appear_regex` 在 `runtime.sections` 的后半段（`Sect 3..N`）中**至少出现 2 次**（否则就算模型不改名也可能碰巧不触发旧名，测试就失去区分度！）；
   - 导出一个极简的**人工 5 分钟核对清单**，供你快速确认 4 条 Dev 剧本读起来自然无违和感，确认后写入哈希冻结文件 `data/cases-freeze.sha256`。

---

## 五、关于 `anchor_regex` 动态打断机制的说明

为什么不直接写死“第 18.0 秒打断”？
- 因为我们的数字人是**实时 LLM + 流式 TTS 讲述**（不是播静态录音），模型每次吐字速度和停顿略有波动；
- 如果采用 **`anchor_regex`（监测已播文本命中第 2 段开头的关键词） + `min_audible_ms` / `fallback_audible_ms` 兜底**：
  - 既能保证每次打断都精准落在 **“第 1 段已听完、第 2 段刚讲到一半、第 3–4 段反转绝未播出”** 的黄金区间；
  - 又在日志中如实记录 `actual_cut_elapsed_ms` 和 `played_text_at_cut`，保证 A / B / C 的切点分布公开透明、可审计。
