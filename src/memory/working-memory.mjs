/**
 * WorkingMemory: Domain-general LIFO IntentStack + Non-Destructive ConstraintStore
 * + Turn-Intent & Constraint Extractors (deterministic fast path + optional async LLM path).
 */

export class IntentStack {
  constructor() {
    this.frames = [];
  }
  push(frame) {
    this.frames.push({...frame, pushedAt: Date.now()});
    return this.frames.length;
  }
  peek() {
    return this.frames.length ? this.frames[this.frames.length - 1] : null;
  }
  pop() {
    return this.frames.pop() || null;
  }
  clear() {
    this.frames = [];
  }
  get size() {
    return this.frames.length;
  }
}

/**
 * Zep-inspired non-destructive ConstraintStore.
 * Tracks overrides & deferred commitments with explicit lifecycle:
 *   ACTIVE -> SUPERSEDED (when replaced by a newer override) | FULFILLED (when executed)
 */
export class ConstraintStore {
  constructor() {
    this.items = [];
    this.nextId = 1;
  }

  /**
   * Add or supersede an entity rename / style constraint.
   * Handles chained renames cleanly: if A->B is active and user later says B->C,
   * marks A->B SUPERSEDED and activates A->C so source text containing A maps directly to C!
   */
  upsertOverride({kind, target, value, instruction, turn = 0}) {
    const normTarget = String(target || '').trim();
    const normValue = String(value || '').trim();
    if (!kind || !normValue) return null;

    let canonicalTarget = normTarget;
    for (const item of this.items) {
      if (item.status !== 'ACTIVE' || item.kind !== kind) continue;
      const sameTarget =
        normTarget && item.target && item.target.toLowerCase() === normTarget.toLowerCase();
      const chainedTarget =
        kind === 'entity_override' &&
        normTarget &&
        item.value &&
        item.value.toLowerCase() === normTarget.toLowerCase();
      if (sameTarget || chainedTarget) {
        if (chainedTarget && item.target) canonicalTarget = item.target;
        item.status = 'SUPERSEDED';
        item.supersededAtTurn = turn;
      }
    }

    const record = {
      id: `c${this.nextId++}`,
      kind, // 'entity_override' | 'style_rule'
      target: canonicalTarget,
      value: normValue,
      instruction:
        instruction ||
        (kind === 'entity_override'
          ? `Always refer to "${canonicalTarget}" as "${normValue}" (never use "${canonicalTarget}").`
          : normValue),
      status: 'ACTIVE',
      createdTurn: turn,
    };
    this.items.push(record);
    return record;
  }

  addCommitment({instruction, trigger = 'on_complete', turn = 0}) {
    const clean = String(instruction || '').trim();
    if (!clean) return null;
    // Deduplicate identical active commitments
    const dup = this.items.find(
      i =>
        i.status === 'ACTIVE' &&
        i.kind === 'deferred_commitment' &&
        i.instruction.toLowerCase() === clean.toLowerCase()
    );
    if (dup) return dup;
    const record = {
      id: `c${this.nextId++}`,
      kind: 'deferred_commitment',
      trigger,
      instruction: clean,
      status: 'ACTIVE',
      createdTurn: turn,
    };
    this.items.push(record);
    return record;
  }

  markCommitmentsFulfilled(turn = 0) {
    const fulfilled = [];
    for (const item of this.items) {
      if (item.status === 'ACTIVE' && item.kind === 'deferred_commitment') {
        item.status = 'FULFILLED';
        item.fulfilledAtTurn = turn;
        fulfilled.push(item);
      }
    }
    return fulfilled;
  }

  getActiveOverrides() {
    return this.items.filter(
      i => i.status === 'ACTIVE' && (i.kind === 'entity_override' || i.kind === 'style_rule')
    );
  }

  getPendingCommitments() {
    return this.items.filter(i => i.status === 'ACTIVE' && i.kind === 'deferred_commitment');
  }

  snapshot() {
    return this.items.map(i => ({...i}));
  }
}

/**
 * Domain-general turn-intent classifier for paused detour turns.
 * Carefully distinguishes FUTURE temporal clauses ("after/when you finish the story...")
 * from IMMEDIATE resumption commands ("now continue / keep going / resume").
 */
