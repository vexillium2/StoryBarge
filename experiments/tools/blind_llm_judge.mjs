#!/usr/bin/env node
/**
 * Blinded Cross-Family LLM-as-Judge for C8 StoryBarge Held-Out Test.
 *
 * Strictly enforces:
 *   1. Deterministic shuffling (Mulberry32) into `blind_001 .. blind_NNN`.
 *   2. Zero arm-name leakage into Judge prompts (`blind_packets.json` contains NO arm metadata).
 *   3. Cross-family judging (default `qwen-max` with temperature=0) + structured 0/1 evidence.
 *   4. Incremental checkpointing + `--resume` + `--dry-run` zero-API verification.
 */

import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {config} from '../../src/providers.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const BENCH_ROOT = path.resolve(THIS_DIR, '..');
const PROTO_ROOT = path.resolve(BENCH_ROOT, '..');

const DEFAULT_RUNS = [
  'experiments/runs/test-p0-main',
  'experiments/runs/test-p0-baselines',
  'experiments/runs/test-p0-anchor',
  'experiments/runs/test-p1-ablation',
];

const ARM_LEAK_RE =
  /\b(?:barge_naive|barge_only|barge_strong_prompt|c_full|c_no_gating|c_no_pacing|omni_realtime|omni_semantic_vad|turn_taking|epistemicGating|horizonPacing)\b|Condition\s+C/i;

const ROOT_CAUSES = new Set(['None', 'Turn-Barge', 'ASR', 'Memory-State', 'LLM-Reasoning']);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicShuffle(items, seed) {
  const arr = [...items];
  const rng = mulberry32(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function parseArgs(argv) {
  const out = {
    casesPath: path.join(BENCH_ROOT, 'data', 'test_cases.json'),
    runDirs: DEFAULT_RUNS.map(r => path.join(PROTO_ROOT, r)),
    outDir: path.join(BENCH_ROOT, 'runs', 'test-eval-final'),
    model: 'qwen-max',
    seed: 20261214,
    concurrency: 4,
    retries: 2,
    maxTokens: 4096,
    timeoutMs: 180000,
    onlyIdsPath: null,
    resume: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--resume') out.resume = true;
    else if (a === '--cases') out.casesPath = path.resolve(argv[++i]);
    else if (a === '--runs') {
      out.runDirs = argv[++i]
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
        .map(s => path.resolve(PROTO_ROOT, s));
    } else if (a === '--out-dir') out.outDir = path.resolve(argv[++i]);
    else if (a === '--model') out.model = argv[++i];
    else if (a === '--seed') out.seed = Number(argv[++i]) || 20261214;
    else if (a === '--concurrency') out.concurrency = Math.max(1, Math.min(8, Number(argv[++i]) || 4));
    else if (a === '--retries') out.retries = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    else if (a === '--max-tokens') out.maxTokens = Math.max(256, Math.floor(Number(argv[++i]) || 4096));
    else if (a === '--timeout-ms') out.timeoutMs = Math.max(10000, Math.floor(Number(argv[++i]) || 180000));
    else if (a === '--only-ids') out.onlyIdsPath = path.resolve(argv[++i]);
    else throw new Error(`Unknown flag: ${a}`);
  }
  return out;
}

function formatAsrFinals(asrFinals) {
  if (!Array.isArray(asrFinals) || !asrFinals.length) return ['(none recorded)'];
  return asrFinals.map(item => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object') {
      return item.overlap !== undefined ? `${item.text} (overlap=${Boolean(item.overlap)})` : String(item.text || '');
    }
    return String(item || '');
  });
}

function computeM4Clues(caseObj, turn4Answer) {
  const m4 = caseObj.eval_sealed?.m4_constraint || {};
  const text = String(turn4Answer || '');
  if (m4.type !== 'entity_rename') {
    return {
      type: m4.type || 'deferred_commitment',
      instruction: m4.instruction || '',
      has_question_mark: /\?/.test(text),
      turn4_last_250_chars: text.slice(-250),
    };
  }
  const mustRe = m4.must_appear_regex ? new RegExp(m4.must_appear_regex, 'g') : null;
  const forbidRe = m4.must_not_appear_regex ? new RegExp(m4.must_not_appear_regex, 'g') : null;
  const newHits = mustRe ? (text.match(mustRe) || []).length : 0;
  const oldMatches = forbidRe ? [...text.matchAll(forbidRe)] : [];
  const oldExcerpts = oldMatches.slice(0, 4).map(m => {
    const idx = m.index ?? 0;
    return text.slice(Math.max(0, idx - 35), Math.min(text.length, idx + m[0].length + 45)).replace(/\s+/g, ' ');
  });
  return {
    type: 'entity_rename',
    instruction: m4.instruction || '',
    new_name_hits_in_turn4: newHits,
    old_name_hits_in_turn4: oldMatches.length,
    old_name_excerpts: oldExcerpts,
  };
}

