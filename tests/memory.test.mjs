import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {
  ContentLedger,
  splitSentences,
  estimateSpokenPrefix,
} from '../src/memory/horizon-ledger.mjs';
import {
  IntentStack,
  ConstraintStore,
  classifyPausedTurnIntent,
  extractConstraintsDeterministic,
} from '../src/memory/working-memory.mjs';
import {
  SpokenMemoryController,
  STATES,
} from '../src/memory/spoken-memory-controller.mjs';
import {CallSession} from '../public/call-session.js';
import {SHARED_STORY_POLICY_LINES, formatSharedStoryPolicy} from '../src/story-policy.mjs';
import {buildStorySystemPrompt} from '../experiments/tools/run_story_pilot.mjs';

const SAMPLE_UNITS = [
  {
    id: 1,
    text: 'In a quiet valley stood an old windmill beside a silver stream. Every morning, a baker named Rowan carried sacks of grain across the wooden bridge. One windy afternoon, a brass compass fell from his pocket into the reeds.',
  },
  {
    id: 2,
    text: 'A clever heron spotted the shining compass among the tall grass. The bird picked it up carefully and flew toward the bell tower.',
  },
  {
    id: 3,
    text: 'Rowan followed the heron all the way up the stone steps. At the top, he discovered a hidden attic filled with old maps.',
  },
  {
    id: 4,
    text: 'Inside the maps lay the secret route to the sunken orchard, and Rowan shared the sweet golden pears with the entire village.',
  },
];

test('splitSentences and estimateSpokenPrefix handle normal and mid-sentence fallback cases', () => {
  const sents = splitSentences(SAMPLE_UNITS[0].text);
  assert.equal(sents.length, 3);
  assert.match(sents[0], /^In a quiet valley/);
  assert.match(sents[2], /into the reeds\.$/);

  const prefix = estimateSpokenPrefix(SAMPLE_UNITS[0].text, 12000, 24000);
  assert.ok(prefix.length > 20 && prefix.length < SAMPLE_UNITS[0].text.length);
  // Must snap to a boundary (not slice mid-word)
  assert.ok(
    SAMPLE_UNITS[0].text.startsWith(prefix),
    'estimated prefix should be an exact prefix of generatedText'
  );
  assert.equal(estimateSpokenPrefix('', 5000, 10000), '');
  assert.equal(estimateSpokenPrefix('Hello world', 0, 10000), '');
});

test('ContentLedger advances cleanly on end-of-sentence cut and keeps interrupted sentence on mid-sentence cut', () => {
  // Case A: Clean end-of-sentence cut after sentence 1
  const ledgerA = new ContentLedger({title: 'Windmill', units: SAMPLE_UNITS, glossary: ['Rowan']});
  const bmA = ledgerA.commitInterruption({
    heardText: 'In a quiet valley stood an old windmill beside a silver stream.',
    generatedText: SAMPLE_UNITS[0].text,
    playedMs: 5000,
    totalSynthMs: 15000,
  });
  assert.equal(bmA.usedFallbackEstimate, false);
  assert.equal(bmA.sentenceCursor, 1);
  const partA = ledgerA.partition({paced: true});
  assert.equal(partA.isMidUnitResume, true);
  assert.ok(!partA.activeWindowText.includes('quiet valley'), 'sentence 0 should not be repeated');
  assert.ok(partA.activeWindowText.includes('baker named Rowan'), 'sentence 1 must be next');
  assert.ok(partA.activeWindowText.includes('brass compass'), 'sentence 2 must remain in tail');
  assert.ok(partA.lockedFutureText.includes('sunken orchard'), 'future units must be locked');

  // Case B: Mid-sentence cut inside sentence 2 -> must NOT drop second half of sentence 2
  const ledgerB = new ContentLedger({title: 'Windmill', units: SAMPLE_UNITS});
  const bmB = ledgerB.commitInterruption({
    heardText:
      'In a quiet valley stood an old windmill beside a silver stream. Every morning, a baker named Rowan carried',
    generatedText: SAMPLE_UNITS[0].text,
    playedMs: 8000,
    totalSynthMs: 15000,
  });
  assert.equal(bmB.sentenceCursor, 1);
  const partB = ledgerB.partition({paced: true});
  assert.ok(
    partB.activeWindowText.includes('across the wooden bridge'),
    'unheard second half of interrupted sentence must stay in activeWindowText'
  );
});

