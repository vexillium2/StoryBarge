export const DEFAULT_CALL_OPTIONS={energy_threshold:.015,silence_ms:400,interrupt_ms:600,server_vad_threshold:.2};
export function speechIntent(text,language='zh'){
 const normalized=String(text||'').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
 if(!normalized)return 'empty';
 if(language==='en'){
  const words=String(text||'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  if(/^(?:please )?(?:end (?:the |this )?call|hang up|disconnect|goodbye|bye)(?: please)?$/.test(words))return 'end_call';
  if(/^(?:please )?(?:stop|stop talking|stop speaking|be quiet|quiet|hold on|pause)(?: now| please)?$/.test(words))return 'stop';
  if(/^(?:please )?(?:stop t|stop talk|be qui|hang u|hold o)$/.test(words))return 'control_prefix';
  if(/^(?:(?:uh huh|mm hmm|mhm|hmm|yeah|yep|yes|right|okay|ok|sure|got it|i see|i agree|understood|exactly|indeed|thanks|thank you|go on|continue|m m)\s*)+$/.test(words))return 'backchannel';
  return 'content';
 }
 if(/^(?:请)?(?:结束通话|停止通话|挂断|挂电话)(?:吧|谢谢)?$/.test(normalized))return 'end_call';
 if(/^(?:请|麻烦你)?(?:停止|停一下|先停一下|停下|先停|别说了|不要说了|安静|stop)(?:一下|吧|谢谢)?$/.test(normalized))return 'stop';
 if(/^(?:请|麻烦你)?(?:别|别说|不要说|停一|先停一)$/.test(normalized))return 'control_prefix';
 if(/^(?:嗯|恩|啊|哦|噢|呃|好|好的|好呀|好啊|是的|是|对|对的|没错|赞同|同意|明白|明白了|知道了|收到|谢谢|继续|继续说|继续讲|接着说|接着讲|在听|我在听|ok|okay|yes|yeah)+$/.test(normalized))return 'backchannel';
 return 'content';
}
export class EnergyVAD{
 constructor(options={}){this.options={...DEFAULT_CALL_OPTIONS,...options};this.reset();}
 reset(){this.active=false;this.voiced_ms=0;this.silent_ms=0;this.segment_start=null;this.last_voice_at=null;this.silenceReported=false;}
 push(rms,duration,now){
  const above=rms>=this.options.energy_threshold;let started=false,ended=false;
  if(above){if(!this.active){this.active=true;started=true;this.voiced_ms=0;this.segment_start=now-duration;}this.voiced_ms+=duration;this.silent_ms=0;this.last_voice_at=now;this.silenceReported=false;}
  else if(this.active){this.silent_ms+=duration;if(this.silent_ms>=this.options.silence_ms&&!this.silenceReported){ended=true;this.active=false;this.silenceReported=true;}}
  return {above,started,ended,active:this.active,voiced_ms:this.voiced_ms,segment_start:this.segment_start,last_voice_at:this.last_voice_at};
 }
}
export function interruptionDecision({audible,serverSpeech,voicedMs,text,interruptMs=600,language='zh'}){
 const intent=speechIntent(text,language);
 if(!audible||!serverSpeech)return {interrupt:false,intent};
 if(intent==='stop')return {interrupt:true,intent};
 const content=language==='en'?String(text||'').normalize('NFKC').toLowerCase().replace(/^(?:uh|um|well|hey)\b[\s,]*/g,'').replace(/[^a-z0-9]/g,''):String(text||'').replace(/[\p{P}\p{Z}\s]/gu,'').replace(/^(?:请|那个|嗯|啊|哦)+/,'');
 return {interrupt:intent==='content'&&content.length>=(language==='en'?3:2)&&voicedMs>=interruptMs,intent};
}
