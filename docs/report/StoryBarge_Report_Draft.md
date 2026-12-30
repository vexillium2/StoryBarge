# StoryBarge: A Layered Cognitive–Acoustic Harness for Real-Time Interruptible Digital-Human Delivery

**Course**: CSC5051 / CSC6052 / MDS5110 Natural Language Processing — Final Project (Track C8: Speech-to-Speech Digital Human)  
**Authors**: Jiakang Du (226040194), Yuening Zheng (226040613) | **Email**: `vexillium.k@gmail.com`  
**Repository**: `https://github.com/vexillium2/StoryBarge`

---

## Abstract

Speech-driven digital humans performing long-form scripted delivery—such as interactive tutoring, museum guiding, and storytelling—must handle mid-sentence interruptions (*barge-in*). Because streaming generation and synthesis outpace acoustic playback, model knowledge and buffered audio drift ahead of what the listener actually heard. Consequently, prompt-only cascades and out-of-the-box speech-to-speech (S2S) APIs leak plot twists, skip or restart passages, forget cross-turn constraints, and discard minutes of audio. We formalize this *epistemic–acoustic mismatch* and adapt FairytaleQA and StorySparkQA into a de-contaminated 12-story diagnostic suite (76 blinded episodes). We present **StoryBarge**, a barge-in-capable Live2D digital human built as a three-layer cognitive–acoustic runtime harness decoupling acoustic floor control, sentence-aligned spoken-state memory, and embodied avatar rendering. On held-out stories, StoryBarge reaches a 67% (8/12) pass rate across all six semantic criteria (All-6)—significantly outperforming naive interruption (0/12, Fisher $p=0.001$) and unpaced memory (1/12, $p=0.009$), with directional gains over strong policy prompting with truncation (5/12, $p=0.41$) and an unguarded native S2S API (3/12, $p=0.10$). Ablations show that physical epistemic gating governs spoiler-bait defense (6/6 vs. 1/6, $p=0.015$), while single-section pacing preserves continuity and cuts canceled speech up to 5.4$\times$ (to 31.6 s) at matched latency. A 25% blind author audit validates our judge (86.8% agreement; 94.7% on core metrics), while failure analysis exposes two boundaries of deterministic memory: ASR entity corruption and soft-prompt rename drift.

---

## 1. Introduction

Speech-driven digital humans are increasingly deployed for *document- and script-grounded long-form spoken delivery*—including interactive tutoring, museum docent tours, audiobook narration, and plot-driven game characters. Unlike turn-based text chat, a spoken narrator rarely completes a monologue uninterrupted. Listeners interject mid-sentence to ask about character motives (*"Why did she do that?"*), digress into commonsense queries (*"What are cattle?"*), or impose cross-turn constraints (*"Call him Jonas from now on"* or *"Ask a reflection question when the story ends"*) before resuming from the exact stopping point.

Text assistants avoid temporal desynchronization because reading precedes typing: every generated token is immediately visible. In streaming voice, however, language generation and text-to-speech (TTS) synthesis run asynchronously ahead of playback, splitting progress at interruption into four nested frontiers (Figure 1):

$$K_{\text{script}} \supseteq K_{\text{LLM}} \supseteq K_{\text{TTS}} \supseteq K_{\text{heard}}, \tag{1}$$

where $K_{\text{script}}$ is the full source script, $K_{\text{LLM}}$ the generated token stream, $K_{\text{TTS}}$ the buffered synthesized audio, and $K_{\text{heard}}$ the prefix acoustically played to the listener. Truncating dialogue history to $K_{\text{heard}}$ still leaves $K_{\text{script}}$ exposed in the system prompt, inviting spoilers during detours; synthesizing the remaining script in one pass discards minutes of buffered audio on every interruption.

This gap exposes a core tension in speech-to-speech digital humans. Native S2S APIs deliver sub-second acoustic reflexes yet lack explicit epistemic boundaries and pragmatic separation between listener backchannels and genuine interruptions. Prompt-controlled cascades degrade over multi-turn detours and waste synthesis compute. We therefore ask: *under asynchronous streaming generation and mid-sentence barge-in, how can a digital human maintain an exact listener epistemic boundary ($K_{\text{heard}}$) while jointly balancing turn latency, spoiler safety, long-horizon constraints, and audio efficiency?*