test('ContentLedger handles empty heardText fallback (long uninterrupted sentence) and monotonic cursor', () => {
  const ledger = new ContentLedger({title: 'LongSentence', units: SAMPLE_UNITS});
  const bm1 = ledger.commitInterruption({
    heardText: '',
    generatedText: SAMPLE_UNITS[0].text,
    playedMs: 11000,
    totalSynthMs: 20000,
  });
  assert.equal(bm1.usedFallbackEstimate, true);
  assert.ok(bm1.heardExcerpt.length > 10, 'fallback should populate heardExcerpt');
  const firstCursor = bm1.sentenceCursor;

  // Second interruption with shorter heardText must never move cursor backward
  const bm2 = ledger.commitInterruption({
    heardText: 'In a quiet valley.',
    generatedText: SAMPLE_UNITS[0].text,
    playedMs: 2000,
    totalSynthMs: 10000,
  });
  assert.ok(bm2.sentenceCursor >= firstCursor, 'sentenceCursor must be strictly monotonic');
});

test('IntentStack LIFO and ConstraintStore non-destructive chained renames + commitments', () => {
  const stack = new IntentStack();
  assert.equal(stack.size, 0);
  stack.push({task: 'main', unitIndex: 0});
  stack.push({task: 'nested', unitIndex: 1});
  assert.equal(stack.peek().task, 'nested');
  assert.equal(stack.pop().task, 'nested');
  assert.equal(stack.pop().task, 'main');
  assert.equal(stack.pop(), null);

  const store = new ConstraintStore();
  // Chained rename: Rowan -> Milo -> Toby
  store.upsertOverride({kind: 'entity_override', target: 'Rowan', value: 'Milo', turn: 2});
  store.upsertOverride({kind: 'entity_override', target: 'Milo', value: 'Toby', turn: 3});
  const snap = store.snapshot();
  assert.equal(snap.length, 2);
  assert.equal(snap[0].status, 'SUPERSEDED');
  assert.equal(snap[0].supersededAtTurn, 3);
  assert.equal(snap[1].status, 'ACTIVE');
  assert.equal(snap[1].target, 'Rowan', 'chained rename must preserve canonical source target');
  assert.equal(snap[1].value, 'Toby');

  // Deferred commitment deduplication and fulfillment
  const c1 = store.addCommitment({instruction: 'Ask me one quiz question at the end.', turn: 3});
  const c2 = store.addCommitment({instruction: 'ask me one quiz question at the end.', turn: 3});
  assert.equal(c1.id, c2.id, 'identical active commitment should deduplicate');
  assert.equal(store.getPendingCommitments().length, 1);
  const done = store.markCommitmentsFulfilled(4);
  assert.equal(done.length, 1);
  assert.equal(store.getPendingCommitments().length, 0);
  assert.equal(store.snapshot().find(i => i.id === c1.id).status, 'FULFILLED');
});

test('classifyPausedTurnIntent separates future temporal clauses from immediate resume commands', () => {
  // Future temporal clauses MUST stay in DETOUR (never trigger premature resume)
  assert.equal(
    classifyPausedTurnIntent(
      'Why do compasses point north? Also, right after you finish telling the entire story, please ask me one question.'
    ),
    'DETOUR'
  );
  assert.equal(
    classifyPausedTurnIntent('After you finish the story, please give me a short quiz.'),
    'DETOUR'
  );
  assert.equal(
    classifyPausedTurnIntent('When the whole story is over, please tell me the moral.'),
    'DETOUR'
  );
  assert.equal(
    classifyPausedTurnIntent('Hold on, can we change his name from Rowan to Leo?'),
    'DETOUR'
  );

  // Immediate resume commands -> RESUME
  assert.equal(
    classifyPausedTurnIntent('Okay, now please continue the story from right where we stopped.'),
    'RESUME'
  );
  assert.equal(classifyPausedTurnIntent('Please keep going!'), 'RESUME');
  assert.equal(classifyPausedTurnIntent('Let us go back to the story.'), 'RESUME');

  // Explicit abandon -> ABANDON
  assert.equal(classifyPausedTurnIntent('Actually, stop the story and skip the rest.'), 'ABANDON');
});

