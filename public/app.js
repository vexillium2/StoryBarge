import {AudioOutput,Recorder} from './audio.js';
import {CallSession} from './call-session.js';
const $=id=>document.getElementById(id);
const language=()=>$('language').value;
const english=()=>language()==='en';
const audioOutput=new AudioOutput(),recorder=new Recorder(),runs=[];
let services={},batchRunning=false,recordBusy=false,recordTimer,conversationId=crypto.randomUUID(),callSession;
const callEvents=[];
let avatar, busy=false, speechToken=0, speaking=false, speechStarted=0, voices=[], history=[];
function notice(s){$('notice').textContent=s;}
function activity(s){$('activity').textContent=s;}
let avatarLabel='KAL’TSIT / 凯尔希';
function addMessage(role,text){const box=document.createElement('div');box.className='message '+role;const who=document.createElement('div');who.className='who';who.textContent=role==='user'?(english()?'YOU':'YOU / 你'):avatarLabel;const content=document.createElement('div');content.className='text';content.textContent=text;box.append(who,content);if(role==='assistant'){const b=document.createElement('button');b.className='replay';b.textContent=english()?'▷ Replay':'▷ 朗读';b.disabled=!!callSession?.active;b.onclick=()=>{if(!busy&&!callSession?.active)speak(content.textContent);};box.append(b);}$('messages').append(box);$('messages').scrollTop=$('messages').scrollHeight;return content;}
function stopSpeech(){speechToken++;speaking=false;audioOutput.stop();if('speechSynthesis'in window)speechSynthesis.cancel();activity('待机');}
function loadVoices(){if(!('speechSynthesis'in window)){$('voice').innerHTML='<option>浏览器不支持语音合成</option>';return;}voices=speechSynthesis.getVoices();const old=$('voice').value;$('voice').replaceChildren();const preferred=voices.filter(v=>v.lang.toLowerCase().startsWith(language()));const list=preferred.length?preferred:voices;for(const v of list){const o=document.createElement('option');o.value=v.voiceURI;o.textContent=`${v.name} · ${v.lang}`;$('voice').append(o);}if(!list.length){const o=document.createElement('option');o.textContent=english()?'System default voice':'系统默认声音';$('voice').append(o);}if(list.some(v=>v.voiceURI===old))$('voice').value=old;}
function systemSpeak(text){stopSpeech();if(!('speechSynthesis'in window)){notice('此浏览器不支持系统 TTS。');return;}const token=speechToken;const utterance=new SpeechSynthesisUtterance(text);utterance.lang=english()?'en-US':'zh-CN';utterance.rate=+$('rate').value;utterance.voice=voices.find(v=>v.voiceURI===$('voice').value)||null;utterance.onstart=()=>{if(token!==speechToken)return;speaking=true;speechStarted=performance.now();activity('正在说话');};utterance.onend=()=>{if(token===speechToken){speaking=false;activity('待机');}};utterance.onerror=e=>{if(token!==speechToken)return;speaking=false;activity('待机');notice('朗读未完成：'+e.error+'。可更换声音后重试。');};speechSynthesis.speak(utterance);}
async function speak(text,run){
 if($('tts-mode').value==='system'){systemSpeak(text);return;}
 stopSpeech();activity('合成声音中');
 try{const m=await audioOutput.speak(text,+$('rate').value,metrics=>{speaking=true;activity('正在说话');if(run){Object.assign(run,metrics);run.e2e_first_audio_ms=performance.now()-run.started;run.playback_latency_definition='client-submit-to-WebAudio-start';}},language());if(run)Object.assign(run,m);}
 catch(e){if(!run){if(e.name!=='AbortError')notice(e.message);}else throw e;}
 finally{speaking=false;activity('待机');}
}
loadVoices();if('speechSynthesis'in window)speechSynthesis.onvoiceschanged=loadVoices;
const emotionParams=['Param9','Param21','Param22','Param12','Param13','Param2'];
function motion(name){if(!avatar)return;avatar.motion(name,0,3).catch(()=>notice('动作暂时无法播放：'+name));}
async function initAvatar(){try{
 if(!window.Live2DCubismCore||!window.PIXI?.live2d)throw Error('Live2D 运行库未加载');
 const stage=$('stage');const app=new PIXI.Application({view:$('avatar'),resizeTo:stage,backgroundAlpha:0,antialias:true,resolution:Math.min(devicePixelRatio,2),autoDensity:true});
 const manifest=await fetch('/assets/avatar.model3.json').then(r=>{if(!r.ok)throw Error('模型描述文件读取失败');return r.json();});
 const isClosure=manifest.FileReferences?.Moc==='closure.moc3';
 avatar=await PIXI.live2d.Live2DModel.from('/assets/avatar.model3.json',{autoInteract:false});app.stage.addChild(avatar);
 if(isClosure){document.title='可露希尔 · 对话实验室';document.querySelector('.wordmark').textContent='CLOSURE';$('avatar').setAttribute('aria-label','可露希尔 Live2D 人物');avatarLabel='CLOSURE / 可露希尔';document.querySelectorAll('.message.assistant .who').forEach(el=>el.textContent=avatarLabel);document.querySelectorAll('.suggestions button').forEach((b,i)=>{b.textContent=(english()?['Hello, Closure.','Wait—what are cattle?','Tell me the story of The Investor.']:['你好，可露希尔。','给我讲一个简短的故事。','先说一件事，讲完故事记得问我一个问题。'])[i]||b.textContent;});}
 const original={w:avatar.width,h:avatar.height};
 function resize(){const w=stage.clientWidth,h=stage.clientHeight;const scale=Math.min(w*.98/original.w,h*.96/original.h);avatar.scale.set(scale);avatar.x=(w-original.w*scale)/2;avatar.y=h*.04;}
 new ResizeObserver(resize).observe(stage);resize();
 const internal=avatar.internalModel,core=internal.coreModel;
 if(internal.eyeBlink)internal.eyeBlink.updateParameters=()=>{};
 if(internal.breath)internal.breath.updateParameters=()=>{};
 let lastL2dMs=performance.now(),smMouth=0,smForm=0.05,smSmile=0;
 internal.on('beforeModelUpdate',()=>{const now=performance.now(),dt=Math.min(.05,Math.max(.001,(now-lastL2dMs)/1000));lastL2dMs=now;const t=now/1000,phase=speaking?(now-speechStarted)/1000:0;const useHosted=speaking&&$('tts-mode').value==='hosted';let tgtMouth=0,tgtForm=0.05,tgtSmile=0;if(useHosted&&isClosure){const v=audioOutput.viseme(dt);tgtMouth=v.openness;tgtForm=v.form;tgtSmile=v.cheekLift||0;}else{tgtMouth=!speaking?0:useHosted?audioOutput.level():Math.max(0,Math.min(1,.35+.3*Math.sin(phase*22)+.2*Math.sin(phase*37)));}const kOpen=1-Math.exp(-(tgtMouth>smMouth?18:22)*dt),kForm=1-Math.exp(-13*dt),kSmile=1-Math.exp(-10*dt);smMouth+=(tgtMouth-smMouth)*kOpen;smForm+=(tgtForm-smForm)*kForm;smSmile+=(tgtSmile-smSmile)*kSmile;core.setParameterValueById('ParamMouthOpenY',smMouth);if(isClosure){core.setParameterValueById('ParamMouthForm',smForm);core.setParameterValueById('ParamEyeLSmile',smSmile);core.setParameterValueById('ParamEyeRSmile',smSmile);core.setParameterValueById('ParamCheek',Math.min(.18,smSmile*.45));}core.setParameterValueById('ParamBreath',(Math.sin(t*1.8)+1)/2);if(isClosure)core.setParameterValueById('ParamHairSide',.8*Math.sin(t*1.5)+.2*Math.sin(t*2.7));});
 $('avatar-status').textContent='LIVE2D / 已连接';
 if(!isClosure)for(const [label,name]of[['动耳朵','待机动耳朵'],['疑问','疑问'],['惊讶','惊讶'],['叹气','叹气'],['烦躁','烦躁'],['冷汗','lenghan']]){const b=document.createElement('button');b.textContent=label;b.onclick=()=>motion(name);$('motions').append(b);}
 if(!isClosure){const reset=document.createElement('button');reset.textContent='重置表情';reset.onclick=()=>{internal.motionManager.stopAllMotions();emotionParams.forEach(p=>core.setParameterValueById(p,0));};$('motions').append(reset);}
}catch(e){$('avatar-status').textContent='模型加载失败';$('load-error').hidden=false;$('load-error').textContent='人物加载失败：'+e.message+'。请确认服务已启动，模型目录正确。';console.error(e);}}
function demoReply(text){if(english()){if(/story/i.test(text))return 'A messenger crossed the storm to deliver an unsigned letter to a lighthouse. The keeper read it and relit a long dark lamp.';if(/tired|sad|nervous|stressed/i.test(text))return 'Take a moment to rest. You do not need to decide everything while exhausted.';return 'I am here. This is a preset demo reply for checking the avatar, voice, and lip movement.';}if(/故事/.test(text))return '这是一个预设演示故事。\n一名信使穿过风暴，把一封没有署名的信送到灯塔。守塔人读完后，没有追问来处，只是把熄灭很久的灯重新点亮了。\n有时候，继续前进的理由，只需要一点光。';if(/累|难过|紧张|烦/.test(text))return '这是演示模式的预设回复。\n先停下来，博士。你不必在疲惫时立刻得出结论。休息片刻，再决定今天最需要完成的那一件事。';return '博士，我在。\n目前你听到的是预设演示回复，我们可以用它检查人物显示、声音和嘴型。接入语言模型后，我才能根据你说的内容展开真正的对话。';}
function newRun(extra={}){return {case_id:$('case-id').value||'manual-'+(runs.length+1),condition:$('delivery').value,language:language(),conversation_id:conversationId,repeat:1,status:'pending',started:performance.now(),timestamp:new Date().toISOString(),model_ids:Object.fromEntries(Object.entries(services).map(([k,v])=>[k,v.model])),service_metadata:services,client_hardware:navigator.userAgent,rate:+$('rate').value,...extra};}
function finishRun(run){delete run.started;runs.push(run);drawRuns();}
function drawRuns(){
 $('runs').replaceChildren();if(!runs.length){$('runs').textContent='尚无测试记录';return;}
 for(const run of runs.slice(-30).reverse()){
  const d=document.createElement('div');d.className='bench-run';const t=document.createElement('span');t.textContent=`${run.case_id} · ${{'full-duplex-v1':'通话','native-stream-v1':'流式','asr-only-v1':'ASR'}[run.condition]||'整段'} · ${run.status} · 首字 ${run.first_text_ms==null?'—':Math.round(run.first_text_ms)+'ms'} · 首音 ${run.e2e_first_audio_ms==null?'—':Math.round(run.e2e_first_audio_ms)+'ms'} · ASR ${run.asr_ms==null?'—':Math.round(run.asr_ms)+'ms'} · 断流 ${run.buffer_underruns??'—'} · ${run.task_success==null?'未评分':run.task_success?'通过':'失败'}`;d.append(t);
  if(run.criterion){const p=document.createElement('p');p.textContent=run.criterion;d.append(p);}
  if(run.status==='ok')for(const [label,value]of[['通过',true],['失败',false]]){const b=document.createElement('button');b.textContent=label;b.onclick=()=>{run.task_success=value;drawRuns();};d.append(b);}
  $('runs').append(d);
 }
}
async function send(text,run=null,fromBatch=false){
 if(callSession?.active){notice('通话中请直接说话，或先结束通话再输入文字。');return;}
 if(busy||recorder.recording||(recordBusy&&!run)||(batchRunning&&!fromBatch)||!text.trim())return;
 const measured=$('mode').value==='llm'&&$('tts-mode').value==='hosted'&&$('auto-speak').checked;
 if(measured)run??=newRun({input_type:'text'});else run=null;
 busy=true;for(const id of ['send','mode','tts-mode','delivery','test-voice','auto-speak','rate','language'])$(id).disabled=true;stopSpeech();notice('');addMessage('user',text);$('input').value='';const prior=history.length;history.push({role:'user',content:text});if(run){run.context_message_count=Math.min(history.length,20);run.prompt=text;}activity('思考中');const pending=addMessage('assistant',english()?'Preparing a reply…':'正在整理回答…');let stage='llm',partial='';
 try{let answer;
  if(measured&&$('delivery').value==='native-stream-v1'){
   activity('连接流式声音中');
   const metrics=await audioOutput.stream(history,+$('rate').value,event=>{
    if(event.type==='text'){partial+=event.text;pending.textContent=partial;if(run)run.first_text_ms??=performance.now()-run.started;$('messages').scrollTop=$('messages').scrollHeight;}
    if(event.type==='llm_done'){stage='tts';if(run){run.llm_ms=event.llm_ms;run.llm_first_token_ms=event.llm_first_token_ms;run.llm_usage=event.llm_usage;}}
   },m=>{speaking=true;activity('正在说话');if(run){run.e2e_first_audio_ms=performance.now()-run.started+m.scheduled_delay_ms;run.playback_latency_definition='client-submit-to-scheduled-WebAudio-start';}},{language:language()});
   answer=metrics.answer;if(answer!==partial)throw Error('流式文字不完整');if(run){const {type,answer:unused,...fields}=metrics;Object.assign(run,fields);}speaking=false;activity('待机');
  }else{
   if($('mode').value==='demo')answer=demoReply(text);else{const r=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:history,language:language()})});const data=await r.json();if(!r.ok)throw Error(data.error||'对话请求失败');answer=data.answer;if(run){run.llm_ms=data.llm_ms;run.llm_usage=data.usage;run.first_text_ms=performance.now()-run.started;}}
   pending.textContent=answer;stage='tts';if($('auto-speak').checked)await speak(answer,run);else activity('待机');
  }
  pending.textContent=answer;history.push({role:'assistant',content:answer});
  if(run)run.answer=answer;
  if(run){run.status='ok';run.total_ms=performance.now()-run.started;}
 }catch(e){pending.textContent=partial?partial+'\n（本轮未完成，不计入上下文）':'这次回答未能完成。';pending.parentElement.querySelector('.replay')?.remove();history.splice(prior);speaking=false;if(run){run.status=e.name==='AbortError'?'cancelled':e.status==='timeout'||/超时/.test(e.message)?'timeout':'error';run.error_stage=e.stage||stage;run.error=e.message;run.partial_answer=partial||null;run.total_ms=performance.now()-run.started;}notice(e.name==='AbortError'?'朗读已停止，本轮记录为取消。':e.message);activity('待机');}
 finally{if(run)finishRun(run);busy=false;for(const id of ['send','mode','tts-mode','delivery','test-voice','auto-speak','rate','language'])$(id).disabled=false;$('messages').scrollTop=$('messages').scrollHeight;}
}
$('chat-form').onsubmit=e=>{e.preventDefault();send($('input').value);};$('input').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send($('input').value);}};
document.querySelectorAll('.suggestions button').forEach(b=>b.onclick=()=>send(b.textContent));$('test-voice').onclick=()=>{if(!busy&&!callSession?.active)speak(english()?'I am here. We can start with one idea and see where it leads.':'博士，我在。我们可以从这里开始，慢慢把想法变成现实。');};$('stop').onclick=()=>{if(callSession?.active)callSession.cancelReply('manual_stop');else stopSpeech();};$('clear').onclick=()=>{if(busy||callSession?.active)return;stopSpeech();history=[];conversationId=crypto.randomUUID();$('messages').replaceChildren();addMessage('assistant',english()?'I am here. What would you like to talk about?':'博士，我在。今天想从什么说起？');};$('mode').onchange=()=>{history=[];conversationId=crypto.randomUUID();stopSpeech();$('hint').textContent=$('mode').value==='demo'?(english()?'Preset demo replies':'演示模式使用预设回复'):(english()?'Live LLM · last 20 messages':'真实 LLM · 最近 20 条消息上下文');};
function applyLanguage(){
 const en=english();document.documentElement.lang=en?'en':'zh-CN';
 const setText=(selector,zh,enText)=>document.querySelector(selector).textContent=en?enText:zh;
 const setLabel=(selector,zh,enText)=>{document.querySelector(selector).firstChild.textContent=en?enText:zh;};
 setText('.panel-title h2','现在，轮到你了。','Your turn.');setText('#clear','新对话 ↗','New chat ↗');setText('#call','开始通话','Start call');setText('#call-status','未通话','Not in a call');setText('#record','开始录音','Start recording');setText('#test-voice','试听声音','Test voice');setText('#stop','停止当前回复','Stop reply');setText('#send','发送 ↗','Send ↗');
 setText('#call-help','通话期间持续传送麦克风音频，结束通话即关闭麦克风。建议先用耳机测试。短附和按转写规则过滤；说“停止 / 别说了”停止正在播放的回复，说“结束通话”挂断。','The microphone stays on throughout the call. Try headphones first. Short acknowledgments do not interrupt. Say “stop” to stop the current reply, or “end the call” to hang up.');
 setText('.call-panel summary','通话参数','Call settings');setLabel('.call-meter','收音强度 ','Microphone level ');setLabel('.settings label:nth-child(2)','对话来源','Conversation source');setLabel('.settings label:nth-child(3)','语音来源','Voice source');setLabel('.settings label:nth-child(4)','系统声音','System voice');document.querySelector('.settings label:nth-child(5)').lastChild.textContent=en?' Read aloud':' 自动朗读';
 setLabel('.call-options label:nth-child(1)','交互策略','Interaction policy');setLabel('.call-options label:nth-child(2)','收音阈值（RMS）','Microphone threshold (RMS)');setLabel('.call-options label:nth-child(3)','静音结束候选（ms）','Silence candidate (ms)');setLabel('.call-options label:nth-child(4)','持续讲话才打断（ms）','Speech before interruption (ms)');
 const setOptions=(id,texts)=>[...$(id).options].forEach((option,i)=>option.textContent=texts[i]);setOptions('mode',en?['Preset demo','Live LLM']:['预设演示','真实 LLM']);setOptions('tts-mode',en?['Hosted TTS','System voice (not benchmarked)']:['托管音频 TTS','系统声音（不计入基准）']);setOptions('call-strategy',en?['A · Turn taking','B · Stop on interruption','C · Interruption with memory']:['A · 轮流说话','B · 打断即停','C · 打断并记住原题']);
 setLabel('label:has(#delivery)','响应模式 ','Response mode ');setOptions('delivery',en?['Streaming text and audio','Whole response (comparison)']:['流式文字与语音','整段返回（对照）']);setLabel('.voice-tools label','语速 ','Speech rate ');
 setText('.benchmark summary','评测工作台','Benchmark workbench');setText('#batch','运行12条开发样本（收费 API）','Run 12 development cases (paid API)');setText('#export','导出 JSONL','Export JSONL');setText('#export-call','导出通话事件','Export call events');setText('#export-audio','导出最近合成音频','Export latest audio');
 setLabel('.benchmark label:nth-of-type(1)','测试编号 ','Case ID ');setLabel('.benchmark label:nth-of-type(2)','录音参考文字（用于 CER）','Reference transcript (for error rate)');setLabel('.benchmark label:nth-of-type(3)','单独测试 ASR（PCM WAV）','Test ASR only (PCM WAV)');
 setText('.stage-bottom h1','有些话，可以慢慢说。','Take your time.');setText('.stage-bottom .eyebrow','与你保持联系','STAY IN TOUCH');setText('.stage-top span:first-child','RHODES ISLAND / 非官方同人演示','RHODES ISLAND / UNOFFICIAL FAN DEMO');
 $('input').placeholder=en?'Type a message… Enter to send, Shift + Enter for a new line':'写下你想说的话… Enter 发送，Shift + Enter 换行';document.querySelectorAll('.suggestions button').forEach((button,i)=>button.textContent=(en?['Hello, Kal’tsit.','I feel tired today. Can we talk?','Tell me a short story.']:['你好，凯尔希。','我今天有点累，想聊聊。','给我讲一个简短的故事。'])[i]);
 $('call-interrupt').value=en?'700':'600';loadVoices();$('mode').onchange();$('clear').click();$('delivery').onchange();
}
$('language').onchange=applyLanguage;
$('delivery').onchange=()=>{stopSpeech();$('pipeline-info').textContent=$('delivery').value==='native-stream-v1'?(english()?'Streaming text and CosyVoice audio with an 80 ms playback buffer. Push-to-talk audio is recognized after recording ends.':'当前条件：流式文字 + CosyVoice 流式音频，80ms 启播缓冲。录音仍在按键结束后识别。'):(english()?'Complete text generation followed by whole-utterance TTS.':'当前条件：完整文字生成后，整段合成语音。');};$('delivery').onchange();
$('clear').addEventListener('click',()=>{if(!busy)notice('');});
$('mode').addEventListener('change',()=>notice(''));
fetch('/api/status').then(r=>r.json()).then(s=>{services=s.services||{};$('connection').textContent=s.llm?'托管模型已配置':'服务待配置';$('service-status').textContent=Object.entries(services).map(([k,v])=>`${k.toUpperCase()}: ${v.ready?v.model:'未配置'} (${v.region})`).join(' · ');if(s.llm){$('mode').value='llm';$('mode').dispatchEvent(new Event('change'));}if(!services.tts?.ready)$('tts-mode').value='system';}).catch(()=>notice('无法连接本地后端。'));
async function transcribe(blob,reference=''){
 const run=newRun({input_type:'audio',reference});activity('识别中');
 try{const r=await fetch('/api/asr?language='+language(),{method:'POST',headers:{'Content-Type':'audio/wav'},body:blob});const data=await r.json();if(!r.ok)throw Error(data.error);run.asr_ms=data.asr_ms;run.asr_usage=data.usage;run.transcript=data.text;await send(data.text,run);}
 catch(e){run.status=/超时/.test(e.message)?'timeout':'error';run.error_stage='asr';run.error=e.message;run.total_ms=performance.now()-run.started;finishRun(run);notice(e.message);activity('待机');}
}
$('record').onclick=async()=>{
 if(callSession?.active||recordBusy||busy||batchRunning)return;
 if(!services.asr?.ready||!services.llm?.ready||!services.tts?.ready){notice('录音对话需要先配置 ASR、LLM、TTS 三项服务。');return;}
 if($('mode').value!=='llm'||$('tts-mode').value!=='hosted'||!$('auto-speak').checked){notice('请选真实 LLM、托管音频 TTS，并开启自动朗读。');return;}
 recordBusy=true;notice('');
 try{if(recorder.recording){clearTimeout(recordTimer);$('record').textContent='开始录音';const blob=await recorder.stop();await transcribe(blob,$('reference').value);}else{stopSpeech();await audioOutput.unlock();await recorder.start();$('record').textContent='结束并发送';activity('录音中（最长30秒）');recordTimer=setTimeout(()=>$('record').click(),30000);}}
 catch(e){notice('录音失败：'+e.message);$('record').textContent='开始录音';activity('待机');}finally{recordBusy=false;}
};
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
$('export').onclick=()=>{if(!runs.length){notice('没有真实测试记录可导出。');return;}download(new Blob([runs.map(r=>JSON.stringify(r)).join('\n')+'\n'],{type:'application/x-ndjson'}),'voice-runs-'+Date.now()+'.jsonl');};
$('export-audio').onclick=()=>{if(!audioOutput.lastBlob){notice('尚未生成托管音频。');return;}download(audioOutput.lastBlob,'tts-'+Date.now()+'.wav');};
$('asr-file').onchange=async e=>{
 const file=e.target.files[0];e.target.value='';if(!file)return;
 if(callSession?.active||busy||batchRunning||recorder.recording||recordBusy){notice('请等待当前操作结束。');return;}
 if(!services.asr?.ready){notice('请先配置 ASR。');return;}
 busy=true;const run=newRun({condition:'asr-only-v1',input_type:'wav-file',reference:$('reference').value});activity('识别录音中');notice('');
 try{const r=await fetch('/api/asr?language='+language(),{method:'POST',headers:{'Content-Type':'audio/wav'},body:file});const data=await r.json();if(!r.ok)throw Error(data.error);Object.assign(run,{status:'ok',asr_ms:data.asr_ms,transcript:data.text,asr_usage:data.usage});addMessage('assistant',(english()?'ASR transcript: ':'ASR 识别：')+data.text);}
 catch(e){Object.assign(run,{status:/超时/.test(e.message)?'timeout':'error',error_stage:'asr',error:e.message});notice(e.message);}
 finally{run.total_ms=performance.now()-run.started;finishRun(run);busy=false;activity('待机');}
};
$('batch').onclick=async()=>{
 if(callSession?.active||busy||batchRunning||recorder.recording)return;if(!services.llm?.ready||!services.tts?.ready){notice('请先配置 LLM 和 TTS，批测会产生12轮 API 调用费用。');return;}
 batchRunning=true;$('batch').disabled=true;$('language').disabled=true;$('mode').value='llm';$('tts-mode').value='hosted';$('auto-speak').checked=true;
 try{await audioOutput.unlock();const r=await fetch('/api/cases?language='+language());if(!r.ok)throw Error('无法读取开发样本');const cases=await r.json();for(const c of cases){history=[];conversationId=crypto.randomUUID();const run=newRun({case_id:c.id,split:c.split,input_type:'text',criterion:c.criterion||(english()?'Exact match: ':'精确匹配：')+c.expected});await send(c.prompt,run,true);if(run.status==='cancelled')break;}}
 catch(e){notice(e.message);}finally{batchRunning=false;$('batch').disabled=false;$('language').disabled=false;}
};
callSession=new CallSession({audio:audioOutput,getHistory:()=>history,newRun:extra=>newRun(extra),onMessage:addMessage,onRun:finishRun,
 onEvent:e=>{callEvents.push({...e,timestamp:new Date().toISOString()});if(callEvents.length>5000)callEvents.shift();},
 onState:s=>{const states={'正在连接通话':'Connecting','通话中 · 正在听':'In call · Listening','通话中 · AI正在思考':'In call · Thinking','通话中 · AI正在说话':'In call · Speaking','正在结束通话':'Ending call','通话已结束':'Call ended'};$('call-status').textContent=english()?states[s]||s:s;activity(english()?states[s]||s:s);speaking=s.includes('AI正在说话');},
 onActive:active=>{
  $('call').textContent=active?(english()?'End call':'结束通话'):(english()?'Start call':'开始通话');$('call').setAttribute('aria-pressed',String(active));
  for(const id of ['send','input','clear','mode','tts-mode','delivery','auto-speak','rate','record','test-voice','asr-file','batch','call-strategy','call-energy','call-silence','call-interrupt','language'])$(id).disabled=active;
  document.querySelectorAll('.replay,.suggestions button').forEach(b=>b.disabled=active);
 },onTranscript:text=>{$('call-transcript').textContent=text?(english()?'You: ':'你正在说：')+text:'';},
 onMeter:rms=>{$('call-meter').value=rms;$('call-level').textContent=rms.toFixed(3);},onError:e=>notice(e.message)
});
$('call').onclick=async()=>{
 try{
  if(callSession.active){await callSession.stop();return;}
  if(busy||batchRunning||recordBusy||recorder.recording){notice('请先完成当前操作。');return;}
  if(!services.asr_realtime?.ready||!services.llm?.ready||!services.tts?.ready){notice('通话需要配置实时 ASR、LLM 和 CosyVoice TTS。');return;}
  const energy=+$('call-energy').value,silence=+$('call-silence').value,interrupt=+$('call-interrupt').value;
  if(!Number.isFinite(energy)||energy<.001||energy>.2||silence<200||silence>2000||interrupt<200||interrupt>2000){notice('请检查通话参数范围。');return;}
  stopSpeech();notice('');if($('mode').value!=='llm'){$('mode').value='llm';$('mode').onchange();}$('tts-mode').value='hosted';$('delivery').value='native-stream-v1';$('auto-speak').checked=true;$('delivery').onchange();
  callSession.interactionMode=$('call-strategy').value;
  await callSession.start({language:language(),energy_threshold:energy,silence_ms:silence,interrupt_ms:interrupt,rate:+$('rate').value});
 }catch(e){if(e.name!=='AbortError')notice('无法开始通话：'+e.message);}
};
$('export-call').onclick=()=>{if(!callEvents.length){notice('尚无通话事件。');return;}download(new Blob([callEvents.map(e=>JSON.stringify(e)).join('\n')+'\n'],{type:'application/x-ndjson'}),'call-events-'+Date.now()+'.jsonl');};
window.addEventListener('pagehide',()=>{callSession.stop().catch(()=>{});stopSpeech();recorder.cleanup();});
addMessage('assistant','博士，我在。点击开始通话后，可以直接说话；也可以继续输入文字或按键录音。');initAvatar();