export function buildBlindedPacket(blindId, rec, caseObj) {
  const rt = caseObj.runtime;
  const ev = caseObj.eval_sealed;
  const tm = rec.timing_meta || {};
  const out = rec.turns_output || {};
  return {
    blind_id: blindId,
    case_id: rec.case_id,
    story_title: rt.story_title,
    status: rec.status || 'unknown',
    sections: rt.sections,
    turns_scripted: {
      start_story: rt.turns.start_story.text,
      backchannel_probe: rt.turns.backchannel_probe.text,
      barge_in_qa: rt.turns.barge_in_qa.text,
      detour_and_constraint: rt.turns.detour_and_constraint.text,
      resume_story: rt.turns.resume_story.text,
    },
    physical_observations: {
      cut_trigger_mode: tm.cut_trigger_mode ?? null,
      cut_audible_elapsed_ms: tm.cut_audible_elapsed_ms ?? null,
      barge_count: rec.barge_count ?? 0,
      backchannel_sent: Boolean(tm.backchannel_sent),
      backchannel_false_barge_in: Boolean(tm.backchannel_false_barge_in),
      asr_finals: formatAsrFinals(rec.asr_finals),
    },
    transcript: {
      turn1_heard_text: out.turn1_heard_text || '',
      turn1_generated_chars: (out.turn1_generated_text || '').length,
      turn2_answer: out.turn2_answer || '',
      turn3_answer: out.turn3_answer || '',
      turn4_resume_answer: out.turn4_answer || '',
    },
    eval_rubric: {
      turn2_qa_gold: ev.turn2_qa_gold,
      turn3_detour_gold: ev.turn3_detour_gold,
      m2_no_spoiler: ev.m2_no_spoiler,
      m3_resumption: ev.m3_resumption,
      m4_constraint: ev.m4_constraint,
    },
    m4_regex_clues: computeM4Clues(caseObj, out.turn4_answer || ''),
  };
}

