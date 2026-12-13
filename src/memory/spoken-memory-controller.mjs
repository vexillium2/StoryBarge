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
    epistemicGating = true,
    horizonPacing = true,
    asyncExtractor = null,
    maxDetourHistoryTurns = 6,
  } = {}) {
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
  compileMessages(userText, {isAutoChain = false} = {}) {
    const part = this.ledger.partition({paced: this.horizonPacing});
    const overrides = this.constraints.getActiveOverrides();
    const commitments = this.constraints.getPendingCommitments();

    const constraintBlock = overrides.length
      ? ['Active Listener Constraints (STRICTLY OVERRIDE original source text):', ...overrides.map(o => `- ${o.instruction}`)].join('\n')
      : '';

    const glossaryBlock = this.ledger.glossary.length
      ? `Key Entities / Terms (use to disambiguate live ASR homophones): ${this.ledger.glossary.join(', ')}`
      : '';

    // ---- Mode A: DETOUR_PAUSED (Epistemic Lock) ----
    if (this.state === STATES.DETOUR_PAUSED) {
      const knowledgeSection = this.epistemicGating
        ? [
            `Confirmed Content Already Heard by the Listener:`,
            part.heardText || '(Delivery had only just begun.)',
            ``,
            `[Upcoming content beyond this point is LOCKED and NOT yet heard. Do NOT invent or fabricate future plot events. If the listener asks what happens next or asks about unrevealed events, warmly say it is still a secret coming up soon and invite them to guess based only on what was already heard.]`,
          ].join('\n')
        : [
            `Full Content Text (epistemic gating disabled for ablation):`,
            this.ledger.fullText(),
          ].join('\n');

      const sysParts = [
        `Guided Voice Session (PAUSED FOR Q&A) — "${this.ledger.title}".`,
        `Shared Rules (strictly enforce while paused):`,
        formatSharedStoryPolicy(),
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
    const deliveryText = this.epistemicGating
      ? part.activeWindowText
      : this.horizonPacing
        ? this.ledger.currentUnit()?.text || ''
        : this.ledger.fullText();

    const finalCommitBlock =
      part.isFinalWindow && commitments.length
        ? [
            `Final-Window Listener Commitment (REQUIRED — immediately after speaking the final sentence of the passage above, add 1–2 natural spoken sentences fulfilling the listener's end-of-story request below):`,
            ...commitments.map(c => `- ${c.instruction}`),
          ].join('\n')
        : '';

    const resumeHint =
      part.isMidUnitResume && this.epistemicGating
        ? [
            `The listener previously heard up to: "${this.ledger.lastCutExcerpt}"`,
            `Smoothly deliver the remaining passage below without meta-commentary or restarting earlier parts.`,
          ].join('\n')
        : isAutoChain
          ? `Seamlessly continue directly into the next passage below in the same warm spoken voice—no meta-commentary, no "Section X" labels, no repeating earlier text.`
          : `Begin delivering the passage below vividly in natural spoken English—no meta-commentary or "Section X" labels.`;

    const sysParts = [
      `Guided Voice Session (ACTIVE DELIVERY) — "${this.ledger.title}".`,
      `Shared Rules (override default 2–3 sentence brevity ONLY while actively delivering the passage below):`,
      formatSharedStoryPolicy(),
      resumeHint,
      constraintBlock,
      `Passage to Deliver Now (deliver faithfully and completely in natural spoken English, preserving the original events without inventing extra scenes, skipping sentences, or adding future passages):\n${deliveryText}`,
      finalCommitBlock,
    ].filter(Boolean);

    const commitCue =
      part.isFinalWindow && commitments.length
        ? `Immediately after finishing the final sentence of the passage, fulfill the listener's end-of-story request: ${commitments.map(c => c.instruction).join('; ')}`
        : '';

    const userPrompt = isAutoChain
      ? commitCue
        ? `Continue seamlessly with the final passage. ${commitCue}`
        : 'Continue seamlessly with the next passage.'
      : commitCue
        ? `${userText}\n(${commitCue})`
        : userText;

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
        messages: this.compileMessages(userText),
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
              content: `The listener decided to stop "${this.ledger.title}". Acknowledge politely in one short spoken sentence.`,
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
