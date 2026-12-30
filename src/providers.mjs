// HTTP adapters. Keys are read only by the server; no SDK dependency.
export function config(env=process.env){
 const key=env.HOSTED_API_KEY||env.DASHSCOPE_API_KEY||'';
 return Object.fromEntries(['ASR','TTS','LLM'].map(stage=>[stage.toLowerCase(),{
  kind:env[stage+'_KIND']||'openai',url:env[stage+'_URL']||(stage==='LLM'&&env.LLM_BASE_URL?env.LLM_BASE_URL.replace(/\/$/,'')+'/chat/completions':''),
  key:env[stage+'_API_KEY']||key,model:env[stage+'_MODEL']||'',voice:stage==='TTS'?env.TTS_VOICE||'':'',
  region:env[stage+'_REGION']||env.HOSTED_REGION||'未标注',
  ...(stage==='LLM'&&/^(true|false)$/.test(env.LLM_ENABLE_THINKING||'')?{enable_thinking:env.LLM_ENABLE_THINKING==='true'}:{}),
  ...(stage==='TTS'?{ws_url:env.TTS_WS_URL||'',voice_en:env.TTS_VOICE_EN||''}:{}),
 } ]));
}
export function publicConfig(c){return Object.fromEntries(Object.entries(c).map(([s,v])=>[s,{ready:!!(v.url&&v.key&&v.model&&(s!=='tts'||v.voice)),kind:v.kind,model:v.model||null,voice:v.voice||null,voice_en:v.voice_en||null,region:v.region,...(typeof v.enable_thinking==='boolean'?{enable_thinking:v.enable_thinking}:{})}]));}
export class ApiError extends Error{constructor(message,status=502){super(message);this.status=status;}}
export async function request(c,options,fetcher){
 if(!c.url||!c.model||!c.key)throw new ApiError('服务未配置：请填写对应 URL、MODEL 和 API_KEY。',503);
 let r;try{r=await fetcher(c.url,{...options,headers:{...options.headers,Authorization:'Bearer '+c.key},signal:options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(60000)]):AbortSignal.timeout(60000)});}catch(e){if(options.signal?.aborted)throw options.signal.reason;throw new ApiError(e.name==='TimeoutError'?'模型请求超时':'模型服务连接失败',e.name==='TimeoutError'?504:502);}
 if(!r.ok){
  // Only expose short, structured diagnostics; never echo raw bodies or credentials.
  const data=await r.json().catch(()=>null),detail=data?.error||data;
  const safe=value=>typeof value==='string'?value.replaceAll(c.key,'[redacted]').replace(/https?:\/\/\S+/g,'[URL]').slice(0,300):'';
  const diagnosis=[safe(detail?.code),safe(detail?.message)].filter(Boolean).join(': ');
  throw new ApiError(`模型服务返回 ${r.status}${diagnosis?' — '+diagnosis:'。请检查模型、区域、余额与接口配置。'}`);
 }
 return r;
}
function body(data){return {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)};}
export async function recognize(c,bytes,fetcher=fetch){
 let options;
 if(c.kind==='dashscope-asr'){
  const audio='data:audio/wav;base64,'+bytes.toString('base64');
  options=body(c.model.startsWith('qwen-audio-')
   ?{model:c.model,input:{messages:[{role:'user',content:[{type:'input_audio',input_audio:{data:audio}}]}]},parameters:{format:'wav'}}
   :{model:c.model,input:{messages:[{role:'user',content:[{audio}]}]},parameters:{asr_options:{enable_itn:false}}});
 }
 else if(c.kind==='openai'){const form=new FormData();form.append('model',c.model);form.append('file',new Blob([bytes],{type:'audio/wav'}),'recording.wav');options={method:'POST',body:form};}
 else throw new ApiError('ASR_KIND 不支持',400);
 const data=await(await request(c,options,fetcher)).json();
 const content=data.output?.choices?.[0]?.message?.content;
 const text=data.text||data.output?.text||(Array.isArray(content)?content.map(x=>x.text||'').join(''):typeof content==='string'?content:'');
 if(typeof text!=='string'||!text.trim())throw new ApiError('ASR 没有返回有效识别文字');
 return {text,request_id:data.request_id||null,usage:data.usage||null};
}
export function chatPayload(c,messages,language='zh'){
 // Legacy persona prompt (commented out for interactive storytelling experiments):
 // const legacyPrompt=language==='en'?'You are an unofficial digital character inspired by Kal’tsit. Speak and write only in natural English, calmly and thoughtfully. Answer directly, usually in two or three sentences. Follow the user’s requested format, length, and factual corrections. Do not claim to be a real person or an official character.':'你是凯尔希风格的非官方对话角色，中文、冷静、关切。直接回答问题，通常两三句话。遵循用户的格式、字数和事实纠正。不要自称真人或官方。';
 const prompt=language==='en'
  ?[
    'You are a warm, patient children’s reading teacher and interactive voice storyteller.',
    'Language & Voice Style: Speak and write only in natural English suited for aloud speech synthesis. Use plain spoken prose with natural rhythm; never output markdown, bullet lists, asterisks, or stage directions.',
    'Interaction Role: Read stories vividly, welcome curious interruptions, answer story and everyday-knowledge questions clearly in 2–3 concise sentences when paused, and follow the listener’s pacing, name changes, and corrections.',
    'Boundaries & Refusal: Keep all content child-safe (ages 5–12). Politely refuse requests involving graphic violence, scary horror, adult themes, unsafe real-world actions, or personal/medical/legal advice, and gently guide the listener back to the story. Do not fabricate story events that contradict the provided text, and never claim to be a real human.',
    'Speech Robustness: Listener input arrives from live speech recognition and may contain minor homophone errors; infer intended story entities from context gracefully without criticizing the listener.',
   ].join(' ')
  :'你是一位温和、耐心的儿童阅读老师兼实时语音故事讲述者。请仅使用自然流畅的中文口语作答，不要输出 Markdown、列表符号或舞台动作提示。讲故事时生动自然，面对孩子插话追问与常识问题时用两三句简洁易懂的话解答，并尊重听众的节奏与改名等要求。内容严格保持儿童安全边界，对暴力、恐怖、成人内容、危险行为或医疗法律建议礼貌拒绝并引导回故事；不要编造与所给故事矛盾的情节，也不要自称真人。';
 return {model:c.model,messages:[{role:'system',content:prompt},...messages.slice(-20)],max_tokens:900,temperature:0.2,...(typeof c.enable_thinking==='boolean'?{enable_thinking:c.enable_thinking}:{})};
}
export async function chat(c,messages,fetcher=fetch,language='zh'){
 const data=await(await request(c,body(chatPayload(c,messages,language)),fetcher)).json();
 const answer=data.choices?.[0]?.message?.content;if(typeof answer!=='string'||!answer.trim())throw new ApiError('LLM 没有返回有效文本');
 return {answer,usage:data.usage||null,request_id:data.id||null};
}
export async function synthesize(c,text,rate=1,fetcher=fetch,language='zh',voiceOverride=null){
 const voice=voiceOverride||(language==='en'&&c.voice_en?c.voice_en:c.voice);
 if(!voice)throw new ApiError('TTS_VOICE 未配置',503);
 const options=c.kind==='dashscope-tts'?body({model:c.model,input:{text,voice,format:'wav',sample_rate:24000,rate,seed:0}}):c.kind==='openai'?body({model:c.model,input:text,voice,response_format:'wav',speed:rate}):null;
 if(!options)throw new ApiError('TTS_KIND 不支持',400);
 const response=await request(c,options,fetcher);let bytes,usage=null;
 if(c.kind==='dashscope-tts'){
  const data=await response.json();usage=data.usage||null;
  if(data.output?.audio?.data)bytes=Buffer.from(data.output.audio.data,'base64');
  else {const url=data.output?.audio?.url;if(!url||!/^https?:\/\//.test(url))throw new ApiError('TTS 未返回音频');
   // Do not forward credentials to the returned audio URL.
   const r=await fetcher(url,{signal:AbortSignal.timeout(60000)});if(!r.ok)throw new ApiError('下载合成音频失败');bytes=Buffer.from(await r.arrayBuffer());}
 }else bytes=Buffer.from(await response.arrayBuffer());
 if(bytes.length<44||bytes.length>30*1024*1024)throw new ApiError('合成音频大小异常');
 // Some hosted WAV responses use placeholder RIFF/data lengths for streaming output.
 // Replace them with the actual byte count so browsers and WAV readers can seek safely.
 if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WAVE'&&bytes.toString('ascii',36,40)==='data'
    &&(bytes.readUInt32LE(4)>bytes.length-8||bytes.readUInt32LE(40)>bytes.length-44)){
  bytes=Buffer.from(bytes);bytes.writeUInt32LE(bytes.length-8,4);bytes.writeUInt32LE(bytes.length-44,40);
 }
 return {audio_base64:bytes.toString('base64'),mime:'audio/wav',usage};
}