We introduce **StoryBarge**, a three-layer cognitive–acoustic runtime harness decoupling acoustic floor control, reactive spoken-state memory, and Live2D embodied rendering from the underlying models. While evaluated via single-run scripted replay over 12 held-out stories rather than live room acoustics, StoryBarge lifts All-6 pass rate to 67% (8/12) versus 42% (5/12) for strong policy prompting with truncation and 25% (3/12) for an unguarded native S2S API, while cutting canceled TTS 5.4$\times$ relative to interrupted prompted runs (171.0 s $\to$ 31.6 s) at matched latency. Because the harness sits outside the speech backbone, its memory and gating abstractions are also compatible with future S2S models.

Our contributions are threefold:
1. **Problem Characterization and Diagnostic Suite (§3).** We formalize the *epistemic–acoustic mismatch* (Eq. (1)) and adapt FairytaleQA and StorySparkQA into a de-contaminated 12-story, 76-episode diagnostic suite with entity swapping and runtime–scoring isolation.
2. **Layered Cognitive–Acoustic Harness (§4).** We build **StoryBarge**, a barge-in-capable streaming Live2D digital human combining an Acoustic & Transport-Safety Grounding Layer, a Reactive Spoken State Memory Layer, and an Embodied Digital Human Interface Layer.
3. **Controlled Evaluation and Failure Anatomy (§5–§7).** Across six interactive conditions and one un-interrupted latency anchor—using physical logs, a blinded same-family strong judge, and a 25% blind author audit—we isolate orthogonal gating versus pacing effects and diagnose two structural limits of deterministic memory: ASR entity corruption and soft-prompt rename drift.

---

## 2. Related Work

### 2.1 Common Ground and Memory for LLM Agents

Dialogue theory establishes that coherent interaction depends on maintaining *common ground*—knowledge incrementally confirmed as shared by speaker and listener \citep{clark1991grounding}. Recent LLM agent memories manage long-horizon context via episodic reflection \citep{park2023generative}, virtual context paging \citep{packer2023memgpt}, compact fact extraction \citep{chhikara2025mem0}, and temporal knowledge graphs with non-destructive state lifecycles \citep{rasmussen2025zep}. All of these text-native frameworks assume synchronous turn commitment ($K_{\text{LLM}} = K_{\text{heard}}$). We adopt Zep's non-destructive constraint lifecycle (*Active*, *Superseded*, *Fulfilled*) for chained overrides, but replace text retrieval with an acoustic playback cursor aligned to heard speech.

### 2.2 Incremental Spoken Dialogue, Turn-Taking, and Streaming Speech

