// Real API check for both TTS paths. Writes only generated speech to ignored benchmark/runs/.
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {config,synthesize} from '../../src/providers.mjs';
import {CosyVoiceStream} from '../../src/streaming.mjs';
import {pcmWav} from '../../public/stream-utils.js';

const tts=config().tts;
if(tts.kind!=='dashscope-tts'||!tts.key||!tts.model||!tts.voice)throw Error('百炼 TTS 配置不完整');
const sentence='博士，请坐。我们先把今天需要解决的问题说清楚。';
const folder=join('experiments','runs',`voice-${Date.now()}`);
await mkdir(folder,{recursive:true});

const whole=await synthesize(tts,sentence);
await writeFile(join(folder,'whole.wav'),Buffer.from(whole.audio_base64,'base64'));

const chunks=[];
const stream=new CosyVoiceStream(tts,1,{onAudio:bytes=>chunks.push(bytes)});
stream.write(sentence);
const metrics=await stream.finish();
if(!chunks.length||!metrics.audio_bytes)throw Error('流式音色未返回音频');
await writeFile(join(folder,'stream.wav'),pcmWav(chunks));
await writeFile(join(folder,'result.json'),JSON.stringify({model:tts.model,voice:tts.voice,text:sentence,whole_bytes:Buffer.from(whole.audio_base64,'base64').length,stream:metrics},null,2)+'\n');
console.log(JSON.stringify({folder,whole_bytes:Buffer.from(whole.audio_base64,'base64').length,stream_bytes:metrics.audio_bytes,stream_chunks:metrics.audio_chunks}));
