// Alibaba Bailian (DashScope) Qwen-Omni-Realtime WebSocket client & config helper.
// Pure ESM + `ws` (zero external SDK dependency). Keys remain strictly server-side.

import WebSocket, {WebSocketServer} from 'ws';
import {randomUUID} from 'node:crypto';
import {ApiError} from './providers.mjs';

const VALID_VAD_TYPES = new Set(['server_vad', 'semantic_vad', 'semantic_vad_ec', 'none']);

export function omniConfig(services, env = process.env) {
  const model = env.OMNI_MODEL || 'qwen3.8-omni-flash-realtime';
  const voice = env.OMNI_VOICE || 'Tina';
  const rawVad = (env.OMNI_VAD_TYPE || 'server_vad').trim();
  const vadType = VALID_VAD_TYPES.has(rawVad) ? rawVad : 'server_vad';
  const silenceMs = Number.isFinite(Number(env.OMNI_SILENCE_MS))
    ? Number(env.OMNI_SILENCE_MS)
    : 500;
  const threshold = Number.isFinite(Number(env.OMNI_VAD_THRESHOLD))
    ? Number(env.OMNI_VAD_THRESHOLD)
    : 0.5;

  let url = env.OMNI_URL || '';
  const sourceUrl = env.ASR_REALTIME_URL || services?.asr?.url || services?.llm?.url || '';
  if (!url && sourceUrl) {
    try {
      const u = new URL(sourceUrl);
      if (/(^|\.)maas\.aliyuncs\.com$|^dashscope(?:-intl)?\.aliyuncs\.com$/.test(u.hostname)) {
        u.protocol = 'wss:';
        u.pathname = '/api-ws/v1/realtime';
        u.search = '';
        url = u.href;
      }
    } catch {
      // Ignore malformed source URL
    }
  }
  if (url) {
    const u = new URL(url);
    if (u.protocol !== 'wss:' && u.protocol !== 'ws:') {
      throw new ApiError('OMNI_URL 需要使用 wss://', 503);
    }
    u.searchParams.set('model', model);
    url = u.href;
  }

  return {
    url,
    model,
    voice,
    vadType,
    silenceMs,
    threshold,
    key: env.OMNI_API_KEY || services?.llm?.key || services?.asr?.key || '',
    kind: 'dashscope-omni-realtime',
    region: env.OMNI_REGION || services?.llm?.region || services?.asr?.region || '未标注',
  };
}

export function publicOmni(c) {
  return {
    ready: !!(c?.url && c?.model && c?.key),
    kind: c?.kind || 'dashscope-omni-realtime',
    model: c?.model || null,
    voice: c?.voice || null,
    vad_type: c?.vadType || null,
    region: c?.region || '未标注',
  };
}

export function buildOmniSessionUpdate({
  instructions = '',
  voice = 'Tina',
  vadType = 'server_vad',
  silenceMs = 500,
  threshold = 0.5,
  modalities = ['text', 'audio'],
} = {}) {
  let turnDetection = null;
  if (vadType && vadType !== 'none') {
    turnDetection =
      vadType === 'server_vad'
        ? {type: 'server_vad', threshold, silence_duration_ms: silenceMs}
        : {type: vadType, silence_duration_ms: silenceMs};
  }
  const session = {
    modalities,
    voice,
    input_audio_format: 'pcm',
    output_audio_format: 'pcm',
    turn_detection: turnDetection,
  };
  if (instructions) session.instructions = instructions;
  return {type: 'session.update', session};
}

function redact(text, key) {
  let out = String(text || '');
  if (key) out = out.replaceAll(key, '[redacted]');
  return out.replace(/https?:\/\/\S+|wss?:\/\/\S+/g, '[URL]').slice(0, 300);
}