export function classifyPausedTurnIntent(utterance) {
  const text = String(utterance || '').trim();
  if (!text) return 'DETOUR';

  // Abandonment cues
  if (
    /\b(?:stop the story|cancel the story|never ?mind the story|skip the rest|don't continue|do not continue|switch to a different|forget the story)\b/i.test(
      text
    )
  ) {
    return 'ABANDON';
  }

  // Strip future-conditional clauses ("after/once/when you finish ...") before checking immediate resume
  const withoutFutureClause = text
    .replace(
      /\b(?:right\s+)?(?:after|once|when)\s+(?:you\s+)?(?:finish|are done|complete|end)\b[^.?!]*/gi,
      ' '
    )
    .replace(/\b(?:at the end of the story|when the (?:whole )?story is over)\b[^.?!]*/gi, ' ');

  const hasQuestion = /\?/.test(withoutFutureClause) &&
    /\b(?:why|what|who|where|how|when|which|could|would|do|does|did|is|are|can)\b/i.test(withoutFutureClause);

  const hasImmediateResume =
    /\b(?:continue|keep going|go on|resume|pick up|carry on|tell me the rest|finish telling|read the rest|back to the story|where we stopped|where we left off)\b/i.test(
      withoutFutureClause
    );

  // If the user both asks a side question AND mentions continuing later, stay in DETOUR unless
  // there is no substantive question left after stripping future clauses.
  if (hasImmediateResume && !hasQuestion) return 'RESUME';
  return 'DETOUR';
}

/**
 * Domain-general fast-path extractor (0 ms) for entity overrides, style rules,
 * and deferred end-of-delivery commitments.
 */
export function extractConstraintsDeterministic(utterance, {knownEntities = [], turn = 0} = {}) {
  const text = String(utterance || '').trim();
  const extracted = [];
  if (!text) return extracted;

  // 1a. Explicit "change ... name from X to Y" / "rename X to Y"
  const explicitRename =
    text.match(
      /\b(?:change|rename)\b[^.?!]{0,45}?\b(?:from\s+)?([A-Z][a-zA-Z'-]{1,24})\s+to\s+([A-Z][a-zA-Z'-]{1,24})\b/
    ) ||
    text.match(
      /\b(?:instead of|don't like the name|do not like the name|not)\s+([A-Z][a-zA-Z'-]{1,24})[^.?!]{0,50}?\b(?:call\s+(?:him|her|it|the\s+\w+)|name\s+(?:him|her|it))\s+(?:by the name\s+)?([A-Z][a-zA-Z'-]{1,24})\b/i
    ) ||
    text.match(
      /\bcall\s+([A-Z][a-zA-Z'-]{1,24})\s+(?:by the name\s+)?([A-Z][a-zA-Z'-]{1,24})\b/
    );

  if (explicitRename) {
    const oldName = explicitRename[1];
    const newName = explicitRename[2];
    if (oldName.toLowerCase() !== newName.toLowerCase()) {
      extracted.push({
        kind: 'entity_override',
        target: oldName,
        value: newName,
        instruction: `Always use the name "${newName}" instead of "${oldName}" for all remaining delivery.`,
        turn,
      });
    }
  } else {
    // 1b. "call the dog Milo" when knownEntities has a character name
    const roleRename = text.match(
      /\b(?:please\s+)?call\s+(?:the\s+\w+|him|her|it)\s+(?:by the name\s+)?([A-Z][a-zA-Z'-]{1,24})\b/
    );
    if (roleRename) {
      const newName = roleRename[1];
      const matchedOld = knownEntities.find(
        e => /^[A-Z]/.test(e) && e.toLowerCase() !== newName.toLowerCase()
      );
      if (matchedOld) {
        extracted.push({
          kind: 'entity_override',
          target: matchedOld,
          value: newName,
          instruction: `Always use the name "${newName}" instead of "${matchedOld}" for all remaining delivery.`,
          turn,
        });
      }
    }
  }

  // 2. Style / tone constraints
  const styleMatch = text.match(
    /\b(?:make (?:it|the rest|the story)|keep (?:it|the tone)|don't make (?:it|the story))\s+([^.?!]{4,80})/i
  );
  if (styleMatch) {
    extracted.push({
      kind: 'style_rule',
      target: 'delivery_tone',
      value: styleMatch[0].trim(),
      instruction: `Follow listener tone/style preference: "${styleMatch[0].trim()}".`,
      turn,
    });
  }

  // 3. Deferred end-of-delivery commitments (also tolerates minor ASR word dropouts / sentence splits)
  const deferMatch =
    text.match(
      /\b(?:(?:right\s+)?(?:after|once|when)\s+(?:you\s+)?(?:finish|are done|complete|end)|when the (?:whole\s+)?story(?:\s+is)?\s+over|at the (?:very\s+)?end(?:\s+of the story)?|right up to you\.?\s*finish)[^?!\n]{0,80}[,.!\n]*\s*(?:please\s+)?([^?!]{6,180})/i
    ) ||
    text.match(
      /\bplease\s+end\s+by\s+([^.?!]{6,160})/i
    );
  if (deferMatch) {
    const rawClause = deferMatch[0].trim();
    extracted.push({
      kind: 'deferred_commitment',
      trigger: 'on_complete',
      instruction: rawClause,
      turn,
    });
  }

  return extracted;
}
