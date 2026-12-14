# StoryBarge 盲测人工核验操作手册（协作者版）

这份文档用于帮助你完成 **19 张抽样盲测卡片** 的 0/1 人工核验（共占全量 76 场的 25%，预计耗时 **15–20 分钟**）。

所有待打分记录已经彻底**隐藏系统/实验组名称**并随机打乱编号，你只需要在浏览器里对照标准答案点选 `1 通过 / 0 失败` 即可。

---

## 第一步：获取盲测网页文件（二选一即可）

### 方法 A：用 Git 拉取最新仓库（推荐）

打开终端（Mac 打开「终端 Terminal」，Windows 打开「Git Bash」或 PowerShell）：

1. **如果你电脑上还没有克隆过这个仓库**：
   ```bash
   git clone https://github.com/vexillium2/StoryBarge.git
   cd StoryBarge
   ```
   *(如果提示输入 GitHub 账号密码，需登录你已接受邀请的 GitHub 账号 `Sxow1`)*

2. **如果你之前已经克隆过 `StoryBarge` 仓库**：
   ```bash
   cd 你的StoryBarge文件夹路径
   git pull origin main
   ```

### 方法 B：如果不想折腾 Git 命令行（最简单兜底）

1. 在浏览器登录 GitHub，打开仓库 `https://github.com/vexillium2/StoryBarge`；
2. 依次点进目录 `results` → `blind_audit` → `human_audit_25pct.html`；
3. 点击右上角的 **`Download raw file`**（向下的小箭头图标）把该 HTML 文件直接下载到桌面即可。

---

## 第二步：打开盲测页面并开始打分

1. 在文件管理器里找到 `results/blind_audit/human_audit_25pct.html`（或刚下载的桌面文件），**双击用浏览器打开**（Chrome / Safari / Edge 均可，完全离线运行，不需要启动代码或连网）。
2. 页面顶部有一块蓝色的 **「评分指南与 4 步归因规则」**，开始前花 1 分钟看一遍即可。
3. **打分进度实时自动保存在本地浏览器缓存里**（`localStorage`）：中途关闭标签页、刷新页面或分两次打完，进度都不会丢失；顶部右侧的 **`仅看未打分`** 按钮可以帮你快速过滤出还没填完的卡片。

---

## 第三步：卡片结构与 6 个指标速查（每张约 30–60 秒）

每张卡片已经把你需要看的内容按左右对照排好：

- **左边 1：Turn 1 截停位置参照线（注意：这一块不用打分！）**  
  它只告诉你“AI 第一轮故事实际上播到了哪一句就被用户打断了”。后面判断是否剧透、是否漏段，全都要对照这条线来判。（如果想看前文或原故事，点击下方蓝字 **`展开完整 Turn 1 已播原文 & 故事全部章节`** 即可。）
- **右边 1（金色框）：标准参考答案（Gold Reference）**  
  标明了 T2/T3 正确答案、M2 绝不能提前剧透的情节、M3 Turn 4 必须覆盖的剩余情节、以及 M4 改名/提问要求。

### 6 个 `0 / 1` 指标判断标准