export class OmniRealtimeClient {
  constructor(
    c,
    {
      instructions = '',
      voice = c?.voice || 'Tina',
      vadType = c?.vadType || 'server_vad',
      silenceMs = c?.silenceMs ?? 500,
      threshold = c?.threshold ?? 0.5,
      onEvent = () => {},
      WebSocketClass = WebSocket,
      connectTimeoutMs = 15000,
    } = {}
  ) {
    if (!publicOmni(c).ready) {
      throw new ApiError('Omni Realtime 未配置：请检查 OMNI_URL/MODEL 与 API_KEY。', 503);
    }
    this.config = c;
    this.instructions = instructions;
    this.voice = voice;
    this.vadType = vadType;
    this.silenceMs = silenceMs;
    this.threshold = threshold;
    this.onEvent = onEvent;

    this.active = false;
    this.closed = false;
    this.updateSent = false;
    this.pending = [];
    this.pendingBytes = 0;

    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.ready.catch(() => {});

    this.ws = new WebSocketClass(c.url, {
      headers: {Authorization: 'Bearer ' + c.key},
      handshakeTimeout: connectTimeoutMs,
      maxPayload: 16 * 1024 * 1024,
    });

    this.timer = setTimeout(
      () => this.fail(new ApiError('Omni Realtime 连接超时', 504)),
      connectTimeoutMs
    );

    const sendInitialUpdate = () => {
      if (this.updateSent || this.closed) return;
      this.updateSent = true;
      clearTimeout(this.createdFallbackTimer);
      this.send(
        buildOmniSessionUpdate({
          instructions: this.instructions,
          voice: this.voice,
          vadType: this.vadType,
          silenceMs: this.silenceMs,
          threshold: this.threshold,
        })
      );
    };

    this.ws.on('open', () => {
      // Wait briefly for `session.created`; if server omits it, still send `session.update`.
      this.createdFallbackTimer = setTimeout(sendInitialUpdate, 250);
    });

    this.ws.on('message', raw => {
      if (this.closed) return;
      try {
        const e = JSON.parse(raw.toString());
        const type = e.type;

        if (type === 'session.created') {
          sendInitialUpdate();
          return;
        }
        if (type === 'session.updated') {
          clearTimeout(this.timer);
          clearTimeout(this.createdFallbackTimer);
          const wasActive = this.active;
          this.active = true;
          for (const bytes of this.pending) this.appendAudio(bytes);
          this.pending = [];
          this.pendingBytes = 0;
          if (!wasActive) {
            this.resolveReady();
            this.onEvent({
              type: 'ready',
              model: c.model,
              voice: this.voice,
              vad_type: this.vadType,
              input_sample_rate: 16000,
              output_sample_rate: 24000,
            });
          } else {
            this.onEvent({type: 'session_updated', session: e.session || null});
          }
          return;
        }
        if (type === 'input_audio_buffer.speech_started') {
          this.onEvent({
            type: 'speech_start',
            item_id: e.item_id || null,
            audio_start_ms: e.audio_start_ms ?? null,
          });
          return;
        }
        if (type === 'input_audio_buffer.speech_stopped') {
          this.onEvent({
            type: 'speech_end',
            item_id: e.item_id || null,
            audio_end_ms: e.audio_end_ms ?? null,
          });
          return;
        }
        if (type === 'conversation.item.input_audio_transcription.completed') {
          this.onEvent({
            type: 'user_transcript',
            item_id: e.item_id || null,
            text: e.transcript || '',
          });
          return;
        }
        if (type === 'response.created') {
          this.onEvent({
            type: 'response_start',
            response_id: e.response?.id || null,
          });
          return;
        }
        if (type === 'response.audio.delta' || type === 'response.output_audio.delta') {
          this.onEvent({
            type: 'audio_delta',
            response_id: e.response_id || null,
            item_id: e.item_id || null,
            delta: e.delta || '',
          });
          return;
        }
        if (
          type === 'response.audio_transcript.delta' ||
          type === 'response.output_audio_transcript.delta' ||
          type === 'response.text.delta'
        ) {
          this.onEvent({
            type: 'text_delta',
            response_id: e.response_id || null,
            delta: e.delta || '',
          });
          return;
        }
        if (
          type === 'response.audio_transcript.done' ||
          type === 'response.output_audio_transcript.done' ||
          type === 'response.text.done'
        ) {
          this.onEvent({
            type: 'text_done',
            response_id: e.response_id || null,
            transcript: e.transcript ?? e.text ?? '',
          });
          return;
        }
        if (type === 'response.done') {
          this.onEvent({
            type: 'response_done',
            response_id: e.response?.id || null,
            status: e.response?.status || 'completed',
            usage: e.response?.usage || null,
          });
          return;
        }
        if (type === 'error') {
          const code = redact(e.error?.code || 'unknown', c.key);
          const msg = redact(e.error?.message || '', c.key);
          // Benign cancellation race ("no active response found") should not kill the call.
          if (/no active response|response_cancel_not_active/i.test(`${code} ${msg}`)) {
            this.onEvent({type: 'cancel_ignored', code, message: msg});
            return;
          }
          this.fail(new ApiError(`Omni Realtime 返回错误：${code}${msg ? ' — ' + msg : ''}`));
          return;
        }
      } catch (err) {
        this.fail(err);
      }
    });

    this.ws.on('error', () =>
      this.fail(new ApiError('Omni Realtime 连接失败，请检查模型开通、区域与凭据'))
    );
    this.ws.on('close', () => {
      if (!this.closed) this.fail(new ApiError('Omni Realtime 连接已断开'));
    });
  }

