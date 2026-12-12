import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {
  omniConfig,
  publicOmni,
  buildOmniSessionUpdate,
  OmniRealtimeClient,
} from '../src/omni-realtime.mjs';
import {config} from '../src/providers.mjs';
import {OmniPlaybackQueue} from '../experiments/tools/run_story_pilot.mjs';

test('omniConfig derives Bailian workspace wss URL and publicOmni never exposes credentials', () => {
  const services = config({
    HOSTED_API_KEY: 'sk-secret-omni-key',
    HOSTED_REGION: 'cn-beijing',
    ASR_URL: 'https://ws-abc.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    LLM_URL: 'https://ws-abc.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
  });
  const cfg = omniConfig(services, {OMNI_VOICE: 'Tina', OMNI_VAD_TYPE: 'semantic_vad'});
  assert.equal(
    cfg.url,
    'wss://ws-abc.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime'
  );
  assert.equal(cfg.model, 'qwen3.8-omni-flash-realtime');
  assert.equal(cfg.voice, 'Tina');
  assert.equal(cfg.vadType, 'semantic_vad');
  assert.equal(cfg.key, 'sk-secret-omni-key');

  const pub = publicOmni(cfg);
  assert.equal(pub.ready, true);
  assert.equal(pub.model, 'qwen3.8-omni-flash-realtime');
  assert.equal(pub.voice, 'Tina');
  assert.equal(pub.vad_type, 'semantic_vad');
  assert.ok(!JSON.stringify(pub).includes('sk-secret-omni-key'), 'publicOmni must never leak API key');

  assert.throws(
    () => omniConfig(services, {OMNI_URL: 'https://bad.example.com/realtime'}),
    /wss:\/\//
  );
});

test('buildOmniSessionUpdate builds valid pcm session payloads for server_vad, semantic_vad, and manual mode', () => {
  const s1 = buildOmniSessionUpdate({
    instructions: 'Tell a story.',
    voice: 'Tina',
    vadType: 'server_vad',
    silenceMs: 500,
    threshold: 0.45,
  });
  assert.equal(s1.type, 'session.update');
  assert.deepEqual(s1.session.modalities, ['text', 'audio']);
  assert.equal(s1.session.input_audio_format, 'pcm');
  assert.equal(s1.session.output_audio_format, 'pcm');
  assert.deepEqual(s1.session.turn_detection, {
    type: 'server_vad',
    threshold: 0.45,
    silence_duration_ms: 500,
  });

  const s2 = buildOmniSessionUpdate({vadType: 'semantic_vad', silenceMs: 600});
  assert.deepEqual(s2.session.turn_detection, {type: 'semantic_vad', silence_duration_ms: 600});

  const s3 = buildOmniSessionUpdate({vadType: 'none'});
  assert.equal(s3.session.turn_detection, null);
});

