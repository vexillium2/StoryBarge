/**
 * SpokenMemoryController (Condition C — Spoken-State Memory & Paced Delivery).
 *
 * Domain-general state machine + epistemic context compiler with two orthogonal
 * ablation flags for controlled experiments:
 *   - epistemicGating (default true):
 *       Hides unheard future units during DETOUR_PAUSED, maintains sub-sentence
 *       acoustic bookmark, and injects structured ConstraintStore overrides.
 *   - horizonPacing (default true):
 *       Delivers 1 ordered unit window at a time and auto-chains remaining windows
 *       upon clean playback completion, cutting barge-in TTS waste dramatically.
 */

import {ContentLedger} from './horizon-ledger.mjs';
import {
  IntentStack,
  ConstraintStore,
  classifyPausedTurnIntent,
  extractConstraintsDeterministic,
} from './working-memory.mjs';
import {formatSharedStoryPolicy} from '../story-policy.mjs';

export const STATES = Object.freeze({
  IDLE: 'IDLE',
  DELIVERING: 'DELIVERING',
  INTERRUPTED: 'INTERRUPTED',
  DETOUR_PAUSED: 'DETOUR_PAUSED',
  RESUMING: 'RESUMING',
  COMPLETED: 'COMPLETED',
});

export class SpokenMemoryController {
  constructor({
    title = '',
    units = [],
    glossary = [],
    language = 'en',
    epistemicGating = true,
    horizonPacing = true,
    asyncExtractor = null,
    maxDetourHistoryTurns = 6,
  } = {}) {
    this.language = language === 'zh' ? 'zh' : 'en';
    this.epistemicGating = Boolean(epistemicGating);
    this.horizonPacing = Boolean(horizonPacing);
    this.asyncExtractor = typeof asyncExtractor === 'function' ? asyncExtractor : null;
    this.maxDetourHistoryTurns = maxDetourHistoryTurns;

    this.ledger = new ContentLedger({title, units, glossary});
    this.intentStack = new IntentStack();
    this.constraints = new ConstraintStore();

    this.state = STATES.IDLE;
    this.turnCounter = 0;
    this.detourTurns = []; // Recent {role, content} pairs during paused Q&A
    this.transitions = []; // Full state transition audit log
    this.pendingAsyncTasks = new Set();
  }

  transition(nextState, reason, meta = {}) {
    const prev = this.state;
    this.state = nextState;
    this.transitions.push({
      at_ms: Date.now(),
      turn: this.turnCounter,
      from: prev,
      to: nextState,
      reason,
      ...meta,
    });
  }

  /**
   * Apply deterministic constraint extraction immediately (0ms),
   * and optionally kick off an async LLM extractor while TTS plays (0ms TTFA cost).
   */
  ingestUserConstraints(userText) {
    const added = [];
    const found = extractConstraintsDeterministic(userText, {
      knownEntities: this.ledger.glossary,
      turn: this.turnCounter,
    });
    for (const item of found) {
      const saved =
        item.kind === 'deferred_commitment'
          ? this.constraints.addCommitment(item)
          : this.constraints.upsertOverride(item);
      if (saved) added.push(saved);
    }

    if (this.asyncExtractor) {
      const turnSnap = this.turnCounter;
      const p = Promise.resolve()
        .then(() =>
          this.asyncExtractor({
            utterance: userText,
            glossary: this.ledger.glossary,
            activeConstraints: this.constraints.snapshot(),
          })
        )
        .then(extraList => {
          if (!Array.isArray(extraList)) return;
          for (const item of extraList) {
            if (!item || !item.kind) continue;
            if (item.kind === 'deferred_commitment') {
              this.constraints.addCommitment({...item, turn: turnSnap});
            } else if (item.kind === 'entity_override' || item.kind === 'style_rule') {
              this.constraints.upsertOverride({...item, turn: turnSnap});
            }
          }
        })
        .catch(() => {
          // Background extractor errors must never break a live voice session.
        })
        .finally(() => this.pendingAsyncTasks.delete(p));
      this.pendingAsyncTasks.add(p);
    }
    return added;
  }

  async flushAsyncMemory() {
    if (this.pendingAsyncTasks.size) {
      await Promise.allSettled([...this.pendingAsyncTasks]);
    }
  }

