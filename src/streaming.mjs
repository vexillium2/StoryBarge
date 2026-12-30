import WebSocket from 'ws';
import {randomUUID} from 'node:crypto';
import {ApiError,request,chatPayload} from './providers.mjs';
import {textLines,pcmWav} from '../public/stream-utils.js';

export function ttsSocketURL(c){
 if(c.ws_url){const u=new URL(c.ws_url);if(u.protocol!=='wss:')throw new ApiError('TTS_WS_URL 需要使用 wss://',503);return u.href;}
 if(!c.url)throw new ApiError('无法推导流式 TTS 地址，请填写 TTS_URL 或 TTS_WS_URL',503);
 const u=new URL(c.url);if(!/(^|\.)maas\.aliyuncs\.com$|^dashscope(?:-intl)?\.aliyuncs\.com$/.test(u.hostname))throw new ApiError('无法推导流式 TTS 地址，请填写 TTS_WS_URL',503);
 u.protocol='wss:';u.pathname='/api-ws/v1/inference';u.search='';return u.href;
}

export async function* streamChat(c,messages,{signal,fetcher=fetch,language='zh'}={}){
 const started=performance.now(),payload={...chatPayload(c,messages,language),stream:true,stream_options:{include_usage:true}};
 const response=await request(c,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal},fetcher);
 if(!response.body)throw new ApiError('LLM 未返回流式响应');
 let parts=[],answer='',usage=null,id=null,first=null,finished=false,sawDone=false;
 const parse=()=>{const data=parts.join('\n');parts=[];if(!data)return null;if(data==='[DONE]'){sawDone=true;return null;}return JSON.parse(data);};
 for await(const line of textLines(response.body)){
  if(line.startsWith('data:'))parts.push(line.slice(5).trimStart());
  if(line!=='')continue;
  const data=parse();if(!data)continue;
  if(data.error)throw new ApiError('LLM 流式服务返回错误');
  usage=data.usage||usage;id=data.id||id;
  const choice=data.choices?.[0];if(choice?.finish_reason)finished=true;
  const text=choice?.delta?.content;
  if(typeof text==='string'&&text){first??=performance.now()-started;answer+=text;yield {type:'text',text};}
 }
 if(parts.length){const data=parse();if(data?.choices?.[0]?.delta?.content)throw new ApiError('LLM 流式响应末尾格式异常');}
 if(!answer.trim())throw new ApiError('LLM 没有返回有效文本');
 if(!finished||!sawDone)throw new ApiError('LLM 流意外结束，回复可能不完整');
 yield {type:'llm_done',answer,llm_ms:performance.now()-started,llm_first_token_ms:first,llm_usage:usage,request_id:id};
}

