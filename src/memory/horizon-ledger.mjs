/**
 * ContentLedger: Domain-general ordered content tracker & acoustic bookmark.
 *
 * Works for any ordered spoken content (stories, lesson steps, NPC briefings, tours).
 * Maintains the boundary between:
 *   - HEARD:  content confirmed acoustically delivered to the listener
 *   - ACTIVE: the current unit (or its unheard tail after an interruption)
 *   - LOCKED: future units strictly beyond the active window (hidden during detours)
 */

export function splitSentences(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const parts = clean.match(/[^.!?。！？]+(?:[.!?。！？]+["'”’)\]]*|$)/g) || [clean];
  return parts.map(s => s.trim()).filter(Boolean);
}

function normalizeWords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

const ALIGN_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'his', 'her', 'was', 'were',
  'had', 'have', 'has', 'from', 'into', 'onto', 'but', 'not', 'are', 'you',
  'she', 'him', 'its', 'all', 'out', 'who', 'one', 'two', 'they', 'them',
  'their', 'been', 'being', 'upon', 'over', 'under', 'when', 'then', 'than',
  'what', 'which', 'where', 'there', 'here', 'very', 'some', 'such', 'only',
  'just', 'also', 'even', 'more', 'most', 'much', 'about', 'after', 'before',
  'would', 'could', 'should', 'will', 'shall', 'did', 'does', 'doing', 'said',
  'says', 'like', 'back', 'down', 'away', 'went', 'came', 'made', 'make',
]);

function contentWords(text) {
  const tokens = normalizeWords(text);
  const out = [];
  for (const w of tokens) {
    if (/[\u4e00-\u9fff]/.test(w)) {
      const cjk = w.replace(/[^\u4e00-\u9fff]/g, '');
      if (cjk.length <= 2) {
        if (cjk.length >= 2) out.push(cjk);
      } else {
        for (let i = 0; i < cjk.length - 1; i++) {
          out.push(cjk.slice(i, i + 2));
        }
      }
      const asciiParts = w.match(/[a-z0-9]{3,}/g) || [];
      for (const a of asciiParts) {
        if (!ALIGN_STOPWORDS.has(a)) out.push(a);
      }
    } else if (w.length >= 3 && !ALIGN_STOPWORDS.has(w)) {
      out.push(w);
    }
  }
  return out;
}

/**
 * Upper-bound speaking speed floor (~5 CJK chars/s, ~16 Latin non-space chars/s)
 * so early-canceled streaming TTS (`totalSynthMs`) never exaggerates `playedMs / totalSynthMs`.
 */
function minExpectedSpeechDurationMs(text) {
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u4e00-\u9fff]/.test(ch)) cjk++;
    else if (!/\s/.test(ch)) other++;
  }
  return cjk * 200 + other * 60;
}

/**
 * Fallback sub-sentence estimator when TTS sentence-end timestamps yielded empty heardText
 * (e.g., interrupted mid-way through a long first sentence after 20+ seconds of playback).
 */
export function estimateSpokenPrefix(generatedText, playedMs, totalSynthMs) {
  const clean = String(generatedText || '').replace(/\s+/g, ' ').trim();
  if (!clean || !Number.isFinite(playedMs) || playedMs <= 0) return '';
  const floorMs = minExpectedSpeechDurationMs(clean);
  const baseDenom = Number.isFinite(totalSynthMs) && totalSynthMs > playedMs ? totalSynthMs : playedMs + 1500;
  const denom = Math.max(baseDenom, floorMs);
  const ratio = Math.max(0.05, Math.min(0.92, playedMs / denom));
  const rawCut = Math.max(1, Math.floor(clean.length * ratio));
  // Snap backward to a word or punctuation boundary so we don't slice mid-word.
  let cut = rawCut;
  while (cut > 12 && !/[\s,;:.!?，；：。！？]/.test(clean[cut - 1])) cut--;
  return clean.slice(0, cut).trim();
}

/**
 * Aligns confirmed spoken text (which may be a natural spoken paraphrase of the source unit)
 * to the sentence index in `sourceSentences` so we know which tail sentences remain unheard.
 */