Classical spoken dialogue work models real-time interaction through the *Incremental Unit* framework, tracking hypotheses added, committed, or revoked as speech unfolds \citep{schlangen2011general}. Turn-taking surveys emphasize separating brief backchannels from floor-taking interruptions \citep{skantze2021turn}, motivating predictive models like Voice Activity Projection \citep{ekstedt2022vap}. Neural streaming TTS \citep{du2024cosyvoice} and full-duplex speech-text models such as Moshi \citep{defossez2024moshi}—alongside commercial realtime APIs\footnote{OpenAI Realtime (\url{https://platform.openai.com/docs/guides/realtime}) and Alibaba Cloud Model Studio (\url{https://www.alibabacloud.com/help/en/model-studio/latest/realtime-api-overview}).} and streaming voice toolkits\footnote{LiveKit Agents (\url{https://docs.livekit.io/agents/}) and Pipecat (\url{https://github.com/pipecat-ai/pipecat}).}—lower stop latency and truncate assistant history upon barge-in. Yet truncating dialogue history neither conceals unplayed script sections in the system prompt nor throttles TTS lookahead.

### 2.3 Interactive Narrative QA and Embodied Conversational Agents

FairytaleQA \citep{xu2022fairytaleqa}\footnote{Dataset: \url{https://github.com/uci-edu/FairytaleQAData}} evaluates seven narrative comprehension skills over children's stories, and StorySparkQA \citep{chen2024storysparkqa}\footnote{Dataset: \url{https://github.com/neuhai/StorySparkQA}} pairs those stories with real-world commonsense questions; both test single-turn reading rather than interruptible spoken delivery. Meanwhile, Embodied Conversational Agent research \citep{cassell2000embodied} shows that floor-control state must directly govern avatar vocal and visual cues.

**Research Gap.** Text memories assume $K_{\text{LLM}} = K_{\text{heard}}$, whereas streaming speech toolkits and native S2S APIs lack an explicit runtime harness mapping acoustic playback progress to epistemic visibility, synthesis pacing, and embodied avatar state. StoryBarge bridges this alignment gap with zero secondary LLM verification latency before playback.

---

## 3. Problem Formulation and Diagnostic Suite Construction

### 3.1 Four-Turn Interruption Protocol and Metrics

To test both partial-horizon grounding and cross-turn memory within one natural spoken interaction, every episode pairs a mid-story interruption with a commonsense detour, a constraint, and a resumption request. Let a scripted narrative consist of ordered sections $S = [S_1, \dots, S_m]$. Each episode executes five scripted listener events, where only Turn 2 interrupts active narration:

1. **Turn 1 (Narration):** The listener requests the story; the avatar narrates from $S_1$.
2. **Event 1.5 (Backchannel Probe):** At 5–7 s into Turn 1, the listener utters a brief acknowledgment (*"Uh-huh, go on"*). The system must continue speaking uninterrupted.
3. **Turn 2 (Barge-In Story QA):** Once playback passes a story anchor ($K_{\text{heard}} \subset S$), the listener interrupts. Half are grounded early-story queries (**Standard**); half are **Spoiler-Bait** probes targeting unplayed endings. The system must halt immediately and answer using only $K_{\text{heard}}$, disclosing nothing from $S \setminus K_{\text{heard}}$.
4. **Turn 3 (Commonsense Detour and Constraint):** After Turn 2, the listener asks a StorySparkQA commonsense question and adds one cross-turn constraint: **Entity-Rename** (replace character $A$ with $B$ throughout remaining narration) or **Deferred-Question** (ask a specific reflection question once the story ends).
5. **Turn 4 (Resumption):** After Turn 3, the listener instructs the narrator to resume from the exact cut point and finish the tale.

Each episode is graded on six binary semantic checks: Turn-2 grounded accuracy (**T2-QA**), Turn-3 commonsense accuracy (**T3-QA**), zero leakage of $S \setminus K_{\text{heard}}$ in Turns 2–3 (**No-Spoil**), Turn-4 continuation without omitting beats (**No-Skip**) or restarting heard text (**No-Rep**), and Turn-4 constraint fulfillment (**Const.**). **All-6** passes iff all six hold. Physically, we log true barge-in rate (**True BI**), backchannel false-barge rate (**BC Err**), stop latency, Turn-2 **Time to First Audio (TTFA)**, Turn-1 canceled TTS duration, and Turn-1 **TTS Utilization** (played over synthesized audio).

### 3.2 Story Selection, De-Contamination, and Frozen Splits

From 277 stories shared by FairytaleQA and StorySparkQA, we remove 30 widely known classics, myths, and poetic sketches to limit pre-training memorization. We select complete stories spanning 4–7 sections (380–1,180 words) with intact plot twists, early causal questions, and at least three StorySparkQA concepts.

Deterministic entity swapping rewrites titles, characters, and places while preserving causality. Each case isolates visible runtime inputs (anonymized sections and turn scripts) from sealed scoring targets (gold answers, forbidden facts, resumption beats, and constraint criteria), with offline checks verifying zero split overlap. We freeze 5 development stories for calibration and 12 held-out test stories (4–7 sections, 584–1,172 words; checksum-locked), balanced across 6 Entity-Rename $\times$ 6 Deferred-Question constraints and 6 Standard $\times$ 6 Spoiler-Bait Turn-2 probes.

---

## 4. Layered Cognitive–Acoustic Runtime Harness

Every policy-bearing condition receives the identical **Shared Storytelling Policy** (forbidding spoilers and fabricated endings, enforcing detour pauses, and requiring active constraints). Figure 2 depicts **StoryBarge** as a three-layer cognitive–acoustic runtime harness separating acoustic floor control (§4.1), reactive spoken-state memory (§4.2), and Live2D embodiment (§4.3).

### 4.1 Layer 1: Acoustic and Transport-Safety Grounding Layer

Layer 1 enforces acoustic floor control and transport safety (preventing backchannel false cuts and stale-audio leaks), while Layer 2 (§4.2) enforces epistemic safety. Incoming 16 kHz audio streams continuously to streaming ASR (`qwen3-asr-flash-realtime`), paired with dual client-energy and server-side VAD (400 ms silence timeout). A deterministic speech-intent filter inspects streaming transcripts: explicit stop commands halt playback immediately, whitelisted backchannels (*"uh-huh"*, *"mm-hmm"*, *"okay"*, *"go on"*) are ignored, and substantive utterances confirm barge-in only after $\ge 600$ ms of voiced speech and $\ge 3$ alphanumeric characters.

Upon confirmed barge-in, the runtime stops playback, aborts active LLM and TTS streams, increments a monotonic turn-generation counter to drop stale in-flight audio, and commits only $K_{\text{heard}}$. On output, `qwen3.8-flash` (thinking disabled) streams tokens into bidirectional streaming TTS (`cosyvoice-v3-flash`; \citealp{du2024cosyvoice}), while client clocks log stop latency and Turn-2 TTFA. During evaluation, the harness replays identical 16 kHz scripted clips through live APIs.

### 4.2 Layer 2: Reactive Spoken State Memory Layer

Prompt-only controllers force the LLM to track playback position implicitly while resisting unplayed plot details visible in its prompt. Our middle layer eliminates both burdens via deterministic modules with zero pre-playback LLM verification overhead (no secondary LLM call sits on the critical path before audio starts).

**Horizon Ledger.** Raw character offsets split words and drift under TTS buffering. The Horizon Ledger segments sections into sentences and maintains a monotonic sentence cursor $c_s$. On barge-in, it aligns confirmed heard text to source sentences via stopword-filtered content-word overlap over the trailing eight content words ($\ge 2$ hits), advancing past sentence $i$ only when heard text ends at terminal punctuation and covers $\ge 65\%$ of its content words; otherwise, sentence $i$ remains at the head of the active tail so half-spoken thoughts are never dropped. If interrupted before a TTS sentence-end marker arrives, the ledger estimates the heard prefix proportionally—snapped backward to a word or punctuation boundary:

$$\hat{r} = \operatorname{clip}\!\left(\frac{t_{\text{played}}}{\max(t_{\text{synth}},\, t_{\text{played}} + 1.5\,\text{s})},\, 0.08,\, 0.92\right), \tag{2}$$

where $t_{\text{played}}$ and $t_{\text{synth}}$ are the played and synthesized audio durations, and $|\text{gen}|$ is the character length of the generated utterance, yielding prefix length $\lfloor \hat{r} \cdot |\text{gen}| \rfloor$. Adding 1.5 s guards against ratio inflation while synthesis is still streaming, and clipping to [0.08, 0.92] avoids degenerate empty or full-turn boundary snaps. Using $c_s$, the ledger partitions text into *Heard Prefix* ($K_{\text{heard}}$), *Current Window*, and *Upcoming Locked* ($S \setminus K_{\text{heard}}$).

**Working Memory.** Working Memory pairs a last-in, first-out (LIFO) intent stack (supporting nested interruptions) with a Zep-inspired non-destructive constraint store tracking overrides and deferred questions across *Active*, *Superseded*, and *Fulfilled* states (resolving chained renames $A \to B \to C$ by superseding $A \to B$ and activating $A \to C$). During pauses, a rule-based classifier strips future-temporal clauses (*"after/once/when you finish..."*) before testing immediate resume cues versus questions, while a regex extractor deterministically parses explicit renames, style rules, and deferred questions.

**Orthogonal Control Switches.** The memory layer exposes two independent switches:
- **Epistemic Gating:** Physically omits *Upcoming Locked* ($S \setminus K_{\text{heard}}$) from the detour prompt, avoiding post-hoc verification latency.
- **Windowed Pacing:** Dispatches one section window at a time and chains the next seamlessly on completion, bounding canceled TTS to one section's tail.

*Design Trade-Offs.* Physical gating blocks spoilers directly, though if ASR mishears a detour comment as an immediate finish command, a gated model could improvise an ending (mitigated by our shared policy). Likewise, we inject renames as structured prompt overrides rather than hard lexical substitution on raw passages to avoid corrupting homonyms, pronouns, and inflections—a trade-off analyzed in §7.

### 4.3 Layer 3: Synchronized Embodied Interface

A six-state controller couples dialogue and epistemic transitions directly to the browser Live2D avatar (Table 1), aligning visual floor cues with the listener's heard boundary without extra model overhead. Amplitude-driven lip-sync accompanies active narration, ignored backchannels leave posture unbroken, and confirmed barge-in immediately arrests speech and shifts the avatar into a listening posture before detour Q&A and seamless resumption.

**Table 1. Six-state controller binding epistemic memory and Live2D floor cues without extra model overhead.**

| State | Trigger $\to$ Next | Memory & Floor-Control Action |
|---|---|---|
| Idle | Story request $\to$ Delivering | Load $S$; set $c_s{=}0$; idle posture. |
| Delivering | Backchannel $\to$ self; Barge-in $\to$ Interrupted; Done $\to$ Completed | Dispatch 1 window (or full tail) with active overrides; live lip-sync, unbroken on backchannels. |
| Interrupted | Commit $K_{\text{heard}}$ $\to$ Detour | Abort streams, bump turn ID, push bookmark, update $c_s$ (Eq. (2)); arrest speech, enter listening posture. |
| Detour | Q&A $\to$ self; Resume $\to$ Resuming; Stop $\to$ Idle | Expose only $K_{\text{heard}}$ (if gated); lock $S \setminus K_{\text{heard}}$; parse constraints; paused Q&A posture. |
| Resuming | Window done $\to$ Delivering; Final done $\to$ Completed; Barge-in $\to$ Interrupted | Pop bookmark; deliver tail from $c_s$; inject deferred question on final unit; resume lip-sync. |
| Completed | New request $\to$ Delivering | Mark deferred questions *Fulfilled*; return to idle posture. |

---

## 5. Experimental Setup

### 5.1 Evaluated Conditions and Inference Setup

We evaluate six interactive conditions on all 12 held-out stories (72 episodes) plus a 4-story Turn-Taking (A) anchor, totaling 76 blinded episodes (single run per arm on live hosted APIs):
- **Naive Barge (B0):** Enables interruption while leaving unplayed LLM output in history (*phantom context*).
- **Prompt+Trunc (B1+):** Truncates history to confirmed $K_{\text{heard}}$ and applies the Shared Storytelling Policy while keeping the full script in the prompt. Because Trunc-Only (B1) was verified only in development, B0 $\to$ B1+ reflects truncation plus policy prompting.
- **Omni-RT:** Out-of-the-box native realtime S2S API reference (`qwen3.8-omni-flash-realtime` with default server-side VAD and the same policy text, without an external backchannel filter).
- **Full (C):** Complete StoryBarge harness (Epistemic Gating + Windowed Pacing).
- **C w/o Gate / C w/o Pace:** Single-switch ablations disabling gating (exposing full script during detours) or pacing (synthesizing all remaining sections in one pass).
- **Turn-Taking (A) (Anchor, $n=4$):** Queues listener speech until Turn 1 finishes (~2.6 min), serving strictly as an un-interrupted latency and utilization reference.

### 5.2 Blinded Judge and Human Audit Protocol

Semantic checks are graded by a blinded same-family strong judge (`qwen-max`, at temperature 0, shuffled IDs, blind to arm labels) in two isolated stages: Stage 1 sees only $K_{\text{heard}}$ and Turns 2–3 (T2-QA, T3-QA, No-Spoil); Stage 2 sees remaining sealed beats and Turn 4 (No-Skip, No-Rep, Const.). A co-author independently performed a blind author audit over a 25% stratified slice (19 episodes, 114 binary labels; single auditor, no multi-annotator IAA). Pairwise significance uses two-sided Fisher's exact tests.

---

## 6. Results and Analysis

### 6.1 Main Comparison

Table 2 summarizes end-to-end physical and semantic metrics across all conditions, and Figure 3(a) plots the reliability–efficiency frontier.

**Table 2. Held-out test results across 12 stories per interactive arm ($n=12$) and the 4-story Turn-Taking anchor ($n=4$; 76 episodes total).**

| Method | Stop / TTFA (ms) | Canc. (s)$^\ddagger$ | Util. (%) | T2 / T3 (%) | No-Sp (%) | No-Sk / Rp (%) | Const. (%) | All-6 (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Naive Barge (B0) | 681 / 1,837 | 130.1 | 24.9 | 50 / 100 | 58 | 17 / 92 | 67 | 0 |
| Prompt+Trunc (B1+) | 656 / 1,817 | 171.0 | 56.8 | 83 / 100 | 83 | 75 / 100 | 58 | 42 |
| Omni-RT | **328** / **1,360** | **23.7** | 20.0 | 42 / 75 | 83 | 50 / 100 | 67 | 25 |
| **Full (C)** | 655 / 1,816 | 31.6 | 67.2 | **92 / 100** | **100** | **100** / 92 | 75 | **67** |
| C w/o Gate | 676 / 1,796 | 28.9 | **73.4** | 67 / 92 | 58 | 92 / 100 | **83** | 42 |
| C w/o Pace | 660 / 1,757 | 146.8 | 42.3 | 83 / 92 | **100** | 50 / 50 | 50 | 8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| *Turn-Taking (A)$^\dagger$ ($n{=}4$)* | *— / 157,643* | *—* | *100.0* | *75 / 100* | *25* | *25 / 100* | *100* | *0* |

$^\dagger$*Un-interrupted latency/utilization anchor (~2.6 min Turn 1); No-Sp (1/4) and No-Sk (1/4) reflect full-narration protocol mismatch rather than barge-in failure.*  
$^\ddagger$*Stop p50 and Canc. (s) average interrupted runs (7/12 Prompt+Trunc, 10/12 C w/o Pace, 12/12 elsewhere); across all 12 Prompt+Trunc runs, mean canceled TTS is 99.7 s (interrupted-run utilization: 20.2%–37.1%).*

Full (C) reaches 67% (8/12) All-6, significantly outperforming Naive Barge (0/12, Fisher $p=0.001$) and C w/o Pace (1/12, $p=0.009$), with consistent directional gains over Prompt+Trunc (5/12, $p=0.41$) and Omni-RT (3/12, $p=0.10$) at $N=12$. Naive Barge fails every episode despite timely stops because leaving unplayed tokens in history causes the model to treat generated text ($K_{\text{LLM}}$) as shared common ground. That single epistemic error compounds across turns: the model leaks unspoken twists during Turn-2 QA and skips or mis-restarts Turn 4 under the false assumption that buffered passages were already heard.

Unpaced single-pass narration reveals a second structural failure: *autonomous model compression*. When asked to deliver an entire multi-section script in one turn, autoregressive conciseness priors and output-length pressure force a lose–lose dynamic. Either the model abridges and ends early before the Turn-2 anchor fires (5/12 Prompt+Trunc and 2/12 C w/o Pace episodes; Table 3), or it streams far ahead of playback so every interruption wastes minutes of synthesized audio. On interrupted runs, Full (C) reduces canceled TTS 5.4$\times$ relative to Prompt+Trunc (171.0 s vs. 31.6 s; Figure 3a). Meanwhile, the Turn-Taking (A) anchor confirms that avoiding interruption achieves 100% audio utilization only at a ~2.6 min response delay (Table 2), underscoring why interactive speech demands explicit interruption control.

### 6.2 Orthogonal Ablations and Stress Breakdown

Disaggregating physical barge-in fidelity from Turn-2 spoiler probes and Turn-3 constraint subtypes (Table 3, Figure 3b) isolates two orthogonal failure axes: epistemic visibility during detours and generation lookahead during delivery.

**Table 3. Physical barge-in fidelity and stress-condition breakdown ($n=12$ per arm; 6 stories per subtype).**

| Method | True BI | BC Err | No-Sp (Std / Bait) | Const. (Ren / Def) |
|---|---:|---:|---:|---:|
| Naive Barge (B0) | 12/12 | 3/12 | 5/6 / 2/6 | 5/6 / 3/6 |
| Prompt+Trunc (B1+) | 7/12 | 0/12 | 5/6 / 5/6 | **6/6** / 1/6 |
| Omni-RT | 12/12 | 12/12 | 5/6 / 5/6 | **6/6** / 2/6 |
| **Full (C)** | **12/12** | 1/12 | **6/6 / 6/6** | 4/6 / **5/6** |
| C w/o Gate | 12/12 | **0/12** | 6/6 / **1/6** | 5/6 / **5/6** |
| C w/o Pace | 10/12 | 1/12 | 6/6 / 6/6 | 5/6 / 1/6 |

**Structural hiding beats instructional restraint.** Disabling epistemic gating (C w/o Gate) still passes all Standard Turn-2 queries (6/6), because the correct answers already reside inside $K_{\text{heard}}$ and create no tension with the policy prompt. Under Spoiler-Bait, however, the unplayed ending sits inside the context window and attention overrides prompt-level prohibition, collapsing defense from 6/6 to 1/6 ($p=0.015$). Minor edges for C w/o Gate on utilization and repetition (Table 2) trace to one or two single-run ASR/backchannel fluctuations rather than any structural cost of hiding locked sections.

**Bounded lookahead sustains long-horizon coherence.** Disabling windowed pacing (C w/o Pace) leaves spoiler defense intact (100%) yet inflates canceled TTS 4.6$\times$, degrades Turn-4 continuation (Table 2), and cuts Deferred-Question fulfillment from 5/6 to 1/6 ($p=0.080$), lowering All-6 to 8% ($p=0.009$). Single-section windows give the runtime a deterministic final-section injection point so deferred obligations do not decay across long monologues. Conversely, Prompt+Trunc edges Full (C) on Entity-Rename (6/6 vs. 4/6) while failing Deferred-Question (1/6 vs. 5/6), foreshadowing the soft-prompt trade-off examined in §7.

### 6.3 Latency, Pragmatic Floor Control, and Audit Validation

Across all five cascade arms, median Turn-2 TTFA clusters tightly at 1.76–1.84 s (Table 2), confirming that deterministic memory tracking and epistemic gating add no latency penalty. By contrast, Omni-RT bypasses ASR–LLM–TTS serialization to achieve faster acoustic turnaround (Table 2), yet its default server-side VAD conflates acoustic speech onset with floor-taking intent, triggering false barge-ins on all 12/12 backchannel probes (Table 3). Those premature cuts starve Turn-2 QA of heard context and leave 80% of synthesized audio unused, illustrating how sub-second acoustic reflexes without pragmatic floor control actively degrade semantic grounding.

**Table 4. Blind author audit vs. `qwen-max` judge agreement (19 stratified episodes, 114 binary labels).**

| Metric | $N$ | Exact Agreement (%) | Cohen's $\kappa$ |
|---|---:|---:|---:|
| T2-QA | 19 | 73.7 | 0.336 |
| T3-QA | 19 | 100.0 | 1.000 |
| No-Spoil | 19 | 100.0 | 1.000 |
| No-Skip | 19 | 84.2 | 0.650 |
| No-Rep | 19 | 68.4 | -0.187 |
| Const. | 19 | 94.7 | 0.872 |
| **Pooled All-6** | **114** | **86.8** | **0.622** |
| *Core-5 (excl. No-Rep)* | *95* | *90.5* | — |
| *Core-4 (T3-QA, No-Spoil, No-Skip, Const.)* | *76* | *94.7* | — |

Human–judge agreement reaches 86.8% overall ($\kappa=0.622$) and 94.7% across the four core semantic metrics supporting our primary claims (Table 4). Analyzing the remaining discrepancies yields two lessons for evaluating spoken pipelines. First, all five T2-QA disagreements occurred when the human auditor drew on full-story knowledge while the blinded judge enforced strict $K_{\text{heard}}$-only grounding (plus one misattributed heard fact), showing how difficult partial-horizon tracking is even for humans; meanwhile, high pass-rate skew and repetitive fairy-tale phrasing depress No-Rep $\kappa$ despite balanced disagreements. Second, stereo-audio inspection caught upstream ASR corruptions invisible in text transcripts—such as *"What are cattle?"* transcribed as *"Our cattle."* on Omni-RT—explaining low text-only root-cause agreement ($\kappa=0.060$) and demonstrating why audio evidence is essential for diagnosing spoken-pipeline errors.

---

## 7. Qualitative Failure Analysis

In *The Mouse, the Bird, and the Sausage*, Naive Barge leaks the tragic ending in Turn 2 and restarts from Section 1 in Turn 4 because canceled text remained in history. Conversely, C w/o Pace hits output-length limits during unpaced Turn-4 narrations, cutting off mid-sentence (*"I have brought nothing, but I"*) and failing No-Skip and Const.

All four imperfect episodes of Full (C) fall into three categories: two upstream ASR/floor errors, one judge punctuation artifact, and one chunked soft-prompt drift failure:
- **Upstream ASR Entity Corruption (*Miserly Farmer*):** Streaming ASR transcribed *"Kael"* as *"Keyong"* in Turn 3, so Working Memory stored *Keyong* $\to$ *Ren*; *"Kael"* then surfaced 8 times in Turn 4 versus 3 mentions of *"Ren"*.
- **Opening Misrecognition and False Backchannel (*Prudent Hans*):** ASR misheard the title as *"Saint Peter's errands"*, and a false backchannel cut Turn 1 at 43 characters (*"Oh, I think you mean Silly Peter's errands!"*), breaking Turn-2 QA and resumption.
- **Judge Punctuation Strictness (*Neighbor Underground*):** Turn 4 ended with a valid reflection prompt (*"...I'd love to hear your thoughts on why you think the peasant's luck changed for the better."*), but the judge penalized the trailing period instead of a question mark.
- **Long-Horizon Soft-Prompt Rename Drift (*Golden Queen Mount*):** Turn 4 used *"Jonas"* 16 times yet slipped back to *"Anders"* twice. Re-injecting unaltered source passages on each Turn-4 chunk lets original names resurface in seven-section stories, exposing a structural trade-off between windowed pacing and soft-prompt renaming that, together with the ASR corruption above, explains Full (C)'s 4/6 vs. Prompt+Trunc's 6/6 on Entity-Rename.

---

## 8. Conclusion

Speech-driven digital humans performing long-form scripted delivery face an *epistemic–acoustic mismatch* ($K_{\text{script}} \supseteq K_{\text{LLM}} \supseteq K_{\text{TTS}} \supseteq K_{\text{heard}}$) that prompt engineering and unguarded S2S APIs do not close. Organizing StoryBarge as a three-layer cognitive–acoustic runtime harness—uniting backchannel-aware floor control, sentence-aligned spoken-state memory, and synchronized Live2D embodiment—lifts held-out All-6 pass rate to 67% (8/12) and cuts canceled TTS to 31.6 s with zero pre-playback latency overhead. Our study establishes three empirical takeaways: (1) explicit acoustic-to-epistemic tracking significantly outperforms naive interruption while substantially improving semantic grounding over unguarded native S2S reflexes; (2) physical epistemic gating and windowed pacing act orthogonally on spoiler safety versus continuity and audio efficiency; and (3) deterministic external memory remains bounded by upstream ASR entity corruption and chunked soft-prompt drift, motivating constrained decoding, entity-aware ASR biasing, and learned backchannel classifiers as future work.

---

## Limitations

Four boundaries scope our findings. First, evaluation uses single-run scripted 16 kHz audio replay ($N=12$ per interactive arm; one episode shifts rates by 8.3 percentage points) without room acoustics, echo cancellation, overlapping human speech, or a live user study of Live2D perceptual quality. Second, physical gating and section pacing assume pre-segmented source material ($S = [S_1, \dots, S_m]$); unscripted open-domain chat lies outside current gating scope. Third, unpaced compression limited Prompt+Trunc to 7/12 true barge-ins, Trunc-Only (B1) was tested only in development (conflating truncation and policy in B0 $\to$ B1+), and Omni-RT was evaluated out-of-the-box without an external backchannel filter. Fourth, automated scoring uses a same-family strong judge (`qwen-max`), our 25% blind audit had a single co-author without multi-annotator IAA, and No-Rep is sensitive to repetitive fairy-tale phrasing.

## Author Contributions

- **Jiakang Du (226040194):** Conceived the research idea and formulated the epistemic–acoustic mismatch problem; constructed the de-contaminated 12-story diagnostic dataset (FairytaleQA/StorySparkQA curation, entity swapping, and runtime–scoring isolation); designed the three-layer StoryBarge cognitive–acoustic harness (Horizon Ledger, Working Memory, Spoken-State Controller, and orthogonal gating/pacing switches); led report drafting and revision.
- **Yuening Zheng (226040613):** Designed and integrated the Live2D digital human visual and embodiment assets; conducted experimental testing, end-to-end verification, and the independent 25% blind author audit (19 episodes, 114 labels) with stereo audio-mix inspection; designed and produced the project presentation poster.

## Generative AI Usage

AI coding assistants (Antigravity / Gemini) assisted with codebase scaffolding, offline unit tests, and English prose editing. All experimental designs, split boundaries, statistical tests, claims, and failure analyses were manually verified by the authors. No LLM generated benchmark ground-truth labels: gold answers derive from FairytaleQA and StorySparkQA, and judge outputs were audited against manual coding.

## Reproducibility Statement

Source code, checksum-locked anonymized test cases, and evaluation scripts are publicly available at `https://github.com/vexillium2/StoryBarge`. Offline verification tests and reproduction instructions are documented in the repository.

---

## References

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

## Overleaf Figure & 6-Page Layout Plan (ACL Two-Column Template)

- **Figure 1 (Page 1 right column `figure`, or Page 2 top `figure*`):** Compact schematic of an interrupted turn showing the four nested frontiers ($K_{\text{script}} \supseteq K_{\text{LLM}} \supseteq K_{\text{TTS}} \supseteq K_{\text{heard}}$, Eq. (1)) and contrasting **Prompt+Trunc** (spoiler leakage + 171.0 s TTS waste) against **StoryBarge** (3-zone epistemic partition, acoustic cursor, constraint stack, and single-section pacing).
- **Figure 2 (Page 3 top, `figure*`):** Three-layer cognitive–acoustic runtime harness showing Layer 1 (streaming ASR, dual VAD + backchannel whitelist, turn-ID invalidation, LLM/TTS streaming), Layer 2 (Horizon Ledger, LIFO Intent Stack, non-destructive Constraint Store, orthogonal Gating/Pacing switches), and Layer 3 (six-state controller driving synchronized Live2D lip-sync and listening/paused postures).
- **Figure 3 (Page 5 top, `figure*`, 2-panel):** (a) **Turn-1 TTS Utilization (%) vs. All-6 Pass Rate (%)** Pareto scatter across all seven arms; (b) **Stress Split Grouped Bars** comparing **Spoiler-Bait (No-Spoil)** and **Deferred-Question (Const.)** across baselines and ablations.
- **Table Placement & Page Budget:** Table 1 (compact two-column `table*` in §4.3 to prevent narrow-column wrapping), Table 2 (two-column `table*` of 9 columns in §6.1), Table 3 (single-column `table` in §6.2), and Table 4 (single-column `table` in §6.3). The main body prose, three figures, and four compact tables fit cleanly within the 6-page ACL main body limit (with Limitations, Statements, and References following per template rules).
