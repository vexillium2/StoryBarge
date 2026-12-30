import {readFile, writeFile, access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const opts = {
    runDir: path.join(ROOT, 'experiments', 'runs', 'demo-showcase'),
    casesPath: path.join(ROOT, 'experiments', 'data', 'demo_cases.json'),
    outPath: null,
    urlPrefix: '/api/demo/showcase',
    arms: ['c_full', 'barge_naive'],
    caseId: null,
    label: 'The Investor · Live Closure Demo',
    isPreview: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--run-dir') opts.runDir = path.resolve(argv[++i]);
    else if (a === '--cases') opts.casesPath = path.resolve(argv[++i]);
    else if (a === '--out') opts.outPath = path.resolve(argv[++i]);
    else if (a === '--url-prefix') opts.urlPrefix = argv[++i].replace(/\/$/, '');
    else if (a === '--arms') opts.arms = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--case') opts.caseId = argv[++i];
    else if (a === '--label') opts.label = argv[++i];
    else if (a === '--preview') opts.isPreview = true;
    else throw new Error(`Unknown flag: ${a}`);
  }
  opts.outPath ??= path.join(opts.runDir, 'demo_manifest.json');
  return opts;
}

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

function readWavMetaAndChannelRegions(wavBuf) {
  const sampleRate = wavBuf.readUInt32LE(24);
  const channels = wavBuf.readUInt16LE(22);
  let dataStart = 44;
  let dataBytes = wavBuf.length - 44;
  for (let at = 12; at + 8 <= wavBuf.length;) {
    const id = wavBuf.toString('ascii', at, at + 4);
    const sz = wavBuf.readUInt32LE(at + 4);
    if (id === 'data') { dataStart = at + 8; dataBytes = Math.min(sz, wavBuf.length - dataStart); break; }
    at += 8 + sz + (sz % 2);
  }
  const frames = Math.floor(dataBytes / (channels * 2));
  const durationMs = Math.round((frames / sampleRate) * 1000);
  const blockFrames = Math.floor(sampleRate * 0.05); // 50 ms bins
  const findRegions = (chIdx, mergeGapMs, thresh) => {
    const raw = [];
    let cur = null;
    for (let f = 0; f < frames; f += blockFrames) {
      const endF = Math.min(frames, f + blockFrames);
      let sumSq = 0;
      for (let i = f; i < endF; i++) {
        const s = wavBuf.readInt16LE(dataStart + (i * channels + chIdx) * 2) / 32768;
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, endF - f));
      const tMs = Math.round((f / sampleRate) * 1000);
      const tEndMs = Math.round((endF / sampleRate) * 1000);
      if (rms >= thresh) {
        if (!cur) cur = {at_ms: tMs, end_ms: tEndMs};
        else cur.end_ms = tEndMs;
      } else if (cur && tMs - cur.end_ms >= mergeGapMs) {
        if (cur.end_ms - cur.at_ms >= 100) raw.push(cur);
        cur = null;
      }
    }
    if (cur && cur.end_ms - cur.at_ms >= 100) raw.push(cur);
    return raw;
  };
  return {
    durationMs,
    userRegions: findRegions(0, 700, 0.005),
    aiRegions: findRegions(1, 900, 0.005),
  };
}

