import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';

function inspectWav(bytes){
 if(bytes.length<44||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')throw Error('参考音频需要是 WAV 文件');
 let format=null,dataBytes=0;
 for(let at=12;at+8<=bytes.length;){
  const name=bytes.toString('ascii',at,at+4),size=bytes.readUInt32LE(at+4),start=at+8;
  if(start+size>bytes.length)throw Error('WAV 数据不完整');
  if(name==='fmt '){
   if(size<16)throw Error('WAV fmt 块无效');
   format={codec:bytes.readUInt16LE(start),channels:bytes.readUInt16LE(start+2),sampleRate:bytes.readUInt32LE(start+4),bits:bytes.readUInt16LE(start+14)};
  }
  if(name==='data')dataBytes+=size;
  at=start+size+(size%2);
 }
 if(!format||!dataBytes||format.codec!==1||format.bits!==16||![1,2].includes(format.channels)||format.sampleRate<16000)throw Error('参考音频需要是 ≥16kHz、16-bit PCM、单声道或双声道 WAV');
 const seconds=dataBytes/(format.sampleRate*format.channels*2);
 if(seconds<10||seconds>60||bytes.length>10*1024*1024)throw Error('参考音频需为 10–60 秒且不超过 10 MB；推荐 10–20 秒');
 return {seconds:Math.round(seconds*10)/10,sample_rate:format.sampleRate,channels:format.channels,bytes:bytes.length};
}

function endpoint(ttsURL){
 const url=new URL(ttsURL);
 if(url.protocol!=='https:'||!/(^|\.)maas\.aliyuncs\.com$/.test(url.hostname))throw Error('声音复刻需要百炼工作空间 HTTPS TTS_URL');
 url.pathname='/api/v1/services/audio/tts/customization';url.search='';url.hash='';
 return url.href;
}

function parseArgs(argv){
 let file=null,check=false,prefix='kaltsit',lang='zh';
 for(let i=0;i<argv.length;i++){
  const a=argv[i];
  if(a==='--check')check=true;
  else if(a==='--prefix')prefix=argv[++i]||'';
  else if(a==='--lang')lang=argv[++i]||'';
  else if(!a.startsWith('-')&&!file)file=a;
  else throw Error(`未知参数：${a}；用法：node --env-file=.env scripts/enroll-voice.mjs <参考.wav> [--check] [--prefix closureen] [--lang en]`);
 }
 if(!file)throw Error('用法：node --env-file=.env scripts/enroll-voice.mjs <参考.wav> [--check] [--prefix closureen] [--lang en]');
 if(!/^[a-z0-9]{1,10}$/.test(prefix))throw Error('--prefix 需为 1–10 位小写字母或数字（例如 closureen）');
 const language_hints=lang.split(',').map(s=>s.trim()).filter(Boolean);
 if(!language_hints.length)throw Error('--lang 不能为空（例如 en 或 zh）');
 return {file,check,prefix,language_hints};
}

async function main(){
 const {file,check,prefix,language_hints}=parseArgs(process.argv.slice(2));
 const bytes=await readFile(file),info=inspectWav(bytes);
 const model=process.env.TTS_MODEL||'';
 if(model!=='cosyvoice-v3-flash')throw Error('当前脚本要求 TTS_MODEL=cosyvoice-v3-flash，音色与模型绑定');
 const url=endpoint(process.env.TTS_URL||'');
 if(check){console.log(JSON.stringify({sample:basename(file),model,prefix,language_hints,...info}));return;}
 const key=process.env.TTS_API_KEY||process.env.HOSTED_API_KEY||process.env.DASHSCOPE_API_KEY;
 if(!key)throw Error('缺少已有的百炼 TTS 密钥');
 async function call(input){
  const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:'voice-enrollment',input}),signal:AbortSignal.timeout(60000)});
  const data=await response.json().catch(()=>null);
  if(!response.ok||data?.code)throw Error(`音色接口返回 ${response.status}：${String(data?.code||'unknown').slice(0,80)}`);
  return data?.output||{};
 }
 const created=await call({action:'create_voice',target_model:model,prefix,audio:'data:audio/wav;base64,'+bytes.toString('base64'),language_hints});
 const voiceId=created.voice_id;
 if(typeof voiceId!=='string'||!voiceId)throw Error('音色创建响应缺少 voice_id');
 console.log(`音色已创建：${voiceId}；等待就绪`);
 for(let attempt=0;attempt<30;attempt++){
  const queried=await call({action:'query_voice',voice_id:voiceId});
  if(queried.status==='OK'){console.log(JSON.stringify({voice_id:voiceId,status:'OK',model,prefix,language_hints,sample:basename(file),...info}));return;}
  if(queried.status!=='DEPLOYING')throw Error(`音色状态：${String(queried.status||'unknown').slice(0,80)}；voice_id=${voiceId}`);
  await new Promise(resolve=>setTimeout(resolve,1000));
 }
 throw Error(`音色尚未就绪；稍后查询 voice_id=${voiceId}`);
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});