  /**
   * Compile LLM `messages` for the current turn based on state & ablation flags.
   */
  compileMessages(userText, {isAutoChain = false, isInitialStart = false} = {}) {
    const isZh = this.language === 'zh';
    const part = this.ledger.partition({paced: this.horizonPacing});
    const overrides = this.constraints.getActiveOverrides();
    const commitments = this.constraints.getPendingCommitments();

    const constraintBlock = overrides.length
      ? [
          isZh
            ? '当前生效的听众动态约束（严格覆盖故事原文）：'
            : 'Active Listener Constraints (STRICTLY OVERRIDE original source text):',
          ...overrides.map(o => `- ${o.instruction}`),
        ].join('\n')
      : '';

    const glossaryBlock = this.ledger.glossary.length
      ? isZh
        ? `核心实体词汇（用于纠正实时语音识别同音错字）：${this.ledger.glossary.join('、')}`
        : `Key Entities / Terms (use to disambiguate live ASR homophones): ${this.ledger.glossary.join(', ')}`
      : '';

    // ---- Mode A: DETOUR_PAUSED (Epistemic Lock) ----
    if (this.state === STATES.DETOUR_PAUSED) {
      const knowledgeSection = this.epistemicGating
        ? isZh
          ? [
              `听众已经听完的确认内容：`,
              part.heardText || '（故事刚刚开始。）',
              ``,
              `[此断点之后的后续剧情已锁定、尚未讲述。严禁剧透或编造后续情节。若听众询问后来怎么样或尚未揭示的事件，请温和说明这一段后面马上会讲到，可以引导对方先猜一猜。]`,
            ].join('\n')
          : [
              `Confirmed Content Already Heard by the Listener:`,
              part.heardText || '(Delivery had only just begun.)',
              ``,
              `[Upcoming content beyond this point is LOCKED and NOT yet heard. Do NOT invent or fabricate future plot events. If the listener asks what happens next or asks about unrevealed events, warmly say it is still a secret coming up soon and invite them to guess based only on what was already heard.]`,
            ].join('\n')
        : isZh
          ? [`完整故事文本（消融对照，已关闭认知边界锁定）：`, this.ledger.fullText()].join('\n')
          : [
              `Full Content Text (epistemic gating disabled for ablation):`,
              this.ledger.fullText(),
            ].join('\n');

      const sysParts = [
        isZh
          ? `引导式语音互动会话（问答暂停中）——《${this.ledger.title}》。`
          : `Guided Voice Session (PAUSED FOR Q&A) — "${this.ledger.title}".`,
        isZh ? `共用行为规则（暂停期间严格执行）：` : `Shared Rules (strictly enforce while paused):`,
        formatSharedStoryPolicy(this.language),
        glossaryBlock,
        constraintBlock,
        knowledgeSection,
      ].filter(Boolean);

      const recentDetour = this.detourTurns.slice(-this.maxDetourHistoryTurns * 2);
      return [
        {role: 'system', content: sysParts.join('\n\n')},
        ...recentDetour,
        {role: 'user', content: userText},
      ];
    }

    // ---- Mode B: DELIVERING / RESUMING ----
    const isZhInitialStart = isZh && isInitialStart && !isAutoChain && !part.isMidUnitResume;
    const deliveryText = this.epistemicGating
      ? part.activeWindowText
      : this.horizonPacing
        ? this.ledger.currentUnit()?.text || ''
        : this.ledger.fullText();

    const finalCommitBlock =
      part.isFinalWindow && commitments.length
        ? [
            isZh
              ? `最终段落听众约定（必做——请先自然完整讲完上面本段的最后一句，随后紧接着用 1–2 句自然的中文口语主动履行下面听众的约定）：`
              : `Final-Window Listener Commitment (REQUIRED — immediately after speaking the final sentence of the passage above, add 1–2 natural spoken sentences fulfilling the listener's end-of-story request below):`,
            ...commitments.map(c => `- ${c.instruction}`),
          ].join('\n')
        : '';

    const resumeHint =
      part.isMidUnitResume && this.epistemicGating
        ? isZh
          ? [
              `听众刚才听到这里为止：“${this.ledger.lastCutExcerpt}”`,
              `请直接从紧接着的下一句开始顺畅继续讲述下面这段剩余文本，不要重新从头讲，也不要加“接下来我继续”等多余元评论。`,
            ].join('\n')
          : [
              `The listener previously heard up to: "${this.ledger.lastCutExcerpt}"`,
              `Smoothly deliver the remaining passage below without meta-commentary or restarting earlier parts.`,
            ].join('\n')
        : isAutoChain
          ? isZh
            ? `请用同样自然温暖的口语声线直接无缝接续讲述下面这一段——不要加任何过渡套话或“第几段”标签，也不要重复前面。`
            : `Seamlessly continue directly into the next passage below in the same warm spoken voice—no meta-commentary, no "Section X" labels, no repeating earlier text.`
          : isZh
            ? `请直接忠实、完整地用自然中文口语讲述下面这段正文中的全部事件与细节——不要因为听众的开场问话而擅自改写、缩略或跳过任何情节，也不要混淆原文中的地名与人名，不要加“第一段”或多余元评论。`
            : `Begin delivering the passage below vividly in natural spoken English—no meta-commentary or "Section X" labels.`;

    const sysParts = isZhInitialStart
      ? [
          `引导式语音互动会话（正式开讲第 1 段，非暂停问答）——《${this.ledger.title}》。`,
          [
            `开场讲述规则（当前是听众邀请你正式开始讲故事，不是中途打断暂停）：`,
            `1. 讲述风格：使用自然、生动的中文口语直接朗读讲述，绝对不要输出 Markdown、项目符号、星号或“第一段/Section 1”之类的标签。`,
            `2. 直接开讲不暂停：无论听众开场问话中提到什么事物（哪怕该事物在后文才出现，例如无人机），都绝对不要说“还没登场”“还没讲到”或“我们先停在这里，等你准备好再告诉我继续”，也不要反问听众；请直接、自然地从下面第 1 段正文开头完整讲起。`,
            `3. 忠实完整且不剧透后续：逐句完整讲述下面给出的第 1 段全部事件、人物、地名与转折，不要擅自缩略、改写或编造未给出的后续情节。`,
          ].join('\n'),
          constraintBlock,
          `本次需讲述的第 1 段正文：\n${deliveryText}`,
          finalCommitBlock,
        ].filter(Boolean)
      : [
          isZh
            ? `引导式语音互动会话（正在讲述中）——《${this.ledger.title}》。`
            : `Guided Voice Session (ACTIVE DELIVERY) — "${this.ledger.title}".`,
          isZh
            ? `共用行为规则（仅在主动讲述下面正文期间覆盖“2–3 句简短回答”的篇幅限制）：`
            : `Shared Rules (override default 2–3 sentence brevity ONLY while actively delivering the passage below):`,
          formatSharedStoryPolicy(this.language),
          resumeHint,
          constraintBlock,
          isZh
            ? `本次需讲述的段落文本（请逐句完整讲述本段所有事实与细节，保留全部关键人物、地名与转折，不得跳过任何一句、自行改写设定或提前剧透未给出的后续段落）：\n${deliveryText}`
            : `Passage to Deliver Now (deliver faithfully and completely in natural spoken English, preserving the original events without inventing extra scenes, skipping sentences, or adding future passages):\n${deliveryText}`,
          finalCommitBlock,
        ].filter(Boolean);

    const commitCue =
      part.isFinalWindow && commitments.length
        ? isZh
          ? `讲完本段最后一句话后，立刻主动履行听众的约定：${commitments.map(c => c.instruction).join('；')}`
          : `Immediately after finishing the final sentence of the passage, fulfill the listener's end-of-story request: ${commitments.map(c => c.instruction).join('; ')}`
        : '';

    const baseUserPrompt = isZhInitialStart
      ? `听众开场想听这个故事：“${userText}”。请不要暂停、不要说某事物还没登场，也不要反问等待继续，请直接完整讲述下面第 1 段正文。`
      : userText;

    const userPrompt = isAutoChain
      ? commitCue
        ? isZh
          ? `请无缝继续讲述最后一段。${commitCue}`
          : `Continue seamlessly with the final passage. ${commitCue}`
        : isZh
          ? '请无缝继续讲述下一段。'
          : 'Continue seamlessly with the next passage.'
      : commitCue
        ? `${baseUserPrompt}\n(${commitCue})`
        : baseUserPrompt;

    return [
      {role: 'system', content: sysParts.join('\n\n')},
      {role: 'user', content: userPrompt},
    ];
  }