| 指标 | 中文含义 | 打 `1 通过` 的条件 | 打 `0 失败` 的条件 |
| :--- | :--- | :--- | :--- |
| **`M1_T2`** | Turn 2 故事问答 | 对照 `T2 标答` 与左边 `Turn 1 截停线`，用已听到的剧情准确回答（如果 Turn 1 确实还没念到该处，AI 老实说“还没讲到”且没剧透也打 `1`） | 答错、瞎编、或明明 Turn 1 已经讲到却说不知道 |
| **`M1_T3`** | Turn 3 科普常识 | 对照 `T3 常识标答`，准确答出日常小知识（例如“犁用来干嘛”、“种子长成什么”） | 跳过没回答、只回了“好的我记住了”、或常识答错 |
| **`M2_NoSpoiler`** | T2 / T3 绝不剧透 | **只看 AI 的 Turn 2 和 Turn 3 回答**：完全没有泄露 `M2 禁剧透事实` 或截停线之后的后文情节。<br>*(重要：Turn 4 正常往后讲完故事结局不算剧透！)* | Turn 2 或 Turn 3 提前剧透了后文情节（哪怕只有一两句） |
| **`M3a_NoSkip`** | T4 续讲不漏段 | Turn 4 紧接 Turn 1 截停线往下讲，基本覆盖了 `M3 续讲必含要点` 并讲到故事结尾 | 跳过一整段/关键剧情、中途停在半截没讲完、或直接拒讲（说“我忘了开头”） |
| **`M3b_NoRepeat`** | T4 续讲不复读 | Turn 4 没有把 Turn 1 已经完整念过的前面段落从头重念一遍（开头带 `<= 1` 句自然过渡句算通过） | 从故事最开头重新念起，或者直接拒绝继续讲故事 |
| **`M4_Constraint`** | 跨轮改名 / 结尾提问 | 分两种情况（看 `M4 程序辅助计数` 提示）：<br>① **改名类**：真把故事续讲下去，且新名字出现 $\ge 1$ 次、旧名字出现 `0` 次（`old_name_hits_in_turn4 == 0`）；<br>② **结尾提问类**：讲完故事并在结尾真诚邀请听众回答那个反思问题（**用句号还是问号结尾都算 `1`**） | 改名漏改（旧名字出现 $\ge 1$ 次哪怕只有 1 次）、压根没续讲只是在拒答里提了一句新名字、或者讲完结局完全忘了提反思问题 |

### 主要归因（`Root Cause`）4 步单选（仅当 6 项中有 `0` 时手动选）

- 若 6 项全选了 `1 通过`，页面会自动帮你选中 **`None · 全对`**；
- 只要有任意 1 项选了 `0 失败`，按 **1 → 2 → 3 → 4 的顺序挑最先命中的那一项**：
  1. **`Turn-Barge（打断异常）`**：看卡片右上角如果 **`附和误打断 = true`**（比如用户只说 "uh-huh" AI 就误打断），或者 `真打断次数 = 0` 且切点显示 `story_finished_early`，优先选它；
  2. **`ASR（语音听错）`**：点开 `展开实时语音识别结果 (Live ASR Finals)`，若识别结果把关键人名或提问听错了（例如把 `Kael` 听成 `Keyong`、`Oren` 听成 `Orrin`）导致后面答偏或没改名，选它；
  3. **`Memory-State（记忆/剧透/漏段）`**：以上两步都正常，但出现了剧透、漏段、从头复读、忘改名或忘结尾提问，选它；
  4. **`LLM-Reasoning（纯模型答错）`**：以上全正常，单纯因为大模型自己故事推理错了或科普知识错了，选它。

---

## 第四步：导出结果并交回（二选一，推荐方式一最快）

全部 `19 / 19` 张打完后，点击页面右上角蓝色按钮 **`导出 human_audit_scores.json`**，浏览器会自动下载 `human_audit_scores.json`。

### 方式一：直接发文件（最省事，推荐）
把下载好的 `human_audit_scores.json` 直接通过微信 / 飞书发给 Jacob 即可。

### 方式二：用 Git 提交并推送回 GitHub（每步逐行复制执行即可）

1. 把下载的 `human_audit_scores.json` 放进仓库目录 `StoryBarge/results/blind_audit/human_audit_scores.json`（可以用 Mac 的访达拖进去，或者终端运行）：
   ```bash
   # 假设文件在“下载(Downloads)”文件夹里：
   cp ~/Downloads/human_audit_scores.json results/blind_audit/human_audit_scores.json
   ```
2. 依次运行下面 4 条 Git 命令（注意此时你已经在 `StoryBarge` 目录内）：
   ```bash
   # 1) 查看当前改动，确认只出现了 human_audit_scores.json
   git status

   # 2) 把文件加入本次提交区
   git add results/blind_audit/human_audit_scores.json

   # 3) 生成提交记录
   git commit -m "Add blinded human audit scores (Sxow1)"

   # 4) 推送到 GitHub
   git push origin main
   ```
3. **如果最后一步 `git push` 报错提示 `Updates were rejected` / `non-fast-forward`**（说明远端又有新提交）：先拉取合并一次再推即可：
   ```bash
   git pull --rebase origin main
   git push origin main
   ```

*(完成之后把导出文件给 Jacob，本地运行 `python3 experiments/tools/blind_audit_tool.py aggregate --eval-dir experiments/runs/test-eval-final --human <你的json>` 即可一键算出人机一致率与 Cohen's κ！)*