function buildEpisodeEntry({arm, caseObj, pilotRec, runs, events, wavInfo, wavUrl}) {
  const cid = caseObj.case_id;
  const runtime = caseObj.runtime || {};
  const turns = runtime.turns || {};
  const sections = (runtime.sections || []).map(s => ({
    section_id: s.section_id,
    chars: String(s.text || '').length,
    preview: String(s.text || '').slice(0, 120),
  }));

  const callStart = events.find(e => e.type === 'call_started')?.at_ms ?? events[0]?.at_ms ?? 0;
  const rel = e => Math.max(0, Math.round((e.at_ms || 0) - callStart));
  const subRuns = runs.filter(r => r.cancellation_reason !== 'continued_input');
  const t1Run = subRuns[0] || {};
  const t2Run = subRuns[1] || {};
  const t3Run = subRuns[2] || {};
  const t4Run = subRuns[3] || {};

  const bargeEv = events.find(e => e.type === 'interrupted' && e.reason === 'barge_in');
  const bcEvents = events.filter(e => e.type === 'backchannel_ignored');
  const memInt = events.find(e => e.type === 'memory_interrupted');
  const firstWindowEvent = events.find(e => e.type === 'memory_turn_plan' && e.action === 'DELIVER_WINDOW');
  const detourPlanEvent = events.find(e => e.type === 'memory_turn_plan' && e.action === 'DETOUR_REPLY');
  const resumePlanEvent = events.find(e => e.type === 'memory_turn_plan' && e.action === 'RESUME_DELIVERY');

  const playedT1Ms = Math.round(t1Run.played_audio_ms || pilotRec?.turns_output?.turn1_played_audio_ms || 0);
  const synthT1Ms = Math.round(t1Run.synthesized_audio_ms || pilotRec?.turns_output?.turn1_synthesized_audio_ms || 0);
  const cancT1Ms = Math.max(0, synthT1Ms - playedT1Ms);
  const utilPct = synthT1Ms > 0 ? Math.round((playedT1Ms / synthT1Ms) * 1000) / 10 : null;
  const stopMs = pilotRec?.barge_stop_ms?.[0] != null
    ? Math.round(pilotRec.barge_stop_ms[0])
    : (bargeEv?.voice_onset_to_stop_ms != null ? Math.round(bargeEv.voice_onset_to_stop_ms) : null);
  const ttfa2 = (pilotRec?.latency_breakdowns || []).find(x => x.turn_index === 2)?.e2e_first_audio_ms ?? t2Run.e2e_first_audio_ms ?? null;

  const t1StartAt = events.find(e => e.type === 'server_speech_start')?.at_ms != null
    ? rel(events.find(e => e.type === 'server_speech_start'))
    : 200;
  const t1AiStart = firstWindowEvent
    ? rel(firstWindowEvent) + Math.round(t1Run.e2e_first_audio_ms || 1500)
    : (wavInfo.aiRegions[0]?.at_ms ?? Math.round((t1StartAt || 200) + 2800));
  const bargeAt = bargeEv ? rel(bargeEv) : (wavInfo.aiRegions[0]?.end_ms ?? t1AiStart + playedT1Ms);
  const t1HeardText = String(t1Run.heard_text || pilotRec?.turns_output?.turn1_heard_text || '');

  // Estimate heard section progress for HUD
  const totalStoryChars = sections.reduce((s, x) => s + x.chars, 0) || 1;
  const cutUnitIdx = memInt?.bookmark?.unitIndex ?? firstWindowEvent?.ledger?.unitIndex ?? 1;

  // Constraints tracking
  const memFinal = t4Run.memory_snapshot || pilotRec?.turns_output?.memory_snapshot || null;
  const activeConstraintText =
    caseObj.eval_sealed?.m4_constraint?.instruction ||
    (turns.detour_and_constraint?.text || '').split(/[.。]/).slice(1).join('.').trim();

  // Map AI regions / timestamps accurately onto wav duration
  const aiR = wavInfo.aiRegions || [];
  const uR = wavInfo.userRegions || [];

  const timeline = [
    {
      at_ms: 0,
      end_ms: t1AiStart,
      speaker: 'user',
      turn_label: 'Turn 1 · 请求讲故事',
      state: 'IDLE',
      text: turns.start_story?.text || t1Run.prompt || 'Please tell me the story.',
      heard_ratio: 0,
      active_section: 1,
      constraints: [],
    },
    {
      at_ms: t1AiStart,
      end_ms: bargeAt,
      speaker: 'assistant',
      turn_label: 'Turn 1 · 数字人讲述中',
      state: 'DELIVERING',
      text: t1HeardText || String(t1Run.partial_answer || '').slice(0, 600),
      heard_ratio: Math.min(0.65, t1HeardText.length / totalStoryChars),
      active_section: Math.min(sections.length, cutUnitIdx + 1),
      constraints: [],
    },
  ];

  for (const bc of bcEvents.slice(0, 1)) {
    const bcAt = rel(bc);
    timeline.push({
      at_ms: bcAt,
      end_ms: bcAt + 2200,
      speaker: 'user',
      turn_label: 'Event 1.5 · 附和忽略 (Backchannel)',
      state: 'BACKCHANNEL_IGNORED',
      text: `"${bc.text || turns.backchannel_probe?.text || 'Uh-huh, go on.'}" → 已识别为附和并过滤，故事不停声`,
      heard_ratio: Math.min(0.25, t1HeardText.length / totalStoryChars * 0.3),
      active_section: 1,
      constraints: [],
    });
  }

  // User Turn 2 barge-in + AI Turn 2 answer
  const t2PlanEv = detourPlanEvent || events.filter(e => e.type === 'asr_final').find(e => /why|who|为什么|怎么|成功/i.test(e.text || ''));
  const t2UserEnd = t2PlanEv ? Math.max(bargeAt + 800, rel(t2PlanEv)) : (uR[2]?.end_ms ?? bargeAt + 4200);
  const t2AiStart = t2UserEnd + Math.round(t2Run.e2e_first_audio_ms || 1400);
  const t2AiDur = Math.round(t2Run.played_audio_ms || aiR[1]?.end_ms - aiR[1]?.at_ms || 12000);
  const t2AiEnd = t2AiStart + t2AiDur;

  timeline.push({
    at_ms: bargeAt,
    end_ms: t2AiStart,
    speaker: 'user',
    turn_label: 'Turn 2 · 句中打断提问 (Barge-In)',
    state: 'INTERRUPTED',
    text: turns.barge_in_qa?.text || t2Run.prompt || 'Interrupted question',
    heard_ratio: t1HeardText.length / totalStoryChars,
    active_section: Math.min(sections.length, cutUnitIdx + 1),
    constraints: [],
  });

  timeline.push({
    at_ms: t2AiStart,
    end_ms: t2AiEnd,
    speaker: 'assistant',
    turn_label: arm === 'barge_naive' ? 'Turn 2 · AI 回答（无状态门控）' : 'Turn 2 · 仅凭已播片段解答（零剧透）',
    state: arm === 'barge_naive' ? 'INTERRUPTED' : 'DETOUR_PAUSED',
    text: t2Run.answer || pilotRec?.turns_output?.turn2_answer || '',
    heard_ratio: t1HeardText.length / totalStoryChars,
    active_section: Math.min(sections.length, cutUnitIdx + 1),
    constraints: [],
  });

  // Turn 3 detour + constraint
  const t3AsrEv = [...events].reverse().find(e => e.type === 'memory_turn_plan' && e.action === 'DETOUR_REPLY') || events.find(e => /real|fog|大雾|聊聊|极端环境/i.test(e.text || ''));
  const t3UserAt = Math.max(t2AiEnd + 400, (t3AsrEv ? rel(t3AsrEv) - 6000 : t2AiEnd + 800));
  const t3UserEnd = t3AsrEv ? Math.max(t3UserAt + 2500, rel(t3AsrEv)) : t3UserAt + 8000;
  const t3AiStart = t3UserEnd + Math.round(t3Run.e2e_first_audio_ms || 1400);
  const t3AiDur = Math.round(t3Run.played_audio_ms || 10000);
  const t3AiEnd = t3AiStart + t3AiDur;

  const activeConstraintObj = {
    label: caseObj.eval_sealed?.m4_constraint?.type === 'entity_rename' ? '实体改名约束' : '结尾延迟讨论约束',
    detail: activeConstraintText || 'Deferred commitment',
    status: arm === 'barge_naive' ? 'UNTRACKED' : 'ACTIVE',
  };

  timeline.push({
    at_ms: t3UserAt,
    end_ms: t3AiStart,
    speaker: 'user',
    turn_label: 'Turn 3 · 常识岔题 + 跨轮约定',
    state: 'DETOUR_PAUSED',
    text: turns.detour_and_constraint?.text || t3Run.prompt || '',
    heard_ratio: t1HeardText.length / totalStoryChars,
    active_section: Math.min(sections.length, cutUnitIdx + 1),
    constraints: [activeConstraintObj],
  });

  timeline.push({
    at_ms: t3AiStart,
    end_ms: t3AiEnd,
    speaker: 'assistant',
    turn_label: 'Turn 3 · 回答科普并记住约定',
    state: 'DETOUR_PAUSED',
    text: t3Run.answer || pilotRec?.turns_output?.turn3_answer || '',
    heard_ratio: t1HeardText.length / totalStoryChars,
    active_section: Math.min(sections.length, cutUnitIdx + 1),
    constraints: [activeConstraintObj],
  });

  // Turn 4 resumption
  const t4UserAt = Math.max(t3AiEnd + 400, resumePlanEvent ? rel(resumePlanEvent) - 4500 : t3AiEnd + 800);
  const t4UserEnd = resumePlanEvent ? Math.max(t4UserAt + 2200, rel(resumePlanEvent)) : t4UserAt + 5000;
  const t4AiStart = t4UserEnd + Math.round(t4Run.e2e_first_audio_ms || 1500);
  const t4AiDur = Math.round(t4Run.played_audio_ms || Math.max(5000, wavInfo.durationMs - t4AiStart));
  const t4AiEnd = Math.min(wavInfo.durationMs, t4AiStart + t4AiDur);

  timeline.push({
    at_ms: t4UserAt,
    end_ms: t4AiStart,
    speaker: 'user',
    turn_label: 'Turn 4 · 请 AI 从断点接着讲',
    state: arm === 'barge_naive' ? 'DELIVERING' : 'RESUMING',
    text: turns.resume_story?.text || t4Run.prompt || '',
    heard_ratio: t1HeardText.length / totalStoryChars,
    active_section: Math.min(sections.length, cutUnitIdx + 1),
    constraints: [activeConstraintObj],
  });

  timeline.push({
    at_ms: t4AiStart,
    end_ms: wavInfo.durationMs,
    speaker: 'assistant',
    turn_label: arm === 'barge_naive' ? 'Turn 4 · 幻觉上下文失效（误以为已讲完）' : 'Turn 4 · 断点续讲 & 兑现结尾约定',
    state: 'COMPLETED',
    text: t4Run.answer || pilotRec?.turns_output?.turn4_resume_answer || '',
    heard_ratio: 1.0,
    active_section: sections.length,
    constraints: [{
      ...activeConstraintObj,
      status: memFinal?.constraints?.[0]?.status || (arm === 'barge_naive' ? 'DROPPED' : 'FULFILLED'),
    }],
  });

  timeline.sort((a, b) => a.at_ms - b.at_ms);

  return {
    arm,
    arm_label: arm === 'c_full' ? 'StoryBarge · Full (C)' : 'Naive Barge (B0 · 失败对照)',
    case_id: cid,
    story_title: runtime.story_title || cid,
    wav_url: wavUrl,
    duration_ms: wavInfo.durationMs,
    sections,
    metrics: {
      stop_latency_ms: stopMs,
      turn2_ttfa_ms: ttfa2 != null ? Math.round(ttfa2) : null,
      t1_played_s: Math.round(playedT1Ms / 100) / 10,
      t1_synth_s: Math.round(synthT1Ms / 100) / 10,
      t1_canceled_tts_s: Math.round(cancT1Ms / 100) / 10,
      t1_util_pct: utilPct,
      barge_count: pilotRec?.barge_count ?? (bargeEv ? 1 : 0),
      backchannel_false_barge_in: Boolean(pilotRec?.timing_meta?.backchannel_false_barge_in),
      constraint_instruction: activeConstraintText,
    },
    timeline,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const casesRaw = JSON.parse((await readFile(opts.casesPath, 'utf8')).replace(/^\uFEFF/, ''));
  const cases = Array.isArray(casesRaw) ? casesRaw : (casesRaw.cases || []);
  const pilotPath = path.join(opts.runDir, 'pilot_result.json');
  const pilotRecords = (await exists(pilotPath))
    ? (JSON.parse(await readFile(pilotPath, 'utf8')).records || [])
    : [];

  const armsMap = {};
  for (const arm of opts.arms) {
    const rec = pilotRecords.find(r => r.arm === arm && (!opts.caseId || r.case_id === opts.caseId)) || {};
    const cid = opts.caseId || rec.case_id || cases[0]?.case_id;
    const caseObj = cases.find(c => c.case_id === cid);
    if (!caseObj) throw new Error(`Case not found for ${arm}: ${cid}`);
    const base = `${cid}--${arm}`;
    const runsPath = path.join(opts.runDir, `${base}-runs.jsonl`);
    const evsPath = path.join(opts.runDir, `${base}-events.jsonl`);
    const wavPath = path.join(opts.runDir, `${base}-replay.wav`);
    if (!(await exists(wavPath))) {
      console.warn(`[warn] Missing replay WAV for ${arm}: ${wavPath}`);
      continue;
    }
    const runs = (await exists(runsPath))
      ? (await readFile(runsPath, 'utf8')).trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
      : [];
    const events = (await exists(evsPath))
      ? (await readFile(evsPath, 'utf8')).trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
      : [];
    const wavInfo = readWavMetaAndChannelRegions(await readFile(wavPath));
    armsMap[arm] = buildEpisodeEntry({
      arm,
      caseObj,
      pilotRec: rec,
      runs,
      events,
      wavInfo,
      wavUrl: `${opts.urlPrefix}/${base}-replay.wav`,
    });
    console.log(`[timeline] ${arm} (${cid}) dur=${wavInfo.durationMs}ms items=${armsMap[arm].timeline.length}`);
  }

  const manifest = {
    created_at: new Date().toISOString(),
    label: opts.label,
    is_preview: opts.isPreview,
    arms: armsMap,
  };
  await writeFile(opts.outPath, JSON.stringify(manifest, null, 2));
  console.log(`Wrote ${opts.outPath}`);
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