test('OmniRealtimeClient performs handshake, buffers startup PCM, handles deltas, barge-in cancel, and benign cancel race', async () => {
  class MockWS extends EventEmitter {
    static OPEN = 1;
    constructor(url, opts) {
      super();
      this.url = url;
      this.opts = opts;
      this.readyState = 1;
      this.sent = [];
      MockWS.last = this;
      queueMicrotask(() => {
        this.emit('open');
        this.emit('message', Buffer.from(JSON.stringify({type: 'session.created', session: {id: 's1'}})));
      });
    }
    send(str) {
      const parsed = JSON.parse(str);
      this.sent.push(parsed);
      if (parsed.type === 'session.update') {
        queueMicrotask(() =>
          this.emit('message', Buffer.from(JSON.stringify({type: 'session.updated', session: parsed.session})))
        );
      }
    }
    terminate() {
      this.readyState = 3;
    }
  }

  const received = [];
  const cfg = {
    url: 'wss://ws-test.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime',
    model: 'qwen3.8-omni-flash-realtime',
    voice: 'Tina',
    vadType: 'server_vad',
    silenceMs: 500,
    threshold: 0.5,
    key: 'sk-test-secret-123',
    kind: 'dashscope-omni-realtime',
    region: 'cn-beijing',
  };

  const client = new OmniRealtimeClient(cfg, {
    instructions: 'Be a warm storyteller.',
    onEvent: e => received.push(e),
    WebSocketClass: MockWS,
  });

  // Append PCM before `ready` -> must be buffered and flushed after `session.updated`
  client.appendAudio(Buffer.from([1, 2, 3, 4]));
  await client.ready;

  assert.equal(MockWS.last.opts.headers.Authorization, 'Bearer sk-test-secret-123');
  assert.equal(MockWS.last.sent[0].type, 'session.update');
  assert.equal(MockWS.last.sent[1].type, 'input_audio_buffer.append');
  assert.equal(MockWS.last.sent[1].audio, Buffer.from([1, 2, 3, 4]).toString('base64'));
  assert.equal(received[0].type, 'ready');

  // Simulate response audio & transcript streaming + barge-in cancel
  MockWS.last.emit('message', Buffer.from(JSON.stringify({type: 'response.created', response: {id: 'r1'}})));
  MockWS.last.emit(
    'message',
    Buffer.from(JSON.stringify({type: 'response.audio_transcript.delta', response_id: 'r1', delta: 'Once upon '}))
  );
  MockWS.last.emit(
    'message',
    Buffer.from(JSON.stringify({type: 'response.audio.delta', response_id: 'r1', delta: Buffer.alloc(16).toString('base64')}))
  );
  MockWS.last.emit(
    'message',
    Buffer.from(JSON.stringify({type: 'input_audio_buffer.speech_started', item_id: 'i2', audio_start_ms: 4200}))
  );
  client.cancelResponse();
  assert.equal(MockWS.last.sent.at(-1).type, 'response.cancel');

  // Benign "no active response" error should NOT close the session
  MockWS.last.emit(
    'message',
    Buffer.from(JSON.stringify({type: 'error', error: {code: 'response_cancel_not_active', message: 'no active response'}}))
  );
  assert.equal(client.closed, false);
  assert.ok(received.some(e => e.type === 'cancel_ignored'));

  // Real error must redact API key and close
  MockWS.last.emit(
    'message',
    Buffer.from(
      JSON.stringify({
        type: 'error',
        error: {code: 'AuthFailed', message: 'Invalid key sk-test-secret-123 at https://internal.example'},
      })
    )
  );
  assert.equal(client.closed, true);
  const errEvt = received.find(e => e.type === 'error');
  assert.ok(errEvt);
  assert.ok(!errEvt.error.includes('sk-test-secret-123'), 'error message must redact key');
  assert.ok(!errEvt.error.includes('https://internal.example'), 'error message must redact URL');
});

test('OmniPlaybackQueue tracks played/synthesized/discarded ms accurately and stops cleanly on barge-in', () => {
  let simTimeSec = 0;
  let stoppedCount = 0;
  const mockCtx = {
    get currentTime() {
      return simTimeSec;
    },
    createBuffer(_ch, length, rate) {
      return {
        samples: new Float32Array(length),
        length,
        sampleRate: rate,
        duration: length / rate,
        copyToChannel(s) {
          this.samples.set(s);
        },
      };
    },
    createBufferSource() {
      return {
        start() {},
        stop() {
          stoppedCount++;
        },
      };
    },
  };

  const q = new OmniPlaybackQueue(mockCtx, 24000);
  q.beginTurn();
  // Push 1.0s of 24kHz PCM16 (48000 bytes) in two chunks with odd-byte boundary split
  const fullPcm = Buffer.alloc(48000);
  const first = q.pushBase64Pcm(fullPcm.subarray(0, 24001).toString('base64'));
  const second = q.pushBase64Pcm(fullPcm.subarray(24001).toString('base64'));
  assert.equal(first.firstChunk, true);
  assert.equal(Math.round(first.scheduledDelayMs), 80);
  assert.equal(second.firstChunk, false);
  assert.equal(Math.round(q.synthesizedAudioMs()), 1000);

  // Advance virtual clock to 0.08s startup + 0.30s played -> 300ms played, 700ms discarded on stop()
  simTimeSec = 0.38;
  assert.equal(q.isPlaying(), true);
  assert.equal(Math.round(q.playedAudioMs()), 300);
  assert.equal(Math.round(q.discardedAudioMs()), 700);

  q.stop();
  assert.equal(q.isPlaying(), false);
  assert.equal(stoppedCount, 2);
  assert.equal(Math.round(q.playedAudioMs()), 300);
  assert.equal(Math.round(q.discardedAudioMs()), 700);
});
