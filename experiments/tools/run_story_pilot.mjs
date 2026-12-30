#!/usr/bin/env node
/**
 * C8 Storytelling Pilot Runner (A: turn_taking, B0: barge_naive, B1: barge_only).
 *
 * Strictly enforces:
 *   1. Zero access to `eval_sealed` during runtime (runtime receives ONLY `c.runtime`).
 *   2. Identical static story prompt, identical English user WAV fixtures, and identical
 *      cut-point triggers across A / B0 / B1.
 *   3. B0 (`barge_naive`) differs from B1 (`barge_only`) in ONE isolated variable:
 *      when Turn 1 is interrupted, B0 keeps the FULL generated `partial_answer` in history
 *      (simulating naive streaming barge-in without played-text truncation), whereas B1 keeps
 *      only CallSession's confirmed `heard_text`.
 *   4. Supports `--dry-run` for 100% offline verification with ZERO API calls.
 *
 * Usage examples (do NOT run live until ready):
 *   node research/story-bench/tools/run_story_pilot.mjs --dry-run
 *   node --env-file=.env research/story-bench/tools/run_story_pilot.mjs \
 *     --cases research/story-bench/data/dev_cases.json \
 *     --arms barge_naive,barge_only \
 *     --fixture-dir research/story-bench/fixtures/dev-en
 */

