import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {RealtimeASR,realtimeConfig,publicRealtime} from '../src/realtime-asr.mjs';
const cfg={url:'wss://fixture.invalid/realtime?model=fixture',model:'fixture',key:'fixture-secret',kind:'dashscope-asr-realtime',region:'fixture'};
class FakeSocket extends EventEmitter{
 constructor(url,options){super();assert.equal(options.headers.Authorization,'Bearer fixture-secret');this.commands=[];queueMicrotask(()=>this.emit('open'));}
 send(raw){const event=JSON.parse(raw);this.commands.push(event);if(event.type==='session.update')queueMicrotask(()=>this.event({type:'session.updated'}));if(event.type==='session.finish')queueMicrotask(()=>this.event({type:'session.finished'}));}
 event(event){this.emit('message',Buffer.from(JSON.stringify(event)));}
 terminate(){this.emit('close');}close(){this.emit('close');}
}
test('realtime model has independent configuration and public metadata never includes credentials',()=>{
 const c=realtimeConfig({asr:{url:'https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/test',key:'private',region:'cn-beijing'}},{});
 assert.equal(new URL(c.url).pathname,'/api-ws/v1/realtime');assert.equal(new URL(c.url).searchParams.get('model'),'qwen3-asr-flash-realtime');assert.equal(publicRealtime(c).ready,true);assert.ok(!JSON.stringify(publicRealtime(c)).includes('private'));
});
test('ASR buffers startup PCM, configures ML VAD, forwards draft revisions and final text',async()=>{
 const events=[],asr=new RealtimeASR(cfg,{onEvent:e=>events.push(e),WebSocketClass:FakeSocket});asr.append(Buffer.from([0,0,1,0]));await asr.ready;
 assert.equal(asr.ws.commands[0].session.turn_detection.silence_duration_ms,400);assert.equal(asr.ws.commands[1].audio,'AAABAA==');
 asr.ws.event({type:'input_audio_buffer.speech_started',item_id:'one',audio_start_ms:0});
 asr.ws.event({type:'conversation.item.input_audio_transcription.text',item_id:'one',text:'预算',stash:'六百'});
 asr.ws.event({type:'conversation.item.input_audio_transcription.text',item_id:'one',text:'预算六百',stash:'元'});
 asr.ws.event({type:'conversation.item.input_audio_transcription.completed',item_id:'one',transcript:'预算六百元。'});
 assert.deepEqual(events.filter(e=>e.type==='transcript').map(e=>e.text),['预算六百','预算六百元']);assert.equal(events.at(-1).text,'预算六百元。');asr.finish();await Promise.resolve();assert.equal(events.at(-1).type,'finished');
});
test('ASR failure is explicit and closes its connection',async()=>{
 const events=[],asr=new RealtimeASR(cfg,{onEvent:e=>events.push(e),WebSocketClass:FakeSocket});await asr.ready;asr.ws.event({type:'error',error:{code:'InvalidModel',message:'fixture-secret'}});
 assert.equal(events.at(-1).type,'error');assert.ok(!events.at(-1).error.includes('fixture-secret'));assert.equal(asr.closed,true);
});
test('English realtime ASR sends English language in session update',async()=>{
 const asr=new RealtimeASR(cfg,{language:'en',WebSocketClass:FakeSocket});await asr.ready;
 assert.equal(asr.ws.commands[0].session.input_audio_transcription.language,'en');asr.close();
});