function alignHeardSentenceCount(sourceSentences, heardText, generatedText) {
  if (!sourceSentences.length) return 0;
  const heardAll = normalizeWords(heardText);
  if (!heardAll.length) return 0;

  // 1. Check lexical anchor using deduplicated content words from the tail of heardText.
  //    Filtering stopwords prevents later sentences with repeated "the"/"and" from stealing matches.
  const heardContent = contentWords(heardText);
  const anchorPool = heardContent.length ? heardContent : heardAll;
  const tailWindow = new Set(anchorPool.slice(-8));
  let bestIdx = -1;
  let bestHits = 0;
  for (let i = 0; i < sourceSentences.length; i++) {
    const sWordSet = new Set(contentWords(sourceSentences[i]));
    let hits = 0;
    for (const w of sWordSet) {
      if (tailWindow.has(w)) hits++;
    }
    if (hits > bestHits && hits >= 2) {
      bestHits = hits;
      bestIdx = i;
    }
  }
  if (bestIdx >= 0) {
    // Advance past `bestIdx` ONLY when `heardText` ends at a sentence boundary
    // and covers most of that sentence's content words; otherwise keep `bestIdx`
    // in the active tail so the unheard half of the interrupted sentence is never dropped.
    const endsSentence = /[.!?。！？]["'”’)\]]*$/.test(String(heardText || '').trim());
    const heardSet = new Set(heardContent.length ? heardContent : heardAll);
    const targetWords = [...new Set(contentWords(sourceSentences[bestIdx]))];
    const coverage = targetWords.length
      ? targetWords.filter(w => heardSet.has(w)).length / targetWords.length
      : 0;
    if (endsSentence && coverage >= 0.65) {
      return Math.min(sourceSentences.length - 1, bestIdx + 1);
    }
    return bestIdx;
  }

  // 2. Fallback: proportional fraction of heardAll vs generatedWords (or sourceWords).
  const refWords = normalizeWords(generatedText || sourceSentences.join(' '));
  const frac = Math.min(0.95, heardAll.length / Math.max(1, refWords.length));
  return Math.min(sourceSentences.length - 1, Math.floor(frac * sourceSentences.length));
}

export class ContentLedger {
  constructor({title = '', units = [], glossary = []} = {}) {
    if (!Array.isArray(units) || !units.length) {
      throw new Error('ContentLedger requires at least one content unit');
    }
    this.title = title;
    this.units = units.map((u, idx) => ({
      index: idx,
      id: u.id ?? u.section_id ?? idx + 1,
      text: String(u.text || '').trim(),
      sentences: splitSentences(u.text || ''),
    }));
    this.glossary = [...new Set(glossary.filter(Boolean))];

    // Monotonic delivery progress
    this.unitIndex = 0; // Index of current active unit (== units.length when fully delivered)
    this.sentenceCursor = 0; // Sentence index inside units[unitIndex] confirmed heard
    this.completedUnits = []; // {index, id, sourceText, spokenText}
    this.currentUnitHeardText = ''; // Confirmed spoken prefix of units[unitIndex]
    this.lastCutExcerpt = '';
  }

  isComplete() {
    return this.unitIndex >= this.units.length;
  }

  currentUnit() {
    return this.isComplete() ? null : this.units[this.unitIndex];
  }

  remainingUnitCount() {
    return Math.max(0, this.units.length - this.unitIndex);
  }

  isFinalUnit() {
    return !this.isComplete() && this.unitIndex === this.units.length - 1;
  }

  /**
   * Commit a cleanly finished delivery window.
   * If `paced` is true, advances by 1 unit; if false, marks all remaining units delivered.
   */
  commitWindowCompleted({spokenText = '', paced = true} = {}) {
    if (this.isComplete()) return;
    if (paced) {
      const u = this.units[this.unitIndex];
      this.completedUnits.push({
        index: u.index,
        id: u.id,
        sourceText: u.text,
        spokenText: (this.currentUnitHeardText + ' ' + spokenText).trim(),
      });
      this.unitIndex += 1;
      this.sentenceCursor = 0;
      this.currentUnitHeardText = '';
      this.lastCutExcerpt = '';
    } else {
      while (this.unitIndex < this.units.length) {
        const u = this.units[this.unitIndex];
        this.completedUnits.push({
          index: u.index,
          id: u.id,
          sourceText: u.text,
          spokenText: this.unitIndex === this.units.length - 1 ? spokenText : u.text,
        });
        this.unitIndex += 1;
      }
      this.sentenceCursor = 0;
      this.currentUnitHeardText = '';
      this.lastCutExcerpt = '';
    }
  }

  /**
   * Snapshot acoustic progress upon a barge-in interruption.
   * Uses confirmed `heardText` first, falling back to proportional time estimation
   * when interrupted mid-sentence before a TTS sentence-end marker.
   */
  commitInterruption({heardText = '', generatedText = '', playedMs = 0, totalSynthMs = 0} = {}) {
    if (this.isComplete()) {
      return {usedFallbackEstimate: false, heardExcerpt: '', unitIndex: this.unitIndex, sentenceCursor: 0};
    }

    let confirmed = String(heardText || '').trim();
    let usedFallbackEstimate = false;
    // Do not advance sentenceCursor on an empty-heard boundary interrupt right after unit start (< 2.5s).
    if (!confirmed && playedMs >= 2500 && generatedText) {
      confirmed = estimateSpokenPrefix(generatedText, playedMs, totalSynthMs);
      usedFallbackEstimate = Boolean(confirmed);
    }

    const u = this.units[this.unitIndex];
    if (confirmed) {
      this.currentUnitHeardText = this.currentUnitHeardText
        ? `${this.currentUnitHeardText} ${confirmed}`.trim()
        : confirmed;
      this.lastCutExcerpt = confirmed.slice(-220).trim();
      const aligned = alignHeardSentenceCount(u.sentences, this.currentUnitHeardText, generatedText);
      // Monotonic: never move sentenceCursor backward on repeated interruptions in the same unit.
      this.sentenceCursor = Math.max(this.sentenceCursor, aligned);
    }

    return {
      usedFallbackEstimate,
      heardExcerpt: this.lastCutExcerpt,
      unitIndex: this.unitIndex,
      unitId: u.id,
      sentenceCursor: this.sentenceCursor,
      remainingSentencesInUnit: Math.max(1, u.sentences.length - this.sentenceCursor),
    };
  }

  /**
   * Returns the strict three-zone epistemic partition:
   *   - heardText:        everything confirmed delivered to the listener so far
   *   - activeWindowText: exact unheard tail of current unit (or all remaining units if !paced)
   *   - lockedFutureText: strictly future content withheld during DETOUR_PAUSED
   */
  partition({paced = true} = {}) {
    const heardParts = this.completedUnits.map(c => c.sourceText);
    if (this.currentUnitHeardText) {
      heardParts.push(this.currentUnitHeardText);
    }
    const heardText = heardParts.join('\n\n').trim();

    if (this.isComplete()) {
      return {
        heardText,
        activeWindowText: '',
        lockedFutureText: '',
        unitIndex: this.unitIndex,
        totalUnits: this.units.length,
        isMidUnitResume: false,
        isFinalWindow: true,
      };
    }

    const cur = this.units[this.unitIndex];
    const remainingCurSentences = cur.sentences.slice(this.sentenceCursor);
    const curTail = remainingCurSentences.length ? remainingCurSentences.join(' ') : cur.text;
    const isMidUnitResume = this.sentenceCursor > 0 || Boolean(this.currentUnitHeardText);

    if (paced) {
      const lockedFutureText = this.units
        .slice(this.unitIndex + 1)
        .map(u => u.text)
        .join('\n\n');
      return {
        heardText,
        activeWindowText: curTail,
        lockedFutureText,
        unitIndex: this.unitIndex,
        unitId: cur.id,
        totalUnits: this.units.length,
        isMidUnitResume,
        isFinalWindow: this.unitIndex === this.units.length - 1,
      };
    }

    // Unpaced mode (for C - Pacing ablation): activeWindow covers all remaining units.
    const rest = [curTail, ...this.units.slice(this.unitIndex + 1).map(u => u.text)].join('\n\n');
    return {
      heardText,
      activeWindowText: rest,
      lockedFutureText: '',
      unitIndex: this.unitIndex,
      unitId: cur.id,
      totalUnits: this.units.length,
      isMidUnitResume,
      isFinalWindow: true,
    };
  }

  /** Full raw text (used ONLY when epistemicGating is explicitly disabled for ablation). */
  fullText() {
    return this.units.map(u => u.text).join('\n\n');
  }

  snapshot() {
    return {
      title: this.title,
      unitIndex: this.unitIndex,
      totalUnits: this.units.length,
      sentenceCursor: this.sentenceCursor,
      completedUnitIds: this.completedUnits.map(u => u.id),
      currentUnitHeardChars: this.currentUnitHeardText.length,
      lastCutExcerpt: this.lastCutExcerpt,
      isComplete: this.isComplete(),
    };
  }
}