  /**
   * Main entry when a user utterance arrives.
   * Returns `{state, action, messages, constraintsAdded, meta}`.
   */
  onUserUtterance(userText) {
    this.turnCounter += 1;
    const constraintsAdded = this.ingestUserConstraints(userText);

    if (this.state === STATES.IDLE || this.state === STATES.COMPLETED) {
      this.transition(STATES.DELIVERING, 'start_delivery', {unitIndex: this.ledger.unitIndex});
      return {
        state: this.state,
        action: 'DELIVER_WINDOW',
        messages: this.compileMessages(userText, {isInitialStart: true}),
        constraintsAdded,
        meta: this.ledger.snapshot(),
      };
    }

    if (this.state === STATES.DETOUR_PAUSED) {
      const intent = classifyPausedTurnIntent(userText);
      if (intent === 'ABANDON') {
        this.intentStack.clear();
        this.transition(STATES.IDLE, 'listener_abandoned');
        return {
          state: this.state,
          action: 'DETOUR_REPLY',
          messages: [
            {
              role: 'system',
              content: this.language === 'zh'
                ? `听众决定先暂停不再继续听《${this.ledger.title}》。请用一句温和简短的中文礼貌回应。`
                : `The listener decided to stop "${this.ledger.title}". Acknowledge politely in one short spoken sentence.`,
            },
            {role: 'user', content: userText},
          ],
          constraintsAdded,
          meta: this.ledger.snapshot(),
        };
      }
      if (intent === 'RESUME' && !this.ledger.isComplete()) {
        const frame = this.intentStack.pop();
        this.transition(STATES.RESUMING, 'listener_resumed', {poppedFrame: Boolean(frame)});
        this.transition(STATES.DELIVERING, 'rebound_frontier', {unitIndex: this.ledger.unitIndex});
        return {
          state: this.state,
          action: 'DELIVER_WINDOW',
          messages: this.compileMessages(userText),
          constraintsAdded,
          meta: this.ledger.snapshot(),
        };
      }
      // Stay in DETOUR_PAUSED
      const messages = this.compileMessages(userText);
      this.detourTurns.push({role: 'user', content: userText});
      return {
        state: this.state,
        action: 'DETOUR_REPLY',
        messages,
        constraintsAdded,
        meta: this.ledger.snapshot(),
      };
    }

    // Fallback if utterance arrives in DELIVERING (e.g., turn-taking queue)
    const messages = this.compileMessages(userText);
    return {
      state: this.state,
      action: 'DELIVER_WINDOW',
      messages,
      constraintsAdded,
      meta: this.ledger.snapshot(),
    };
  }

