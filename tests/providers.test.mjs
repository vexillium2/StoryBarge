import {test} from 'node:test';
import assert from 'node:assert/strict';
import {config,publicConfig,recognize,synthesize,chat} from '../src/providers.mjs';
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
