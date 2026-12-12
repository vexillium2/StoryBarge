import WebSocket,{WebSocketServer} from 'ws';
import {randomUUID} from 'node:crypto';
import {ApiError} from './providers.mjs';

export function realtimeConfig(services,env=process.env){
 const source=services.asr;let url=env.ASR_REALTIME_URL||'';
 const model=env.ASR_REALTIME_MODEL||'qwen3-asr-flash-realtime';
 if(!url&&source.url){try{const u=new URL(source.url);if(/(^|\.)maas\.aliyuncs\.com$|^dashscope(?:-intl)?\.aliyuncs\.com$/.test(u.hostname)){u.protocol='wss:';u.pathname='/api-ws/v1/realtime';u.search='';url=u.href;}}catch{}}
 if(url){const u=new URL(url);if(u.protocol!=='wss:')throw new ApiError('ASR_REALTIME_URL 需要使用 wss://',503);u.searchParams.set('model',model);url=u.href;}
 return {url,model,key:env.ASR_REALTIME_API_KEY||source.key,kind:'dashscope-asr-realtime',region:env.ASR_REALTIME_REGION||source.region};
}
export function publicRealtime(c){return {ready:!!(c.url&&c.model&&c.key),kind:c.kind,model:c.model,region:c.region};}

export class RealtimeASR{
 constructor(c,{silenceMs=400,threshold=.2,language='zh',onEvent=()=>{},WebSocketClass=WebSocket}={}){
  if(!publicRealtime(c).ready)throw new ApiError('实时 ASR 未配置',503);
  this.active=false;this.closed=false;this.finishRequested=false;this.onEvent=onEvent;this.pending=[];this.pendingBytes=0;
  this.ready=new Promise((resolve,reject)=>{this.resolve=resolve;this.reject=reject;});this.ready.catch(()=>{});
  this.ws=new WebSocketClass(c.url,{headers:{Authorization:'Bearer '+c.key},handshakeTimeout:15000,maxPayload:1024*1024});
  this.timer=setTimeout(()=>this.fail(new ApiError('实时 ASR 连接超时',504)),15000);
  this.ws.on('open',()=>this.send({type:'session.update',session:{input_audio_format:'pcm',sample_rate:16000,input_audio_transcription:{language},turn_detection:{type:'server_vad',threshold,silence_duration_ms:silenceMs}}}));
  this.ws.on('message',raw=>{
   if(this.closed)return;
   try{
    const e=JSON.parse(raw.toString()),id=e.item_id;
    if(e.type==='session.updated'){
     clearTimeout(this.timer);this.active=true;for(const bytes of this.pending)this.append(bytes);this.pending=[];this.pendingBytes=0;
     this.resolve();onEvent({type:'ready',model:c.model,language,sample_rate:16000,silence_ms:silenceMs,server_vad_threshold:threshold});
    }else if(e.type==='input_audio_buffer.speech_started')onEvent({type:'speech_start',item_id:id,audio_start_ms:e.audio_start_ms});
    else if(e.type==='input_audio_buffer.speech_stopped')onEvent({type:'speech_end',item_id:id,audio_end_ms:e.audio_end_ms});
    else if(e.type==='conversation.item.input_audio_transcription.text')onEvent({type:'transcript',item_id:id,text:(e.text||'')+(e.stash||'')});
    else if(e.type==='conversation.item.input_audio_transcription.completed')onEvent({type:'transcript_final',item_id:id,text:e.transcript||'',usage:e.usage||null});
    else if(e.type==='conversation.item.input_audio_transcription.failed'||e.type==='error'){
     const code=String(e.error?.code||'unknown').replaceAll(c.key,'[redacted]').slice(0,100);this.fail(new ApiError('实时 ASR 返回错误：'+code));
    }else if(e.type==='session.finished'){this.closed=true;clearTimeout(this.finishTimer);onEvent({type:'finished'});this.ws.close();}
   }catch(e){this.fail(e);}
  });
  this.ws.on('error',()=>this.fail(new ApiError('实时 ASR 连接失败，请检查模型开通、区域与凭据')));
  this.ws.on('close',()=>{if(!this.closed)this.fail(new ApiError('实时 ASR 连接已断开'));});
 }
 send(event){if(!this.closed)this.ws.send(JSON.stringify({event_id:randomUUID(),...event}));}
 append(bytes){
  if(this.closed||this.finishRequested)return;
  if(!this.active){this.pendingBytes+=bytes.length;if(this.pendingBytes>128000)return this.fail(new ApiError('实时 ASR 启动缓冲已满'));this.pending.push(Buffer.from(bytes));return;}
  this.send({type:'input_audio_buffer.append',audio:Buffer.from(bytes).toString('base64')});
 }
 finish(){if(this.closed||this.finishRequested)return;this.finishRequested=true;if(this.active)this.send({type:'session.finish'});else return this.close();this.finishTimer=setTimeout(()=>this.close(),3000);}
 close(){if(this.closed)return;this.closed=true;clearTimeout(this.timer);clearTimeout(this.finishTimer);this.reject(new DOMException('已取消','AbortError'));this.pending=[];this.ws.terminate();}
 fail(error){if(this.closed)return;this.reject(error);this.onEvent({type:'error',error:error.message});this.close();}
}

export function attachRealtimeASR(server,c){
 const wss=new WebSocketServer({noServer:true,maxPayload:16*1024});
 server.on('upgrade',(req,socket,head)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname!=='/api/call/asr')return;
  if(req.headers.origin!==`http://${req.headers.host}`){socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;}
  wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws));
 });
 wss.on('connection',client=>{
  let upstream,finishing=false;
  const send=e=>{if(client.readyState!==WebSocket.OPEN)return;if(client.bufferedAmount>1024*1024){client.close(1013,'接收过慢');return;}client.send(JSON.stringify(e));};
  const startup=setTimeout(()=>client.close(1008,'请先发送 start'),5000);
  client.on('message',(bytes,binary)=>{
   try{
    if(binary){if(!upstream||finishing)throw new ApiError('请先开始通话');if(bytes.length%2||bytes.length>12800)throw new ApiError('PCM 音频帧格式无效');upstream.append(bytes);return;}
    const e=JSON.parse(bytes.toString());
    if(e.type==='start'&&!upstream){
     const silenceMs=Number(e.silence_ms??400),threshold=Number(e.server_vad_threshold??.2),language=e.language??'zh';
     if(!Number.isInteger(silenceMs)||silenceMs<200||silenceMs>2000||!Number.isFinite(threshold)||threshold<0||threshold>1)throw new ApiError('VAD 参数无效');
     if(!['zh','en'].includes(language))throw new ApiError('通话语言无效');
     clearTimeout(startup);upstream=new RealtimeASR(c,{silenceMs,threshold,language,onEvent:event=>{send(event);if(event.type==='error'||event.type==='finished'){finishing=true;client.close(event.type==='error'?1011:1000);}}});
    }else if(e.type==='finish'){finishing=true;upstream?.finish();if(!upstream)client.close();}
    else throw new ApiError('无效的通话事件');
   }catch(e){send({type:'error',error:e instanceof ApiError?e.message:'通话请求无效'});client.close(1008);}
  });
  client.on('close',()=>{clearTimeout(startup);if(finishing)upstream?.finish();else upstream?.close();});client.on('error',()=>upstream?.close());
 });
 return wss;
}
