import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
test('worklet emits 40ms PCM16 frames, preserves frame boundaries and continues through silence',async()=>{
 const events=[];let Processor;
 const source=await readFile(new URL('../public/call-worklet.js',import.meta.url),'utf8');
 vm.runInNewContext(source,{AudioWorkletProcessor:class{constructor(){this.port={postMessage:e=>events.push(e)};}},registerProcessor:(name,constructor)=>{assert.equal(name,'continuous-pcm');Processor=constructor;},Float32Array,Int16Array,Math});
 const processor=new Processor();for(let i=0;i<10;i++)processor.process([[new Float32Array(128).fill(.25)]]);
 assert.equal(events.length,2);assert.equal(events[0].pcm.byteLength,1280);assert.equal(events[0].duration_ms,40);assert.equal(events[0].rms,.25);assert.equal(new Int16Array(events[0].pcm)[0],8192);
 for(let i=0;i<5;i++)processor.process([]);assert.equal(events.length,3);assert.equal(events[2].rms,0);assert.ok([...new Int16Array(events[2].pcm)].every(x=>x===0));
});
