import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {streamChat,CosyVoiceStream,streamTurn,ttsSocketURL} from '../src/streaming.mjs';
import {PCM16Decoder,pcmWav,jsonLines} from '../public/stream-utils.js';
const llm={url:'https://example.invalid/chat',key:'fixture-secret',model:'fixture',enable_thinking:false};
const tts={...llm,kind:'dashscope-tts',url:'https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer',voice:'fixture'};
const encoder=new TextEncoder();
function bytesStream(bytes,step=3){let at=0;return new ReadableStream({pull(c){if(at>=bytes.length){c.close();return;}c.enqueue(bytes.slice(at,at+=step));}});}
function sse(text='这是第一句话。',complete=true){return `: keepalive\r\n\r\ndata: ${JSON.stringify({id:'fixture',choices:[{delta:{content:text}}]})}\r\n\r\ndata: ${JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})}\n\ndata: ${JSON.stringify({choices:[],usage:{total_tokens:12}})}\n\n${complete?'data: [DONE]\n\n':''}`;}
class FakeSocket extends EventEmitter{
 static instances=[];
 constructor(url,options){super();this.commands=[];this.terminated=false;FakeSocket.instances.push(this);assert.equal(options.headers.Authorization,'Bearer fixture-secret');queueMicrotask(()=>this.emit('open'));}
 send(raw){const event=JSON.parse(raw);this.commands.push(event);const reply=(type,extra={})=>this.emit('message',Buffer.from(JSON.stringify({header:{task_id:event.header.task_id,event:type},...extra})),false);
  if(event.header.action==='run-task')queueMicrotask(()=>reply('task-started'));
  if(event.header.action==='continue-task')this.emit('message',Buffer.from([0,0,0,64,0,192]),true);
  if(event.header.action==='finish-task')queueMicrotask(()=>reply('task-finished',{payload:{usage:{characters:10}}}));
 }
 close(){this.emit('close');}terminate(){this.terminated=true;this.emit('close');}
}
test('SSE preserves fragmented UTF-8 and waits for the final usage chunk',async()=>{
 const events=[];for await(const e of streamChat(llm,[{role:'user',content:'hello'}],{fetcher:async(url,init)=>{
  const payload=JSON.parse(init.body);assert.equal(payload.stream,true);assert.equal(payload.enable_thinking,false);assert.equal(payload.stream_options.include_usage,true);
  return new Response(bytesStream(encoder.encode(sse())));
 }}))events.push(e);
 assert.equal(events[0].text,'这是第一句话。');assert.equal(events[1].answer,'这是第一句话。');assert.equal(events[1].llm_usage.total_tokens,12);
});
test('truncated LLM stream is an error even if some text was received',async()=>{
 await assert.rejects(async()=>{for await(const e of streamChat(llm,[],{fetcher:async()=>new Response(sse('部分文字',false))})){}},/意外结束/);
});
test('duplex TTS waits for task-started, uses one task ID, and drains audio after finish',async()=>{
 const chunks=[],session=new CosyVoiceStream(tts,.9,{WebSocketClass:FakeSocket,onAudio:b=>chunks.push(b)});
 session.write('第一段。');session.write('第二段。');const result=await session.finish(),socket=FakeSocket.instances.at(-1);
 assert.deepEqual(socket.commands.map(c=>c.header.action),['run-task','continue-task','finish-task']);
 assert.equal(socket.commands[1].payload.input.text,'第一段。第二段。');
 assert.equal(new Set(socket.commands.map(c=>c.header.task_id)).size,1);assert.equal(socket.commands[0].payload.parameters.format,'pcm');
 assert.equal(result.audio_chunks,1);assert.equal(chunks[0].length,6);assert.equal(result.tts_usage.characters,10);
});
test('cancellation terminates upstream TTS before task startup',async()=>{
 const control=new AbortController(),session=new CosyVoiceStream(tts,1,{signal:control.signal,WebSocketClass:FakeSocket});control.abort();
 await assert.rejects(session.done,{name:'AbortError'});assert.equal(FakeSocket.instances.at(-1).terminated,true);
});
test('TTS failure never resolves as a successful stream',async()=>{
 const session=new CosyVoiceStream(tts,1,{WebSocketClass:FakeSocket});
 session.ws.emit('message',Buffer.from(JSON.stringify({header:{task_id:session.task,event:'task-failed',error_code:'InvalidVoice'}})),false);
 await assert.rejects(session.done,/InvalidVoice/);assert.equal(session.ws.terminated,true);
});
test('pipeline sends PCM before LLM completion and forwards final metrics',async()=>{
 const events=[];await streamTurn({llm,tts},[{role:'user',content:'测试'}],1,e=>events.push(e),{WebSocketClass:FakeSocket,fetcher:async()=>new Response(bytesStream(encoder.encode(sse('第一句话已经准备好了。第二句。')),80))});
 assert.ok(events.findIndex(e=>e.type==='audio')<events.findIndex(e=>e.type==='llm_done'));
 assert.ok(events.findIndex(e=>e.type==='tts_input_started')<events.findIndex(e=>e.type==='audio'));
 assert.equal(events.at(-1).type,'done');assert.equal(events.at(-1).audio_chunks,1);assert.equal(events.at(-1).llm_usage.total_tokens,12);
});
test('PCM decoder preserves samples across odd-byte frame boundaries',()=>{
 const decoder=new PCM16Decoder(),bytes=Uint8Array.from([0,128,0,0,255,127]);
 const samples=[...decoder.decode(bytes.slice(0,1)),...decoder.decode(bytes.slice(1,5)),...decoder.decode(bytes.slice(5))];decoder.finish();
 assert.deepEqual(samples,[-1,0,32767/32768]);const wav=pcmWav([bytes.slice(0,1),bytes.slice(1)]);assert.equal(new DataView(wav.buffer).getUint32(40,true),6);assert.equal(new DataView(wav.buffer).getUint32(24,true),24000);
 const truncated=new PCM16Decoder();truncated.decode(bytes.slice(0,1));assert.throws(()=>truncated.finish(),/截断/);
});
test('NDJSON keeps adjacent audio/text frames separate when network chunks merge',async()=>{
 const events=[];for await(const e of jsonLines(bytesStream(encoder.encode('{"type":"text","text":"博士"}\n{"type":"done"}\n'),2)))events.push(e);
 assert.deepEqual(events,[{type:'text',text:'博士'},{type:'done'}]);
});
test('HTTP TTS URL derives a matching workspace socket; an explicit URL overrides it',()=>{
 assert.equal(ttsSocketURL(tts),'wss://workspace.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference');
 assert.equal(ttsSocketURL({...tts,ws_url:'wss://example.invalid/socket'}),'wss://example.invalid/socket');
});