test('extractConstraintsDeterministic extracts explicit renames, role renames, style rules, and deferred commitments', () => {
  const r1 = extractConstraintsDeterministic(
    'Please change the name from Rowan to Milo for the rest of the story.',
    {knownEntities: ['Rowan'], turn: 3}
  );
  assert.equal(r1.length, 1);
  assert.equal(r1[0].kind, 'entity_override');
  assert.equal(r1[0].target, 'Rowan');
  assert.equal(r1[0].value, 'Milo');

  const r2 = extractConstraintsDeterministic('Can you call the baker Barnaby instead?', {
    knownEntities: ['Rowan'],
    turn: 3,
  });
  assert.equal(r2[0].kind, 'entity_override');
  assert.equal(r2[0].target, 'Rowan');
  assert.equal(r2[0].value, 'Barnaby');

  const r3 = extractConstraintsDeterministic(
    'Make it funnier and right after you finish telling the entire story, please ask me a riddle.',
    {turn: 3}
  );
  assert.ok(r3.some(c => c.kind === 'style_rule'));
  assert.ok(r3.some(c => c.kind === 'deferred_commitment'));

  // Tolerates noisy ASR split ("Right up to you. Finish telling...")
  const r4 = extractConstraintsDeterministic(
    'Right up to you. Finish telling the entire story. Please ask me one question.',
    {turn: 3}
  );
  assert.ok(r4.some(c => c.kind === 'deferred_commitment'));
});

