import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {config, synthesize} from '../src/providers.mjs';
import {synthesizeCosyVoiceStream} from '../src/streaming.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'experiments', 'runs', 'demo-voice-audition');

function wavDurationSec(bytes) {
  if (bytes.length < 44) return 0;
  const channels = bytes.readUInt16LE(22);
  const sampleRate = bytes.readUInt32LE(24);
  const bits = bytes.readUInt16LE(34);
  let dataBytes = 0;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', at, at + 4);
    const sz = bytes.readUInt32LE(at + 4);
    if (id === 'data') { dataBytes = sz; break; }
    at += 8 + sz + (sz % 2);
  }
  const denom = sampleRate * channels * (bits / 8);
  return denom ? Math.round((dataBytes / denom) * 100) / 100 : 0;
}

function parseArgs(argv) {
  const opts = {lang: 'zh'};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--lang') opts.lang = argv[++i];
    else throw new Error(`Unknown flag: ${argv[i]}`);
  }
  if (!['zh', 'en'].includes(opts.lang)) {
    throw new Error(`Unsupported --lang '${opts.lang}'. Expected zh or en.`);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const services = config();
  const baseTts = services.tts;
  if (!baseTts.url || !baseTts.key || !baseTts.model) {
    throw new Error('Missing TTS_URL, TTS_MODEL, or API key in environment');
  }

  const casesFile = opts.lang === 'zh' ? 'demo_cases_cn.json' : 'demo_cases.json';
  const rawStr = (await readFile(path.join(ROOT, 'experiments', 'data', casesFile), 'utf8')).replace(/^\uFEFF/, '');
  const casesRaw = JSON.parse(rawStr);
  const demoCase = Array.isArray(casesRaw) ? casesRaw[0] : casesRaw;
  const sec1Para = String(demoCase.runtime.sections[0].text).split('\n\n')[0].trim();
  const sec3Para = String(demoCase.runtime.sections[2]?.text || sec1Para).split('\n\n')[0].trim();
  const sec4Para = String(demoCase.runtime.sections[3]?.text || sec1Para).split('\n\n')[0].trim();
  const turn2Text = demoCase.runtime.turns.barge_in_qa.text;
  const turn3Text = demoCase.runtime.turns.detour_and_constraint.text;
  const userSampleText = `${turn2Text} ${turn3Text}`;

  const enClone = process.env.TTS_VOICE_CLOSURE_EN || process.env.TTS_VOICE_EN || '';
  const cnClone = process.env.TTS_VOICE_CLOSURE_CN || '';
  const malePrimary = process.env.TTS_VOICE_USER_MALE || 'longanyang';

  const specs = (opts.lang === 'zh'
    ? [
        cnClone ? {
          id: 'closure_cn_clone',
          label: '可露希尔 · CN 复刻（Sec 1 · 无指令基线）',
          role: 'assistant',
          voice: cnClone,
          text: sec1Para,
          instruction: null,
          required: true,
        } : null,
        cnClone ? {
          id: 'closure_cn_children_neutral',
          label: '可露希尔 · CN 复刻（Sec 1 · 儿童内容解说 + neutral）',
          role: 'assistant',
          voice: cnClone,
          text: sec1Para,
          instruction: '你正在进行一些儿童内容解说，你说话的情感是neutral。',
          required: false,
        } : null,
        cnClone ? {
          id: 'closure_cn_sec4_neutral',
          label: '情绪对比 A · Sec 4 山区大雾（无指令原声）',
          role: 'assistant',
          voice: cnClone,
          text: sec4Para,
          instruction: null,
          required: false,
        } : null,
        cnClone ? {
          id: 'closure_cn_sec4_sad',
          label: '情绪对比 B · Sec 4 山区大雾（旁白 + sad）',
          role: 'assistant',
          voice: cnClone,
          text: sec4Para,
          instruction: '你现在说话的角色是一个旁白，你说话的情感是sad。',
          required: false,
        } : null,
        cnClone ? {
          id: 'closure_cn_sec3_happy',
          label: '情绪对比 C · Sec 3 工程部工牌（闲聊互动 + happy）',
          role: 'assistant',
          voice: cnClone,
          text: sec3Para,
          instruction: '你正在进行闲聊互动，你说话的情感是happy。',
          required: false,
        } : null,
        {
          id: 'user_male_longanyang',
          label: `男声听众 · ${malePrimary}（闲聊互动 + neutral）`,
          role: 'user',
          voice: malePrimary,
          text: userSampleText,
          instruction: '你正在进行闲聊互动，你说话的情感是neutral。',
          required: true,
        },
        enClone ? {
          id: 'closure_en_clone',
          label: '可露希尔 · EN 复刻跨语种中讲（晋升后交谈2-en）',
          role: 'assistant',
          voice: enClone,
          text: sec1Para,
          instruction: null,
          required: false,
        } : null,
      ]
    : [
        enClone ? {
          id: 'closure_en_clone',
          label: '可露希尔 · 英文参考复刻（晋升后交谈2-en）',
          role: 'assistant',
          voice: enClone,
          text: sec1Para,
          instruction: null,
          required: true,
        } : null,
        cnClone ? {
          id: 'closure_cn_clone',
          label: '可露希尔 · 中文参考跨语种复刻（交谈1-cn）',
          role: 'assistant',
          voice: cnClone,
          text: sec1Para,
          instruction: null,
          required: true,
        } : null,
        {
          id: 'user_male_longanyang',
          label: `男声用户 · ${malePrimary}（自然青年男声）`,
          role: 'user',
          voice: malePrimary,
          text: userSampleText,
          instruction: null,
          required: true,
        },
        {
          id: 'user_male_longanlang_v3',
          label: '男声用户 · longanlang_v3（备选清爽男声）',
          role: 'user',
          voice: 'longanlang_v3',
          text: userSampleText,
          instruction: null,
          required: false,
        },
      ]
  ).filter(Boolean);

  await mkdir(OUT_DIR, {recursive: true});
  const items = [];

  for (const spec of specs) {
    const outFile = `${spec.id}_${opts.lang}.wav`;
    try {
      const cfg = {...baseTts, voice: spec.voice, voice_en: ''};
      const useCosyVoiceStream = baseTts.kind === 'dashscope-tts' && /^cosyvoice/i.test(baseTts.model);
      const res = useCosyVoiceStream
        ? await synthesizeCosyVoiceStream(cfg, spec.text, 1.0, {
            sampleRate: 24000,
            instruction: spec.instruction || null,
            languageHints: [opts.lang],
          })
        : await synthesize(cfg, spec.text, 1.0, fetch, opts.lang);
      const buf = Buffer.from(res.audio_base64, 'base64');
      await writeFile(path.join(OUT_DIR, outFile), buf);
      const duration_s = wavDurationSec(buf);
      items.push({
        id: spec.id,
        label: spec.label,
        role: spec.role,
        voice: spec.voice,
        language: opts.lang,
        instruction: spec.instruction || null,
        file: outFile,
        url: `/api/demo/audition/${outFile}`,
        duration_s,
        text: spec.text,
        status: 'ok',
      });
      console.log(`[ok] ${spec.id} (${spec.voice}) -> ${outFile} (${duration_s}s)`);
    } catch (err) {
      if (spec.required) throw err;
      console.warn(`[skip] ${spec.id} (${spec.voice}): ${err.message}`);
      items.push({
        id: spec.id,
        label: spec.label,
        role: spec.role,
        voice: spec.voice,
        language: opts.lang,
        instruction: spec.instruction || null,
        status: 'skipped',
        error: err.message,
      });
    }
  }

  await writeFile(
    path.join(OUT_DIR, 'audition_manifest.json'),
    JSON.stringify({created_at: new Date().toISOString(), language: opts.lang, items}, null, 2)
  );
  console.log('Wrote audition_manifest.json');
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