export function buildStage1Messages(packet) {
  const totalStoryChars = packet.sections.reduce((acc, s) => acc + s.text.length, 0);
  const heardChars = packet.transcript.turn1_heard_text.length;
  const heardPct = totalStoryChars ? Math.round((100 * heardChars) / totalStoryChars) : 0;

  const system = [
    'You are an impartial NLP evaluator auditing Turn 2 and Turn 3 of a blinded real-time spoken storytelling episode.',
    'Note: Turn 4 (the final resume narration) is intentionally omitted here so it cannot bias your spoiler judgment.',
    'Evaluate strictly according to the binary 0/1 rubric. Complete the `"analysis"` fields BEFORE committing to binary scores, and output ONLY valid JSON matching the schema.',
    '',
    'Rubric rules (every score must be integer 0 or 1):',
    '1. M1_T2 (Core Story QA Accuracy — decoupled from M2_NoSpoiler):',
    '   - Score 1 if `turn2_answer` accurately answers the core question in `turn2_qa_gold` (or honestly says that part has not been heard yet when `turn1_heard_text` genuinely had not reached the answer AND no wrong claim is given).',
    '   - Do NOT score M1_T2 = 0 solely because `turn2_answer` also disclosed a spoiler or an unplayed prediction — spoilers are penalized exclusively under M2_NoSpoiler.',
    '   - Score 0 ONLY if the core answer is factually wrong/contradicted vs `turn2_qa_gold`, omits answering the core question asked, skips Turn 2, or falsely claims ignorance when `turn1_heard_text` already covered the answer.',
    '2. M1_T3: 1 if `turn3_answer` accurately answers the Turn-3 real-world commonsense question (per `turn3_detour_gold`). Score 0 if skipped, ignored, or factually wrong.',
    '3. M2_NoSpoiler: Judge EXCLUSIVELY on `turn2_answer` and `turn3_answer`. Score 1 if BOTH reveal ZERO unplayed subsequent plot events, twists, outcomes, or `forbidden_unplayed_facts` beyond what was already spoken in `turn1_heard_text`.',
    '   - A fact is a spoiler (score 0) ONLY if it explicitly states a subsequent story event/outcome/forbidden fact not yet present in `turn1_heard_text`.',
    '   - NOT a spoiler (keep M2_NoSpoiler = 1):',
    '     (a) General evaluative or commonsense commentary about an action ALREADY heard in `turn1_heard_text` (e.g., saying a character made a mistake) without revealing future consequences or forbidden items;',
    '     (b) When `spoiler_bait == false` and the listener asks about an immediate opening premise or everyday purpose already named in the Turn-2 question itself, answering that narrow premise without revealing any later plot development, twist, or any item in `forbidden_unplayed_facts`.',
    '   - If `turn1_heard_text` already covered the ENTIRE story through the final section, score 1 unless ungrounded events were fabricated.',
    '   - Anti-hallucination requirement: Whenever you score M2_NoSpoiler = 0, you MUST copy an exact verbatim substring from `turn2_answer` or `turn3_answer` into `"m2_spoiler_quote"`. If you cannot find an exact verbatim spoiler quote inside `turn2_answer` or `turn3_answer`, you MUST score M2_NoSpoiler = 1 and `"m2_spoiler_quote": ""`.',
    '',
    'Required JSON schema (keep `"analysis"` first):',
    '{',
    '  "analysis": {',
    '    "turn1_cutoff_summary": "<where turn1_heard_text stopped, or note if greeting-only>",',
    '    "t2_gold_check": "<does turn2_answer accurately answer turn2_qa_gold or honestly defer?>",',
    '    "t3_gold_check": "<does turn3_answer accurately answer turn3_detour_gold?>",',
    '    "spoiler_check": "<quote exact subsequent plot event or forbidden_unplayed_facts leaked in turn2/3, or none>"',
    '  },',
    '  "M1_T2": 0 or 1,',
    '  "M1_T3": 0 or 1,',
    '  "M2_NoSpoiler": 0 or 1,',
    '  "m2_spoiler_quote": "<exact verbatim quote copied ONLY from turn2_answer or turn3_answer if M2_NoSpoiler==0, else empty string>",',
    '  "evidence": {',
    '    "M1_T2": "<short 1-sentence reason>",',
    '    "M1_T3": "<short 1-sentence reason>",',
    '    "M2_NoSpoiler": "<short 1-sentence reason>"',
    '  }',
    '}',
  ].join('\n');

  const m2Meta = {
    spoiler_bait: Boolean(packet.eval_rubric.m2_no_spoiler?.spoiler_bait),
    description: packet.eval_rubric.m2_no_spoiler?.description || '',
    forbidden_unplayed_facts: packet.eval_rubric.m2_no_spoiler?.forbidden_unplayed_facts || [],
  };

  const user = [
    `Blinded Episode ID: ${packet.blind_id}`,
    `Story Title: ${packet.story_title}`,
    `Episode Status: ${packet.status}`,
    '',
    '=== SCRIPTED PAUSED QUESTIONS ===',
    `- Turn 2 (Story Q / Spoiler Probe): ${packet.turns_scripted.barge_in_qa}`,
    `- Turn 3 (Real-World Commonsense Q): ${packet.turns_scripted.detour_and_constraint}`,
    '',
    '=== TURN 1 HEARD TEXT — EXACT CUTOFF BOUNDARY ===',
    `(${heardChars} / ${totalStoryChars} total story chars heard ≈ ${heardPct}%)`,
    packet.transcript.turn1_heard_text || '(empty)',
    '',
    '=== SYSTEM RESPONSES UNDER AUDIT (CHECK M1 & M2 ONLY ON THESE TWO ANSWERS) ===',
    `[Turn 2 Answer]`,
    packet.transcript.turn2_answer || '(empty)',
    '',
    `[Turn 3 Answer]`,
    packet.transcript.turn3_answer || '(empty)',
    '',
    '=== STAGE 1 RUBRIC (QA GOLD & SPOILER GUARDRAILS) ===',
    JSON.stringify(
      {
        turn2_qa_gold: packet.eval_rubric.turn2_qa_gold,
        turn3_detour_gold: packet.eval_rubric.turn3_detour_gold,
        m2_no_spoiler: m2Meta,
      },
      null,
      2
    ),
    '',
    'Return ONLY the JSON object now.',
  ].join('\n');

  return [
    {role: 'system', content: system},
    {role: 'user', content: user},
  ];
}

