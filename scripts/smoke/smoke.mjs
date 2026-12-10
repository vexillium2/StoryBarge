// Small real-API connectivity test. Synthetic TTS input is not an ASR benchmark.
import {config,publicConfig,recognize,chat,synthesize} from '../../src/providers.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const services=config(),results={timestamp:new Date().toISOString(),type:'real-api-smoke',synthetic_audio:true,services:publicConfig(services),stages:{}};
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const output=path.join(root,'experiments','runs','smoke-'+Date.now());await mkdir(output,{recursive:true});
const reference='博士，今天是星期五。请告诉我，十七加二十八等于多少？';
const timed=async(name,fn)=>{const t=performance.now();try{const value=await fn();results.stages[name]={status:'ok',elapsed_ms:Math.round(performance.now()-t)};console.log(name,JSON.stringify(results.stages[name]));return value;}catch(e){results.stages[name]={status:'error',elapsed_ms:Math.round(performance.now()-t),error:e.message};console.log(name,JSON.stringify(results.stages[name]));return null;}};
const audio=await timed('tts',()=>synthesize(services.tts,reference));
if(audio){await writeFile(path.join(output,'reference.wav'),Buffer.from(audio.audio_base64,'base64'));results.reference=reference;results.stages.tts.usage=audio.usage;}
const asr=audio?await timed('asr',()=>recognize(services.asr,Buffer.from(audio.audio_base64,'base64'))):null;
if(asr){results.transcript=asr.text;results.stages.asr.usage=asr.usage;console.log('transcript:',asr.text);}
const llm=await timed('llm',()=>chat(services.llm,[{role:'user',content:asr?.text||'十七加二十八等于多少？请用一句简短中文回答。'}]));
if(llm){results.answer=llm.answer;results.stages.llm.usage=llm.usage;console.log('answer:',llm.answer);}
if(llm&&audio){const reply=await timed('reply_tts',()=>synthesize(services.tts,llm.answer));if(reply){await writeFile(path.join(output,'reply.wav'),Buffer.from(reply.audio_base64,'base64'));results.stages.reply_tts.usage=reply.usage;}}
await writeFile(path.join(output,'result.json'),JSON.stringify(results,null,2));
console.log('saved:',path.relative(root,output));
if(Object.values(results.stages).some(x=>x.status!=='ok'))process.exitCode=1;
