import {jsonLines,PCM16Decoder,pcmWav} from './stream-utils.js';
import {analyzeSpectralViseme,neutralViseme} from './viseme.js';
export class AudioOutput {
 constructor(){this.context=null;this.source=null;this.sources=new Set();this.analyser=null;this.freqBytes=null;this.visemeState=neutralViseme();this.request=null;this.generation=0;this.cancelPlayback=null;this.ledger=[];this.sentences=new Map();this.playbackStopped=true;this.stoppedSamples=0;}
 async unlock(){this.context??=new AudioContext();if(this.context.state!=='running')await this.context.resume();}
 level(){if(!this.analyser)return 0;const a=new Float32Array(this.analyser.fftSize);this.analyser.getFloatTimeDomainData(a);return Math.min(1,Math.sqrt(a.reduce((s,v)=>s+v*v,0)/a.length)*7);}
 viseme(dtSec=1/60){if(!this.analyser||!this.isPlaying()){this.visemeState=neutralViseme();return this.visemeState;}const rms=this.level();if(!this.freqBytes||this.freqBytes.length!==this.analyser.frequencyBinCount)this.freqBytes=new Uint8Array(this.analyser.frequencyBinCount);this.analyser.getByteFrequencyData(this.freqBytes);this.visemeState=analyzeSpectralViseme(this.freqBytes,this.context?.sampleRate||48000,rms,this.visemeState,dtSec);return this.visemeState;}
 isPlaying(){const now=this.context?.currentTime;return !this.playbackStopped&&this.context?.state==='running'&&this.ledger.some(s=>now>=s.start&&now<s.end);}
 isAudible(){return this.isPlaying()&&this.level()>.01;}
 playedSamples(){if(this.playbackStopped)return this.stoppedSamples;const now=this.context?.currentTime||0;let n=0;for(const s of this.ledger){if(now>=s.end)n=s.offset+s.length;else if(now>=s.start){n=s.offset+Math.min(s.length,Math.floor((now-s.start)*s.rate));break;}else break;}return n;}
 heardText(){const played=this.playedSamples();return [...this.sentences.values()].filter(s=>s.end_sample!=null&&s.end_sample<=played).sort((a,b)=>a.index-b.index).map(s=>s.text).join('');}
 playedAudioMs(){const last=this.ledger.at(-1);return last?(this.playedSamples()/last.rate)*1000:0;}
 synthesizedAudioMs(){const last=this.ledger.at(-1);return last?((last.offset+last.length)/last.rate)*1000:0;}
 discardedAudioMs(){const last=this.ledger.at(-1);return last?Math.max(0,(last.offset+last.length-this.playedSamples())/last.rate*1000):0;}
 resetLedger(){this.ledger=[];this.sentences=new Map();this.playbackStopped=false;this.stoppedSamples=0;}
 stop(){this.stoppedSamples=this.playedSamples();this.playbackStopped=true;this.generation++;this.request?.abort();this.request=null;this.cancelPlayback?.();this.cancelPlayback=null;try{this.source?.stop();}catch{}for(const source of this.sources){try{source.stop();}catch{}}this.sources.clear();this.source=null;this.analyser=null;this.freqBytes=null;this.visemeState=neutralViseme();}
 async stream(messages,rate,onEvent,onStart,{canStartPlayback=()=>true,language='zh',voice=null,instruction=null}={}){
  this.stop();this.resetLedger();this.lastBlob=null;const generation=this.generation;await this.unlock();
  if(generation!==this.generation)throw new DOMException('已取消','AbortError');
  const control=new AbortController();this.request=control;
  const analyser=this.context.createAnalyser();analyser.fftSize=512;analyser.smoothingTimeConstant=0.45;analyser.connect(this.context.destination);this.analyser=analyser;this.freqBytes=new Uint8Array(analyser.frequencyBinCount);
  let endTime=0,begun=false,done=false,firstPcmSeen=false,bytesTotal=0,chunks=0,underruns=0,maxGap=0,peakBuffer=0,metrics={},sampleRate=24000,sampleOffset=0;
  const pcm=new PCM16Decoder(),raw=[],playbacks=[];
  const cancelled=new Promise((_,reject)=>{this.cancelPlayback=()=>reject(new DOMException('播放已取消','AbortError'));});cancelled.catch(()=>{});
  try{
   const r=await fetch('/api/chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages,rate,language,...(voice?{voice}:{}),...(instruction?{instruction}:{})}),signal:control.signal});
   if(!r.ok){const data=await r.json();throw Error(data.error||'流式请求失败');}
   for await(const event of jsonLines(r.body)){
    if(generation!==this.generation)throw new DOMException('已取消','AbortError');
    if(event.type==='error'){const e=Error(event.error);e.stage=event.stage;e.status=event.status;throw e;}
    if(event.type==='meta'){if(event.encoding!=='pcm_s16le'||event.channels!==1)throw Error('不支持的流式音频格式');sampleRate=event.sample_rate;}
    if(event.type==='audio'){
     if(!firstPcmSeen){firstPcmSeen=true;onEvent?.({type:'first_pcm_received'});}
     while(!begun&&!canStartPlayback()){control.signal.throwIfAborted();await new Promise(resolve=>setTimeout(resolve,20));}control.signal.throwIfAborted();
     const bytes=Uint8Array.from(atob(event.audio_base64),c=>c.charCodeAt(0));bytesTotal+=bytes.length;if(bytesTotal>30*1024*1024)throw Error('音频流过大');raw.push(bytes);chunks++;
     const samples=pcm.decode(bytes);if(!samples.length)continue;
     const buffer=this.context.createBuffer(1,samples.length,sampleRate);buffer.copyToChannel(samples,0);
     const source=this.context.createBufferSource();source.buffer=buffer;source.connect(analyser);this.sources.add(source);
     const now=this.context.currentTime;
     const start=begun?Math.max(endTime,now+.005):now+.08;
     if(begun&&start-endTime>.008){underruns++;maxGap=Math.max(maxGap,(start-endTime)*1000);}
     endTime=start+buffer.duration;peakBuffer=Math.max(peakBuffer,(endTime-now)*1000);
     this.ledger.push({start,end:endTime,offset:sampleOffset,length:samples.length,rate:sampleRate});sampleOffset+=samples.length;
     playbacks.push(new Promise(resolve=>{source.onended=()=>{this.sources.delete(source);source.disconnect();resolve();};}));source.start(start);
     if(!begun){begun=true;onStart?.({scheduled_delay_ms:(start-now)*1000});}
    }else{
     if(event.type==='sentence'&&Number.isInteger(event.index)){
      const sentence=this.sentences.get(event.index)||{index:event.index,text:event.text};if(event.text)sentence.text=event.text;
      sentence[event.phase==='sentence-end'?'end_sample':'start_sample']=event.sample_offset;this.sentences.set(event.index,sentence);
     }
     onEvent?.(event);
     if(event.type==='done'){metrics=event;done=true;}
    }
   }
   if(!done)throw Error('流式连接提前结束，未收到完成事件');
   if(!begun)throw Error('流式服务没有返回可播放音频');pcm.finish();
   await Promise.race([Promise.all(playbacks),cancelled]);
   if(generation!==this.generation)throw new DOMException('已取消','AbortError');
   this.lastBlob=new Blob([pcmWav(raw,sampleRate)],{type:'audio/wav'});
   return {...metrics,playback_audio_chunks:chunks,buffer_underruns:underruns,max_playback_gap_ms:maxGap,peak_buffered_audio_ms:peakBuffer,startup_buffer_ms:80};
  }catch(e){control.abort();for(const source of this.sources){try{source.stop();}catch{}}this.sources.clear();throw e;}
  finally{if(generation===this.generation){this.cancelPlayback=null;this.request=null;this.analyser=null;}analyser.disconnect();}
 }
 async speak(text,rate,onStart,language='zh'){
  this.stop();this.resetLedger();const generation=this.generation;await this.unlock();this.request=new AbortController();
  const r=await fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,rate,language}),signal:this.request.signal});const data=await r.json();if(!r.ok)throw Error(data.error||'语音合成失败');
  const bytes=Uint8Array.from(atob(data.audio_base64),c=>c.charCodeAt(0));this.lastBlob=new Blob([bytes],{type:data.mime});const audio=await this.context.decodeAudioData(bytes.buffer.slice(0));
  if(generation!==this.generation)throw new DOMException('播放已取消','AbortError');
  const source=this.context.createBufferSource(),analyser=this.context.createAnalyser();source.buffer=audio;analyser.fftSize=512;analyser.smoothingTimeConstant=0.45;source.connect(analyser);analyser.connect(this.context.destination);this.source=source;this.analyser=analyser;this.freqBytes=new Uint8Array(analyser.frequencyBinCount);
  const metrics={tts_generation_ms:data.tts_generation_ms,audio_duration_ms:audio.duration*1000,usage:data.usage};
  this.ledger.push({start:this.context.currentTime,end:this.context.currentTime+audio.duration,offset:0,length:audio.length,rate:audio.sampleRate});
  await new Promise((resolve,reject)=>{this.cancelPlayback=()=>reject(new DOMException('播放已取消','AbortError'));source.onended=()=>{this.source=null;this.analyser=null;this.cancelPlayback=null;resolve();};source.start();onStart?.(metrics);});
  return metrics;
 }
}