  send(event) {
    if (!this.closed && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({event_id: randomUUID(), ...event}));
    }
  }

  appendAudio(bytes) {
    if (this.closed) return;
    if (!this.active) {
      this.pendingBytes += bytes.length;
      if (this.pendingBytes > 128000) {
        this.fail(new ApiError('Omni Realtime 启动缓冲已满'));
        return;
      }
      this.pending.push(Buffer.from(bytes));
      return;
    }
    this.send({
      type: 'input_audio_buffer.append',
      audio: Buffer.from(bytes).toString('base64'),
    });
  }

  commitAudio() {
    this.send({type: 'input_audio_buffer.commit'});
  }

  createResponse(response = undefined) {
    this.send(response ? {type: 'response.create', response} : {type: 'response.create'});
  }

  cancelResponse() {
    this.send({type: 'response.cancel'});
  }

  updateSession(sessionPatch) {
    this.send({type: 'session.update', session: sessionPatch});
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.createdFallbackTimer);
    this.rejectReady(new DOMException('已取消', 'AbortError'));
    this.pending = [];
    try {
      this.ws.terminate();
    } catch {
      // Ignore already-closed sockets
    }
  }

  fail(error) {
    if (this.closed) return;
    this.rejectReady(error);
    this.onEvent({type: 'error', error: error.message});
    this.close();
  }
}

/**
 * Local WebSocket proxy at `/api/call/omni` so browser clients can talk to
 * Qwen-Omni-Realtime without exposing any API key to the frontend.
 */
export function attachOmniRealtime(server, c) {
  const wss = new WebSocketServer({noServer: true, maxPayload: 32 * 1024});
  server.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname !== '/api/call/omni') return;
    if (req.headers.origin !== `http://${req.headers.host}`) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });

  wss.on('connection', client => {
    let upstream = null;
    const send = e => {
      if (client.readyState !== WebSocket.OPEN) return;
      if (client.bufferedAmount > 4 * 1024 * 1024) {
        client.close(1013, '接收过慢');
        return;
      }
      client.send(JSON.stringify(e));
    };
    const startup = setTimeout(() => client.close(1008, '请先发送 start'), 5000);

    client.on('message', (bytes, binary) => {
      try {
        if (binary) {
          if (!upstream) throw new ApiError('请先开始通话');
          if (bytes.length % 2 || bytes.length > 12800) throw new ApiError('PCM 音频帧格式无效');
          upstream.appendAudio(bytes);
          return;
        }
        const e = JSON.parse(bytes.toString());
        if (e.type === 'start' && !upstream) {
          clearTimeout(startup);
          const instructions = typeof e.instructions === 'string' ? e.instructions.slice(0, 12000) : '';
          const voice = typeof e.voice === 'string' && e.voice.trim() ? e.voice.trim() : c.voice;
          const vadType =
            typeof e.vad_type === 'string' && VALID_VAD_TYPES.has(e.vad_type)
              ? e.vad_type
              : c.vadType;
          const silenceMs = Number.isInteger(e.silence_ms) ? e.silence_ms : c.silenceMs;
          upstream = new OmniRealtimeClient(c, {
            instructions,
            voice,
            vadType,
            silenceMs,
            onEvent: event => {
              send(event);
              if (event.type === 'error') client.close(1011);
            },
          });
        } else if (e.type === 'cancel') {
          upstream?.cancelResponse();
        } else if (e.type === 'commit') {
          upstream?.commitAudio();
          upstream?.createResponse();
        } else if (e.type === 'finish') {
          upstream?.close();
          client.close(1000);
        } else {
          throw new ApiError('无效的 Omni 事件');
        }
      } catch (err) {
        send({type: 'error', error: err instanceof ApiError ? err.message : 'Omni 请求无效'});
        client.close(1008);
      }
    });

    client.on('close', () => {
      clearTimeout(startup);
      upstream?.close();
    });
    client.on('error', () => upstream?.close());
  });
  return wss;
}
