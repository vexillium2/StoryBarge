// Paid real-API development test: synthetic microphone + virtual playback clock.
// Runs the production CallSession and AudioOutput; it does not test a physical mic/AEC.
import WebSocket from 'ws';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {config} from '../../src/providers.mjs';
import {CosyVoiceStream} from '../../src/streaming.mjs';
import {CallSession} from '../../public/call-session.js';
import {AudioOutput} from '../../public/audio.js';
import {pcmWav} from '../../public/stream-utils.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),folder=path.join(root,'experiments/runs/call-'+Date.now());await mkdir(folder,{recursive:true});
const base='http://127.0.0.1:'+(process.env.PORT||8876),nativeFetch=globalThis.fetch;
globalThis.fetch=(url,init)=>nativeFetch(new URL(url,base),init);
const services=config(),events=[],runs=[],messages=[],history=[],checks=[];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate,label,timeout=30000){const start=performance.now();while(!predicate()){if(performance.now()-start>timeout)throw Error('Timeout: '+label);await wait(80);}}
const scripts={
 seed:'请记住，我的项目代号是灯塔，预算八百元。然后讲一个四句话、一百字左右的灯塔故事。',
 ack:'嗯，对，好的。',
 change:'等一下，预算改成六百元。请只回答最新的项目代号和预算。',
 story:'再讲一个三句话、一百字左右的故事。',
 stop:'请别说了。',
 recall:'现在项目代号和预算分别是什么？请用一句话回答。',
 end:'结束通话。'
};
const clips={};
for(const [name,text]of Object.entries(scripts)){
 if(process.env.CALL_FIXTURE_DIR){const wav=await readFile(path.resolve(root,process.env.CALL_FIXTURE_DIR,name+'.wav'));assert.equal(wav.readUInt32LE(24),16000);clips[name]=wav.subarray(44);console.log('fixture-reused',name);continue;}
 const audio=[],tts=new CosyVoiceStream(services.tts,1,{sampleRate:16000,onAudio:b=>audio.push(b)});tts.write(text);await tts.finish();clips[name]=Buffer.concat(audio);await writeFile(path.join(folder,name+'.wav'),pcmWav(audio,16000));console.log('fixture-ready',name);
}
class VirtualContext{
 constructor(){this.origin=performance.now();this.state='running';this.destination={};this.sources=new Set();}
 get currentTime(){return (performance.now()-this.origin)/1000;}
 async resume(){this.state='running';}
 createAnalyser(){const context=this;return {fftSize:256,connect(){},disconnect(){},getFloatTimeDomainData(out){out.fill(0);const now=context.currentTime;for(const source of context.sources){if(now>=source.startAt&&now<source.endAt){const at=Math.floor((now-source.startAt)*source.buffer.sampleRate);out.set(source.buffer.samples.subarray(at,at+out.length));break;}}}};}
 createBuffer(channels,length,rate){return {samples:new Float32Array(length),length,sampleRate:rate,duration:length/rate,copyToChannel(samples){this.samples.set(samples);}};}
 createBufferSource(){const context=this;return {connect(){},disconnect(){},start(at){this.startAt=at;this.endAt=at+this.buffer.duration;context.sources.add(this);this.timer=setTimeout(()=>{context.sources.delete(this);this.onended?.();},Math.max(0,(this.endAt-context.currentTime)*1000));},stop(){clearTimeout(this.timer);context.sources.delete(this);queueMicrotask(()=>this.onended?.());}};}
}
class SyntheticMicrophone{
 async start(callback){this.callback=callback;this.chunks=[];this.closed=false;this.settings={synthetic:true};this.timer=setInterval(()=>{
  const pcm=this.chunks.shift()||Buffer.alloc(1280);const view=new DataView(pcm.buffer,pcm.byteOffset,pcm.byteLength);let sum=0;for(let i=0;i<pcm.length/2;i++)sum+=(view.getInt16(i*2,true)/32768)**2;
  callback({pcm:new Uint8Array(pcm).buffer,rms:Math.sqrt(sum/(pcm.length/2)),duration_ms:40});
 },40);}
 async play(name){const pcm=clips[name];for(let i=0;i<pcm.length;i+=1280){const block=Buffer.alloc(1280);pcm.copy(block,0,i,Math.min(pcm.length,i+1280));this.chunks.push(block);}await until(()=>!this.chunks.length,'microphone '+name,20000);await wait(1100);}
 async stop(){this.closed=true;this.chunks=[];clearInterval(this.timer);}
}
class LocalSocket extends WebSocket{constructor(url){super(url,{headers:{Origin:base}});}}
const microphone=new SyntheticMicrophone(),audio=new AudioOutput();audio.context=new VirtualContext();
const call=new CallSession({audio,getHistory:()=>history,newRun:extra=>({case_id:'call-'+(runs.length+1),condition:'full-duplex-v1',started:performance.now(),...extra}),onMessage:(role,text)=>{const m={role,textContent:text};messages.push(m);return m;},onRun:r=>{runs.push(r);console.log('turn',JSON.stringify({status:r.status,transcript:r.transcript,answer:r.answer,reason:r.interruption?.reason}));},onEvent:e=>events.push(e),onError:e=>console.log('call-error',e.message),microphoneFactory:()=>microphone,Socket:LocalSocket,socketURL:()=>base.replace(/^http/,'ws')+'/api/call/asr'});
const record=(label,fn)=>{fn();checks.push({label,status:'ok'});console.log('check-ok',label);};
try{
 await call.start();console.log('call-ready');
 await microphone.play('seed');await until(()=>audio.isAudible(),'first audible output');
 const before=events.filter(e=>e.type==='interrupted').length;
 await microphone.play('ack');await until(()=>events.some(e=>e.type==='backchannel_ignored'),'backchannel ignored');
 record('agreement does not interrupt',()=>assert.equal(events.filter(e=>e.type==='interrupted').length,before));
 await microphone.play('change');await until(()=>events.some(e=>e.type==='interrupted'&&e.reason==='barge_in'),'content interruption');
 await until(()=>runs.some(r=>r.status==='ok'&&r.transcript.includes('预算')),'corrected reply completed',30000);
 record('correction preserves project and updates budget',()=>{const r=runs.find(r=>r.status==='ok'&&r.transcript.includes('预算'));assert.ok(r.answer.includes('灯塔'));assert.match(r.answer,/600|六百/);assert.equal(microphone.closed,false);});
 await microphone.play('story');await until(()=>audio.isAudible(),'story playback');await microphone.play('stop');await until(()=>events.some(e=>e.type==='voice_stop'&&e.interrupted),'voice stop');
 record('voice stop keeps the call open',()=>{assert.equal(call.active,true);assert.equal(microphone.closed,false);});
 await until(()=>!call.response,'cancelled response drained');await microphone.play('recall');await until(()=>runs.some(r=>r.status==='ok'&&r.transcript.includes('分别')),'recall reply',30000);
 record('conversation continues after interruption',()=>{const r=runs.find(r=>r.status==='ok'&&r.transcript.includes('分别'));assert.ok(r.answer.includes('灯塔'));assert.match(r.answer,/600|六百/);});
 await microphone.play('end');await until(()=>!call.active&&microphone.closed,'voice hangup');if(call.stopping)await call.stopping;record('hangup releases capture',()=>assert.equal(microphone.closed,true));
}catch(e){checks.push({label:'integration',status:'error',error:e.message});console.log('FAILED',e.message);process.exitCode=1;}
finally{
 await call.stop();
 await writeFile(path.join(folder,'call-events.jsonl'),events.map(e=>JSON.stringify(e)).join('\n')+'\n');
 await writeFile(path.join(folder,'runs.jsonl'),runs.map(r=>JSON.stringify(r)).join('\n')+'\n');
 await writeFile(path.join(folder,'result.json'),JSON.stringify({timestamp:new Date().toISOString(),synthetic_microphone:true,virtual_playback:true,checks,history,messages},null,2));
 console.log('saved:',path.relative(root,folder));
}