export class Recorder {
 constructor(){this.stream=null;this.context=null;this.node=null;this.frames=[];this.recording=false;}
 async start(){
  this.frames=[];
  try{
   this.stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,channelCount:1}});
   this.context=new AudioContext();await this.context.audioWorklet.addModule('/recorder-worklet.js');
   this.node=new AudioWorkletNode(this.context,'recorder');this.node.port.onmessage=e=>this.frames.push(e.data);
   this.input=this.context.createMediaStreamSource(this.stream);this.input.connect(this.node);this.node.connect(this.context.destination);await this.context.resume();this.recording=true;
  }catch(e){await this.cleanup();throw e;}
 }
 async cleanup(){this.recording=false;this.stream?.getTracks().forEach(t=>t.stop());this.node?.disconnect();this.input?.disconnect();if(this.context&&this.context.state!=='closed')await this.context.close();}
 async stop(){
  if(!this.recording)throw Error('录音未开始');const rate=this.context.sampleRate;await this.cleanup();
  const length=this.frames.reduce((n,a)=>n+a.length,0);if(length<rate*.15)throw Error('录音太短，请至少说半秒钟');
  const src=new Float32Array(length);let cursor=0;for(const a of this.frames){src.set(a,cursor);cursor+=a.length;}
  const offline=new OfflineAudioContext(1,Math.ceil(length*16000/rate),16000),buf=offline.createBuffer(1,length,rate);buf.copyToChannel(src,0);const node=offline.createBufferSource();node.buffer=buf;node.connect(offline.destination);node.start();const pcm=(await offline.startRendering()).getChannelData(0);
  const raw=new ArrayBuffer(44+pcm.length*2),view=new DataView(raw);const str=(p,s)=>[...s].forEach((c,i)=>view.setUint8(p+i,c.charCodeAt(0)));str(0,'RIFF');view.setUint32(4,raw.byteLength-8,true);str(8,'WAVE');str(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);str(36,'data');view.setUint32(40,pcm.length*2,true);pcm.forEach((v,i)=>view.setInt16(44+i*2,Math.max(-1,Math.min(1,v))*32767,true));
  return new Blob([raw],{type:'audio/wav'});
 }
}