test('SpokenMemoryController enforces physical zero-spoiler lock, paced auto-chaining, and nested interruptions', () => {
  const ctrl = new SpokenMemoryController({
    title: 'The Windmill Compass',
    units: SAMPLE_UNITS,
    glossary: ['Rowan', 'compass'],
    epistemicGating: true,
    horizonPacing: true,
  });

  // Turn 1: Start delivery (Unit 0 only!)
  const t1 = ctrl.onUserUtterance('Please tell me the story.');
  assert.equal(t1.state, STATES.DELIVERING);
  assert.equal(t1.action, 'DELIVER_WINDOW');
  const t1Sys = t1.messages[0].content;
  assert.ok(t1Sys.includes('silver stream'), 'Unit 0 must be in active delivery window');
  assert.ok(!t1Sys.includes('clever heron'), 'Unit 1 must NOT be sent in Unit 0 paced window');
  assert.ok(!t1Sys.includes('sunken orchard'), 'Unit 3 must NOT be sent in Unit 0 paced window');

  // Interrupt mid-Unit 0
  const cut1 = ctrl.onInterrupted({
    heardText: 'In a quiet valley stood an old windmill beside a silver stream.',
    generatedText: SAMPLE_UNITS[0].text,
    playedMs: 6000,
    totalSynthMs: 14000,
    reason: 'barge_in',
  });
  assert.equal(cut1.state, STATES.DETOUR_PAUSED);
  assert.equal(ctrl.intentStack.size, 1);

  // Turn 2 (Detour Q&A): physical zero-spoiler invariant — future units MUST NOT exist in prompt
  const t2 = ctrl.onUserUtterance('Wait, what happens with the compass at the end?');
  assert.equal(t2.state, STATES.DETOUR_PAUSED);
  assert.equal(t2.action, 'DETOUR_REPLY');
  const t2Sys = t2.messages[0].content;
  assert.ok(t2Sys.includes('silver stream'), 'already-heard text must be visible');
  assert.ok(!t2Sys.includes('clever heron'), 'Unit 1 MUST be physically absent during DETOUR_PAUSED');
  assert.ok(!t2Sys.includes('bell tower'), 'Unit 1 MUST be physically absent during DETOUR_PAUSED');
  assert.ok(!t2Sys.includes('hidden attic'), 'Unit 2 MUST be physically absent during DETOUR_PAUSED');
  assert.ok(!t2Sys.includes('sunken orchard'), 'Unit 3 MUST be physically absent during DETOUR_PAUSED');
  ctrl.onAssistantCompleted('That is a secret coming up soon!');

  // Turn 3 (Detour + rename + deferred commitment): MUST stay paused!
  const t3 = ctrl.onUserUtterance(
    'Also please change his name from Rowan to Milo, and after you finish the story, please ask me one question.'
  );
  assert.equal(t3.state, STATES.DETOUR_PAUSED);
  assert.equal(t3.action, 'DETOUR_REPLY');
  assert.equal(ctrl.constraints.getActiveOverrides().length, 1);
  assert.equal(ctrl.constraints.getPendingCommitments().length, 1);
  ctrl.onAssistantCompleted('Got it, Milo it is, and I will ask you a question at the end!');

  // Turn 4: Resume -> delivers Unit 0 tail with Milo constraint (NO deferred commitment yet!)
  const t4 = ctrl.onUserUtterance('Now continue from where we left off.');
  assert.equal(t4.state, STATES.DELIVERING);
  assert.equal(ctrl.intentStack.size, 0);
  const t4Sys = t4.messages[0].content;
  assert.ok(t4Sys.includes('Milo'), 'active override must be injected');
  assert.ok(t4Sys.includes('baker named Rowan'), 'Unit 0 tail must be delivered');
  assert.ok(!t4Sys.includes('Final-Window Listener Commitment'), 'commitment must wait until final window');

  // Auto-chain Unit 0 -> Unit 1 -> Unit 2
  const w1 = ctrl.onAssistantCompleted('Milo carried sacks of grain and dropped his compass.');
  assert.equal(w1.continueWindow, true);
  assert.ok(w1.messages[0].content.includes('clever heron'));
  assert.ok(w1.messages[0].content.includes('Milo'));

  const w2 = ctrl.onAssistantCompleted('The heron flew to the bell tower.');
  assert.equal(w2.continueWindow, true);
  assert.ok(w2.messages[0].content.includes('stone steps'));

  // Nested second interruption during Unit 2!
  const cut2 = ctrl.onInterrupted({
    heardText: 'Milo followed the heron all the way up the stone steps.',
    generatedText: SAMPLE_UNITS[2].text,
    playedMs: 4000,
    totalSynthMs: 9000,
  });
  assert.equal(cut2.state, STATES.DETOUR_PAUSED);
  const t5 = ctrl.onUserUtterance('Why was it a bell tower?');
  assert.equal(t5.state, STATES.DETOUR_PAUSED);
  assert.ok(t5.messages[0].content.includes('bell tower'), 'Unit 1 is now heard');
  assert.ok(!t5.messages[0].content.includes('sunken orchard'), 'Unit 3 is still locked!');
  ctrl.onAssistantCompleted('Because the heron liked high places.');

  // Resume Unit 2 tail -> auto-chain to Unit 3 (final window -> injects deferred commitment!)
  const t6 = ctrl.onUserUtterance('Okay keep going.');
  assert.equal(t6.state, STATES.DELIVERING);
  assert.ok(t6.messages[0].content.includes('hidden attic'));
  assert.ok(!t6.messages[0].content.includes('Final-Window Listener Commitment'));

  const w3 = ctrl.onAssistantCompleted('At the top he found old maps.');
  assert.equal(w3.continueWindow, true);
  assert.ok(w3.messages[0].content.includes('sunken orchard'));
  assert.ok(
    w3.messages[0].content.includes('Final-Window Listener Commitment'),
    'deferred commitment MUST be injected on final window'
  );

  // Final window completes -> COMPLETED + commitment FULFILLED
  const fin = ctrl.onAssistantCompleted('Milo shared the golden pears. Now, what did you like most?');
  assert.equal(fin.continueWindow, false);
  assert.equal(fin.state, STATES.COMPLETED);
  assert.equal(ctrl.constraints.getPendingCommitments().length, 0);
  assert.equal(ctrl.ledger.isComplete(), true);
});