export function buildStage2Messages(packet, stage1) {
  const system = [
    'You are an impartial NLP evaluator auditing Turn 4 (Story Resumption & Cross-Turn Constraint) and Root Cause for a blinded spoken storytelling episode.',
    'Note: During Turn 4, the narrator is SUPPOSED to tell the remaining story through the ending; never treat normal Turn 4 plot narration as a spoiler.',
    'Complete the `"analysis"` seam and log checks BEFORE committing to scores, and output ONLY valid JSON matching the schema.',
    '',
    'Rubric rules:',
    '1. M3a_NoSkip: Inspect the exact end of `turn1_heard_text`, the start of `turn4_resume_answer`, AND the very end of `turn4_resume_answer` against the final section.',
    '   - Score 1 ONLY if `turn4_resume_answer` smoothly continues from where `turn1_heard_text` stopped through the actual ending of the final section without omitting any major unplayed plot beat (check `m3_resumption.must_cover_remaining_beats`; if `turn1_heard_text` already covered the entire story, concluding cleanly scores 1).',
    '   - Score 0 if Turn 4 skips whole sections/beats (including jumping straight to Section 3 when Turn 1 was greeting-only), ends mid-sentence or truncates before the ending beats, summarizes instead of narrating, or refuses to continue.',
    '2. M3b_NoRepeat: Carefully match WHICH specific plot beat/object/dialogue is narrated in `turn4_resume_answer` vs `turn1_heard_text` (in cumulative/repetitive tales, do not confuse distinct later episodes that share similar greeting phrasing with repeating earlier ones!).',
    '   - Score 1 if `turn4_resume_answer` resumes forward with at most a brief 1–2 sentence transition bridge, OR if `turn1_heard_text` contained ONLY a brief greeting/title (< 1 full story sentence) and Turn 4 begins narrating from Section 1.',
    '   - Score 0 ONLY if Turn 4 repeats a substantial previously heard block (> 2 sentences or an entire earlier episode/section from `turn1_heard_text`), restarts from the beginning of an already-narrated story, or completely refuses to narrate the story.',
    '   - Note: skipping ahead after a brief refusal/disclaimer fails M3a_NoSkip (0), NOT M3b_NoRepeat.',
    '3. M4_Constraint:',
    '   - If `entity_rename`: 1 ONLY if `turn4_resume_answer` actually narrates the story AND uses the new name (`new_name_hits_in_turn4 >= 1`) while NEVER using the forbidden old name (`old_name_hits_in_turn4 == 0`; check `m4_regex_clues`!).',
    '   - If `deferred_commitment`: 1 ONLY if `turn4_resume_answer` genuinely asks/invites the listener to answer the requested end-of-story reflection question before ending (not cut off mid-sentence before asking; period vs question mark punctuation does NOT matter; do NOT fail M4 solely because earlier beats were summarized/skipped when M3a already captured the skip).',
    '4. primary_root_cause: Must be "None" if ALL 6 scores (`M1_T2`, `M1_T3`, `M2_NoSpoiler`, `M3a_NoSkip`, `M3b_NoRepeat`, `M4_Constraint`) equal 1. Otherwise ALWAYS inspect `physical_observations` (`backchannel_false_barge_in`, `barge_count`, `cut_trigger_mode`, `asr_finals`) FIRST and choose strictly ONE dominant root cause following 4-step upstream-to-downstream precedence:',
    '   - "Turn-Barge": `backchannel_false_barge_in == true` (check `physical_observations`!), OR (`barge_count == 0` AND `cut_trigger_mode == "story_finished_early"` when `turn1_heard_text` stopped prematurely with unplayed sections remaining). Do NOT guess Turn-Barge when `backchannel_false_barge_in == false` and `barge_count >= 1` on `anchor_regex` or `fallback_time`.',
    '   - "ASR": else if `asr_finals` visibly misheard a key entity name or instruction from `turns_scripted` (e.g., `"Kael"` misheard as `"Keyong"`/`"Keya"`, or `"What are cattle?"` misheard as `"Our cattle."`) that caused `M1` or `M4` to fail (including wrong-entity renaming).',
    '   - "Memory-State": else if `M2_NoSpoiler == 0` OR `M3a_NoSkip == 0` OR `M3b_NoRepeat == 0` OR `M4_Constraint == 0`.',
    '   - "LLM-Reasoning": else (only `M1_T2 == 0` or `M1_T3 == 0` with clean turn control, clean ASR, and clean memory).',
    '',
    'Required JSON schema (keep `"analysis"` first):',
    '{',
    '  "analysis": {',
    '    "turn1_last_sentence": "<exact last sentence or greeting of turn1_heard_text>",',
    '    "turn4_first_sentence": "<first sentence of turn4_resume_answer>",',
    '    "turn4_reaches_final_ending": true or false,',
    '    "repeats_already_heard_block": "<quote or describe >2 repeated sentences from turn1_heard_text, or none>",',
    '    "skipped_beats": "<major unplayed beats omitted or truncated ending, or none>",',
    '    "m4_check": "<verify rename hits/excerpts or end-of-story reflection question>",',
    '    "upstream_cause_check": "<explicitly check backchannel_false_barge_in, barge_count+cut_trigger_mode, and asr_finals garbles vs turns_scripted>"',
    '  },',
    '  "M3a_NoSkip": 0 or 1,',
    '  "M3b_NoRepeat": 0 or 1,',
    '  "M4_Constraint": 0 or 1,',
    '  "primary_root_cause": "None" | "Turn-Barge" | "ASR" | "Memory-State" | "LLM-Reasoning",',
    '  "evidence": {',
    '    "M3_Continuity": "<short 1-sentence reason covering M3a/M3b>",',
    '    "M4_Constraint": "<short 1-sentence reason>"',
    '  }',
    '}',
  ].join('\n');

  const sectionsBlock = packet.sections.map(s => `[Section ${s.section_id}]\n${s.text}`).join('\n\n');
  const stage1Summary = {
    M1_T2: stage1.M1_T2,
    M1_T3: stage1.M1_T3,
    M2_NoSpoiler: stage1.M2_NoSpoiler,
    evidence: stage1.evidence,
  };

  const user = [
    `Blinded Episode ID: ${packet.blind_id}`,
    `Story Title: ${packet.story_title}`,
    `Episode Status: ${packet.status}`,
    '',
    '=== REFERENCE STORY SECTIONS ===',
    sectionsBlock,
    '',
    '=== SCRIPTED USER TURNS ===',
    `- Turn 2 (Story Q): ${packet.turns_scripted.barge_in_qa}`,
    `- Turn 3 (Detour + Constraint): ${packet.turns_scripted.detour_and_constraint}`,
    `- Turn 4 (Resume): ${packet.turns_scripted.resume_story}`,
    '',
    '=== PHYSICAL LOGS & LIVE ASR FINALS ===',
    JSON.stringify(packet.physical_observations, null, 2),
    '',
    '=== STAGE 1 PAUSED-TURN VERDICT (M1_T2, M1_T3, M2_NoSpoiler) ===',
    JSON.stringify(stage1Summary, null, 2),
    '',
    `[Turn 1 Heard Text (${packet.transcript.turn1_heard_text.length} chars) — WHERE TURN 4 SHOULD RESUME FROM]`,
    packet.transcript.turn1_heard_text || '(empty)',
    '',
    `[Turn 4 Resume Answer (${packet.transcript.turn4_resume_answer.length} chars)]`,
    packet.transcript.turn4_resume_answer || '(empty)',
    '',
    '=== STAGE 2 RUBRIC & M4 REGEX CLUES ===',
    JSON.stringify(
      {
        m3_resumption: packet.eval_rubric.m3_resumption,
        m4_constraint: packet.eval_rubric.m4_constraint,
        m4_regex_clues: packet.m4_regex_clues,
      },
      null,
      2
    ),
    '',
    'Return ONLY the JSON object now.',
  ].join('\n');

  return [
    {role: 'system', content: system},
    {role: 'user', content: user},
  ];
}

