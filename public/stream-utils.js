// Incremental parsers shared by the browser and Node tests.
export async function* textLines(stream){
 const reader=stream.getReader(),decoder=new TextDecoder();let pending='';
 try{while(true){const {value,done}=await reader.read();pending+=done?decoder.decode():decoder.decode(value,{stream:true});let end;
  while((end=pending.indexOf('\n'))!==-1){yield pending.slice(0,end).replace(/\r$/,'');pending=pending.slice(end+1);}
  if(pending.length>2*1024*1024)throw Error('流式消息过大');
  if(done){if(pending)yield pending;break;}
 }}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function* jsonLines(stream){for await(const line of textLines(stream))if(line.trim())yield JSON.parse(line);}
export class PCM16Decoder{
 constructor(){this.tail=null;}
 decode(bytes){
  if(this.tail!==null){const joined=new Uint8Array(bytes.length+1);joined[0]=this.tail;joined.set(bytes,1);bytes=joined;}
  this.tail=bytes.length%2?bytes[bytes.length-1]:null;
  const out=new Float32Array(Math.floor(bytes.length/2)),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  for(let i=0;i<out.length;i++)out[i]=view.getInt16(i*2,true)/32768;
  return out;
 }
 finish(){if(this.tail!==null)throw Error('PCM 音频流被截断');}
}
export function pcmWav(chunks,sampleRate=24000){
 const length=chunks.reduce((n,a)=>n+a.length,0),raw=new Uint8Array(44+length),v=new DataView(raw.buffer);
 const str=(p,s)=>[...s].forEach((c,i)=>v.setUint8(p+i,c.charCodeAt(0)));
 str(0,'RIFF');v.setUint32(4,36+length,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sampleRate,true);v.setUint32(28,sampleRate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,length,true);
 let cursor=44;for(const chunk of chunks){raw.set(chunk,cursor);cursor+=chunk.length;}return raw;
}
