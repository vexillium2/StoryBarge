// Real API development smoke test. Transport timings exclude browser playback.
import {config,publicConfig,chat,synthesize} from '../../src/providers.mjs';
import {streamTurn} from '../../src/streaming.mjs';
import {pcmWav} from '../../public/stream-utils.js';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),folder=path.join(root,'experiments/runs/stream-'+Date.now());await mkdir(folder,{recursive:true});
const services=config(),rows=[],rate=.9;
const cases=[
 {id:'memory-set',prompt:'请记住：我的项目代号是灯塔，预算是800元。只回复“已记住”。',check:a=>a.includes('已记住')},
 {id:'memory-correct',prompt:'更正：预算改为600元，项目代号不变。只回复“已更新”。',check:a=>a.includes('已更新')},
 {id:'memory-recall',prompt:'现在项目代号和预算分别是什么？只用一句话回答。',check:a=>a.includes('灯塔')&&a.includes('600')&&!a.includes('800')},
 {id:'narrative',prompt:'请讲一个信使寻找灯塔的微型故事，约180个汉字，分为四句。直接开始故事，不加标题。',check:null,reset:true}
];
for(const condition of ['whole-response-v1','native-stream-v1']){
 let history=[];
 for(const item of cases){
  if(item.reset)history=[];history.push({role:'user',content:item.prompt});const start=performance.now(),pcm=[];
  const row={case_id:item.id,condition,split:'development',timestamp:new Date().toISOString(),rate,services:publicConfig(services),prompt:item.prompt,context_message_count:Math.min(history.length,20),status:'pending',timing_definition:'node-submit-to-audio-received; excludes browser buffering and playback'};
  try{
   let answer;
   if(condition==='whole-response-v1'){
    const result=await chat(services.llm,history);row.first_text_ms=performance.now()-start;row.llm_usage=result.usage;answer=result.answer;
    const audio=await synthesize(services.tts,answer,rate);row.first_audio_received_ms=performance.now()-start;row.tts_usage=audio.usage;
    await writeFile(path.join(folder,condition+'-'+item.id+'.wav'),Buffer.from(audio.audio_base64,'base64'));
   }else{
    await streamTurn(services,history,rate,event=>{
     if(event.type==='text')row.first_text_ms??=performance.now()-start;
     if(event.type==='audio'){row.first_audio_received_ms??=performance.now()-start;pcm.push(Buffer.from(event.audio_base64,'base64'));}
     if(event.type==='llm_done')row.llm_done_received_ms=performance.now()-start;
     if(event.type==='done'){const {type,...metrics}=event;Object.assign(row,metrics);answer=event.answer;}
    });
    await writeFile(path.join(folder,condition+'-'+item.id+'.wav'),pcmWav(pcm));
   }
   row.answer=answer;row.status='ok';row.task_success=item.check?item.check(answer):null;history.push({role:'assistant',content:answer});
  }catch(e){row.status='error';row.error=e.message;row.error_stage=e.stage||null;process.exitCode=1;}
  row.transport_total_ms=performance.now()-start;rows.push(row);await writeFile(path.join(folder,'results.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
  console.log(JSON.stringify({condition,case_id:item.id,status:row.status,first_text_ms:Math.round(row.first_text_ms??0),first_audio_received_ms:Math.round(row.first_audio_received_ms??0),audio_chunks:row.audio_chunks??1,task_success:row.task_success,answer:row.answer,error:row.error}));
 }
}
console.log('saved:',path.relative(root,folder));