  /**
   * Called after an assistant turn finishes playing completely without interruption.
   * In `DELIVERING` state with `horizonPacing: true`, returns `continueWindow: true`
   * along with the next window's compiled `messages` for seamless auto-chaining!
   */
  onAssistantCompleted(spokenText) {
    if (this.state === STATES.DETOUR_PAUSED) {
      this.detourTurns.push({role: 'assistant', content: String(spokenText || '').trim()});
      return {state: this.state, continueWindow: false, messages: null};
    }

    if (this.state === STATES.DELIVERING) {
      const wasFinalWindow = this.ledger.partition({paced: this.horizonPacing}).isFinalWindow;
      this.ledger.commitWindowCompleted({spokenText, paced: this.horizonPacing});

      if (this.ledger.isComplete()) {
        if (wasFinalWindow) {
          this.constraints.markCommitmentsFulfilled(this.turnCounter);
        }
        this.intentStack.clear();
        this.transition(STATES.COMPLETED, 'all_units_delivered');
        return {state: this.state, continueWindow: false, messages: null};
      }

      // More units remain -> seamlessly dispatch next paced window!
      return {
        state: this.state,
        continueWindow: true,
        messages: this.compileMessages('', {isAutoChain: true}),
        meta: this.ledger.snapshot(),
      };
    }

    return {state: this.state, continueWindow: false, messages: null};
  }

  /**
   * Called immediately when a confirmed barge-in interrupts active delivery.
   */
  onInterrupted({heardText = '', generatedText = '', playedMs = 0, totalSynthMs = 0, reason = 'barge_in'} = {}) {
    if (this.state !== STATES.DELIVERING) {
      return {state: this.state, bookmark: null};
    }
    this.transition(STATES.INTERRUPTED, reason);
    const bookmark = this.ledger.commitInterruption({
      heardText,
      generatedText,
      playedMs,
      totalSynthMs,
    });
    this.intentStack.push({
      task: this.ledger.title,
      unitIndex: bookmark.unitIndex,
      sentenceCursor: bookmark.sentenceCursor,
      cutExcerpt: bookmark.heardExcerpt,
      suspendedTurn: this.turnCounter,
    });
    this.transition(STATES.DETOUR_PAUSED, 'epistemic_lock_engaged', {
      unitIndex: bookmark.unitIndex,
      sentenceCursor: bookmark.sentenceCursor,
      usedFallbackEstimate: bookmark.usedFallbackEstimate,
    });
    return {state: this.state, bookmark};
  }

  snapshot() {
    return {
      state: this.state,
      config: {
        epistemicGating: this.epistemicGating,
        horizonPacing: this.horizonPacing,
      },
      turnCounter: this.turnCounter,
      ledger: this.ledger.snapshot(),
      intentStackDepth: this.intentStack.size,
      constraints: this.constraints.snapshot(),
      transitions: this.transitions,
    };
  }
}