export function weightedInstructionLength(text){
 let len=0;
 for(const ch of String(text||'')){
  len+=/[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/.test(ch)?2:1;
 }
 return len;
}
export function validateCosyVoiceInstruction(raw){
 if(raw===undefined||raw===null)return null;
 if(typeof raw!=='string')throw new ApiError('TTS instruction 必须是字符串',400);
 const trimmed=raw.trim();
 if(!trimmed)return null;
 if(weightedInstructionLength(trimmed)>100)throw new ApiError('TTS instruction 长度不能超过 100 字符（汉字计 2 字符）',400);
 return trimmed;
}

// One duplex TTS task per turn. Incremental text enters one task; PCM leaves immediately.
export class CosyVoiceStream{
 constructor(c,rate,{signal,onAudio=()=>{},onSentence=()=>{},onInput=()=>{},sampleRate=24000,instruction=null,languageHints=null,WebSocketClass=WebSocket}={}){
  if(c.kind!=='dashscope-tts'||!c.key||!c.voice||!c.model)throw new ApiError('流式语音需要配置百炼 CosyVoice TTS',503);
  const validInstruction=validateCosyVoiceInstruction(instruction);
  const validLangHints=Array.isArray(languageHints)&&languageHints.length?[String(languageHints[0])]:null;
  this.started=performance.now();this.task=randomUUID();this.pending='';this.inputEnded=false;this.active=false;this.settled=false;this.bytes=0;this.chunks=0;this.first=null;this.onInput=onInput;this.inputStarted=false;
  this.done=new Promise((resolve,reject)=>{this.resolve=resolve;this.reject=reject;});this.done.catch(()=>{});
  this.ws=new WebSocketClass(ttsSocketURL(c),{headers:{Authorization:'Bearer '+c.key},handshakeTimeout:15000,maxPayload:4*1024*1024});
  const fail=error=>this.fail(error);
  this.abort=()=>fail(signal.reason||new DOMException('已取消','AbortError'));
  this.cleanup=()=>{clearTimeout(this.timer);signal?.removeEventListener('abort',this.abort);};
  this.timer=setTimeout(()=>fail(new ApiError('流式 TTS 超时',504)),180000);
  this.ws.on('open',()=>this.command('run-task',{task_group:'audio',task:'tts',function:'SpeechSynthesizer',model:c.model,parameters:{text_type:'PlainText',voice:c.voice,format:'pcm',sample_rate:sampleRate,volume:50,rate,pitch:1,seed:0,enable_ssml:false,...(validInstruction?{instruction:validInstruction}:{}),...(validLangHints?{language_hints:validLangHints}:{})},input:{}}));
  this.ws.on('message',(bytes,binary)=>{
   if(this.settled)return;
   try{
    if(binary){this.first??=performance.now()-this.started;this.bytes+=bytes.length;this.chunks++;if(this.bytes>30*1024*1024)throw new ApiError('音频流过大');onAudio(Buffer.from(bytes));return;}
    const data=JSON.parse(bytes.toString());if(data.header?.task_id!==this.task)return;
    const event=data.header?.event;
    if(event==='task-started'){this.active=true;this.flush();if(this.inputEnded)this.finishCommand();}
    else if(event==='result-generated'){
     const output=data.payload?.output,phase=output?.type;
     if(phase==='sentence-begin'||phase==='sentence-end')onSentence({type:'sentence',phase,index:output.sentence?.index,text:output.original_text||output.normalized_text||'',sample_offset:this.bytes/2});
    }else if(event==='task-failed'){
     const code=String(data.header.error_code||'unknown').replaceAll(c.key,'[redacted]').slice(0,100);
     throw new ApiError('流式 TTS 任务失败：'+code);
    }else if(event==='task-finished'){
     if(!this.bytes)throw new ApiError('流式 TTS 未返回音频');
     this.settled=true;this.cleanup();this.resolve({tts_first_chunk_ms:this.first,tts_generation_ms:performance.now()-this.started,tts_usage:data.payload?.usage||null,audio_duration_ms:this.bytes/(sampleRate*2)*1000,audio_chunks:this.chunks,audio_bytes:this.bytes});this.ws.close();
    }
   }catch(e){fail(e);}
  });
  this.ws.on('error',()=>fail(new ApiError('流式 TTS 连接失败，请检查 WebSocket 地址、区域与凭据')));
  this.ws.on('close',()=>{if(!this.settled)fail(new ApiError('流式 TTS 连接提前关闭'));});
  if(signal?.aborted)this.abort();else signal?.addEventListener('abort',this.abort,{once:true});
 }
 command(action,payload){if(this.settled)return;this.ws.send(JSON.stringify({header:{action,task_id:this.task,streaming:'duplex'},payload}));}
 write(text){if(this.settled)throw new ApiError('流式 TTS 已结束');this.pending+=text;if(this.active&&(this.pending.length>=8||/[。！？；\n]/.test(this.pending)))this.flush();}
 flush(){if(this.active&&this.pending){if(!this.inputStarted){this.inputStarted=true;this.onInput();}this.command('continue-task',{input:{text:this.pending}});this.pending='';}}
 finishCommand(){this.command('finish-task',{input:{}});}
 finish(){this.inputEnded=true;if(this.active){this.flush();this.finishCommand();}return this.done;}
 fail(error){if(this.settled)return;this.settled=true;if(!error.stage&&error.name!=='AbortError')error.stage='tts';this.cleanup();this.reject(error);this.ws.terminate();}
}

export async function synthesizeCosyVoiceStream(ttsConfig,text,rate=1,{sampleRate=24000,signal,instruction=null,languageHints=null,WebSocketClass=WebSocket}={}){
 if(typeof text!=='string'||!text.trim())throw new ApiError('TTS 文本不能为空',400);
 const blocks=[];
 let tts;
 try{
  tts=new CosyVoiceStream(ttsConfig,rate,{sampleRate,signal,instruction,languageHints,WebSocketClass,onAudio:chunk=>blocks.push(chunk)});
  tts.write(text);
  const metrics=await tts.finish();
  const totalBytes=blocks.reduce((sum,b)=>sum+b.length,0);
  if(!totalBytes)throw new ApiError('流式 TTS 未返回音频');
  const wav=pcmWav(blocks,sampleRate);
  const wavBuf=Buffer.from(wav.buffer,wav.byteOffset,wav.byteLength);
  return {audio_base64:wavBuf.toString('base64'),mime:'audio/wav',usage:metrics.tts_usage||null,tts_generation_ms:metrics.tts_generation_ms};
 }catch(err){
  tts?.fail(err);
  if(err?.name==='AbortError')throw err;
  if(err instanceof ApiError){if(!err.stage)err.stage='tts';throw err;}
  const wrapped=new ApiError('流式 TTS 合成失败',502);
  wrapped.stage='tts';
  throw wrapped;
 }
}

export async function streamTurn(services,messages,rate,emit,{signal,fetcher=fetch,WebSocketClass=WebSocket,language='zh',voice=null,instruction=null,languageHints=null}={}){
 const control=new AbortController(),combined=signal?AbortSignal.any([signal,control.signal]):control.signal;let stage='tts',tts;
 try{
  emit({type:'meta',condition:'native-stream-v1',language,sample_rate:24000,encoding:'pcm_s16le',channels:1,startup_buffer_ms:80,context_message_count:Math.min(messages.length,20)});
  const resolvedVoice=voice||(language==='en'&&services.tts.voice_en?services.tts.voice_en:services.tts.voice);
  const ttsConfig={...services.tts,voice:resolvedVoice};
  tts=new CosyVoiceStream(ttsConfig,rate,{signal:combined,WebSocketClass,instruction,languageHints,onAudio:bytes=>emit({type:'audio',audio_base64:bytes.toString('base64')}),onSentence:emit,onInput:()=>emit({type:'tts_input_started'})});
  // Abort LLM immediately if TTS fails, even before LLM's next event.
  tts.done.catch(e=>control.abort(e));
  stage='llm';let result;
  for await(const event of streamChat(services.llm,messages,{signal:combined,fetcher,language})){
   combined.throwIfAborted();emit(event);if(event.type==='text')tts.write(event.text);else result=event;
  }
  stage='tts';const metrics=await tts.finish();combined.throwIfAborted();
  emit({type:'done',...metrics,answer:result.answer,llm_ms:result.llm_ms,llm_first_token_ms:result.llm_first_token_ms,llm_usage:result.llm_usage});
 }catch(e){control.abort(e);tts?.fail(e);if(!e.stage)e.stage=stage;throw e;}
}