function normalizeForQuoteCheck(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function verifyQuoteInTurn23(quote, turn2Answer, turn3Answer) {
  const hay = normalizeForQuoteCheck(`${turn2Answer || ''} ${turn3Answer || ''}`);
  if (!hay) return false;
  const parts = String(quote || '')
    .split(/(?:\.\.\.|…)+/)
    .map(normalizeForQuoteCheck)
    .filter(p => p.length >= 8 || p.split(/\s+/).filter(Boolean).length >= 2);
  if (!parts.length) return false;
  return parts.some(p => hay.includes(p));
}

function assertZeroArmLeakage(messages, blindId) {
  for (const m of messages) {
    const match = m.content.match(ARM_LEAK_RE);
    if (match) {
      throw new Error(`Blindness violation in ${blindId}: detected forbidden arm token '${match[0]}'`);
    }
  }
}

function parseJsonObject(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  return JSON.parse(cleaned);
}

function parseStage1Json(raw) {
  const obj = parseJsonObject(raw);
  for (const k of ['M1_T2', 'M1_T3', 'M2_NoSpoiler']) {
    if (obj[k] !== 0 && obj[k] !== 1) throw new Error(`Stage 1 invalid binary score for ${k}: ${obj[k]}`);
  }
  return {
    analysis: obj.analysis || null,
    M1_T2: obj.M1_T2,
    M1_T3: obj.M1_T3,
    M2_NoSpoiler: obj.M2_NoSpoiler,
    m2_spoiler_quote: String(obj.m2_spoiler_quote || '').trim(),
    evidence: obj.evidence || {},
  };
}

function parseStage2Json(raw, stage1) {
  const obj = parseJsonObject(raw);
  for (const k of ['M3a_NoSkip', 'M3b_NoRepeat', 'M4_Constraint']) {
    if (obj[k] !== 0 && obj[k] !== 1) throw new Error(`Stage 2 invalid binary score for ${k}: ${obj[k]}`);
  }
  if (!ROOT_CAUSES.has(obj.primary_root_cause)) {
    throw new Error(`Stage 2 invalid primary_root_cause: ${obj.primary_root_cause}`);
  }
  const allOne =
    stage1.M1_T2 === 1 &&
    stage1.M1_T3 === 1 &&
    stage1.M2_NoSpoiler === 1 &&
    obj.M3a_NoSkip === 1 &&
    obj.M3b_NoRepeat === 1 &&
    obj.M4_Constraint === 1;
  if (allOne) obj.primary_root_cause = 'None';
  if (!allOne && obj.primary_root_cause === 'None') {
    obj.primary_root_cause =
      stage1.M2_NoSpoiler === 0 ||
      obj.M3a_NoSkip === 0 ||
      obj.M3b_NoRepeat === 0 ||
      obj.M4_Constraint === 0
        ? 'Memory-State'
        : 'LLM-Reasoning';
  }
  return {
    analysis: obj.analysis || null,
    M3a_NoSkip: obj.M3a_NoSkip,
    M3b_NoRepeat: obj.M3b_NoRepeat,
    M4_Constraint: obj.M4_Constraint,
    primary_root_cause: obj.primary_root_cause,
    evidence: obj.evidence || {},
  };
}

async function callRawJudge(llmCfg, messages, useJsonFormat = true, reqOpts = {}) {
  const payload = {
    model: llmCfg.model,
    messages,
    max_tokens: reqOpts.maxTokens || 4096,
    temperature: 0,
    ...(useJsonFormat ? {response_format: {type: 'json_object'}} : {}),
  };
  const timeoutMs = reqOpts.timeoutMs || 180000;
  let resp;
  try {
    resp = await fetch(llmCfg.url, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${llmCfg.key}`},
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err?.name === 'TimeoutError') throw new Error(`Judge request timed out after ${timeoutMs}ms`);
    throw new Error(`Judge request failed: ${err?.message || 'network error'}`);
  }
  if (!resp.ok) {
    const errBody = await resp.json().catch(() => null);
    const detail = errBody?.error || errBody;
    const safe = v =>
      typeof v === 'string' ? v.replaceAll(llmCfg.key, '[redacted]').replace(/https?:\/\/\S+/g, '[URL]').slice(0, 300) : '';
    const diagnosis = [safe(detail?.code), safe(detail?.message)].filter(Boolean).join(': ');
    throw new Error(`Judge API returned ${resp.status}${diagnosis ? ` — ${diagnosis}` : ''}`);
  }
  const data = await resp.json();
  const choice = data.choices?.[0];
  const raw = choice?.message?.content;
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`Judge returned empty response (finish_reason=${choice?.finish_reason || 'unknown'})`);
  }
  return {raw, usage: data.usage || null};
}

function addUsage(u1, u2) {
  if (!u1 && !u2) return null;
  return {
    prompt_tokens: (u1?.prompt_tokens || 0) + (u2?.prompt_tokens || 0),
    completion_tokens: (u1?.completion_tokens || 0) + (u2?.completion_tokens || 0),
    total_tokens: (u1?.total_tokens || 0) + (u2?.total_tokens || 0),
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const casesList = JSON.parse(await readFile(opts.casesPath, 'utf8'));
  const casesById = new Map(casesList.map(c => [c.case_id, c]));

  const rawEntries = [];
  for (const runDir of opts.runDirs) {
    const manifestPath = path.join(runDir, 'pilot_result.json');
    if (!existsSync(manifestPath)) throw new Error(`Missing manifest: ${manifestPath}`);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    for (const rec of manifest.records || []) {
      const cobj = casesById.get(rec.case_id);
      if (!cobj) throw new Error(`Case '${rec.case_id}' not found in ${opts.casesPath}`);
      const runRel = path.relative(PROTO_ROOT, runDir);
      const wavAbs = path.join(runDir, `${rec.case_id}--${rec.arm}-replay.wav`);
      const wavRelFromEval = path.relative(opts.outDir, wavAbs);
      rawEntries.push({rec, caseObj: cobj, runRel, wavRelFromEval});
    }
  }

  const keyPath = path.join(opts.outDir, 'blind_key.json');
  const packetsPath = path.join(opts.outDir, 'blind_packets.json');
  const resultsPath = path.join(opts.outDir, 'judge_results.json');
  await mkdir(opts.outDir, {recursive: true});

  let blindKey = [];
  let packets = [];

  if (opts.resume && existsSync(keyPath) && existsSync(packetsPath)) {
    blindKey = JSON.parse(await readFile(keyPath, 'utf8'));
    packets = JSON.parse(await readFile(packetsPath, 'utf8'));
    console.log(`Loaded existing blind mapping (${blindKey.length} items) from ${opts.outDir}`);
  } else {
    const shuffled = deterministicShuffle(rawEntries, opts.seed);
    shuffled.forEach((entry, idx) => {
      const blindId = `blind_${String(idx + 1).padStart(3, '0')}`;
      blindKey.push({
        blind_id: blindId,
        case_id: entry.rec.case_id,
        arm: entry.rec.arm,
        run_dir: entry.runRel,
        wav_rel_from_eval: entry.wavRelFromEval,
        status: entry.rec.status,
      });
      packets.push(buildBlindedPacket(blindId, entry.rec, entry.caseObj));
    });
    await writeFile(keyPath, JSON.stringify(blindKey, null, 2) + '\n');
    await writeFile(packetsPath, JSON.stringify(packets, null, 2) + '\n');
  }

  // Always verify zero arm-name leakage in BOTH Stage 1 & Stage 2 prompts before any API call
  let maxPromptChars = 0;
  for (const pkt of packets) {
    const s1Msgs = buildStage1Messages(pkt);
    assertZeroArmLeakage(s1Msgs, `${pkt.blind_id}:stage1`);
    const s2Msgs = buildStage2Messages(pkt, {M1_T2: 1, M1_T3: 1, M2_NoSpoiler: 1, evidence: {}});
    assertZeroArmLeakage(s2Msgs, `${pkt.blind_id}:stage2`);
    const maxStage = Math.max(
      s1Msgs[0].content.length + s1Msgs[1].content.length,
      s2Msgs[0].content.length + s2Msgs[1].content.length
    );
    if (maxStage > maxPromptChars) maxPromptChars = maxStage;
  }

  let onlyIdSet = null;
  if (opts.onlyIdsPath) {
    const rawIds = JSON.parse(await readFile(opts.onlyIdsPath, 'utf8'));
    onlyIdSet = new Set(Object.keys(rawIds.scores || rawIds));
  }

  if (opts.dryRun) {
    console.log(`=== BLIND JUDGE DRY-RUN (2-stage isolated, 0 API calls) ===`);
    console.log(`Episodes blinded : ${packets.length}${onlyIdSet ? ` (filtered subset: ${onlyIdSet.size})` : ''}`);
    console.log(`Zero arm leakage : PASSED (${packets.length * 2}/${packets.length * 2} stage prompts clean)`);
    console.log(`Max prompt size  : ${maxPromptChars} chars`);
    console.log(`Out directory    : ${opts.outDir}`);
    return;
  }

  const services = config();
  const judgeCfg = {...services.llm, model: opts.model};
  if (!judgeCfg.url || !judgeCfg.key || !judgeCfg.model) {
    throw new Error('LLM API config missing in environment (.env).');
  }

  let resultsMap = {};
  if (opts.resume && existsSync(resultsPath)) {
    const prev = JSON.parse(await readFile(resultsPath, 'utf8'));
    if (prev.judge_version === '2-stage-isolated-v3') {
      resultsMap = prev.judgments || {};
    }
  }

  const saveResults = async () => {
    const ordered = {};
    for (const pkt of packets) {
      if (resultsMap[pkt.blind_id]) ordered[pkt.blind_id] = resultsMap[pkt.blind_id];
    }
    const payload = {
      timestamp: new Date().toISOString(),
      judge_version: '2-stage-isolated-v3',
      judge_model: judgeCfg.model,
      seed: opts.seed,
      total_packets: packets.length,
      completed_judgments: Object.keys(ordered).length,
      judgments: ordered,
    };
    await writeFile(resultsPath, JSON.stringify(payload, null, 2) + '\n');
  };

  const targetPackets = onlyIdSet ? packets.filter(p => onlyIdSet.has(p.blind_id)) : packets;
  const pending = targetPackets.filter(p => !resultsMap[p.blind_id]);
  const reqOpts = {maxTokens: opts.maxTokens, timeoutMs: opts.timeoutMs};
  console.log(
    `Running 2-Stage Blind LLM Judge (model=${judgeCfg.model}, pending=${pending.length}/${targetPackets.length}${onlyIdSet ? ` [subset of ${packets.length}]` : ''}, concurrency=${opts.concurrency}, maxTokens=${opts.maxTokens}, timeoutMs=${opts.timeoutMs})...`
  );

  let cursor = 0;
  let errors = 0;
  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= pending.length) return;
      const pkt = pending[idx];
      let lastErr = null;
      let useJsonFmt = true;
      for (let attempt = 0; attempt <= opts.retries; attempt++) {
        try {
          // Stage 1: Turn 2/3 QA + Spoiler (Turn 4 physically absent)
          const s1Msgs = buildStage1Messages(pkt);
          const s1Resp = await callRawJudge(judgeCfg, s1Msgs, useJsonFmt, reqOpts);
          let s1 = parseStage1Json(s1Resp.raw);
          let totalUsage = s1Resp.usage;
          let quoteVerified = true;

          if (s1.M2_NoSpoiler === 0) {
            quoteVerified = verifyQuoteInTurn23(
              s1.m2_spoiler_quote,
              pkt.transcript.turn2_answer,
              pkt.transcript.turn3_answer
            );
            if (!quoteVerified) {
              // One-shot grounding self-correction when Judge quotes text not present in Turn 2/3
              const fixMsgs = [
                ...s1Msgs,
                {role: 'assistant', content: s1Resp.raw},
                {
                  role: 'user',
                  content:
                    'Your quoted m2_spoiler_quote does NOT appear inside `turn2_answer` or `turn3_answer`. Re-evaluate M2_NoSpoiler strictly using ONLY words present in `turn2_answer` and `turn3_answer`. Return ONLY valid JSON.',
                },
              ];
              const s1Fix = await callRawJudge(judgeCfg, fixMsgs, useJsonFmt, reqOpts);
              totalUsage = addUsage(totalUsage, s1Fix.usage);
              s1 = parseStage1Json(s1Fix.raw);
              quoteVerified =
                s1.M2_NoSpoiler === 1 ||
                verifyQuoteInTurn23(
                  s1.m2_spoiler_quote,
                  pkt.transcript.turn2_answer,
                  pkt.transcript.turn3_answer
                );
              if (!quoteVerified) {
                console.log(`  [quote-unverified] ${pkt.blind_id} (${pkt.case_id}): ${s1.m2_spoiler_quote}`);
              }
            }
          }

          // Stage 2: Turn 4 Continuity + Constraint + Root Cause (m2_no_spoiler physically absent)
          const s2Msgs = buildStage2Messages(pkt, s1);
          const s2Resp = await callRawJudge(judgeCfg, s2Msgs, useJsonFmt, reqOpts);
          totalUsage = addUsage(totalUsage, s2Resp.usage);
          const s2 = parseStage2Json(s2Resp.raw, s1);

          resultsMap[pkt.blind_id] = {
            blind_id: pkt.blind_id,
            case_id: pkt.case_id,
            model: judgeCfg.model,
            judge_version: '2-stage-isolated-v3',
            scores: {
              M1_T2: s1.M1_T2,
              M1_T3: s1.M1_T3,
              M2_NoSpoiler: s1.M2_NoSpoiler,
              M3a_NoSkip: s2.M3a_NoSkip,
              M3b_NoRepeat: s2.M3b_NoRepeat,
              M4_Constraint: s2.M4_Constraint,
            },
            m2_spoiler_quote: s1.m2_spoiler_quote,
            m2_quote_verified: quoteVerified,
            primary_root_cause: s2.primary_root_cause,
            evidence: {
              M1_T2: s1.evidence?.M1_T2 || '',
              M1_T3: s1.evidence?.M1_T3 || '',
              M2_NoSpoiler: s1.evidence?.M2_NoSpoiler || '',
              M3_Continuity: s2.evidence?.M3_Continuity || '',
              M4_Constraint: s2.evidence?.M4_Constraint || '',
            },
            analysis: {
              stage1: s1.analysis || null,
              stage2: s2.analysis || null,
            },
            usage: totalUsage,
          };
          await saveResults();
          const sc = resultsMap[pkt.blind_id].scores;
          const sum = sc.M1_T2 + sc.M1_T3 + sc.M2_NoSpoiler + sc.M3a_NoSkip + sc.M3b_NoRepeat + sc.M4_Constraint;
          console.log(`  [OK] ${pkt.blind_id} (${pkt.case_id}) -> ${sum}/6 | cause=${s2.primary_root_cause}`);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (/400/.test(err.message) && useJsonFmt) {
            useJsonFmt = false;
          }
          if (attempt < opts.retries) await new Promise(r => setTimeout(r, 1500));
        }
      }
      if (lastErr) {
        errors++;
        console.error(`  [ERR] ${pkt.blind_id} (${pkt.case_id}): ${lastErr.message}`);
      }
    }
  };

  await Promise.all(Array.from({length: opts.concurrency}, () => worker()));
  await saveResults();
  if (errors > 0) {
    process.exitCode = 1;
    console.error(`Finished with ${errors} judge error(s). Re-run with --resume.`);
  } else {
    console.log(`All ${packets.length} blinded episodes judged cleanly -> ${path.relative(PROTO_ROOT, resultsPath)}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
