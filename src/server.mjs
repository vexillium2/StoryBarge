import http from 'node:http';
import {access,readFile,readdir,realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {config,publicConfig,recognize,chat,synthesize,ApiError} from './providers.mjs';
import {streamTurn,synthesizeCosyVoiceStream,validateCosyVoiceInstruction} from './streaming.mjs';
import {realtimeConfig,publicRealtime,attachRealtimeASR} from './realtime-asr.mjs';
import {omniConfig,publicOmni,attachOmniRealtime} from './omni-realtime.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const assets=process.env.MODEL_DIR||path.join(root,'assets','avatar');
const files=await readdir(assets);
const modelFile=files.find(x=>x.endsWith('.model3.json'));
if(!modelFile)throw Error('模型目录缺少 .model3.json');
const services=config();
const realtimeASR=realtimeConfig(services);
const omniRealtime=omniConfig(services);
async function readBody(req,max=64000){let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>max)throw new ApiError('请求过大',413);chunks.push(chunk);}return Buffer.concat(chunks);}
async function readJSON(req){try{return JSON.parse((await readBody(req)).toString());}catch(e){if(e instanceof ApiError)throw e;throw new ApiError('无效 JSON',400);}}
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.moc3':'application/octet-stream','.skel':'application/octet-stream','.atlas':'text/plain; charset=utf-8','.wav':'audio/wav'};
const spineAssets=path.join(root,'assets','closure-shop-spine');
const demoAuditionDir=path.join(root,'experiments','runs','demo-voice-audition');
const demoShowcaseDir=path.join(root,'experiments','runs','demo-showcase');
const demoPreviewDir=path.join(root,'experiments','runs','demo-preview');
async function exists(p){try{await access(p);return true;}catch{return false;}}
function parseVoiceOverride(v){
 if(v===undefined||v===null||v==='')return null;
 if(typeof v!=='string'||!/^[a-zA-Z0-9_-]{2,80}$/.test(v))throw new ApiError('音色名称无效',400);
 return v;
}
async function staticFile(res,base,relative){
 const baseReal=await realpath(base), target=await realpath(path.resolve(base,relative));
 if(!target.startsWith(baseReal+path.sep))return json(res,403,{error:'Forbidden'});
 const bytes=await readFile(target);res.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});res.end(bytes);
}
const server=http.createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost');
 if(req.method==='POST'){
  const origin=req.headers.origin;if(origin&&origin!==`http://${req.headers.host}`)return json(res,403,{error:'拒绝跨站请求'});
 }
 if(req.method==='GET'&&u.pathname==='/api/status')return json(res,200,{llm:publicConfig(services).llm.ready,services:{...publicConfig(services),asr_realtime:publicRealtime(realtimeASR),omni_realtime:publicOmni(omniRealtime)},protocol:'native-stream-v1',protocols:['whole-response-v1','native-stream-v1','full-duplex-v1','omni-realtime-v1']});
 if(req.method==='GET'&&u.pathname==='/api/demo/config'){
  return json(res,200,{
   voices:{
    closure_en:process.env.TTS_VOICE_CLOSURE_EN||process.env.TTS_VOICE_EN||null,
    closure_cn:process.env.TTS_VOICE_CLOSURE_CN||null,
    user_male:process.env.TTS_VOICE_USER_MALE||'longanyang',
    default_tts:services.tts.voice||null,
   },
   assets:{
    live2d:true,
    spine:await exists(path.join(spineAssets,'live_007_closre.skel')),
   },
   bundles:{
    showcase:await exists(path.join(demoShowcaseDir,'demo_manifest.json')),
    preview:await exists(path.join(demoPreviewDir,'demo_manifest.json')),
    audition:await exists(path.join(demoAuditionDir,'audition_manifest.json')),
   },
  });
 }
 if(req.method==='GET'&&u.pathname==='/api/demo/script'){
  const lang=u.searchParams.get('lang')==='en'?'en':'zh';
  const file=lang==='en'?'demo_cases.json':'demo_cases_cn.json';
  const raw=(await readFile(path.join(root,'experiments','data',file),'utf8')).replace(/^\uFEFF/,'');
  return json(res,200,{language:lang,file:`experiments/data/${file}`,cases:JSON.parse(raw)});
 }
 if(req.method==='GET'&&u.pathname==='/api/cases')return await staticFile(res,path.join(root,'scripts','smoke'),u.searchParams.get('language')==='en'?'cases-en.json':'cases.json');
 if(req.method==='POST'&&u.pathname==='/api/asr'){
  if(!(req.headers['content-type']||'').startsWith('audio/wav'))throw new ApiError('只接收 PCM WAV 录音',415);
  const bytes=await readBody(req,2*1024*1024);
  if(bytes.subarray(0,4).toString()!=='RIFF'||bytes.subarray(8,12).toString()!=='WAVE')throw new ApiError('无效 WAV',400);
  const language=u.searchParams.get('language')||'zh';if(!['zh','en'].includes(language))throw new ApiError('语言参数无效',400);
  const t=performance.now();const result=await recognize(services.asr,bytes);
  return json(res,200,{...result,asr_ms:performance.now()-t,model:services.asr.model});
 }
 if(req.method==='POST'&&u.pathname==='/api/tts'){
  const data=await readJSON(req);if(typeof data.text!=='string'||!data.text.trim()||data.text.length>3000)throw new ApiError('TTS 文本应为 1–3000 字符',400);
  const rate=Number(data.rate??1);if(!Number.isFinite(rate)||rate<.5||rate>2)throw new ApiError('语速应为 0.5–2',400);
  const language=data.language??'zh';if(!['zh','en'].includes(language))throw new ApiError('语言参数无效',400);
  const voice=parseVoiceOverride(data.voice);
  const instruction=validateCosyVoiceInstruction(data.instruction);
  let languageHints=null;
  if(data.language_hints!==undefined&&data.language_hints!==null){
   if(!Array.isArray(data.language_hints)||!data.language_hints.every(x=>['zh','en'].includes(x)))throw new ApiError('language_hints 仅支持 zh/en',400);
   if(data.language_hints.length)languageHints=[String(data.language_hints[0])];
  }
  const resolvedVoice=voice||(language==='en'&&services.tts.voice_en?services.tts.voice_en:services.tts.voice);
  const useCosyVoiceStream=services.tts.kind==='dashscope-tts'&&/^cosyvoice/i.test(services.tts.model);
  const control=new AbortController(),timer=setTimeout(()=>control.abort(new ApiError('流式 TTS 超时',504)),90000);
  const abort=()=>control.abort(new DOMException('客户端已断开','AbortError'));res.on('close',abort);
  const t=performance.now();
  try{
   const result=useCosyVoiceStream
    ?await synthesizeCosyVoiceStream({...services.tts,voice:resolvedVoice},data.text,rate,{sampleRate:24000,signal:control.signal,instruction,languageHints})
    :await synthesize(services.tts,data.text,rate,fetch,language,resolvedVoice);
   return json(res,200,{...result,instruction:instruction||null,tts_generation_ms:result.tts_generation_ms??(performance.now()-t),model:services.tts.model});
  }catch(e){
   if(res.destroyed||res.writableEnded)return;
   const status=e instanceof ApiError?e.status:e?.name==='AbortError'?504:502;
   const stage=e?.stage||'tts';
   const rawMsg=e instanceof ApiError?e.message:e?.name==='AbortError'?'TTS 请求已取消或超时':'TTS 合成失败，请检查配置或服务日志';
   const reason=services.tts.key?rawMsg.replaceAll(services.tts.key,'[redacted]'):rawMsg;
   return json(res,status,{error:`[${status} · ${stage}] ${reason}`,status,stage,reason});
  }finally{clearTimeout(timer);res.off('close',abort);}
 }
 if(req.method==='GET'&&u.pathname==='/assets/avatar.model3.json'){
  const m=JSON.parse(await readFile(path.join(assets,modelFile),'utf8'));
  m.Groups=[{Target:'Parameter',Name:'LipSync',Ids:['ParamMouthOpenY']},{Target:'Parameter',Name:'EyeBlink',Ids:['ParamEyeLOpen','ParamEyeROpen']}];
  m.FileReferences.Motions={};
  for(const f of files.filter(x=>x.endsWith('.motion3.json')))m.FileReferences.Motions[f.replace('.motion3.json','')]=[{File:f}];
  return json(res,200,m);
 }
 if(req.method==='POST'&&['/api/chat','/api/chat/stream'].includes(u.pathname)){
  const data=await readJSON(req);
  if(!Array.isArray(data.messages)||!data.messages.length||data.messages.some(m=>!['user','assistant','system'].includes(m.role)||typeof m.content!=='string'||m.content.length>12000))return json(res,400,{error:'消息格式无效'});
  const language=data.language??'zh';if(!['zh','en'].includes(language))throw new ApiError('语言参数无效',400);
  if(u.pathname.endsWith('/stream')){
   const rate=Number(data.rate??1);if(!Number.isFinite(rate)||rate<.5||rate>2)throw new ApiError('语速应为 0.5–2',400);
   const voice=parseVoiceOverride(data.voice);
   const instruction=validateCosyVoiceInstruction(data.instruction);
   const control=new AbortController(),timer=setTimeout(()=>control.abort(new ApiError('流式对话超时',504)),240000);
   const abort=()=>control.abort(new DOMException('客户端已断开','AbortError'));res.on('close',abort);
   res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'});res.flushHeaders();
   const emit=event=>{if(res.destroyed)throw new DOMException('客户端已断开','AbortError');if(res.writableLength>2*1024*1024)throw new ApiError('客户端接收音频过慢');res.write(JSON.stringify(event)+'\n');};
   try{await streamTurn(services,data.messages,rate,emit,{signal:control.signal,language,voice,instruction});}
   catch(e){if(!res.destroyed)emit({type:'error',error:e instanceof ApiError?e.message:e.name==='AbortError'?'已取消':'流式对话失败',stage:e.stage||'transport',status:e.name==='AbortError'?'cancelled':e.status===504?'timeout':'error'});}
   finally{clearTimeout(timer);res.off('close',abort);res.end();}return;
  }
  const t=performance.now();const result=await chat(services.llm,data.messages,fetch,language);return json(res,200,{...result,llm_ms:performance.now()-t,model:services.llm.model});
 }
 if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
 if(u.pathname.startsWith('/assets/spine/')){
  const name=decodeURIComponent(u.pathname.slice('/assets/spine/'.length));
  if(!/\.(skel|atlas|png|json)$/.test(name))return json(res,403,{error:'Forbidden'});
  return await staticFile(res,spineAssets,name);
 }
 if(u.pathname.startsWith('/api/demo/audition/')){
  const name=decodeURIComponent(u.pathname.slice('/api/demo/audition/'.length));
  if(!/\.(wav|json)$/.test(name))return json(res,403,{error:'Forbidden'});
  return await staticFile(res,demoAuditionDir,name);
 }
 if(u.pathname.startsWith('/api/demo/showcase/')){
  const name=decodeURIComponent(u.pathname.slice('/api/demo/showcase/'.length));
  if(!/\.(wav|json)$/.test(name))return json(res,403,{error:'Forbidden'});
  return await staticFile(res,demoShowcaseDir,name);
 }
 if(u.pathname.startsWith('/api/demo/preview/')){
  const name=decodeURIComponent(u.pathname.slice('/api/demo/preview/'.length));
  if(!/\.(wav|json)$/.test(name))return json(res,403,{error:'Forbidden'});
  return await staticFile(res,demoPreviewDir,name);
 }
 if(u.pathname.startsWith('/assets/')){
  const name=decodeURIComponent(u.pathname.slice(8));
  if(!/\.(moc3|png|json)$/.test(name))return json(res,403,{error:'Forbidden'});
  return await staticFile(res,assets,name);
 }
 await staticFile(res,path.join(root,'public'),decodeURIComponent(u.pathname==='/'?'index.html':u.pathname.slice(1)));
}catch(e){if(res.headersSent){res.destroy();return;}json(res,e.status||(e.code==='ENOENT'?404:500),{error:e instanceof ApiError?e.message:'请求失败，请检查配置或服务日志'});}});
attachRealtimeASR(server,realtimeASR);
attachOmniRealtime(server,omniRealtime);
server.on('upgrade',(req,socket)=>{
 const u=new URL(req.url,'http://localhost');
 if(!['/api/call/asr','/api/call/omni'].includes(u.pathname))socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
});
server.listen(Number(process.env.PORT)||8876,'127.0.0.1',()=>console.log('Live2D 原型：http://127.0.0.1:'+(process.env.PORT||8876)));