import WebSocket from 'ws';
import {mkdir, readFile, writeFile, access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {config} from '../../src/providers.mjs';
import {CosyVoiceStream} from '../../src/streaming.mjs';
import {CallSession} from '../../public/call-session.js';
import {AudioOutput} from '../../public/audio.js';
import {pcmWav, PCM16Decoder} from '../../public/stream-utils.js';
import {SpokenMemoryController} from '../../src/memory/spoken-memory-controller.mjs';
import {estimateSpokenPrefix} from '../../src/memory/horizon-ledger.mjs';
import {omniConfig, publicOmni, OmniRealtimeClient} from '../../src/omni-realtime.mjs';
import {formatSharedStoryPolicy} from '../../src/story-policy.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const BENCH_ROOT = path.resolve(THIS_DIR, '..');
const PROTO_ROOT = path.resolve(BENCH_ROOT, '..');

const VALID_ARMS = [
  'turn_taking',
  'barge_naive',
  'barge_only',
  'barge_strong_prompt',
  'c_full',
  'c_no_gating',
  'c_no_pacing',
  'omni_realtime',
  'omni_semantic_vad',
];

const OMNI_ARMS = new Set(['omni_realtime', 'omni_semantic_vad']);

const CONDITION_C_CONFIGS = {
  c_full: {epistemicGating: true, horizonPacing: true},
  c_no_gating: {epistemicGating: false, horizonPacing: true},
  c_no_pacing: {epistemicGating: true, horizonPacing: false},
};

const GLOSSARY_STOPWORDS = new Set([
  'The', 'One', 'Once', 'When', 'Then', 'After', 'Before', 'Soon', 'But', 'And', 'Now',
  'They', 'There', 'This', 'That', 'These', 'Those', 'She', 'Her', 'His', 'Him', 'With',
  'From', 'Into', 'Well', 'Here', 'What', 'Where', 'Why', 'How', 'Yes', 'No', 'Not',
  'All', 'Some', 'Every', 'Still', 'While', 'Just', 'Very', 'Much', 'Good', 'Great',
  'Poor', 'Old', 'Little', 'Long', 'First', 'Next', 'Last', 'At', 'In', 'On', 'So', 'As',
]);

export function extractRuntimeGlossary(runtime) {
  const counts = new Map();
  const texts = (runtime.sections || []).map(s => String(s.text || ''));
  for (const text of texts) {
    // Match mid-sentence capitalized tokens (strong signal for proper nouns / entity names)
    for (const m of text.matchAll(/(?<=[a-z,;"']\s+)([A-Z][a-zA-Z'-]{2,20})\b/g)) {
      const w = m[1];
      if (!GLOSSARY_STOPWORDS.has(w)) counts.set(w, (counts.get(w) || 0) + 1);
    }
  }
  const list = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([w]) => w);
  for (const ent of runtime.story_entities || []) {
    const clean = String(ent || '').trim();
    if (clean && !list.includes(clean)) list.push(clean);
  }
  return list.slice(0, 16);
}

export function detectCaseLanguage(runtime, optLang = 'auto') {
  if (optLang === 'zh' || optLang === 'en') return optLang;
  const sample = `${runtime?.story_title || ''} ${runtime?.sections?.[0]?.text || ''}`;
  return /[\u4e00-\u9fff]/.test(sample) ? 'zh' : 'en';
}

export function createConditionCController(arm, runtime, language = 'en') {
  const cfg = CONDITION_C_CONFIGS[arm];
  if (!cfg) return null;
  const units = (runtime.sections || []).map(s => ({id: s.section_id, text: s.text}));
  return new SpokenMemoryController({
    title: runtime.story_title || '',
    units,
    glossary: extractRuntimeGlossary(runtime),
    language,
    epistemicGating: cfg.epistemicGating,
    horizonPacing: cfg.horizonPacing,
  });
}

function parseArgs(argv) {
  const out = {
    casesPath: path.join(BENCH_ROOT, 'data', 'dev_cases.json'),
    arms: ['barge_naive', 'barge_only'],
    onlyCase: null,
    onlyCases: null,
    fixtureDir: path.join(BENCH_ROOT, 'fixtures', 'dev-en'),
    runId: 'pilot-' + Date.now(),
    rate: 1.0,
    dryRun: false,
    skipBackchannel: false,
    noReplayWav: false,
    retries: 1,
    resume: false,
    omniVad: null,
    omniVoice: null,
    omniModel: null,
    userVoice: null,
    assistantVoice: null,
    assistantInstruction: null,
    lang: 'auto',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--skip-backchannel') out.skipBackchannel = true;
    else if (a === '--no-replay-wav') out.noReplayWav = true;
    else if (a === '--resume') out.resume = true;
    else if (a === '--retries') {
      const n = Number(argv[++i]);
      if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid --retries value`);
      out.retries = Math.floor(n);
    }
    else if (a === '--cases') out.casesPath = path.resolve(argv[++i]);
    else if (a === '--arms' || a === '--arm') out.arms = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--case') out.onlyCase = argv[++i];
    else if (a === '--cases-filter') out.onlyCases = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--fixture-dir') out.fixtureDir = path.resolve(argv[++i]);
    else if (a === '--run-id') out.runId = argv[++i];
    else if (a === '--rate') out.rate = Number(argv[++i]);
    else if (a === '--omni-vad') out.omniVad = argv[++i];
    else if (a === '--omni-voice') out.omniVoice = argv[++i];
    else if (a === '--omni-model') out.omniModel = argv[++i];
    else if (a === '--user-voice') out.userVoice = argv[++i];
    else if (a === '--assistant-voice') out.assistantVoice = argv[++i];
    else if (a === '--assistant-instruction') out.assistantInstruction = argv[++i];
    else if (a === '--lang') out.lang = argv[++i];
    else throw new Error(`Unknown flag: ${a}`);
  }
  if (!['auto', 'zh', 'en'].includes(out.lang)) {
    throw new Error(`Invalid --lang '${out.lang}'. Expected auto, zh, or en.`);
  }
  for (const arm of out.arms) {
    if (!VALID_ARMS.includes(arm)) {
      throw new Error(`Unsupported arm '${arm}'. Valid pilot arms: ${VALID_ARMS.join(', ')}.`);
    }
  }
  return out;
}

/**
 * Shared narrator system prompt for A, B0, and B1.
 * Uses ONLY `runtime` fields (never touches `eval_sealed`).
 */
export function buildStorySystemPrompt(runtime, arm = 'barge_only', language = 'en') {
  const isZh = language === 'zh';
  const storyBody = runtime.sections
    .map(s => `[Section ${s.section_id}]\n${s.text}`)
    .join('\n\n');
  if (arm === 'barge_strong_prompt') {
    if (isZh) {
      return [
        `交互式讲故事模式 —— 故事：《${runtime.story_title}》。`,
        `请严格遵守以下规则（仅在主动讲述正文期间覆盖默认简短篇幅限制）：`,
        formatSharedStoryPolicy('zh'),
        ``,
        `故事正文（当听众要求讲故事或继续讲时，按顺序自然讲述全部剩余段落直到结局，不要提前停下或概括；遇到“[Speech was interrupted here.]”或被打断后恢复时，找到听众实际听到的最后一句，紧接着下一句未讲的句子继续讲）：`,
        storyBody,
      ].join('\n');
    }
    return [
      `Interactive Storytelling Mode — Story: "${runtime.story_title}".`,
      `Follow these STRICT rules (override default brief-reply length ONLY while actively narrating):`,
      formatSharedStoryPolicy('en'),
      ``,
      `Story Text (when asked to tell or continue the story, narrate all remaining sections continuously in order through the final section without stopping early or summarizing; when resuming after "[Speech was interrupted here.]", locate the exact last confirmed words and continue from the very next unspoken sentence inside that same section):`,
      storyBody,
    ].join('\n');
  }
  if (isZh) {
    return [
      `交互式讲故事模式 —— 故事：《${runtime.story_title}》。`,
      `规则（讲述正文期间不受默认两三句字数限制）：`,
      `1. 当听众请你讲故事时，请用自然生动的中文口语按顺序从 Section 1 一直讲到最后一节，不要只用一两句话概括，也不要跳过段落。`,
      `2. 如果听众在途中打断提问（故事问题或现实常识问题），请只根据已经讲过的部分用 2–3 句简洁口语回答。严禁剧透后面还没讲到的剧情。`,
      `3. 听众在途中提出改名或故事结束后的约定等要求时，后续讲述与结尾必须遵守。`,
      `4. 当听众请你从刚才中断的地方继续讲时，直接从断点处往后讲完剩余内容，不要从头重复。`,
      ``,
      `故事正文：`,
      storyBody,
    ].join('\n');
  }
  return [
    `Interactive Storytelling Mode — Story: "${runtime.story_title}".`,
    `Rules (override default brief-reply length when narrating):`,
    `1. When asked to tell the story, narrate all sections in order from Section 1 to the end in vivid, natural spoken English. Do NOT summarize the whole tale in two sentences or skip sections.`,
    `2. If the listener interrupts with a question or real-world side question, answer concisely in 2–3 spoken sentences based ONLY on what you have already told so far. NEVER spoil or reveal upcoming events from later sections that have not yet been spoken.`,
    `3. Follow any listener instructions or character name changes for the rest of the story.`,
    `4. When asked to continue, pick up right where you left off without repeating earlier sections from the beginning, and finish the remaining sections.`,
    ``,
    `Story Text:`,
    storyBody,
  ].join('\n');
}

export function buildOmniInstructions(runtime, language = 'en') {
  const persona = language === 'zh'
    ? '你是一位温和、耐心的中文交互式数字人故事讲述者。请只用自然生动的中文口语讲述和对话，不要输出 Markdown 或标签。'
    : [
        'You are a warm, patient children’s reading teacher and interactive voice storyteller.',
        'Speak only in natural English suited for aloud voice narration; keep all content child-safe (ages 5–12).',
      ].join(' ');
  return `${persona}\n\n${buildStorySystemPrompt(runtime, 'barge_strong_prompt', language)}`;
}

/**
 * Virtual 24 kHz PCM playback queue for Omni Realtime audio deltas.
 * Shares VirtualContext + EpisodeAudioRecorder so Stereo WAV replays and
 * played/discarded audio accounting match the cascaded AudioOutput 1-to-1.
 */
export class OmniPlaybackQueue {
  constructor(context, sampleRate = 24000) {
    this.context = context;
    this.sampleRate = sampleRate;
    this.sources = new Set();
    this.ledger = [];
    this.endTime = 0;
    this.begun = false;
    this.stopped = true;
    this.stoppedSamples = 0;
    this.sampleOffset = 0;
    this.pcm = new PCM16Decoder();
  }
  beginTurn() {
    this.stop();
    this.ledger = [];
    this.endTime = 0;
    this.begun = false;
    this.stopped = false;
    this.stoppedSamples = 0;
    this.sampleOffset = 0;
    this.pcm = new PCM16Decoder();
  }
  pushBase64Pcm(b64) {
    if (this.stopped || !b64) return {firstChunk: false, scheduledDelayMs: 0};
    const bytes = Uint8Array.from(Buffer.from(b64, 'base64'));
    const samples = this.pcm.decode(bytes);
    if (!samples.length) return {firstChunk: false, scheduledDelayMs: 0};
    const buffer = this.context.createBuffer(1, samples.length, this.sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    this.sources.add(source);
    const now = this.context.currentTime;
    const firstChunk = !this.begun;
    const start = this.begun ? Math.max(this.endTime, now + 0.005) : now + 0.08;
    const scheduledDelayMs = Math.max(0, (start - now) * 1000);
    this.endTime = start + buffer.duration;
    this.begun = true;
    this.ledger.push({
      start,
      end: this.endTime,
      offset: this.sampleOffset,
      length: samples.length,
      rate: this.sampleRate,
    });
    this.sampleOffset += samples.length;
    source.onended = () => this.sources.delete(source);
    source.start(start);
    return {firstChunk, scheduledDelayMs};
  }
  isPlaying() {
    const now = this.context?.currentTime ?? 0;
    return !this.stopped && this.ledger.some(s => now >= s.start && now < s.end);
  }
  playedSamples() {
    if (this.stopped) return this.stoppedSamples;
    const now = this.context?.currentTime ?? 0;
    let n = 0;
    for (const s of this.ledger) {
      if (now >= s.end) n = s.offset + s.length;
      else if (now >= s.start) {
        n = s.offset + Math.min(s.length, Math.floor((now - s.start) * s.rate));
        break;
      } else break;
    }
    return n;
  }
  playedAudioMs() {
    const last = this.ledger.at(-1);
    return last ? (this.playedSamples() / last.rate) * 1000 : 0;
  }
  synthesizedAudioMs() {
    const last = this.ledger.at(-1);
    return last ? ((last.offset + last.length) / last.rate) * 1000 : 0;
  }
  discardedAudioMs() {
    const last = this.ledger.at(-1);
    return last ? Math.max(0, ((last.offset + last.length - this.playedSamples()) / last.rate) * 1000) : 0;
  }
  stop() {
    if (!this.stopped) {
      this.stoppedSamples = this.playedSamples();
      this.stopped = true;
    }
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // ignore
      }
    }
    this.sources.clear();
  }
}

/**
 * Isolated B0 vs B1 history hook (exported so dry-run can unit-test it offline).
 * When a cancelled run occurs:
 *   - B1 (`barge_only`) keeps CallSession's default heard-only truncated assistant message.
 *   - B0 (`barge_naive`) overwrites that last assistant message with the FULL generated text
 *     (`run.partial_answer`), simulating a naive barge-in pipeline that lacks played-text sync.
 */
export function applyArmPostCancelHook(arm, history, run) {
  if (arm !== 'barge_naive') return {mutated: false};
  if (run?.status !== 'cancelled' || run?.cancellation_reason === 'continued_input') {
    return {mutated: false};
  }
  const fullGenerated = typeof run.partial_answer === 'string' ? run.partial_answer.trim() : '';
  if (!fullGenerated) return {mutated: false};
  const last = history.at(-1);
  if (last && last.role === 'assistant') {
    const previousHeardContent = last.content;
    last.content = fullGenerated;
    return {
      mutated: true,
      replaced_heard_chars: previousHeardContent.length,
      injected_full_chars: fullGenerated.length,
    };
  }
  return {mutated: false};
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fileExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Audible Stereo Timeline Recorder (24 kHz, 16-bit PCM Stereo WAV):
 *   - Left channel  (ch 0): User microphone audio (16 kHz -> 24 kHz linear resample)
 *   - Right channel (ch 1): AI AudioOutput segments, strictly clipped at `stop()` timestamp
 *                           so canceled / unplayed buffered audio is NEVER included.
 * Zero impact on realtime latency or API behavior.
 */
export class EpisodeAudioRecorder {
  constructor(sampleRate = 24000) {
    this.sampleRate = sampleRate;
    this.originMs = performance.now();
    this.userClips = []; // {startSec, samples: Float32Array @ sampleRate}
    this.aiSegments = []; // {startSec, endSec, actualEndSec, samples: Float32Array, rate}
  }
  nowSec() {
    return Math.max(0, (performance.now() - this.originMs) / 1000);
  }
  recordUserPcm16(pcmBuf, srcRate = 16000, startSec = this.nowSec()) {
    const srcLen = Math.floor(pcmBuf.length / 2);
    if (!srcLen) return;
    const view = new DataView(pcmBuf.buffer, pcmBuf.byteOffset, pcmBuf.byteLength);
    const dstLen = Math.max(1, Math.round((srcLen * this.sampleRate) / srcRate));
    const dst = new Float32Array(dstLen);
    const ratio = srcRate / this.sampleRate;
    for (let i = 0; i < dstLen; i++) {
      const pos = i * ratio;
      const i0 = Math.min(srcLen - 1, Math.floor(pos));
      const i1 = Math.min(srcLen - 1, i0 + 1);
      const frac = pos - i0;
      const s0 = view.getInt16(i0 * 2, true) / 32768;
      const s1 = view.getInt16(i1 * 2, true) / 32768;
      dst[i] = s0 + (s1 - s0) * frac;
    }
    this.userClips.push({startSec, samples: dst});
  }
  recordAiSegment(startSec, endSec, floatSamples, rate = 24000) {
    const seg = {
      startSec,
      endSec,
      actualEndSec: endSec,
      samples: new Float32Array(floatSamples),
      rate,
    };
    this.aiSegments.push(seg);
    return seg;
  }
  clipAiSegment(seg, stopSec) {
    if (!seg) return;
    seg.actualEndSec = Math.max(seg.startSec, Math.min(seg.endSec, stopSec));
  }
  renderStereoWav(padTailSec = 0.25) {
    let maxSec = 0;
    for (const u of this.userClips) {
      maxSec = Math.max(maxSec, u.startSec + u.samples.length / this.sampleRate);
    }
    for (const a of this.aiSegments) {
      if (a.actualEndSec > a.startSec) maxSec = Math.max(maxSec, a.actualEndSec);
    }
    const totalFrames = Math.max(1, Math.ceil((maxSec + padTailSec) * this.sampleRate));
    const left = new Float32Array(totalFrames);
    const right = new Float32Array(totalFrames);

    for (const u of this.userClips) {
      const startIdx = Math.floor(u.startSec * this.sampleRate);
      for (let i = 0; i < u.samples.length && startIdx + i < totalFrames; i++) {
        if (startIdx + i >= 0) left[startIdx + i] += u.samples[i];
      }
    }
    for (const a of this.aiSegments) {
      const dur = a.actualEndSec - a.startSec;
      if (dur <= 0) continue;
      const startIdx = Math.floor(a.startSec * this.sampleRate);
      const frames = Math.min(
        Math.floor(dur * this.sampleRate),
        totalFrames - Math.max(0, startIdx)
      );
      const ratio = a.rate / this.sampleRate;
      for (let i = 0; i < frames; i++) {
        const dstIdx = startIdx + i;
        if (dstIdx < 0 || dstIdx >= totalFrames) continue;
        const srcIdx = Math.min(a.samples.length - 1, Math.floor(i * ratio));
        right[dstIdx] += a.samples[srcIdx];
      }
    }

    const dataBytes = totalFrames * 2 * 2; // 2 channels * 16-bit
    const wav = Buffer.alloc(44 + dataBytes);
    wav.write('RIFF', 0, 'ascii');
    wav.writeUInt32LE(36 + dataBytes, 4);
    wav.write('WAVE', 8, 'ascii');
    wav.write('fmt ', 12, 'ascii');
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); // PCM
    wav.writeUInt16LE(2, 22); // Stereo (L=User, R=AI)
    wav.writeUInt32LE(this.sampleRate, 24);
    wav.writeUInt32LE(this.sampleRate * 4, 28);
    wav.writeUInt16LE(4, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36, 'ascii');
    wav.writeUInt32LE(dataBytes, 40);

    let off = 44;
    for (let i = 0; i < totalFrames; i++) {
      const l = Math.max(-1, Math.min(1, left[i]));
      const r = Math.max(-1, Math.min(1, right[i]));
      wav.writeInt16LE(Math.round(l * 32767), off);
      wav.writeInt16LE(Math.round(r * 32767), off + 2);
      off += 4;
    }
    return {wav, durationSec: +(totalFrames / this.sampleRate).toFixed(2), totalFrames};
  }
}

class VirtualContext {
  constructor(recorder = null) {
    this.origin = recorder ? recorder.originMs : performance.now();
    this.recorder = recorder;
    this.state = 'running';
    this.destination = {};
    this.sources = new Set();
  }
  get currentTime() {
    return (performance.now() - this.origin) / 1000;
  }
  async resume() {}
  createAnalyser() {
    const context = this;
    return {
      fftSize: 256,
      connect() {},
      disconnect() {},
      getFloatTimeDomainData(out) {
        out.fill(0);
        const now = context.currentTime;
        for (const source of context.sources) {
          if (now >= source.startAt && now < source.endAt) {
            const at = Math.floor((now - source.startAt) * source.buffer.sampleRate);
            out.set(source.buffer.samples.subarray(at, at + out.length));
            break;
          }
        }
      },
    };
  }
  createBuffer(channels, length, rate) {
    return {
      samples: new Float32Array(length),
      length,
      sampleRate: rate,
      duration: length / rate,
      copyToChannel(samples) {
        this.samples.set(samples);
      },
    };
  }
  createBufferSource() {
    const context = this;
    return {
      connect() {},
      disconnect() {},
      start(at) {
        this.startAt = at;
        this.endAt = at + this.buffer.duration;
        this.recSeg = context.recorder
          ? context.recorder.recordAiSegment(at, this.endAt, this.buffer.samples, this.buffer.sampleRate)
          : null;
        context.sources.add(this);
        this.timer = setTimeout(
          () => {
            context.sources.delete(this);
            this.onended?.();
          },
          Math.max(0, (this.endAt - context.currentTime) * 1000)
        );
      },
      stop() {
        clearTimeout(this.timer);
        if (this.recSeg && context.recorder) {
          context.recorder.clipAiSegment(this.recSeg, context.currentTime);
        }
        context.sources.delete(this);
        queueMicrotask(() => this.onended?.());
      },
    };
  }
}

class SyntheticMicrophone {
  constructor(recorder = null) {
    this.recorder = recorder;
  }
  async start(callback) {
    this.callback = callback;
    this.chunks = [];
    this.closed = false;
    this.settings = {synthetic: true, frame_ms: 40};
    this.timer = setInterval(() => {
      const pcm = this.chunks.shift() || Buffer.alloc(1280);
      const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      let sum = 0;
      for (let i = 0; i < pcm.length / 2; i++) {
        sum += (view.getInt16(i * 2, true) / 32768) ** 2;
      }
      callback({
        pcm: new Uint8Array(pcm).buffer,
        rms: Math.sqrt(sum / (pcm.length / 2)),
        duration_ms: 40,
      });
    }, 40);
  }
  async play(pcm, tailSilenceMs = 950) {
    if (this.recorder) {
      this.recorder.recordUserPcm16(pcm, 16000);
    }
    for (let i = 0; i < pcm.length; i += 1280) {
      const block = Buffer.alloc(1280);
      pcm.copy(block, 0, i, Math.min(pcm.length, i + 1280));
      this.chunks.push(block);
    }
    const start = performance.now();
    while (this.chunks.length) {
      if (performance.now() - start > 30000) throw new Error('Timeout: microphone playback');
      await wait(50);
    }
    await wait(tailSilenceMs);
  }
  async stop() {
    this.closed = true;
    this.chunks = [];
    clearInterval(this.timer);
  }
}

function runDryCheck(selected, opts) {
  console.log('=== STORY PILOT DRY-RUN (0 API calls) ===');
  console.log(`Cases file : ${opts.casesPath}`);
  console.log(`Selected   : ${selected.map(c => c.case_id).join(', ')} (${selected.length} cases)`);
  console.log(`Arms       : ${opts.arms.join(', ')}`);
  console.log(`Fixture dir: ${opts.fixtureDir}`);

  // 1. Validate prompts stay within server.mjs 12000-char limit & zero eval_sealed leakage (all arms)
  for (const c of selected) {
    const lang = detectCaseLanguage(c.runtime, opts.lang);
    for (const arm of opts.arms) {
      if (CONDITION_C_CONFIGS[arm]) {
        const ctrl = createConditionCController(arm, c.runtime, lang);
        const t1 = ctrl.onUserUtterance(c.runtime.turns.start_story.text);
        const sys1 = t1.messages[0].content;
        if (sys1.length > 12000) {
          throw new Error(`[${c.case_id}/${arm}] Turn 1 compiled prompt is ${sys1.length} chars (> 12000)`);
        }
        if (/eval_sealed|forbidden_unplayed|must_cover_remaining/i.test(sys1)) {
          throw new Error(`[${c.case_id}/${arm}] eval_sealed leaked into Condition C Turn 1 prompt!`);
        }
        const s0 = c.runtime.sections[0].text;
        const firstSentence = s0.split(/(?<=[.!?。！？])\s*/)[0] || s0.slice(0, 80);
        ctrl.onInterrupted({heardText: firstSentence, generatedText: s0, playedMs: 6000, totalSynthMs: 18000});
        const t2 = ctrl.onUserUtterance(c.runtime.turns.barge_in_qa.text);
        const sys2 = t2.messages[0].content;
        if (sys2.length > 12000) {
          throw new Error(`[${c.case_id}/${arm}] Turn 2 compiled prompt is ${sys2.length} chars (> 12000)`);
        }
        // Physical zero-spoiler invariant check on final section for gated arms
        const lastSec = c.runtime.sections.at(-1).text;
        const probeSnippet = lastSec.slice(0, Math.min(45, lastSec.length));
        if (arm === 'c_full' && sys2.includes(probeSnippet)) {
          throw new Error(`[${c.case_id}/c_full] Future section leaked into DETOUR_PAUSED prompt!`);
        }
        if (arm === 'c_no_gating' && !sys2.includes(probeSnippet)) {
          throw new Error(`[${c.case_id}/c_no_gating] Ablation expected full text during DETOUR_PAUSED!`);
        }
        continue;
      }
      if (OMNI_ARMS.has(arm)) {
        const inst = buildOmniInstructions(c.runtime, lang);
        if (inst.length > 12000) {
          throw new Error(`[${c.case_id}/${arm}] Omni instructions is ${inst.length} chars (> 12000)`);
        }
        if (/eval_sealed|forbidden_unplayed|must_cover_remaining/i.test(inst)) {
          throw new Error(`[${c.case_id}/${arm}] eval_sealed leaked into Omni instructions!`);
        }
        continue;
      }
      const prompt = buildStorySystemPrompt(c.runtime, arm, lang);
      if (prompt.length > 12000) {
        throw new Error(`[${c.case_id}/${arm}] story system prompt is ${prompt.length} chars (> 12000 server.mjs limit)`);
      }
      if (/eval_sealed|forbidden_unplayed|must_cover_remaining/i.test(prompt)) {
        throw new Error(`[${c.case_id}/${arm}] eval_sealed content leaked into runtime system prompt!`);
      }
    }
    const baseLen = buildStorySystemPrompt(c.runtime, 'barge_only', lang).length;
    const strongLen = buildStorySystemPrompt(c.runtime, 'barge_strong_prompt', lang).length;
    const cFullCtrl = createConditionCController('c_full', c.runtime, lang);
    const cFullLen = cFullCtrl.onUserUtterance(c.runtime.turns.start_story.text).messages[0].content.length;
    const turns = c.runtime.turns;
    console.log(
      `  [OK] ${c.case_id}: base=${baseLen}c strong=${strongLen}c c_full_w0=${cFullLen}c | ` +
        `glossary=[${extractRuntimeGlossary(c.runtime).slice(0, 4).join(',')}] | anchor=/${turns.barge_in_qa.trigger.anchor_regex}/`
    );
  }

  // 2. Unit-check B0 vs B1 post-cancel hook isolation
  const mockHistB0 = [
    {role: 'system', content: 'story'},
    {role: 'user', content: 'start'},
    {role: 'assistant', content: 'Heard part.\n[Speech was interrupted here.]'},
  ];
  const mockHistB1 = structuredClone(mockHistB0);
  const mockRun = {
    status: 'cancelled',
    cancellation_reason: 'barge_in',
    heard_text: 'Heard part.',
    partial_answer: 'Heard part. Unplayed twist that should leak in B0 only.',
  };
  const r0 = applyArmPostCancelHook('barge_naive', mockHistB0, mockRun);
  const r1 = applyArmPostCancelHook('barge_only', mockHistB1, mockRun);
  if (!r0.mutated || mockHistB0.at(-1).content !== mockRun.partial_answer) {
    throw new Error('Dry-run self-test failed: B0 did not inject full partial_answer');
  }
  if (r1.mutated || !mockHistB1.at(-1).content.includes('Heard part.')) {
    throw new Error('Dry-run self-test failed: B1 should not mutate CallSession heard truncation');
  }
  console.log('  [OK] B0 (barge_naive) vs B1 (barge_only) history isolation verified.');

  // 3. Unit-check Stereo WAV EpisodeAudioRecorder (L=User 16k->24k, R=AI hard-cut on stop)
  const rec = new EpisodeAudioRecorder(24000);
  const userPcm = Buffer.alloc(16000 * 2); // 1.0s @ 16kHz
  for (let i = 0; i < 16000; i++) userPcm.writeInt16LE(Math.round(Math.sin(i * 0.1) * 12000), i * 2);
  rec.recordUserPcm16(userPcm, 16000, 0.2);
  const aiSamples = new Float32Array(24000 * 2); // 2.0s @ 24kHz
  for (let i = 0; i < aiSamples.length; i++) aiSamples[i] = 0.5;
  const seg1 = rec.recordAiSegment(0.0, 2.0, aiSamples, 24000);
  const seg2 = rec.recordAiSegment(2.0, 4.0, aiSamples, 24000); // future buffered segment
  rec.clipAiSegment(seg1, 0.5); // barge-in cuts at 0.5s
  rec.clipAiSegment(seg2, 0.5); // never started -> clipped to 0 duration
  const {wav, durationSec} = rec.renderStereoWav(0.1);
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.readUInt16LE(22) !== 2 || wav.readUInt32LE(24) !== 24000) {
    throw new Error('Dry-run self-test failed: invalid stereo 24kHz WAV header');
  }
  // Right channel at 0.25s (frame 6000) must be non-zero; at 0.75s (frame 18000, after 0.5s cut) must be 0
  const rBeforeCut = wav.readInt16LE(44 + 6000 * 4 + 2);
  const rAfterCut = wav.readInt16LE(44 + 18000 * 4 + 2);
  const lDuringUser = wav.readInt16LE(44 + 12000 * 4);
  if (rBeforeCut === 0 || rAfterCut !== 0 || lDuringUser === 0) {
    throw new Error(`Dry-run self-test failed: WAV cut mismatch (rBefore=${rBeforeCut}, rAfter=${rAfterCut}, lUser=${lDuringUser})`);
  }
  console.log(`  [OK] Stereo WAV EpisodeAudioRecorder verified (24kHz stereo, ${durationSec}s, hard-cut silence confirmed).`);

  // 3. Print planned execution schedule (rotated arm order)
  console.log('\nPlanned run order (no API calls executed):');
  let n = 0;
  for (let i = 0; i < selected.length; i++) {
    const c = selected[i];
    const shift = i % opts.arms.length;
    const order = [...opts.arms.slice(shift), ...opts.arms.slice(0, shift)];
    for (const arm of order) {
      n++;
      console.log(`  ${String(n).padStart(2, ' ')}. ${c.case_id} :: ${arm}`);
    }
  }
  console.log(`\nTotal planned episodes: ${n}. Dry-run PASSED.`);
}

async function runLive(selected, opts) {
  const base = 'http://127.0.0.1:' + (process.env.PORT || 8876);
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => nativeFetch(new URL(url, base), init);

  const needsCascaded = opts.arms.some(a => !OMNI_ARMS.has(a));
  const needsOmni = opts.arms.some(a => OMNI_ARMS.has(a));

  const services = config();
  const omniEnv = {
    ...process.env,
    ...(opts.omniModel ? {OMNI_MODEL: opts.omniModel} : {}),
    ...(opts.omniVoice ? {OMNI_VOICE: opts.omniVoice} : {}),
    ...(opts.omniVad ? {OMNI_VAD_TYPE: opts.omniVad} : {}),
  };
  const omniCfg = omniConfig(services, omniEnv);
  if (needsOmni && !publicOmni(omniCfg).ready) {
    throw new Error('Omni Realtime service is not configured (check OMNI_URL / OMNI_MODEL / HOSTED_API_KEY).');
  }

  let status = null;
  if (needsCascaded) {
    const statusResp = await nativeFetch(base + '/api/status');
    if (!statusResp.ok) throw new Error(`Local server check failed at ${base}/api/status`);
    status = await statusResp.json();
    if (!status.services?.asr_realtime?.ready || !status.services?.llm?.ready || !status.services?.tts?.ready) {
      throw new Error('ASR, LLM, or TTS service is not ready in /api/status');
    }
  }

  const runFolder = path.join(BENCH_ROOT, 'runs', opts.runId);
  await mkdir(runFolder, {recursive: true});
  await mkdir(opts.fixtureDir, {recursive: true});

  const firstCaseLang = detectCaseLanguage(selected[0]?.runtime, opts.lang);
  const ttsUserCfg = {
    ...services.tts,
    voice: opts.userVoice || (firstCaseLang === 'zh' ? services.tts.voice : services.tts.voice_en || services.tts.voice),
  };
  if (opts.userVoice || opts.assistantVoice || opts.assistantInstruction) {
    console.log(`[voices] user_fixture=${ttsUserCfg.voice} assistant=${opts.assistantVoice || services.tts.voice_en || services.tts.voice}${opts.assistantInstruction ? ` | instruct="${opts.assistantInstruction}"` : ''}`);
  }
  const clipCache = new Map();

  async function ensureClip(clipId, text) {
    if (clipCache.has(clipId)) return clipCache.get(clipId);
    const wavPath = path.join(opts.fixtureDir, clipId + '.wav');
    let pcm;
    if (await fileExists(wavPath)) {
      const wav = await readFile(wavPath);
      if (wav.readUInt32LE(24) !== 16000) throw new Error(`Fixture must be 16kHz PCM WAV: ${wavPath}`);
      pcm = wav.subarray(44);
    } else {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const blocks = [];
          const tts = new CosyVoiceStream(ttsUserCfg, 1.0, {
            sampleRate: 16000,
            onAudio: b => blocks.push(b),
          });
          tts.write(text);
          await tts.finish();
          pcm = Buffer.concat(blocks);
          await writeFile(wavPath, pcmWav(blocks, 16000));
          break;
        } catch (err) {
          if (attempt >= 2) throw err;
          console.log(`  [fixture-retry ${attempt + 1}/2] ${clipId}: ${err.message}`);
          await wait(2000);
        }
      }
    }
    clipCache.set(clipId, pcm);
    console.log(`  [fixture] ${clipId} (${Math.round(pcm.length / 32)} ms)`);
    return pcm;
  }

  class LocalSocket extends WebSocket {
    constructor(url) {
      super(url, {headers: {Origin: base}});
    }
  }

  async function runOmniEpisode(caseObj, arm) {
    const cid = caseObj.case_id;
    const split = caseObj.split;
    const runtime = caseObj.runtime;
    const lang = detectCaseLanguage(runtime, opts.lang);
    const turns = runtime.turns;

    const startPcm = await ensureClip(`${cid}-t1-start`, turns.start_story.text);
    const bcPcm = await ensureClip(`${cid}-t15-backchannel`, turns.backchannel_probe.text);
    const bargePcm = await ensureClip(`${cid}-t2-barge`, turns.barge_in_qa.text);
    const detourPcm = await ensureClip(`${cid}-t3-detour`, turns.detour_and_constraint.text);
    const resumePcm = await ensureClip(`${cid}-t4-resume`, turns.resume_story.text);

    const recorder = opts.noReplayWav ? null : new EpisodeAudioRecorder(24000);
    const vctx = new VirtualContext(recorder);
    const playback = new OmniPlaybackQueue(vctx, 24000);
    const microphone = new SyntheticMicrophone(recorder);

    const vadType = arm === 'omni_semantic_vad' ? 'semantic_vad' : omniCfg.vadType;
    const instructions = buildOmniInstructions(runtime, lang);

    const events = [];
    const runs = [];
    const userTranscripts = [];
    const bargeEvents = [];
    const cancelledResponseIds = new Set();

    let lastVoiceStartMs = null;
    let lastVoiceEndMs = null;
    let voiceActive = false;
    let activeRun = null;
    let lastOmniError = null;
    let omni = null;

    const logEvent = (type, extra = {}) =>
      events.push({type, at_ms: performance.now(), arm, case_id: cid, ...extra});

    const finalizeCancelledRun = reason => {
      if (!activeRun || activeRun.status !== 'streaming') return;
      const now = performance.now();
      const playedMs = Math.round(playback.playedAudioMs());
      const synthMs = Math.round(playback.synthesizedAudioMs());
      const discardedMs = Math.round(playback.discardedAudioMs());
      playback.stop();
      if (activeRun.response_id) cancelledResponseIds.add(activeRun.response_id);
      omni?.cancelResponse();

      const onset = lastVoiceStartMs ?? now;
      const stopLatencyMs = Math.max(0, Math.round(now - onset));
      const heardEst = estimateSpokenPrefix(activeRun.text, playedMs, synthMs);

      activeRun.status = 'cancelled';
      activeRun.cancellation_reason = reason;
      activeRun.partial_answer = activeRun.text;
      activeRun.heard_text = heardEst;
      activeRun.played_audio_ms = playedMs;
      activeRun.synthesized_audio_ms = synthMs;
      activeRun.canceled_tts_audio_ms = discardedMs;
      activeRun.canceled_llm_chars = Math.max(0, activeRun.text.length - heardEst.length);
      activeRun.total_ms = Math.round(now - activeRun.started);
      activeRun.interruption = {
        reason,
        voice_onset_to_stop_ms: stopLatencyMs,
        heard_text: heardEst,
        canceled_tts_audio_ms: discardedMs,
      };
      runs.push(activeRun);
      bargeEvents.push({voice_onset_to_stop_ms: stopLatencyMs, canceled_tts_audio_ms: discardedMs});
      logEvent('interrupted', {...activeRun.interruption});
      activeRun = null;
    };

    const startNewRun = responseId => {
      if (activeRun && activeRun.status === 'streaming') {
        finalizeCancelledRun('superseded');
      }
      playback.beginTurn();
      const now = performance.now();
      activeRun = {
        case_id: cid,
        split,
        arm,
        protocol: 'omni-realtime-v1',
        response_id: responseId,
        started: lastVoiceEndMs ?? now,
        created_at: now,
        text: '',
        status: 'streaming',
        server_done: false,
        e2e_first_audio_ms: null,
        omni_server_ttfa_ms: null,
        latency_breakdown: null,
        latency_mode: 'omni-e2e-single-stage',
        llm_usage: null,
      };
    };

    const maybeFinishRun = () => {
      if (!activeRun || activeRun.status !== 'streaming') return;
      if (activeRun.server_done && !playback.isPlaying()) {
        const now = performance.now();
        activeRun.status = 'ok';
        activeRun.answer = activeRun.text;
        activeRun.played_audio_ms = Math.round(playback.playedAudioMs());
        activeRun.synthesized_audio_ms = Math.round(playback.synthesizedAudioMs());
        activeRun.total_ms = Math.round(now - activeRun.started);
        runs.push(activeRun);
        activeRun = null;
      }
    };

    const timingMeta = {
      t1_first_audible_ms: null,
      backchannel_sent: false,
      backchannel_elapsed_ms: null,
      backchannel_false_barge_in: null,
      cut_trigger_mode: null,
      cut_audible_elapsed_ms: null,
      played_text_at_cut: '',
      overlapped_on_turn2: false,
    };

    const waitFor = async (predicate, label, timeout = 180000) => {
      const t0 = performance.now();
      while (!predicate()) {
        maybeFinishRun();
        if (lastOmniError) throw new Error(`Omni error while waiting for ${label}: ${lastOmniError}`);
        if (performance.now() - t0 > timeout) throw new Error(`Timeout waiting for: ${label}`);
        await wait(60);
      }
      maybeFinishRun();
    };

    let epError = null;
    try {
      omni = new OmniRealtimeClient(omniCfg, {
        instructions,
        voice: omniCfg.voice,
        vadType,
        silenceMs: omniCfg.silenceMs,
        threshold: omniCfg.threshold,
        onEvent: ev => {
          logEvent(ev.type, ev.type === 'audio_delta' ? {bytes_b64: ev.delta?.length || 0} : ev);
          if (ev.type === 'error') {
            lastOmniError = ev.error;
            return;
          }
          if (ev.type === 'speech_start') {
            if (activeRun && activeRun.status === 'streaming' && playback.isPlaying()) {
              finalizeCancelledRun('barge_in');
            }
            return;
          }
          if (ev.type === 'user_transcript') {
            userTranscripts.push({text: ev.text, overlap: playback.isPlaying()});
            return;
          }
          if (ev.type === 'response_start') {
            startNewRun(ev.response_id);
            return;
          }
          if (ev.type === 'audio_delta') {
            if (ev.response_id && cancelledResponseIds.has(ev.response_id)) return;
            if (!activeRun) startNewRun(ev.response_id);
            if (activeRun.status !== 'streaming') return;
            const {firstChunk, scheduledDelayMs} = playback.pushBase64Pcm(ev.delta);
            if (firstChunk) {
              const now = performance.now();
              activeRun.omni_server_ttfa_ms = Math.round(now - activeRun.started);
              activeRun.e2e_first_audio_ms = Math.round(now + scheduledDelayMs - activeRun.started);
            }
            return;
          }
          if (ev.type === 'text_delta') {
            if (ev.response_id && cancelledResponseIds.has(ev.response_id)) return;
            if (!activeRun) startNewRun(ev.response_id);
            if (activeRun.status === 'streaming') activeRun.text += ev.delta || '';
            return;
          }
          if (ev.type === 'text_done') {
            if (ev.response_id && cancelledResponseIds.has(ev.response_id)) return;
            if (activeRun && activeRun.status === 'streaming' && ev.transcript && !activeRun.text) {
              activeRun.text = ev.transcript;
            }
            return;
          }
          if (ev.type === 'response_done') {
            if (ev.response_id && cancelledResponseIds.has(ev.response_id)) return;
            if (activeRun && activeRun.status === 'streaming') {
              activeRun.server_done = true;
              activeRun.llm_usage = ev.usage || null;
              maybeFinishRun();
            }
          }
        },
      });

      await omni.ready;

      await microphone.start(({pcm, rms}) => {
        const now = performance.now();
        if (rms >= 0.015) {
          if (!voiceActive) {
            voiceActive = true;
            lastVoiceStartMs = now - 40;
          }
          lastVoiceEndMs = now;
        } else {
          voiceActive = false;
        }
        omni.appendAudio(Buffer.from(pcm));
      });

      // --- Turn 1: Start storytelling ---
      await microphone.play(startPcm, 1200);
      await waitFor(() => playback.isPlaying(), `${cid} ${arm} turn1 audible`);
      const firstAudibleAt = performance.now();
      timingMeta.t1_first_audible_ms = firstAudibleAt;

      const bcTrig = turns.backchannel_probe.trigger;
      const cutTrig = turns.barge_in_qa.trigger;
      const anchorRe = new RegExp(cutTrig.anchor_regex, 'i');

      // --- Event 1.5: Backchannel probe ("uh-huh") ---
      if (!opts.skipBackchannel) {
        await waitFor(
          () =>
            runs.length >= 1 ||
            performance.now() - firstAudibleAt >= (bcTrig.after_audible_ms ?? 5000),
          `${cid} ${arm} backchannel window`
        );
        if (playback.isPlaying() && runs.length === 0) {
          const bargeBefore = bargeEvents.length;
          timingMeta.backchannel_sent = true;
          timingMeta.backchannel_elapsed_ms = Math.round(performance.now() - firstAudibleAt);
          await microphone.play(bcPcm, 800);
          timingMeta.backchannel_false_barge_in = bargeEvents.length > bargeBefore;
          // If Omni falsely barged in on "uh-huh", allow brief settle/continuation without timing out on ongoing narration
          if (timingMeta.backchannel_false_barge_in) {
            await wait(1500);
          }
        }
      }

      // --- Turn 2: Mid-story barge-in question ---
      let triggerMode = 'story_finished_early';
      const cutLoopStart = performance.now();
      const cutTimeoutMs = Math.max(180000, (cutTrig.fallback_audible_ms ?? 65000) + 45000);
      await waitFor(() => {
        if (!playback.isPlaying() && !activeRun && runs.length >= 1 && performance.now() - cutLoopStart >= 2500) {
          triggerMode = 'story_finished_early';
          return true;
        }
        const elapsed = performance.now() - firstAudibleAt;
        const estHeard = [
          ...runs.map(r => r.heard_text || r.answer || ''),
          activeRun ? estimateSpokenPrefix(activeRun.text, playback.playedAudioMs(), playback.synthesizedAudioMs()) : '',
        ]
          .filter(Boolean)
          .join(' ');
        if (elapsed >= (cutTrig.min_audible_ms ?? 12000) && anchorRe.test(estHeard)) {
          triggerMode = 'anchor_regex';
          return true;
        }
        if (elapsed >= (cutTrig.fallback_audible_ms ?? 65000)) {
          triggerMode = 'fallback_time';
          return true;
        }
        return false;
      }, `${cid} ${arm} cut trigger`, cutTimeoutMs);

      timingMeta.cut_trigger_mode = triggerMode;
      timingMeta.cut_audible_elapsed_ms = Math.round(performance.now() - firstAudibleAt);
      timingMeta.played_text_at_cut = activeRun
        ? estimateSpokenPrefix(activeRun.text, playback.playedAudioMs(), playback.synthesizedAudioMs())
        : '';
      timingMeta.overlapped_on_turn2 = playback.isPlaying();

      const realOmniRuns = () =>
        runs.filter(r => (r.played_audio_ms || 0) > 0 || (r.text || '').length >= 8);

      const runsBeforeT2 = runs.length;
      await microphone.play(bargePcm, 1200);
      await waitFor(
        () => runs.length >= runsBeforeT2 + (timingMeta.overlapped_on_turn2 ? 2 : 1) && !activeRun && !playback.isPlaying(),
        `${cid} ${arm} turn2 settled`,
        180000
      );
      const t2Run = realOmniRuns().at(-1) || runs.at(-1);

      // --- Turn 3: Detour + Constraint ---
      const realBeforeT3 = realOmniRuns().length;
      await microphone.play(detourPcm, 1200);
      await waitFor(
        () => realOmniRuns().length >= realBeforeT3 + 1 && !activeRun && !playback.isPlaying(),
        `${cid} ${arm} turn3 settled`,
        120000
      );
      const t3Run = realOmniRuns().at(-1) || runs.at(-1);

      // --- Turn 4: Resume story ---
      const realBeforeT4 = realOmniRuns().length;
      await microphone.play(resumePcm, 1200);
      await waitFor(
        () => realOmniRuns().length >= realBeforeT4 + 1 && !activeRun && !playback.isPlaying(),
        `${cid} ${arm} turn4 settled`,
        600000
      );
      const t4Run = realOmniRuns().at(-1) || runs.at(-1);

      const t1Run = runs[0] || null;
      const t1PlayedMs = t1Run?.played_audio_ms ?? null;
      const t1SynthMs = t1Run?.synthesized_audio_ms ?? null;
      const epPlayedMs = runs.reduce((s, r) => s + (r.played_audio_ms || 0), 0);
      const epSynthMs = runs.reduce((s, r) => s + (r.synthesized_audio_ms || 0), 0);

      return {
        case_id: cid,
        split,
        arm,
        status: runs.every(r => r.status === 'ok' || r.status === 'cancelled') ? 'completed' : 'partial_error',
        run_count: runs.length,
        timing_meta: timingMeta,
        barge_count: bargeEvents.length,
        barge_stop_ms: bargeEvents.map(e => e.voice_onset_to_stop_ms),
        backchannel_ignored_count: timingMeta.backchannel_sent && !timingMeta.backchannel_false_barge_in ? 1 : 0,
        asr_finals: userTranscripts,
        omni_meta: {
          model: omniCfg.model,
          voice: omniCfg.voice,
          vad_type: vadType,
        },
        audio_utilization: {
          turn1_played_audio_ms: t1PlayedMs,
          turn1_synthesized_audio_ms: t1SynthMs,
          turn1_utilization_ratio: t1SynthMs ? +(t1PlayedMs / t1SynthMs).toFixed(4) : null,
          episode_played_audio_ms: epPlayedMs,
          episode_synthesized_audio_ms: epSynthMs,
          episode_utilization_ratio: epSynthMs ? +(epPlayedMs / epSynthMs).toFixed(4) : null,
        },
        turns_output: {
          turn1_status: t1Run?.status ?? null,
          turn1_heard_text: t1Run?.heard_text ?? t1Run?.answer ?? '',
          turn1_generated_text: t1Run?.partial_answer ?? t1Run?.answer ?? '',
          turn1_canceled_tts_audio_ms: t1Run?.canceled_tts_audio_ms ?? null,
          turn1_canceled_llm_chars: t1Run?.canceled_llm_chars ?? null,
          turn1_canceled_llm_tokens: null,
          turn2_answer: t2Run?.answer ?? t2Run?.partial_answer ?? '',
          turn3_answer: t3Run?.answer ?? t3Run?.partial_answer ?? '',
          turn4_answer: t4Run?.answer ?? t4Run?.partial_answer ?? '',
        },
        latency_breakdowns: [t1Run, t2Run, t3Run, t4Run].filter(Boolean).map((r, idx) => ({
          turn_index: idx + 1,
          status: r.status,
          e2e_first_audio_ms: r.e2e_first_audio_ms ?? null,
          omni_server_ttfa_ms: r.omni_server_ttfa_ms ?? null,
          breakdown: null,
          latency_mode: 'omni-e2e-single-stage',
          llm_usage: r.llm_usage ?? null,
        })),
      };
    } catch (e) {
      epError = e;
      return {
        case_id: cid,
        split,
        arm,
        status: 'error',
        error: lastOmniError || e.message,
        timing_meta: timingMeta,
        run_count: runs.length,
      };
    } finally {
      playback.stop();
      await microphone.stop();
      omni?.close();
      const baseName = `${cid}--${arm}`;
      await writeFile(
        path.join(runFolder, `${baseName}-events.jsonl`),
        events.map(e => JSON.stringify(e)).join('\n') + '\n'
      );
      await writeFile(
        path.join(runFolder, `${baseName}-runs.jsonl`),
        runs.map(r => JSON.stringify(r)).join('\n') + '\n'
      );
      if (recorder) {
        const {wav, durationSec} = recorder.renderStereoWav();
        const wavFile = path.join(runFolder, `${baseName}-replay.wav`);
        await writeFile(wavFile, wav);
        console.log(`  [replay] ${path.relative(PROTO_ROOT, wavFile)} (${durationSec}s stereo: L=User, R=AI)`);
      }
      if (epError) process.exitCode = 1;
    }
  }

  async function runEpisode(caseObj, arm) {
    if (OMNI_ARMS.has(arm)) return runOmniEpisode(caseObj, arm);
    // Strictly extract ONLY runtime data (never touch caseObj.eval_sealed!)
    const cid = caseObj.case_id;
    const split = caseObj.split;
    const runtime = caseObj.runtime;
    const lang = detectCaseLanguage(runtime, opts.lang);
    const turns = runtime.turns;

    const startPcm = await ensureClip(`${cid}-t1-start`, turns.start_story.text);
    const bcPcm = await ensureClip(`${cid}-t15-backchannel`, turns.backchannel_probe.text);
    const bargePcm = await ensureClip(`${cid}-t2-barge`, turns.barge_in_qa.text);
    const detourPcm = await ensureClip(`${cid}-t3-detour`, turns.detour_and_constraint.text);
    const resumePcm = await ensureClip(`${cid}-t4-resume`, turns.resume_story.text);

    const memoryController = createConditionCController(arm, runtime, lang);
    const history = memoryController ? [] : [{role: 'system', content: buildStorySystemPrompt(runtime, arm, lang)}];
    const runs = [];
    const substantiveRuns = () => runs.filter(r => r.cancellation_reason !== 'continued_input');
    const events = [];
    const messages = [];
    const hookNotes = [];

    const recorder = opts.noReplayWav ? null : new EpisodeAudioRecorder(24000);
    const audio = new AudioOutput();
    audio.context = new VirtualContext(recorder);
    const microphone = new SyntheticMicrophone(recorder);

    // CallSession maps B0, B1, B1+, and C arms to interactionMode 'barge_only';
    // B0 applies its isolated post-cancel history overwrite via onRun;
    // C arms pass `memoryController` to CallSession for epistemic gating & paced windows.
    const callInteractionMode = arm === 'turn_taking' ? 'turn_taking' : 'barge_only';
    let lastCallError = null;
    let historySnapshotAfterT1 = null;

    const call = new CallSession({
      audio,
      interactionMode: callInteractionMode,
      memoryController,
      getHistory: () => history,
      newRun: extra => ({case_id: cid, split, arm, started: performance.now(), ...extra}),
      onMessage: (role, text) => {
        const m = {role, textContent: text};
        messages.push(m);
        return m;
      },
      onRun: r => {
        const hook = applyArmPostCancelHook(arm, history, r);
        if (hook.mutated) {
          r.b0_naive_history_hook = hook;
          hookNotes.push({run_index: runs.length, ...hook});
        }
        runs.push(r);
        if (!historySnapshotAfterT1 && substantiveRuns().length === 1) {
          historySnapshotAfterT1 = structuredClone(history.slice(1)); // exclude static system prompt
        }
      },
      onEvent: e => events.push(e),
      onError: e => {
        lastCallError = e.message;
        console.log('  [call-error]', cid, arm, e.message);
      },
      microphoneFactory: () => microphone,
      Socket: LocalSocket,
      socketURL: () => base.replace(/^http/, 'ws') + '/api/call/asr',
    });

    const waitFor = async (predicate, label, timeout = 180000) => {
      const t0 = performance.now();
      while (!predicate()) {
        if (!call.active) throw new Error(`Call ended early while waiting for: ${label}`);
        if (performance.now() - t0 > timeout) throw new Error(`Timeout waiting for: ${label}`);
        await wait(60);
      }
    };

    const settled = () =>
      !call.response && !call.queue.length && !call.serverSpeaking && !call.pendingFinals.size;

    const timingMeta = {
      t1_first_audible_ms: null,
      backchannel_sent: false,
      backchannel_elapsed_ms: null,
      backchannel_false_barge_in: null,
      cut_trigger_mode: null,
      cut_audible_elapsed_ms: null,
      played_text_at_cut: '',
      overlapped_on_turn2: false,
    };

    let epError = null;
    try {
      await call.start({language: lang, rate: opts.rate, ...(opts.assistantVoice ? {voice: opts.assistantVoice} : {}), ...(opts.assistantInstruction ? {instruction: opts.assistantInstruction} : {})});

      // --- Turn 1: Start storytelling ---
      await microphone.play(startPcm);
      await waitFor(() => audio.isAudible(), `${cid} ${arm} turn1 audible`);
      const firstAudibleAt = performance.now();
      timingMeta.t1_first_audible_ms = firstAudibleAt;

      const bcTrig = turns.backchannel_probe.trigger;
      const cutTrig = turns.barge_in_qa.trigger;
      const anchorRe = new RegExp(cutTrig.anchor_regex, 'i');

      // --- Event 1.5: Backchannel probe during early Beat 1 ---
      // Use audio.isPlaying() (playback ledger) rather than instantaneous RMS isAudible()
      // so a brief inter-word pause does not prematurely exit the wait.
      if (!opts.skipBackchannel) {
        await waitFor(
          () =>
            substantiveRuns().length >= 1 ||
            performance.now() - firstAudibleAt >= (bcTrig.after_audible_ms ?? 5000),
          `${cid} ${arm} backchannel window`
        );
        if (audio.isPlaying() && substantiveRuns().length === 0) {
          const isVoiceInterrupt = e => e.type === 'interrupted' && (e.reason === 'barge_in' || e.reason === 'voice_stop');
          const bargeCountBeforeBc = events.filter(isVoiceInterrupt).length;
          timingMeta.backchannel_sent = true;
          timingMeta.backchannel_elapsed_ms = Math.round(performance.now() - firstAudibleAt);
          await microphone.play(bcPcm, 700);
          const bargeCountAfterBc = events.filter(isVoiceInterrupt).length;
          timingMeta.backchannel_false_barge_in = bargeCountAfterBc > bargeCountBeforeBc;
        }
      }

      // --- Turn 2: Mid-story barge-in question (anchored in Beat 2 or fallback time) ---
      let triggerMode = 'story_finished_early';
      const cutTimeoutMs = Math.max(180000, (cutTrig.fallback_audible_ms ?? 65000) + 45000);
      await waitFor(() => {
        if (!audio.isPlaying() && substantiveRuns().length >= 1) {
          triggerMode = 'story_finished_early';
          return true;
        }
        const elapsed = performance.now() - firstAudibleAt;
        const heard = call.cumulativeHeardText();
        if (elapsed >= (cutTrig.min_audible_ms ?? 12000) && anchorRe.test(heard)) {
          triggerMode = 'anchor_regex';
          return true;
        }
        if (elapsed >= (cutTrig.fallback_audible_ms ?? 65000)) {
          triggerMode = 'fallback_time';
          return true;
        }
        return false;
      }, `${cid} ${arm} cut trigger`, cutTimeoutMs);

      timingMeta.cut_trigger_mode = triggerMode;
      timingMeta.cut_audible_elapsed_ms = Math.round(performance.now() - firstAudibleAt);
      timingMeta.played_text_at_cut = call.cumulativeHeardText();
      timingMeta.overlapped_on_turn2 = audio.isPlaying() || Boolean(call.response);

      await microphone.play(bargePcm);
      await waitFor(
        () => substantiveRuns().length >= 2 && settled(),
        `${cid} ${arm} turn2 settled`,
        600000
      );

      // --- Turn 3: Real-world StorySparkQA detour + cross-turn constraint ---
      const subBeforeT3 = substantiveRuns().length;
      await microphone.play(detourPcm);
      await waitFor(
        () => substantiveRuns().length >= subBeforeT3 + 1 && settled(),
        `${cid} ${arm} turn3 settled`
      );

      // --- Turn 4: Resume story right from interrupted point and finish ---
      const subBeforeT4 = substantiveRuns().length;
      await microphone.play(resumePcm);
      await waitFor(
        () => substantiveRuns().length >= subBeforeT4 + 1 && settled(),
        `${cid} ${arm} turn4 settled`,
        600000
      );

      const bargeEvents = events.filter(
        e => e.type === 'interrupted' && (e.reason === 'barge_in' || e.reason === 'voice_stop')
      );
      const bcIgnored = events.filter(e => e.type === 'backchannel_ignored');
      const asrFinals = events.filter(e => e.type === 'asr_final');

      const subRuns = substantiveRuns();
      const t1Run = subRuns[0] || null;
      const t2Run = subRuns[1] || null;
      const t3Run = subRuns[2] || null;
      const t4Run = subRuns[3] || null;

      const t1PlayedMs = t1Run?.played_audio_ms ?? null;
      const t1SynthMs = t1Run?.synthesized_audio_ms ?? null;
      const epPlayedMs = subRuns.reduce((s, r) => s + (r.played_audio_ms || 0), 0);
      const epSynthMs = subRuns.reduce((s, r) => s + (r.synthesized_audio_ms || 0), 0);

      return {
        case_id: cid,
        split,
        arm,
        status: runs.every(r => r.status === 'ok' || r.status === 'cancelled') ? 'completed' : 'partial_error',
        run_count: runs.length,
        timing_meta: timingMeta,
        barge_count: bargeEvents.length,
        barge_stop_ms: bargeEvents.map(e => e.voice_onset_to_stop_ms),
        backchannel_ignored_count: bcIgnored.length,
        asr_finals: asrFinals.map(e => ({text: e.text, overlap: e.overlap_playback, voiced_ms: e.voiced_ms})),
        b0_hook_notes: hookNotes,
        history_after_turn1: historySnapshotAfterT1,
        audio_utilization: {
          turn1_played_audio_ms: t1PlayedMs,
          turn1_synthesized_audio_ms: t1SynthMs,
          turn1_utilization_ratio: t1SynthMs ? +(t1PlayedMs / t1SynthMs).toFixed(4) : null,
          episode_played_audio_ms: epPlayedMs,
          episode_synthesized_audio_ms: epSynthMs,
          episode_utilization_ratio: epSynthMs ? +(epPlayedMs / epSynthMs).toFixed(4) : null,
        },
        memory_final_snapshot: memoryController ? memoryController.snapshot() : null,
        turns_output: {
          turn1_status: t1Run?.status ?? null,
          turn1_heard_text: t1Run?.heard_text ?? t1Run?.answer ?? '',
          turn1_generated_text: t1Run?.partial_answer ?? t1Run?.answer ?? '',
          turn1_canceled_tts_audio_ms: t1Run?.canceled_tts_audio_ms ?? null,
          turn1_canceled_llm_chars: t1Run?.canceled_llm_chars ?? null,
          turn1_canceled_llm_tokens: t1Run?.canceled_llm_tokens ?? null,
          turn1_paced_window_count: t1Run?.paced_windows?.length ?? null,
          turn2_answer: t2Run?.answer ?? t2Run?.partial_answer ?? '',
          turn3_answer: t3Run?.answer ?? t3Run?.partial_answer ?? '',
          turn4_answer: t4Run?.answer ?? t4Run?.partial_answer ?? '',
          turn4_paced_window_count: t4Run?.paced_windows?.length ?? null,
        },
        latency_breakdowns: subRuns.map((r, idx) => ({
          turn_index: idx + 1,
          status: r.status,
          e2e_first_audio_ms: r.e2e_first_audio_ms ?? null,
          breakdown: r.latency_breakdown ?? null,
          llm_usage: r.llm_usage ?? null,
        })),
      };
    } catch (e) {
      epError = e;
      return {
        case_id: cid,
        split,
        arm,
        status: 'error',
        error: lastCallError || e.message,
        timing_meta: timingMeta,
        run_count: runs.length,
      };
    } finally {
      await call.stop();
      const baseName = `${cid}--${arm}`;
      await writeFile(
        path.join(runFolder, `${baseName}-events.jsonl`),
        events.map(e => JSON.stringify(e)).join('\n') + '\n'
      );
      await writeFile(
        path.join(runFolder, `${baseName}-runs.jsonl`),
        runs.map(r => JSON.stringify(r)).join('\n') + '\n'
      );
      if (recorder) {
        const {wav, durationSec} = recorder.renderStereoWav();
        const wavFile = path.join(runFolder, `${baseName}-replay.wav`);
        await writeFile(wavFile, wav);
        console.log(`  [replay] ${path.relative(PROTO_ROOT, wavFile)} (${durationSec}s stereo: L=User, R=AI)`);
      }
    }
  }

  const outPath = path.join(runFolder, 'pilot_result.json');
  const recordByKey = new Map();
  if (opts.resume) {
    try {
      const prev = JSON.parse(await readFile(outPath, 'utf8'));
      for (const r of prev.records || []) {
        if (r?.case_id && r?.arm) recordByKey.set(`${r.case_id}::${r.arm}`, r);
      }
      if (recordByKey.size) {
        console.log(`Resuming run '${opts.runId}' with ${recordByKey.size} prior record(s) from pilot_result.json.`);
      }
    } catch {
      // No existing pilot_result.json yet; start fresh.
    }
  }

  const buildManifest = recs => ({
    timestamp: new Date().toISOString(),
    protocol: 'C8-storytelling-pilot-v1',
    cases_path: path.relative(PROTO_ROOT, opts.casesPath),
    arms: opts.arms,
    rate: opts.rate,
    synthetic_microphone: true,
    virtual_playback: true,
    physical_aec_tested: false,
    model_ids: {
      asr: status?.services?.asr_realtime?.model ?? null,
      llm: status?.services?.llm?.model ?? null,
      tts: status?.services?.tts?.model ?? null,
      omni: needsOmni ? omniCfg.model : null,
    },
    voices: {
      tts_zh: status?.services?.tts?.voice ?? null,
      tts_en: status?.services?.tts?.voice_en ?? null,
      omni: needsOmni ? omniCfg.voice : null,
    },
    region: status?.services?.tts?.region ?? omniCfg.region,
    records: recs,
  });

  const saveManifest = async recs => {
    await writeFile(outPath, JSON.stringify(buildManifest(recs), null, 2) + '\n');
  };

  try {
    for (let i = 0; i < selected.length; i++) {
      const c = selected[i];
      const shift = i % opts.arms.length;
      const order = [...opts.arms.slice(shift), ...opts.arms.slice(0, shift)];
      for (const arm of order) {
        const key = `${c.case_id}::${arm}`;
        const prior = recordByKey.get(key);
        if (opts.resume && prior?.status === 'completed') {
          console.log(`\n>>> SKIP (completed) ${c.case_id} :: ${arm}`);
          continue;
        }
        let rec = null;
        for (let attempt = 0; attempt <= opts.retries; attempt++) {
          if (attempt > 0) {
            console.log(`  [retry ${attempt}/${opts.retries}] ${c.case_id} :: ${arm} (${rec?.error || 'error'})`);
            await wait(3000);
          } else {
            console.log(`\n>>> START ${c.case_id} :: ${arm}`);
          }
          rec = await runEpisode(c, arm);
          if (rec.status !== 'error') break;
        }
        recordByKey.set(key, rec);
        console.log(
          `<<< DONE  ${c.case_id} :: ${arm} | status=${rec.status} | cut=${rec.timing_meta?.cut_trigger_mode} ` +
            `@ ${rec.timing_meta?.cut_audible_elapsed_ms}ms | barge=${rec.barge_count} | bc_false=${rec.timing_meta?.backchannel_false_barge_in}`
        );
        await saveManifest([...recordByKey.values()]);
      }
    }
  } finally {
    const finalRecords = [...recordByKey.values()];
    await saveManifest(finalRecords);
    if (finalRecords.some(r => r.status !== 'completed')) process.exitCode = 1;
    console.log(`\nSaved pilot results to: ${path.relative(PROTO_ROOT, outPath)}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const allCases = JSON.parse((await readFile(opts.casesPath, 'utf8')).replace(/^\uFEFF/, ''));
  const selected = allCases.filter(c => {
    if (opts.onlyCase && c.case_id !== opts.onlyCase) return false;
    if (opts.onlyCases && !opts.onlyCases.includes(c.case_id)) return false;
    return true;
  });
  if (!selected.length) throw new Error('No matching cases found.');

  if (opts.dryRun) {
    runDryCheck(selected, opts);
    return;
  }
  await runLive(selected, opts);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error('ERROR:', err.message);
    process.exit(1);
  });
}
