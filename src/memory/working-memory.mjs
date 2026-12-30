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

  // Abandonment cues (English + Chinese)
  if (
    /\b(?:stop the story|cancel the story|never ?mind the story|skip the rest|don't continue|do not continue|switch to a different|forget the story)\b/i.test(
      text
    ) ||
    /(?:不听故事了|别讲故事了|不用继续讲|取消这个故事|换个故事|算了别讲了)/.test(text)
  ) {
    return 'ABANDON';
  }

  // Strip future-conditional clauses ("after/once/when you finish ...", "等你讲完故事...") before checking immediate resume
  const withoutFutureClause = text
    .replace(
      /\b(?:right\s+)?(?:after|once|when)\s+(?:you\s+)?(?:finish|are done|complete|end)\b[^.?!]*/gi,
      ' '
    )
    .replace(/\b(?:at the end of the story|when the (?:whole )?story is over)\b[^.?!]*/gi, ' ')
    .replace(/(?:等|在)?(?:你|这个)?(?:故事)?讲完(?:这个故事|故事)?(?:之后|以后|后)?[^。！？?!]*/g, ' ')
    .replace(/(?:在)?故事(?:结束|结尾)(?:之后|以后|后|时)?[^。！？?!]*/g, ' ');

  const hasEnQuestion = /\?/.test(withoutFutureClause) &&
    /\b(?:why|what|who|where|how|when|which|could|would|do|does|did|is|are|can)\b/i.test(withoutFutureClause);

  const hasZhQuestion = /[？?]/.test(withoutFutureClause) &&
    /(?:为什么|为何|怎么|什么|谁|哪|吗|呢|是不是|能不能|可以吗|有没有|多少|干嘛)/.test(withoutFutureClause);

  const hasQuestion = hasEnQuestion || hasZhQuestion;

  const hasEnResume =
    /\b(?:continue|keep going|go on|resume|pick up|carry on|tell me the rest|finish telling|read the rest|back to the story|where we stopped|where we left off)\b/i.test(
      withoutFutureClause
    );

  const hasZhResume =
    /(?:继续讲|接着讲|往下讲|继续说故事|把故事讲完|从刚才[^。！？?!]{0,16}(?:继续|接着)|回到故事|讲完这个故事|继续这个故事)/.test(
      withoutFutureClause
    );

  // If the user both asks a side question AND mentions continuing later, stay in DETOUR unless
  // there is no substantive question left after stripping future clauses.
  if ((hasEnResume || hasZhResume) && !hasQuestion) return 'RESUME';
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

  // 1a. Explicit "change ... name from X to Y" / "rename X to Y" (English + Chinese)
  const explicitRename =
    text.match(
      /\b(?:change|rename)\b[^.?!]{0,45}?\b(?:from\s+)?([A-Z][a-zA-Z'-]{1,24})\s+to\s+([A-Z][a-zA-Z'-]{1,24})\b/
    ) ||
    text.match(
      /\b(?:instead of|don't like the name|do not like the name|not)\s+([A-Z][a-zA-Z'-]{1,24})[^.?!]{0,50}?\b(?:call\s+(?:him|her|it|the\s+\w+)|name\s+(?:him|her|it))\s+(?:by the name\s+)?([A-Z][a-zA-Z'-]{1,24})\b/i
    ) ||
    text.match(
      /\bcall\s+([A-Z][a-zA-Z'-]{1,24})\s+(?:by the name\s+)?([A-Z][a-zA-Z'-]{1,24})\b/
    ) ||
    text.match(
      /(?:把|将)([^\s，,。！？?!]{1,12})(?:的名字)?(?:改名?叫|改名为|改成|叫作|叫做|换成)([^\s，,。！？?!]{1,12})/
    ) ||
    text.match(
      /(?:不要叫|别叫)([^\s，,。！？?!]{1,12})[^。！？?!]{0,16}?(?:改叫|叫他|叫她|叫它|叫作|叫做)([^\s，,。！？?!]{1,12})/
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

  // 3. Deferred end-of-delivery commitments (English + Chinese)
  const deferMatch =
    text.match(
      /\b(?:(?:right\s+)?(?:after|once|when)\s+(?:you\s+)?(?:finish|are done|complete|end)|when the (?:whole\s+)?story(?:\s+is)?\s+over|at the (?:very\s+)?end(?:\s+of the story)?|right up to you\.?\s*finish)[^?!\n]{0,80}[,.!\n]*\s*(?:please\s+)?([^?!]{6,180})/i
    ) ||
    text.match(
      /\bplease\s+end\s+by\s+([^.?!]{6,160})/i
    ) ||
    text.match(
      /(?:等|在)?(?:你)?讲完(?:这个)?故事(?:[，,、。.\s\n]*(?:之后|以后|后))?[，,、。.\s\n]*(?:[^\n。！？?!]{4,120}[。！？?!]?|(?:请|麻烦|记得|我们|再)[^\n]{2,60})(?:[\n\s]+(?:我们|再|请|还有|聊聊|讨论|问|说说)[^\n]{2,120}){0,3}/
    ) ||
    text.match(
      /(?:故事(?:结束|结尾)(?:后|以后|之后|时))[，,、。.\s\n]*[^\n。！？?!]{4,120}[。！？?!]?/
    );
  if (deferMatch) {
    const rawClause = deferMatch[0].replace(/\s*\n+\s*/g, ' ').trim();
    extracted.push({
      kind: 'deferred_commitment',
      trigger: 'on_complete',
      instruction: rawClause,
      turn,
    });
  }

  return extracted;
}