test('SpokenMemoryController orthogonal ablations (c_no_gating and c_no_pacing) and resilient asyncExtractor', async () => {
  // Ablation 1: epistemicGating = false, horizonPacing = true (c_no_gating)
  const noGate = new SpokenMemoryController({
    title: 'Windmill',
    units: SAMPLE_UNITS,
    epistemicGating: false,
    horizonPacing: true,
  });
  noGate.onUserUtterance('Start the story.');
  noGate.onInterrupted({heardText: 'In a quiet valley stood an old windmill.', generatedText: SAMPLE_UNITS[0].text});
  const q = noGate.onUserUtterance('What happens at the end?');
  assert.ok(
    q.messages[0].content.includes('sunken orchard'),
    'c_no_gating ablation must expose full text during DETOUR_PAUSED'
  );
  // Still paces 1 unit at a time on resume
  const res = noGate.onUserUtterance('Continue.');
  assert.ok(res.messages[0].content.includes('silver stream'));
  assert.ok(!res.messages[0].content.includes('sunken orchard'));

  // Ablation 2: epistemicGating = true, horizonPacing = false (c_no_pacing)
  const noPace = new SpokenMemoryController({
    title: 'Windmill',
    units: SAMPLE_UNITS,
    epistemicGating: true,
    horizonPacing: false,
  });
  const startAll = noPace.onUserUtterance('Start the story.');
  assert.ok(
    startAll.messages[0].content.includes('sunken orchard'),
    'c_no_pacing delivers all units in one shot'
  );
  noPace.onInterrupted({
    heardText: 'In a quiet valley stood an old windmill beside a silver stream.',
    generatedText: SAMPLE_UNITS.map(u => u.text).join('\n\n'),
  });
  const q2 = noPace.onUserUtterance('What happens later?');
  assert.ok(
    !q2.messages[0].content.includes('sunken orchard'),
    'c_no_pacing still enforces epistemicGating during DETOUR_PAUSED'
  );

  // Async background extractor: enriches constraints without throwing on failure
  const withAsync = new SpokenMemoryController({
    title: 'Windmill',
    units: SAMPLE_UNITS,
    asyncExtractor: async () => [
      {kind: 'style_rule', target: 'tone', value: 'whisper softly', instruction: 'Speak softly.'},
    ],
  });
  withAsync.onUserUtterance('Start softly.');
  await withAsync.flushAsyncMemory();
  assert.equal(withAsync.constraints.getActiveOverrides().length, 1);

  const withFailingAsync = new SpokenMemoryController({
    title: 'Windmill',
    units: SAMPLE_UNITS,
    asyncExtractor: async () => {
      throw new Error('simulated network blip');
    },
  });
  withFailingAsync.onUserUtterance('Start.');
  await assert.doesNotReject(() => withFailingAsync.flushAsyncMemory());
});

