class RecorderProcessor extends AudioWorkletProcessor {
 process(inputs){const data=inputs[0]?.[0];if(data)this.port.postMessage(new Float32Array(data));return true;}
}
registerProcessor('recorder',RecorderProcessor);
