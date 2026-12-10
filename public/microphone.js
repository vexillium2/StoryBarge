export class ContinuousMicrophone{
 constructor(){this.closed=false;}
 async start(onFrame){
  try{
   this.stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}});
   if(this.closed){this.stream.getTracks().forEach(t=>t.stop());throw new DOMException('已结束通话','AbortError');}
   // Browser resampling precedes the worklet; do not independently encode tiny WAV files.
   this.context=new AudioContext({sampleRate:16000});if(this.context.sampleRate!==16000)throw Error('浏览器无法创建16kHz收音，请使用支持 Web Audio 的浏览器');
   await this.context.audioWorklet.addModule('/call-worklet.js');if(this.closed)throw new DOMException('已结束通话','AbortError');
   this.node=new AudioWorkletNode(this.context,'continuous-pcm');this.node.port.onmessage=e=>{if(!this.closed)onFrame(e.data);};
   this.input=this.context.createMediaStreamSource(this.stream);this.input.connect(this.node);this.node.connect(this.context.destination);await this.context.resume();
   this.settings=this.stream.getAudioTracks()[0]?.getSettings()||{};
  }catch(e){await this.stop();throw e;}
 }
 async stop(){this.closed=true;this.stream?.getTracks().forEach(t=>t.stop());this.node?.disconnect();this.input?.disconnect();if(this.context&&this.context.state!=='closed')await this.context.close();}
}