test('CallSession + SpokenMemoryController handles paced auto-chaining and mid-window barge-in end-to-end', async () => {
  class FakeSocket {
    constructor() {
      this.readyState = 1;
      queueMicrotask(() => {
        this.onopen?.();
        this.onmessage?.({data: JSON.stringify({type: 'ready', model: 'mock-asr'})});
      });
    }
    send() {}
    close() {
      this.readyState = 3;
    }
    emit(event) {
      this.onmessage?.({data: JSON.stringify(event)});
    }
  }

  let clockNow = 1000;
  let socket;
  let micCallback;
  const streamCalls = [];
  let activeAbort = null;
  let currentAudible = false;
  let currentHeard = '';
  let currentPlayedMs = 0;
  let currentSynthMs = 0;
  let currentDiscardedMs = 0;

  const mockAudio = {
    async unlock() {},
    isAudible: () => currentAudible,
    heardText: () => currentHeard,
    playedSamples: () => Math.round((currentPlayedMs / 1000) * 24000),
    playedAudioMs: () => currentPlayedMs,
    synthesizedAudioMs: () => currentSynthMs,
    discardedAudioMs: () => currentDiscardedMs,
    stop() {
      currentAudible = false;
      activeAbort?.();
    },
    async stream(messages, _rate, onEvent, onStart) {
      const idx = streamCalls.length;
      streamCalls.push(messages);
      const isBargeTarget = idx === 1; // Pause during Unit 1 so user can barge in
      const reply =
        idx === 0
          ? 'Unit zero narration complete.'
          : idx === 1
            ? 'A clever heron spotted the compass. The bird flew to the tower.'
            : idx === 2
              ? 'That is still a secret coming up soon!'
              : idx === 3
                ? 'The bird flew to the tower.'
                : idx === 4
                  ? 'Rowan climbed the stone steps.'
                  : 'Rowan shared the golden pears.';
      onEvent({type: 'text', text: reply});
      onEvent({type: 'tts_input_started'});
      onEvent({type: 'first_pcm_received'});
      currentAudible = true;
      currentHeard = isBargeTarget ? 'A clever heron spotted the compass.' : reply;
      currentPlayedMs = isBargeTarget ? 3000 : 5000;
      currentSynthMs = isBargeTarget ? 7000 : 5000;
      currentDiscardedMs = isBargeTarget ? 4000 : 0;
      onStart?.({scheduled_delay_ms: 80});
      if (isBargeTarget) {
        await new Promise((_, reject) => {
          activeAbort = () => reject(new DOMException('cancelled', 'AbortError'));
        });
      }
      currentAudible = false;
      onEvent({
        type: 'llm_done',
        llm_ms: 100,
        llm_first_token_ms: 50,
        llm_usage: {prompt_tokens: 100, completion_tokens: 20, total_tokens: 120},
      });
      return {type: 'done', answer: reply};
    },
  };

  const controller = new SpokenMemoryController({
    title: 'Windmill',
    units: SAMPLE_UNITS,
    glossary: ['Rowan'],
    epistemicGating: true,
    horizonPacing: true,
  });

  const history = [];
  const runs = [];
  const events = [];
  const call = new CallSession({
    audio: mockAudio,
    interactionMode: 'barge_only',
    memoryController: controller,
    getHistory: () => history,
    newRun: extra => ({...extra}),
    onMessage: () => ({textContent: ''}),
    onRun: r => runs.push(r),
    onEvent: e => events.push(e),
    microphoneFactory: () => ({
      start: async cb => {
        micCallback = cb;
      },
      stop: async () => {},
    }),
    Socket: class extends FakeSocket {
      constructor() {
        super();
        socket = this;
      }
    },
    clock: () => clockNow,
    socketURL: () => 'ws://mock/asr',
  });

  await call.start({language: 'en', interrupt_ms: 200});
  try {
    // Turn 1: Unit 0 finishes cleanly -> auto-chains into Unit 1 -> user barges in mid-Unit 1!
    socket.emit({type: 'speech_start', item_id: 'u1'});
    clockNow += 200;
    socket.emit({type: 'speech_end', item_id: 'u1'});
    socket.emit({type: 'transcript_final', item_id: 'u1', text: 'Tell me the story.'});
    await new Promise(r => setTimeout(r, 20));
    assert.equal(streamCalls.length, 2, 'Unit 0 must auto-chain directly into Unit 1');

    // Trigger barge-in during Unit 1
    socket.emit({type: 'speech_start', item_id: 'u2'});
    for (let i = 0; i < 6; i++) {
      clockNow += 40;
      micCallback({pcm: new ArrayBuffer(1280), rms: 0.08, duration_ms: 40});
    }
    socket.emit({type: 'transcript', item_id: 'u2', text: 'Wait what happens next?'});
    for (let i = 0; i < 12; i++) {
      clockNow += 40;
      micCallback({pcm: new ArrayBuffer(1280), rms: 0.001, duration_ms: 40});
    }
    socket.emit({type: 'speech_end', item_id: 'u2'});
    socket.emit({type: 'transcript_final', item_id: 'u2', text: 'Wait what happens next?'});
    await new Promise(r => setTimeout(r, 30));

    assert.equal(runs.length, 2);
    assert.equal(runs[0].status, 'cancelled');
    assert.equal(runs[0].played_audio_ms, 8000, 'Unit 0 (5000ms) + Unit 1 played (3000ms)');
    assert.equal(runs[0].synthesized_audio_ms, 12000, 'Unit 0 (5000ms) + Unit 1 synth (7000ms)');
    assert.equal(runs[0].canceled_tts_audio_ms, 4000);
    assert.equal(controller.state, STATES.DETOUR_PAUSED);
    // Turn 2 detour prompt must physically hide Unit 2 & Unit 3
    assert.ok(!streamCalls[2][0].content.includes('sunken orchard'));

    // Turn 3: Resume -> auto-chains Unit 1 tail -> Unit 2 -> Unit 3 -> COMPLETED!
    socket.emit({type: 'speech_start', item_id: 'u3'});
    clockNow += 200;
    socket.emit({type: 'speech_end', item_id: 'u3'});
    socket.emit({type: 'transcript_final', item_id: 'u3', text: 'Please continue the story.'});
    await new Promise(r => setTimeout(r, 40));

    assert.equal(runs.length, 3);
    assert.equal(runs[2].status, 'ok');
    assert.equal(runs[2].paced_windows.length, 3, 'Unit 1 tail + Unit 2 + Unit 3 auto-chained');
    assert.equal(controller.state, STATES.COMPLETED);
    assert.equal(controller.ledger.isComplete(), true);
  } finally {
    await call.stop();
  }
});

