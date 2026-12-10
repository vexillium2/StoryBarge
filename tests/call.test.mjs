import {test} from 'node:test';
import assert from 'node:assert/strict';
import {speechIntent,EnergyVAD,interruptionDecision} from '../public/call-policy.js';
import {CallSession,latencyBreakdown} from '../public/call-session.js';
import {AudioOutput} from '../public/audio.js';

const tick=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
class FakeAudio{
 constructor(){this.audible=false;this.calls=[];this.stops=0;}
 async unlock(){}
 isAudible(){return this.audible;}
 heardText(){return this.heard||'';}
 playedSamples(){return 24000;}
 discardedAudioMs(){return 500;}
 stream(history,rate,onEvent,onStart){return new Promise((resolve,reject)=>{this.calls.push({history,resolve,reject,onEvent,onStart});this.pending=reject;});}
 stop(){this.stops++;this.audible=false;this.pending?.(new DOMException('已取消','AbortError'));this.pending=null;}
 complete(text){const c=this.calls.at(-1);c.onEvent({type:'text',text});c.resolve({type:'done',answer:text});this.pending=null;this.audible=false;}
}
class FakeSocket{
 constructor(){this.readyState=1;this.bufferedAmount=0;this.sent=[];queueMicrotask(()=>this.onopen?.());}
 send(data){this.sent.push(data);if(typeof data==='string'&&JSON.parse(data).type==='start')queueMicrotask(()=>this.onmessage({data:JSON.stringify({type:'ready',model:'fixture-asr'})}));}
 close(){this.readyState=3;this.onclose?.();}
}
async function harness(interactionMode='barge_only',language='zh'){
 const h={now:0,history:[],runs:[],events:[],messages:[],audio:new FakeAudio(),mic:{closed:false,async start(onFrame){this.onFrame=onFrame;},async stop(){this.closed=true;}}};
 h.call=new CallSession({audio:h.audio,getHistory:()=>h.history,newRun:extra=>({started:h.now,...extra}),onMessage:(role,text)=>{const p={textContent:text,role};h.messages.push(p);return p;},onRun:r=>h.runs.push(r),onEvent:e=>h.events.push(e),microphoneFactory:()=>h.mic,Socket:FakeSocket,clock:()=>h.now,socketURL:()=> 'ws://fixture.invalid/call',interactionMode});
 await h.call.start({language});h.frame=(n=1)=>{for(let i=0;i<n;i++){h.now+=40;h.mic.onFrame({pcm:new ArrayBuffer(1280),rms:.03,duration_ms:40});}};
 h.quiet=(n=10)=>{for(let i=0;i<n;i++){h.now+=40;h.mic.onFrame({pcm:new ArrayBuffer(1280),rms:0,duration_ms:40});}};
 h.asr=(type,id,text)=>h.call.asrEvent({type,item_id:id,text});return h;
}
test('backchannels remain backchannels even when repeated; prefixes with new content do not',()=>{
 for(const text of ['嗯嗯，对，好的。','好好好好好','yes, okay','谢谢，继续'])assert.equal(speechIntent(text),'backchannel');
 assert.equal(speechIntent('嗯，对了，预算改成600元'),'content');assert.equal(speechIntent('请别说了'),'stop');assert.equal(speechIntent('结束通话'),'end_call');assert.equal(speechIntent('不要结束通话'),'content');
 assert.equal(speechIntent('请别说'),'control_prefix');
});
test('English acknowledgments, control commands and short content use English policy',()=>{
 for(const text of ['yeah, okay','uh-huh, right','I see','got it, thanks'])assert.equal(speechIntent(text,'en'),'backchannel');
 for(const text of ['yes, but change the budget','okay, I disagree','wait'])assert.equal(speechIntent(text,'en'),'content');
 assert.equal(speechIntent('please stop talking','en'),'stop');assert.equal(speechIntent('end the call','en'),'end_call');
 assert.equal(interruptionDecision({audible:true,serverSpeech:true,voicedMs:700,text:'wait',interruptMs:700,language:'en'}).interrupt,true);
 assert.equal(interruptionDecision({audible:true,serverSpeech:true,voicedMs:700,text:'yeah okay',interruptMs:700,language:'en'}).interrupt,false);
});
test('English call carries language, ignores agreement, stops speech and keeps listening',async()=>{
 const h=await harness('barge_only','en');assert.equal(JSON.parse(h.call.socket.sent[0]).language,'en');
 h.asr('transcript_final','one','Tell me a story');h.audio.audible=true;
 h.asr('speech_start','ack');h.asr('transcript','ack','yeah, right');h.frame(20);h.asr('transcript_final','ack','yeah, right');assert.equal(h.audio.stops,0);
 h.asr('speech_start','stop');h.asr('transcript','stop','please stop talking');assert.equal(h.audio.stops,1);h.asr('transcript_final','stop','please stop talking');assert.equal(h.call.active,true);
 await h.call.stop();
});
test('energy VAD produces one endpoint candidate after 400ms, without committing recognition',()=>{
 const vad=new EnergyVAD();let state;for(let i=0;i<15;i++)state=vad.push(.03,40,i*40);assert.equal(state.voiced_ms,600);
 for(let i=0;i<9;i++)assert.equal(vad.push(.001,40,600+i*40).ended,false);
 assert.equal(vad.push(.001,40,1000).ended,true);assert.equal(vad.push(.001,40,1040).ended,false);
 assert.equal(vad.push(.03,40,1080).voiced_ms,40);
});
test('five client clock boundaries add exactly to first audio time',()=>{
 const result=latencyBreakdown(100,250,600,850,930);
 assert.deepEqual(result.segments_ms,{asr:150,llm:350,tts:250,buffer:80});
 assert.equal(Object.values(result.segments_ms).reduce((sum,value)=>sum+value,0),result.ttfa_ms);
 assert.equal(latencyBreakdown(100,250,240,850,930),null);
});
test('call records additive latency from ASR final through scheduled playback',async()=>{
 const h=await harness();h.now=100;h.asr('transcript_final','one','请解释一下');
 const pending=h.audio.calls[0];h.now=250;pending.onEvent({type:'tts_input_started'});h.now=500;pending.onEvent({type:'first_pcm_received'});h.now=580;pending.onStart({scheduled_delay_ms:80});
 const breakdown=h.call.response.run.latency_breakdown;
 assert.deepEqual(breakdown.segments_ms,{asr:0,llm:150,tts:250,buffer:160});
 assert.equal(breakdown.ttfa_ms,h.call.response.run.e2e_first_audio_ms);await h.call.stop();
});
test('thinking and scheduled silence do not qualify as interruption',()=>{
 assert.equal(interruptionDecision({audible:false,serverSpeech:true,voicedMs:1500,text:'修改预算'}).interrupt,false);
 assert.equal(interruptionDecision({audible:true,serverSpeech:false,voicedMs:1500,text:'修改预算'}).interrupt,false);
 assert.equal(interruptionDecision({audible:true,serverSpeech:true,voicedMs:560,text:'修改预算'}).interrupt,false);
 assert.equal(interruptionDecision({audible:true,serverSpeech:true,voicedMs:600,text:'修改预算'}).interrupt,true);
 assert.equal(interruptionDecision({audible:true,serverSpeech:true,voicedMs:1000,text:'请'}).interrupt,false);
 assert.equal(interruptionDecision({audible:true,serverSpeech:true,voicedMs:1000,text:'请别说'}).interrupt,false);
});
test('repeated agreement never stops ongoing output and does not become an extra user turn',async()=>{
 const h=await harness();h.asr('transcript_final','question','请讲故事');h.audio.audible=true;
 h.asr('speech_start','ack');h.asr('transcript','ack','嗯嗯，对，好的');h.frame(30);h.asr('transcript_final','ack','嗯嗯，对，好的');
 assert.equal(h.audio.stops,0);assert.equal(h.call.queue.length,0);assert.ok(h.events.some(e=>e.type==='backchannel_ignored'));
 await h.call.stop();assert.equal(h.mic.closed,true);
});
test('continued input before playback is merged and never counted as a barge-in',async()=>{
 const h=await harness();h.asr('transcript_final','one','第一个问题');h.asr('speech_start','two');h.frame(20);h.asr('transcript_final','two','第二个问题');
 assert.equal(h.audio.stops,1);h.quiet();await tick();assert.equal(h.audio.calls.length,2);assert.equal(h.audio.calls[1].history.at(-1).content,'第一个问题\n第二个问题');assert.equal(h.events.some(e=>e.type==='interrupted'),false);
 await h.call.stop();
});
test('content interrupts audible playback, keeps the microphone alive and commits only heard text',async()=>{
 const h=await harness();h.asr('transcript_final','one','请讲故事');h.audio.audible=true;h.audio.heard='第一句已播放。';
 h.audio.calls[0].onEvent({type:'text',text:'第一句已播放。后面尚未播放。'});
 h.asr('speech_start','two');h.asr('transcript','two','请改成六百元');h.frame(15);
 assert.equal(h.audio.stops,1);assert.equal(h.mic.closed,false);assert.equal(h.call.active,true);await tick();
 assert.equal(h.runs[0].canceled_tts_audio_ms,500);assert.equal(h.runs[0].canceled_llm_tokens,null);assert.ok(h.runs[0].canceled_llm_chars>0);
 assert.ok(h.history.at(-1).content.includes('第一句已播放'));assert.ok(!h.history.at(-1).content.includes('后面尚未播放'));
 h.quiet();h.asr('transcript_final','two','请改成六百元');assert.equal(h.audio.calls.length,2);assert.equal(h.events.filter(e=>e.type==='interrupted').length,1);
 await h.call.stop();
});
test('turn-taking queues overlapping student speech until the current reply ends',async()=>{
 const h=await harness('turn_taking');h.asr('transcript_final','one','请讲第一步');h.audio.audible=true;
 h.asr('speech_start','two');h.asr('transcript','two','等等，第二步为什么乘三');h.frame(20);h.quiet();h.asr('transcript_final','two','等等，第二步为什么乘三');
 assert.equal(h.audio.stops,0);assert.equal(h.audio.calls.length,1);h.audio.complete('第一步已经讲完。');await tick();
 assert.equal(h.audio.calls.length,2);assert.equal(h.audio.calls[1].history.at(-1).content,'等等，第二步为什么乘三');
 await h.call.stop();
});
test('memory arm passes only the original goal and confirmed heard speech to the next reply',async()=>{
 const h=await harness('barge_memory');h.asr('transcript_final','one','请按步骤讲解？请说明单位与惩罚。');h.audio.audible=true;h.audio.heard='第一步已经讲完。';
 h.audio.calls[0].onEvent({type:'text',text:'第一步已经讲完。第二步要乘三。'});
 h.asr('speech_start','two');h.asr('transcript','two','等等，为什么要乘三');h.frame(15);await tick();
 assert.equal(h.call.pendingIntent.question,'请按步骤讲解？');assert.equal(h.call.pendingIntent.heard_checkpoint,'第一步已经讲完。');assert.ok(!h.history.at(-1).content.includes('第二步要乘三'));
 h.quiet();h.asr('transcript_final','two','等等，为什么要乘三');assert.equal(h.audio.calls.length,2);
 assert.ok(h.audio.calls[1].history.some(m=>m.role==='system'&&m.content.includes('第一步已经讲完')&&!m.content.includes('第二步要乘三')));
 await h.call.stop();
});
test('explicit voice stop bypasses the duration hold but keeps the call open',async()=>{
 const h=await harness();h.asr('transcript_final','one','请讲故事');h.audio.audible=true;h.asr('speech_start','stop');h.asr('transcript','stop','请别说了');
 assert.equal(h.audio.stops,1);await tick();h.asr('transcript_final','stop','请别说了');assert.equal(h.audio.calls.length,1);assert.equal(h.call.active,true);
 assert.ok(h.events.some(e=>e.type==='interrupted'&&e.reason==='voice_stop'));await h.call.stop();
});
test('end-call command closes the microphone, cancels output and sends finish',async()=>{
 const h=await harness();h.asr('transcript_final','one','请讲故事');h.asr('transcript_final','end','结束通话');await h.call.stopping;
 assert.equal(h.call.active,false);assert.equal(h.mic.closed,true);assert.equal(h.call.socket.readyState,3);assert.ok(h.call.socket.sent.some(x=>typeof x==='string'&&JSON.parse(x).type==='finish'));
});
test('playback clock excludes future buffers, gaps and cancelled sources; heard text uses completed sentences',()=>{
 const output=new AudioOutput();output.context={state:'running',currentTime:0};output.resetLedger();output.level=()=>1;
 output.ledger=[{start:.08,end:1.08,offset:0,length:24000,rate:24000},{start:2,end:3,offset:24000,length:24000,rate:24000}];
 output.sentences.set(0,{index:0,text:'第一句。',end_sample:24000});output.sentences.set(1,{index:1,text:'第二句。',end_sample:48000});
 assert.equal(output.isAudible(),false);output.context.currentTime=.5;assert.equal(output.isAudible(),true);assert.equal(output.heardText(),'');
 output.context.currentTime=1.5;assert.equal(output.isAudible(),false);assert.equal(output.heardText(),'第一句。');output.context.currentTime=2.5;output.stop();assert.equal(output.isAudible(),false);
 assert.equal(output.discardedAudioMs(),500);
 const frozen=output.playedSamples();output.context.currentTime=10;assert.equal(output.playedSamples(),frozen);assert.equal(output.heardText(),'第一句。');
});
test('voice_onset_to_stop_ms anchors to actual local speech onset when server_speech_start fires during silence',async()=>{
 const h=await harness('barge_only','en');h.asr('transcript_final','one','Tell the story.');h.audio.audible=true;
 // Server opens a new item while mic is still silent for 10 seconds (observed after backchannel_ignored).
 h.asr('speech_start','two');h.quiet(250);
 h.asr('transcript','two','Wait a second');h.frame(15);await tick();
 const ev=h.events.find(e=>e.type==='interrupted'&&e.reason==='barge_in');
 assert.ok(ev,'expected barge_in event');
 assert.ok(ev.voice_onset_to_stop_ms>=550&&ev.voice_onset_to_stop_ms<1200,`expected ~600ms stop latency, got ${ev.voice_onset_to_stop_ms}`);
 await h.call.stop();
});
