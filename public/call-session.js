import {ContinuousMicrophone} from './microphone.js';
import {DEFAULT_CALL_OPTIONS,EnergyVAD,speechIntent,interruptionDecision} from './call-policy.js';

export function latencyBreakdown(t0,t1,t2,t3,t4){
 const points=[t0,t1,t2,t3,t4];if(points.some(x=>!Number.isFinite(x))||points.some((x,i)=>i>0&&x<points[i-1]))return null;
 const [asr,llm,tts,buffer]=points.slice(1).map((x,i)=>x-points[i]);
 return {timestamps_ms:{T0:t0,T1:t1,T2:t2,T3:t3,T4:t4},segments_ms:{asr,llm,tts,buffer},ttfa_ms:t4-t0};
}

export class CallSession{
 constructor({audio,getHistory,newRun,onMessage,onRun,onEvent=()=>{},onState=()=>{},onActive=()=>{},onTranscript=()=>{},onMeter=()=>{},onError=()=>{},microphoneFactory=()=>new ContinuousMicrophone(),Socket=globalThis.WebSocket,clock=()=>performance.now(),socketURL=()=>location.href.replace(/^http/,'ws').replace(/\/[^/]*$/,'/api/call/asr'),interactionMode='barge_only',memoryController=null}){
  if(!['turn_taking','barge_only','barge_memory'].includes(interactionMode))throw Error('未知交互策略');
  Object.assign(this,{audio,getHistory,newRun,onMessage,onRun,onEvent,onState,onActive,onTranscript,onMeter,onError,microphoneFactory,Socket,clock,socketURL,interactionMode,memoryController});
  this.active=false;this.epoch=0;this.items=new Map();this.queue=[];this.response=null;
 }
 cumulativeHeardText(){
  const cur=this.audio.heardText?.()||'';
  const prev=this.response?.completedText||'';
  return [prev,cur].filter(Boolean).join('\n\n');
 }
 log(type,extra={}){this.onEvent({type,at_ms:this.clock(),call_id:this.callId,...extra});}
 async start(options={}){
  if(this.active||this.stopping)return;
  this.options={...DEFAULT_CALL_OPTIONS,...options};this.language=this.options.language==='en'?'en':'zh';this.vad=new EnergyVAD(this.options);this.items.clear();this.queue=[];this.buffer=[];this.bufferBytes=0;this.ready=false;this.lastItem=null;this.serverSpeaking=false;this.pendingIntent=null;
  this.pendingFinals=new Set();this.callId=crypto.randomUUID();const epoch=++this.epoch;this.active=true;this.onActive(true);this.onState('正在连接通话');this.mic=this.microphoneFactory();
  try{
   await this.audio.unlock();await this.mic.start(frame=>{if(this.active&&epoch===this.epoch)this.frame(frame);});
   if(!this.active||epoch!==this.epoch)throw new DOMException('已结束通话','AbortError');
   const socket=this.socket=new this.Socket(this.socketURL());socket.binaryType='arraybuffer';
   await new Promise((resolve,reject)=>{
    this.startReject=reject;const timer=this.startTimer=setTimeout(()=>reject(Error('通话连接超时')),20000);
    socket.onopen=()=>socket.send(JSON.stringify({type:'start',language:this.language,silence_ms:this.options.silence_ms,server_vad_threshold:this.options.server_vad_threshold}));
    socket.onmessage=e=>{
     if(!this.active||epoch!==this.epoch)return;
     try{const event=JSON.parse(e.data);
      if(event.type==='ready'){
       clearTimeout(timer);this.ready=true;this.realtimeModel=event.model;
       for(const pcm of this.buffer)socket.send(pcm);this.buffer=[];this.bufferBytes=0;
       this.log('call_started',{options:this.options,interaction_mode:this.interactionMode,asr_model:event.model,capture_settings:this.mic.settings||{}});this.onState('通话中 · 正在听');resolve();
      }else if(event.type==='error'){reject(Error(event.error));this.fail(Error(event.error));}
      else if(event.type==='finished'){this.stop().catch(this.onError);}
      else this.asrEvent(event);
     }catch(error){reject(error);this.fail(error);}
    };
    socket.onerror=()=>{const e=Error('通话连接失败');reject(e);this.fail(e);};
    socket.onclose=()=>{if(this.active&&epoch===this.epoch){const e=Error('通话连接已断开，请重新开始');reject(e);this.fail(e);}};
   });
  }catch(e){if(epoch===this.epoch)await this.stop();throw e;}
 }
 async stop(){
  if(this.stopping)return this.stopping;
  if(!this.active)return;
  this.active=false;this.ready=false;clearTimeout(this.startTimer);clearTimeout(this.drainTimer);this.startReject?.(new DOMException('已结束通话','AbortError'));this.startReject=null;
  this.queue=[];this.buffer=[];this.bufferBytes=0;this.onState('正在结束通话');this.cancelReply('call_end');
  if(this.socket?.readyState===1){this.socket.send(JSON.stringify({type:'finish'}));this.socket.close(1000,'结束通话');}else this.socket?.close();
  this.stopping=(async()=>{await this.mic?.stop();await this.response?.promise;this.log('call_ended');this.onActive(false);this.onMeter(0);this.onTranscript('');this.onState('通话已结束');})();
  try{await this.stopping;}finally{this.stopping=null;}
 }
 fail(e){if(!this.active)return;this.log('call_error',{error:e.message});this.onError(e);this.stop().catch(this.onError);}
 frame({pcm,rms,duration_ms}){
  if(!this.active)return;
  const now=this.clock(),state=this.vad.push(rms,duration_ms,now);this.onMeter(rms);
  if(this.response&&this.audio.isAudible())this.response.hasSpoken=true;
  const item=this.items.get(this.lastItem);
  if(item&&!item.final){
   if(state.above){if(item.voice_start_at==null)item.voice_start_at=now-duration_ms;item.voiced_ms+=duration_ms;item.voice_end_at=now;if(this.audio.isAudible())item.overlap=true;}
   if(state.ended)this.log('local_endpoint_candidate',{item_id:item.id,silence_ms:this.options.silence_ms});
   this.maybeInterrupt(item);
  }
  if(state.ended)this.drain();
  if(this.ready&&this.socket?.readyState===1){
   if(this.socket.bufferedAmount>128000){this.fail(Error('上行网络过慢，通话已停止'));return;}this.socket.send(pcm);
  }else{this.bufferBytes+=pcm.byteLength;if(this.bufferBytes>128000){this.fail(Error('通话连接缓冲已满，请重新开始'));return;}this.buffer.push(pcm);}
 }
 item(id){
  if(!this.items.has(id)){
   this.items.set(id,{id,text:'',voiced_ms:0,confirmed:false,overlap:false,interrupted:false,voice_start_at:this.vad.segment_start,voice_end_at:this.vad.last_voice_at});
   if(this.items.size>256)this.items.delete(this.items.keys().next().value);
  }return this.items.get(id);
 }
 asrEvent(e){
  if(!e.item_id)return;
  const item=this.item(e.item_id),now=this.clock();
  if(e.type==='speech_start'){
   this.serverSpeaking=true;this.pendingFinals.add(item.id);this.lastItem=item.id;item.confirmed=true;item.server_start_at=now;item.overlap=this.audio.isAudible();item.voiced_ms=this.vad.active?Math.min(160,this.vad.voiced_ms):0;item.voice_start_at=this.vad.active?now-item.voiced_ms:null;
   if(this.response&&this.audio.isAudible())this.response.hasSpoken=true;
   if(this.response&&!this.response.hasSpoken&&!this.response.cancelReason){
    this.queue.unshift(...this.response.items);this.cancelReply('continued_input',item);this.log('continued_input_merged',{item_id:item.id});
   }
   this.log('server_speech_start',{item_id:item.id,overlap_playback:item.overlap});
  }else if(e.type==='speech_end'){
   if(this.lastItem===item.id)this.serverSpeaking=false;item.server_end_at=now;this.log('server_speech_end',{item_id:item.id});
  }else if(e.type==='transcript'||e.type==='transcript_final'){
   if(item.final)return;item.confirmed=true;item.text=e.text;this.onTranscript(e.text);this.maybeInterrupt(item);
   if(e.type==='transcript_final'){
    item.final=true;item.final_at=now;this.pendingFinals.delete(item.id);if(this.lastItem===item.id)this.serverSpeaking=false;
    this.log('asr_final',{item_id:item.id,text:item.text,voiced_ms:item.voiced_ms,overlap_playback:item.overlap,asr_finalization_ms:item.server_end_at==null?null:now-item.server_end_at});
    const intent=speechIntent(item.text,this.language);
    if(intent==='end_call'){this.stop().catch(this.onError);return;}
    if(intent==='empty')return;
    if(intent==='stop'){this.log('voice_stop',{item_id:item.id,interrupted:item.interrupted});return;}
    if(intent==='backchannel'&&item.overlap){this.log('backchannel_ignored',{item_id:item.id,text:item.text});return;}
    if(this.queue.length>=64){this.onError(Error('待处理语句过多，本句未发送'));this.log('input_queue_full',{item_id:item.id});return;}
    this.queue.push(item);this.drain();
   }
  }
 }
 maybeInterrupt(item){
  if(this.interactionMode==='turn_taking')return;
  if(!this.response||item.interrupted)return;
  const betweenPacedWindows=Boolean(this.memoryController)&&this.response.hasSpoken&&(this.response.windowIndex||0)>0;
  const decision=interruptionDecision({audible:this.audio.isAudible()||betweenPacedWindows,serverSpeech:item.confirmed,voicedMs:item.voiced_ms,text:item.text,interruptMs:this.options.interrupt_ms,language:this.language});
  if(!decision.interrupt)return;
  item.interrupted=true;item.overlap=true;
  this.cancelReply(decision.intent==='stop'?'voice_stop':'barge_in',item);
 }
 cancelReply(reason,item=null){
  const response=this.response;if(!response||response.cancelReason)return;
  response.cancelReason=reason;
  const winHeard=this.audio.heardText();
  const winPlayedMs=this.audio.playedAudioMs?.()??0;
  const winSynthMs=this.audio.synthesizedAudioMs?.()??0;
  response.heardText=[response.completedText,winHeard].filter(Boolean).join('\n\n');
  response.playedSamples=this.audio.playedSamples();
  const discardedMs=this.audio.discardedAudioMs?.()??null;
  const unplayedText=response.text.startsWith(response.heardText)?response.text.slice(response.heardText.length):response.text;
  response.run.canceled_llm_tokens=response.playedSamples===0&&Number.isInteger(response.run.llm_usage?.completion_tokens)?response.run.llm_usage.completion_tokens:null;
  response.run.canceled_llm_chars=unplayedText.length;
  response.run.canceled_tts_audio_ms=discardedMs;
  response.run.played_audio_ms=Math.round((response.completedPlayedMs||0)+winPlayedMs);
  response.run.synthesized_audio_ms=Math.round((response.completedSynthMs||0)+winSynthMs);
  if(this.memoryController&&(reason==='barge_in'||reason==='voice_stop')){
   const memRes=this.memoryController.onInterrupted({heardText:winHeard,generatedText:response.windowText??response.text,playedMs:winPlayedMs,totalSynthMs:winSynthMs,reason});
   this.log('memory_interrupted',{state:memRes.state,bookmark:memRes.bookmark});
  }
  if(reason==='barge_in'&&this.interactionMode==='barge_memory'){
   const prompt=response.run.prompt,questionEnd=prompt.search(/[？?]/),goal=(questionEnd<0?prompt:prompt.slice(0,questionEnd+1)).slice(-180).trim();
   this.pendingIntent={question:goal,heard_checkpoint:response.heardText.slice(-180),turns_left:2};
   this.log('pending_intent_saved',{question:this.pendingIntent.question,heard_checkpoint:this.pendingIntent.heard_checkpoint});
  }
  const at=this.clock();this.audio.stop();const onset=item?.voice_start_at??item?.server_start_at;
  response.run.interruption={reason,item_id:item?.id||null,decided_at_ms:at,stopped_at_ms:this.clock(),voice_onset_to_stop_ms:onset==null?null:this.clock()-onset,heard_text:response.heardText,played_samples:response.playedSamples,canceled_llm_tokens:response.run.canceled_llm_tokens,canceled_llm_chars:response.run.canceled_llm_chars,canceled_tts_audio_ms:discardedMs};
  this.log(reason==='barge_in'||reason==='voice_stop'?'interrupted':'reply_cancelled',{...response.run.interruption,decision_text:item?.text||null,ai_was_audible:reason==='barge_in'||reason==='voice_stop'});
  if(this.active)this.onState('通话中 · 正在听');
 }
 drain(){
  if(!this.active||this.response||this.serverSpeaking||this.pendingFinals?.size||!this.queue.length)return;
  // ML and energy endpointing run in parallel. Merge adjacent finals while local speech continues.
  const latest=this.queue.at(-1);
  if(this.vad.active&&this.clock()-latest.final_at<600){clearTimeout(this.drainTimer);this.drainTimer=setTimeout(()=>this.drain(),100);return;}
  const items=[];let length=0;while(this.queue.length&&length+this.queue[0].text.length<=6000){const item=this.queue.shift();items.push(item);length+=item.text.length+1;}
  if(!items.length){this.queue.shift();this.onError(Error('单次讲话过长，请分段表达'));return;}
  const response={epoch:this.epoch,items,text:'',cancelReason:null,createdAt:this.clock(),hasSpoken:false},last=items.at(-1),now=this.clock();
  const anchor=last.voice_end_at??last.server_end_at??now;
  response.run=this.newRun({condition:'full-duplex-v1',language:this.language,interaction_mode:this.interactionMode,input_type:'live-audio',call_id:this.callId,asr_model:this.realtimeModel,call_options:this.options,asr_item_ids:items.map(i=>i.id),transcript:items.map(i=>i.text).join('\n'),started:anchor,latency_anchor:last.voice_end_at!=null?'last-local-above-energy-frame-estimate':'client-received-server-speech-end',asr_finalization_ms:last.server_end_at==null?null:last.final_at-last.server_end_at});
  response.latencyPoints={T0:anchor,T1:last.final_at};
  this.response=response;response.promise=this.answer(response);
 }
 async answer(response){
  const history=this.getHistory(),prior=history.length,run=response.run,text=run.transcript;history.push({role:'user',content:text});run.prompt=text;run.context_message_count=Math.min(history.length,20);
  this.onMessage('user',text);const pending=this.onMessage('assistant',this.language==='en'?'Preparing a reply…':'正在整理回答…');this.onState('通话中 · AI正在思考');
  try{
   if(this.memoryController){
    const plan=this.memoryController.onUserUtterance(text);
    this.log('memory_turn_plan',{state:plan.state,action:plan.action,constraints_added:plan.constraintsAdded.length,ledger:plan.meta});
    run.memory_plan={state:plan.state,action:plan.action,constraints_added:plan.constraintsAdded};
    run.paced_windows=[];
    response.completedText='';response.completedPlayedMs=0;response.completedSynthMs=0;response.windowIndex=0;response.windowText='';
    let currentMessages=plan.messages,winIdx=0,lastMetrics=null;
    const totalUsage={prompt_tokens:0,completion_tokens:0,total_tokens:0};let hasUsage=false;
    while(currentMessages){
     response.windowIndex=winIdx;response.windowText='';
     let winUsage=null;
     const metrics=await this.audio.stream(currentMessages,this.options.rate||.9,event=>{
      if(response.cancelReason||response.epoch!==this.epoch)return;
      if(event.type==='text'){
       response.windowText+=event.text;
       response.text=[response.completedText,response.windowText].filter(Boolean).join('\n\n');
       pending.textContent=response.text;
       if(winIdx===0)run.first_text_ms??=this.clock()-run.started;
      }else if(event.type==='tts_input_started'){if(winIdx===0)response.latencyPoints.T2??=this.clock();}
      else if(event.type==='first_pcm_received'){if(winIdx===0)response.latencyPoints.T3??=this.clock();}
      else if(event.type==='llm_done'){
       winUsage=event.llm_usage||null;
       if(winIdx===0){run.llm_ms=event.llm_ms;run.llm_first_token_ms=event.llm_first_token_ms;run.llm_usage=event.llm_usage;}
      }
     },m=>{
      if(response.cancelReason)return;
      if(winIdx===0){
       const t4=this.clock()+m.scheduled_delay_ms;run.e2e_first_audio_ms=t4-run.started;run.playback_latency_definition=run.latency_anchor+'-to-scheduled-WebAudio-start';const points=response.latencyPoints;points.T4=t4;run.latency_timestamps_ms={...points};const breakdown=latencyBreakdown(points.T0,points.T1,points.T2,points.T3,t4);if(breakdown){run.latency_breakdown=breakdown;run.latency_breakdown_clock='client-performance-now';}else run.latency_breakdown_status='missing_or_nonmonotonic_boundary';
      }
      this.onState('通话中 · AI正在说话');
     },{language:this.language,voice:this.options.voice||null,instruction:this.options.instruction||null,canStartPlayback:()=>!this.serverSpeaking&&!(this.vad.active&&this.vad.segment_start>response.createdAt&&this.clock()-this.vad.segment_start<800)});
     if(response.cancelReason)throw new DOMException('已取消','AbortError');
     if(metrics.answer!==response.windowText)throw Error('流式文字不完整');
     lastMetrics=metrics;
     const winPlayedMs=this.audio.playedAudioMs?.()??0,winSynthMs=this.audio.synthesizedAudioMs?.()??0;
     response.completedPlayedMs+=winPlayedMs;response.completedSynthMs+=winSynthMs;
     response.completedText=[response.completedText,response.windowText].filter(Boolean).join('\n\n');
     response.text=response.completedText;
     if(winUsage){hasUsage=true;totalUsage.prompt_tokens+=winUsage.prompt_tokens||0;totalUsage.completion_tokens+=winUsage.completion_tokens||0;totalUsage.total_tokens+=winUsage.total_tokens||0;}
     run.paced_windows.push({index:winIdx,chars:response.windowText.length,played_audio_ms:Math.round(winPlayedMs),synthesized_audio_ms:Math.round(winSynthMs),llm_usage:winUsage});
     const next=this.memoryController.onAssistantCompleted(response.windowText);
     if(next.continueWindow&&next.messages&&!response.cancelReason&&this.active&&response.epoch===this.epoch){
      currentMessages=next.messages;winIdx++;
     }else currentMessages=null;
    }
    if(lastMetrics){const {type,...fields}=lastMetrics;Object.assign(run,fields);}
    run.answer=response.text;
    if(hasUsage)run.llm_usage=totalUsage;
    run.played_audio_ms=Math.round(response.completedPlayedMs);
    run.synthesized_audio_ms=Math.round(response.completedSynthMs);
    run.memory_snapshot=this.memoryController.snapshot();
    history.push({role:'assistant',content:response.text});run.status='ok';
   }else{
    const memory=this.interactionMode==='barge_memory'?this.pendingIntent:null;
    const memoryPrompt=this.language==='en'?`The previous explanation was interrupted. Original question: ${memory?.question}. Confirmed spoken text: ${memory?.heard_checkpoint||'No complete sentence yet'}. Answer the user's latest question first. Do not treat unplayed drafts as heard.`:`上轮讲解被插话中止。待完成的原问题：${memory?.question}。已确认播出的讲解：${memory?.heard_checkpoint||'暂无完整句子'}。这条记录仅用于找回讲解目标；先回答学生最新的问题，后续续讲不要把未播放的草稿当成已讲内容。`;
    const modelMessages=memory?[...history.slice(0,-1),{role:'system',content:memoryPrompt},history.at(-1)]:[...history];
    run.pending_intent_used=!!memory;
    const metrics=await this.audio.stream(modelMessages,this.options.rate||.9,event=>{
     if(response.cancelReason||response.epoch!==this.epoch)return;
     if(event.type==='text'){response.text+=event.text;pending.textContent=response.text;run.first_text_ms??=this.clock()-run.started;}
     else if(event.type==='tts_input_started')response.latencyPoints.T2??=this.clock();
     else if(event.type==='first_pcm_received')response.latencyPoints.T3??=this.clock();
     else if(event.type==='llm_done'){run.llm_ms=event.llm_ms;run.llm_first_token_ms=event.llm_first_token_ms;run.llm_usage=event.llm_usage;}
    },m=>{if(response.cancelReason)return;const t4=this.clock()+m.scheduled_delay_ms;run.e2e_first_audio_ms=t4-run.started;run.playback_latency_definition=run.latency_anchor+'-to-scheduled-WebAudio-start';const points=response.latencyPoints;points.T4=t4;run.latency_timestamps_ms={...points};const breakdown=latencyBreakdown(points.T0,points.T1,points.T2,points.T3,t4);if(breakdown){run.latency_breakdown=breakdown;run.latency_breakdown_clock='client-performance-now';}else run.latency_breakdown_status='missing_or_nonmonotonic_boundary';this.onState('通话中 · AI正在说话');},{language:this.language,voice:this.options.voice||null,instruction:this.options.instruction||null,canStartPlayback:()=>!this.serverSpeaking&&!(this.vad.active&&this.vad.segment_start>response.createdAt&&this.clock()-this.vad.segment_start<800)});
    if(response.cancelReason)throw new DOMException('已取消','AbortError');
    if(metrics.answer!==response.text)throw Error('流式文字不完整');const {type,...fields}=metrics;Object.assign(run,fields);
    run.played_audio_ms=Math.round(this.audio.playedAudioMs?.()??0);
    run.synthesized_audio_ms=Math.round(this.audio.synthesizedAudioMs?.()??0);
    history.push({role:'assistant',content:response.text});run.status='ok';
    if(memory&&this.pendingIntent===memory){memory.turns_left--;if(memory.turns_left<=0||(this.language==='en'?/\b(?:continue|go on|earlier|previous step|pick up)\b/i:/继续|接着|刚才|从.*步/).test(text))this.pendingIntent=null;}
   }
  }catch(e){
   if(response.cancelReason==='continued_input'){
    history.splice(prior);run.status='cancelled';run.cancellation_reason='continued_input';run.partial_answer=response.text;pending.textContent=this.language==='en'?'I’m listening; please continue.':'你继续说，我在听。';
   }else if(response.cancelReason){
    run.status='cancelled';run.partial_answer=response.text;run.heard_text=response.heardText||'';
    if(this.memoryController)run.memory_snapshot=this.memoryController.snapshot();
    const heard=response.heardText||'';history.push({role:'assistant',content:heard?heard+'\n'+(this.language==='en'?'[Speech was interrupted here. Later text was not confirmed as played.]':'[语音回答在此处被打断，后续内容未确认播放。]'):(this.language==='en'?'[Speech was stopped before a full sentence played.]':'[语音回答已被停止，无可确认完整播放的句子。]')});
    pending.textContent=(heard||(this.language==='en'?'This reply was stopped.':'本轮声音回复已停止。'))+'\n'+(this.language==='en'?'(Unplayed text is excluded from context.)':'（已停止，未播完内容不计入上下文）');
   }else{history.splice(prior);run.status=e.status==='timeout'||/超时/.test(e.message)?'timeout':'error';run.error=e.message;run.error_stage=e.stage||'response';pending.textContent=this.language==='en'?'The reply was not completed.':'这次回答未完成。';this.onError(e);}
  }finally{
   run.total_ms=this.clock()-run.started;this.onRun(run);
   if(response.epoch===this.epoch&&this.response===response){this.response=null;if(this.active){this.onState('通话中 · 正在听');this.drain();}}
  }
 }
}
