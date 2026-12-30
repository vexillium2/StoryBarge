import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {config,publicConfig,recognize,synthesize,chat,ApiError} from '../src/providers.mjs';
import {synthesizeCosyVoiceStream,weightedInstructionLength,validateCosyVoiceInstruction} from '../src/streaming.mjs';
const c={url:'https://example.invalid/api',key:'secret-test',model:'fixture',voice:'fixture',kind:'openai'};
test('public config never includes keys, and TTS requires voice',()=>{
 const cfg=config({HOSTED_API_KEY:'private',ASR_URL:'https://example.invalid',ASR_MODEL:'asr'});const p=publicConfig(cfg);
 assert.equal(p.asr.ready,true);assert.equal(p.tts.ready,false);assert.ok(!JSON.stringify(p).includes('private'));
});
test('ASR multipart preserves WAV bytes and parses transcript',async()=>{
 const r=await recognize(c,Buffer.from('fixture'),async(url,init)=>{assert.equal(init.headers.Authorization,'Bearer secret-test');assert.equal(init.body.get('model'),'fixture');assert.equal(await init.body.get('file').text(),'fixture');return Response.json({text:'你好'});});assert.equal(r.text,'你好');
});
test('DashScope ASR sends data URI and parses native result',async()=>{
 const r=await recognize({...c,kind:'dashscope-asr'},Buffer.from('test'),async(url,init)=>{assert.ok(JSON.parse(init.body).input.messages[0].content[0].audio.startsWith('data:audio/wav;base64,'));return Response.json({output:{choices:[{message:{content:[{text:'测试'}]}}]}});});assert.equal(r.text,'测试');
});
test('upstream failure reports status without exposing error body',async()=>{
 await assert.rejects(recognize(c,Buffer.from('x'),async()=>new Response('secret-test',{status:401})),e=>e.message.includes('401')&&!e.message.includes('secret-test'));
});
test('Qwen Audio ASR uses input_audio and parses output.text',async()=>{
 const r=await recognize({...c,kind:'dashscope-asr',model:'qwen-audio-3.1-asr-flash'},Buffer.from('test'),async(url,init)=>{
  const payload=JSON.parse(init.body);assert.equal(payload.parameters.format,'wav');
  assert.deepEqual(payload.input.messages[0].content,[{type:'input_audio',input_audio:{data:'data:audio/wav;base64,dGVzdA=='}}]);
  return Response.json({output:{text:'新版测试'}});
 });assert.equal(r.text,'新版测试');
});
test('structured diagnostics redact credentials and URLs',async()=>{
 await assert.rejects(chat(c,[],async()=>Response.json({error:{code:'InvalidParameter',message:'secret-test https://example.invalid/private'}},{status:400})),e=>e.message.includes('InvalidParameter')&&!e.message.includes('secret-test')&&!e.message.includes('example.invalid'));
});
test('empty model answer is rejected',async()=>{
 await assert.rejects(chat(c,[{role:'user',content:'hello'}],async()=>Response.json({choices:[{message:{content:''}}]})),/有效文本/);
});
test('thinking preference is explicit, optional, and included in benchmark metadata',async()=>{
 const cfg=config({LLM_ENABLE_THINKING:'false'});assert.equal(publicConfig(cfg).llm.enable_thinking,false);
 await chat({...c,...cfg.llm,url:c.url,key:c.key,model:c.model},[],async(url,init)=>{
  assert.equal(JSON.parse(init.body).enable_thinking,false);return Response.json({choices:[{message:{content:'你好'}}]});
 });
 await chat(c,[],async(url,init)=>{assert.equal(Object.hasOwn(JSON.parse(init.body),'enable_thinking'),false);return Response.json({choices:[{message:{content:'你好'}}]});});
});
test('English chat prompt and voice choice are passed to providers',async()=>{
 await chat(c,[{role:'user',content:'Hello'}],async(url,init)=>{const payload=JSON.parse(init.body);assert.match(payload.messages[0].content,/only in natural English/);return Response.json({choices:[{message:{content:'Hello there.'}}]});},'en');
 await synthesize({...c,voice_en:'english-voice'},'Hello',1,async(url,init)=>{assert.equal(JSON.parse(init.body).voice,'english-voice');return new Response(Buffer.alloc(80));},'en');
});
test('binary TTS preserves audio payload',async()=>{
 const wav=Buffer.alloc(80,1);const r=await synthesize(c,'你好',1,async(url,init)=>{assert.equal(JSON.parse(init.body).response_format,'wav');return new Response(wav);});assert.deepEqual(Buffer.from(r.audio_base64,'base64'),wav);
});
test('native TTS downloads audio without forwarding key',async()=>{
 let n=0;const r=await synthesize({...c,kind:'dashscope-tts'},'你好',1,async(url,init)=>{n++;if(n===1)return Response.json({output:{audio:{url:'https://audio.example.invalid/a.wav'}}});assert.equal(init.headers,undefined);return new Response(Buffer.alloc(80));});assert.equal(Buffer.from(r.audio_base64,'base64').length,80);assert.equal(n,2);
});
test('hosted WAV placeholder lengths are replaced with actual lengths',async()=>{
 const wav=Buffer.alloc(84);wav.write('RIFF',0);wav.writeUInt32LE(0x7fffffbf,4);wav.write('WAVE',8);wav.write('fmt ',12);wav.write('data',36);wav.writeUInt32LE(0x7fffff9b,40);
 const r=await synthesize({...c,kind:'dashscope-tts'},'你好',1,async()=>Response.json({output:{audio:{data:wav.toString('base64')}}}));
 const fixed=Buffer.from(r.audio_base64,'base64');assert.equal(fixed.readUInt32LE(4),76);assert.equal(fixed.readUInt32LE(40),40);
});
test('missing credentials fail before network',async()=>{
 await assert.rejects(recognize({...c,key:''},Buffer.from('x'),()=>{throw Error('unexpected network');}),/未配置/);
});
test('synthesizeCosyVoiceStream collects PCM frames into valid 24kHz WAV with voice override',async()=>{
 const pcm1=Buffer.from([0,0,0,64]),pcm2=Buffer.from([0,192,1,0]),seen=[];
 class MockCosySocket extends EventEmitter{
  constructor(url,options){super();this.url=url;this.options=options;this.commands=[];seen.push(this);queueMicrotask(()=>this.emit('open'));}
  send(raw){
   const ev=JSON.parse(raw);this.commands.push(ev);
   const reply=(event,extra={})=>this.emit('message',Buffer.from(JSON.stringify({header:{task_id:ev.header.task_id,event},...extra})),false);
   if(ev.header.action==='run-task')queueMicrotask(()=>reply('task-started'));
   if(ev.header.action==='continue-task'){this.emit('message',pcm1,true);this.emit('message',pcm2,true);}
   if(ev.header.action==='finish-task')queueMicrotask(()=>reply('task-finished',{payload:{usage:{characters:11}}}));
  }
  close(){this.emit('close');}
  terminate(){this.emit('close');}
 }
 const cosyCfg={...c,kind:'dashscope-tts',url:'https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer',model:'cosyvoice-v3-flash',voice:'cosyvoice-clone-override'};
 const res=await synthesizeCosyVoiceStream(cosyCfg,'《投资人》测试。',1.1,{sampleRate:24000,WebSocketClass:MockCosySocket});
 const sock=seen[0];
 assert.equal(sock.url,'wss://dashscope.aliyuncs.com/api-ws/v1/inference');
 assert.equal(sock.options.headers.Authorization,'Bearer secret-test');
 assert.equal(sock.commands[0].payload.model,'cosyvoice-v3-flash');
 assert.equal(sock.commands[0].payload.parameters.voice,'cosyvoice-clone-override');
 assert.equal(sock.commands[0].payload.parameters.sample_rate,24000);
 assert.equal(sock.commands[0].payload.parameters.rate,1.1);
 assert.equal(sock.commands[1].payload.input.text,'《投资人》测试。');
 assert.equal(res.mime,'audio/wav');
 assert.deepEqual(res.usage,{characters:11});
 assert.equal(typeof res.tts_generation_ms,'number');
 const wav=Buffer.from(res.audio_base64,'base64');
 assert.equal(wav.subarray(0,4).toString('ascii'),'RIFF');
 assert.equal(wav.subarray(8,12).toString('ascii'),'WAVE');
 assert.equal(wav.subarray(12,16).toString('ascii'),'fmt ');
 assert.equal(wav.readUInt32LE(24),24000);
 assert.equal(wav.subarray(36,40).toString('ascii'),'data');
 assert.equal(wav.readUInt32LE(4),44);
 assert.equal(wav.readUInt32LE(40),8);
 assert.deepEqual(wav.subarray(44),Buffer.concat([pcm1,pcm2]));
});
test('synthesizeCosyVoiceStream rejects empty audio and task-failed without leaking secrets',async()=>{
 const cosyCfg={...c,kind:'dashscope-tts',url:'https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer',model:'cosyvoice-v3-flash',voice:'cosyvoice-test'};
 class EmptyAudioSocket extends EventEmitter{
  constructor(){super();queueMicrotask(()=>this.emit('open'));}
  send(raw){
   const ev=JSON.parse(raw),reply=event=>this.emit('message',Buffer.from(JSON.stringify({header:{task_id:ev.header.task_id,event}})),false);
   if(ev.header.action==='run-task')queueMicrotask(()=>reply('task-started'));
   if(ev.header.action==='finish-task')queueMicrotask(()=>reply('task-finished'));
  }
  close(){this.emit('close');}
  terminate(){this.emit('close');}
 }
 await assert.rejects(
  synthesizeCosyVoiceStream(cosyCfg,'试听片段',1,{WebSocketClass:EmptyAudioSocket}),
  e=>e instanceof ApiError&&e.stage==='tts'&&/未返回音频/.test(e.message)&&!e.message.includes('secret-test')
 );
 class FailedSocket extends EventEmitter{
  constructor(){super();queueMicrotask(()=>this.emit('open'));}
  send(raw){
   const ev=JSON.parse(raw);
   if(ev.header.action==='run-task')queueMicrotask(()=>this.emit('message',Buffer.from(JSON.stringify({header:{task_id:ev.header.task_id,event:'task-failed',error_code:'BadVoice:secret-test'}})),false));
  }
  close(){this.emit('close');}
  terminate(){this.emit('close');}
 }
 await assert.rejects(
  synthesizeCosyVoiceStream(cosyCfg,'试听片段',1,{WebSocketClass:FailedSocket}),
  e=>e instanceof ApiError&&e.stage==='tts'&&e.message.includes('BadVoice')&&!e.message.includes('secret-test')
 );
 await assert.rejects(
  synthesizeCosyVoiceStream({...cosyCfg,voice:''},'试听片段',1,{WebSocketClass:()=>{throw Error('unexpected socket');}}),
  e=>e instanceof ApiError&&e.status===503&&e.stage==='tts'
 );
});
test('weightedInstructionLength & CosyVoiceStream forward optional instruction without affecting baseline',async()=>{
 assert.equal(weightedInstructionLength('你说话的情感是sad。'),19);
 assert.equal(validateCosyVoiceInstruction('   '),null);
 assert.throws(()=>validateCosyVoiceInstruction('哈'.repeat(51)),e=>e instanceof ApiError&&e.status===400);

 const cmds=[];
 class InstructSocket extends EventEmitter{
  constructor(){super();queueMicrotask(()=>this.emit('open'));}
  send(raw){
   const ev=JSON.parse(raw);cmds.push(ev);
   const reply=(event,extra={})=>this.emit('message',Buffer.from(JSON.stringify({header:{task_id:ev.header.task_id,event},...extra})),false);
   if(ev.header.action==='run-task')queueMicrotask(()=>reply('task-started'));
   if(ev.header.action==='continue-task')this.emit('message',Buffer.from([1,2,3,4]),true);
   if(ev.header.action==='finish-task')queueMicrotask(()=>reply('task-finished',{payload:{usage:{characters:4}}}));
  }
  close(){this.emit('close');}
  terminate(){this.emit('close');}
 }
 const cosyCfg={...c,kind:'dashscope-tts',url:'https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer',model:'cosyvoice-v3-flash',voice:'cosyvoice-test'};
 // 1. Without instruction: omitted completely (baseline clean)
 await synthesizeCosyVoiceStream(cosyCfg,'基线测试',1,{WebSocketClass:InstructSocket});
 assert.equal(Object.hasOwn(cmds[0].payload.parameters,'instruction'),false);
 assert.equal(Object.hasOwn(cmds[0].payload.parameters,'language_hints'),false);

 // 2. With instruction & languageHints: forwarded cleanly inside payload.parameters
 cmds.length=0;
 await synthesizeCosyVoiceStream(cosyCfg,'情绪测试',1,{instruction:'你现在说话的角色是一个旁白，你说话的情感是sad。',languageHints:['zh','en'],WebSocketClass:InstructSocket});
 assert.equal(cmds[0].payload.parameters.instruction,'你现在说话的角色是一个旁白，你说话的情感是sad。');
 assert.deepEqual(cmds[0].payload.parameters.language_hints,['zh']);
});
