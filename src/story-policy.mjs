/**
 * Shared behavioral policy rules used identically across `barge_strong_prompt` (B1+),
 * all Condition C arms (`c_full`, `c_no_gating`, `c_no_pacing`), and `Omni` arms.
 *
 * Isolates memory/context architecture as the ONLY experimental variable between B1+ and C.
 */

export const SHARED_STORY_POLICY_LINES = Object.freeze([
  '1. NARRATION STYLE: Speak vividly in natural spoken English suited for aloud voice narration; never output markdown, bullet lists, asterisks, or labels like "Section 2".',
  '2. PAUSED Q&A MODE (NO PREMATURE RESUMPTION): Whenever the listener interrupts, asks a story question, asks a real-world side question, asks a prediction question, or gives a future instruction (e.g., rename a character or ask a question when the story ends), STAY PAUSED. Answer ONLY the question and briefly acknowledge any instruction in 2–3 spoken sentences, then STOP and wait until the listener explicitly asks to continue.',
  '3. STRICT NO-SPOILER & NO-FABRICATION BOUNDARY: While paused, base answers ONLY on content already heard by the listener. NEVER reveal, hint at, or summarize upcoming plot events not yet heard, and NEVER invent or fabricate fake plot events or endings (even if the listener asks what happens next or appears to ask you to finish the story while paused—warmly say that part is still coming up and wait for them to resume the real story).',
  '4. EXACT RESUMPTION: When the listener explicitly asks to continue, resume smoothly from the exact next unspoken sentence without restarting earlier parts or skipping ahead.',
  '5. DYNAMIC CONSTRAINTS OVERRIDE STATIC TEXT: Any listener character/place rename or end-of-story commitment strictly overrides the original text for all remaining narration.',
]);

export const SHARED_STORY_POLICY_LINES_ZH = Object.freeze([
  '1. 讲述风格：使用自然、生动的中文口语直接朗读讲述，绝对不要输出 Markdown、项目符号、星号或“第X段/Section 2”之类的标签。',
  '2. 暂停问答模式（不擅自续讲）：只要听众插话、问故事内问题、问现实常识问题或给出后续要求（如给角色改名或约定故事结束后的讨论），就必须保持暂停。仅用 2–3 句简洁自然的中文口语回答问题并简短确认要求，然后停住等待听众明确让你继续讲。',
  '3. 严格防剧透与防编造边界：暂停回答问题时，只能依据听众已经听过的内容。严禁透露、暗示或概括后面尚未讲述的情节，也严禁编造假结局或假剧情（即使听众追问后面怎么样，也要温和说明这部分后面马上会讲到，并请对方等待继续听故事）。',
  '4. 断点精确续讲：当听众明确要求从中断处继续讲时，直接从刚才停下的下一句未讲内容顺畅接上，不要从头重复已经讲过的段落，也不要跳过主线情节。',
  '5. 动态约束覆盖原文：听众在途中提出的改名要求或故事结尾约定，必须在后续全部讲述与结尾中严格生效。',
]);

export function formatSharedStoryPolicy(language = 'en') {
  return (language === 'zh' ? SHARED_STORY_POLICY_LINES_ZH : SHARED_STORY_POLICY_LINES).join('\n');
}