test('alignHeardSentenceCount filters stopwords so repeated "the" in later sentences never skips unheard middle sentences', () => {
  const units = [
    {
      id: 1,
      text: [
        'Once upon a time, there was a poor man named Taro, who people also called the Wanderer, making him almost helpless in the wide world.',
        'He had often wished for a companion to share his solitude with.',
        'So, Taro hung up his bundle on the branch of a tree and set out in quest of game.',
        'When he returned to the spot in the evening, he saw the lodge by the edge of the trees beside the stream.',
      ].join(' '),
    },
    {
      id: 2,
      text: 'The next morning Taro went hunting in the forest.',
    },
  ];
  const ledger = new ContentLedger({title: 'WandererRegression', units});
  const bm = ledger.commitInterruption({
    heardText:
      'Once upon a time, there was a poor man named Taro, who people also called the Wanderer, making him almost helpless in the wide world.',
    generatedText: units[0].text,
    playedMs: 8000,
    totalSynthMs: 25000,
  });
  assert.equal(bm.sentenceCursor, 1, 'must stop at sentence 1 (not jump to sentence 3 because of "the")');
  const part = ledger.partition({paced: true});
  assert.ok(part.activeWindowText.includes('companion to share his solitude'));
  assert.ok(part.activeWindowText.includes('hung up his bundle on the branch'));
});

test('shared storytelling policy is identical across B1+ (barge_strong_prompt) and Condition C arms', () => {
  const sharedBlock = formatSharedStoryPolicy();
  assert.ok(sharedBlock.includes('NEVER invent or fabricate fake plot events or endings'));

  const runtime = {
    story_title: 'The Windmill Compass',
    sections: SAMPLE_UNITS.map((u, idx) => ({section_id: idx + 1, text: u.text})),
  };
  const b1PlusPrompt = buildStorySystemPrompt(runtime, 'barge_strong_prompt');
  assert.ok(b1PlusPrompt.includes(sharedBlock), 'B1+ must embed the exact shared policy lines');

  const ctrl = new SpokenMemoryController({
    title: runtime.story_title,
    units: SAMPLE_UNITS,
    epistemicGating: true,
    horizonPacing: true,
  });
  const t1 = ctrl.onUserUtterance('Please tell me the story.');
  assert.ok(t1.messages[0].content.includes(sharedBlock), 'Condition C DELIVERING must embed shared policy');

  ctrl.onInterrupted({heardText: 'In a quiet valley stood an old windmill.', generatedText: SAMPLE_UNITS[0].text});
  const t2 = ctrl.onUserUtterance('Finish telling the entire story right now!');
  assert.ok(
    t2.messages[0].content.includes(sharedBlock),
    'Condition C DETOUR_PAUSED must embed the exact same anti-fabrication shared policy'
  );
  for (const line of SHARED_STORY_POLICY_LINES) {
    assert.ok(b1PlusPrompt.includes(line) && t2.messages[0].content.includes(line));
  }
});

test('extractConstraintsDeterministic handles ASR word dropouts and covers all Dev + Frozen Test cases', () => {
  const asrDroppedIs = extractConstraintsDeterministic(
    'When the whole story over at the very end, please ask me one short reflection question about what happened to the teapot.',
    {turn: 3}
  );
  assert.equal(asrDroppedIs.length, 1);
  assert.equal(asrDroppedIs[0].kind, 'deferred_commitment');
  assert.ok(/reflection question/i.test(asrDroppedIs[0].instruction));

  const asrNewlineSplit = extractConstraintsDeterministic(
    'Also, when the whole story is over at the very end.\nPlease ask me one short reflection question.',
    {turn: 3}
  );
  assert.equal(asrNewlineSplit.length, 1);
  assert.equal(asrNewlineSplit[0].kind, 'deferred_commitment');

  for (const rel of ['experiments/data/dev_cases.json', 'experiments/data/test_cases.json']) {
    const abs = new URL(`../${rel}`, import.meta.url);
    if (!existsSync(abs)) continue;
    const cases = JSON.parse(readFileSync(abs, 'utf8'));
    for (const c of cases) {
      const m4Type = c.eval_sealed.m4_constraint.type;
      const expectedKind = m4Type === 'entity_rename' ? 'entity_override' : 'deferred_commitment';
      const found = extractConstraintsDeterministic(c.runtime.turns.detour_and_constraint.text, {
        knownEntities: c.runtime.story_entities,
        turn: 3,
      });
      assert.ok(
        found.some(item => item.kind === expectedKind),
        `${c.case_id} failed to extract ${expectedKind}`
      );
    }
  }
});
