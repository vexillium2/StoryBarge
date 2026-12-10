// AudioContext runs this graph at 16 kHz; its output stays silent.
class ContinuousPCMProcessor extends AudioWorkletProcessor{
 constructor(){super();this.frame=new Float32Array(640);this.used=0;}
 process(inputs){
  const input=inputs[0]?.[0],length=input?.length||128;
  for(let i=0;i<length;i++){
   this.frame[this.used++]=input?.[i]||0;
   if(this.used===640){
    const pcm=new Int16Array(640);let sum=0;
    for(let j=0;j<640;j++){const v=Math.max(-1,Math.min(1,this.frame[j]));pcm[j]=Math.round(v*(v<0?32768:32767));sum+=v*v;}
    this.port.postMessage({pcm:pcm.buffer,rms:Math.sqrt(sum/640),duration_ms:40},[pcm.buffer]);this.used=0;
   }
  }
  return true;
 }
}
registerProcessor('continuous-pcm',ContinuousPCMProcessor);
