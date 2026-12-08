'use strict';
// Per-channel sample offsets from analysis/full/bgm-playback-review.md.
const BGM=(()=>{
  const rate=44100,loopStart=1024257/rate,loopEnd=6572323/rate;
  function create(url='assets/audio/BGMusic.ogg'){
    let context=null,gain=null,source=null,volume=.35;
    return {
      get playing(){return !!source&&context.state==='running';},
      async play(){
        if(!context){context=new AudioContext({sampleRate:rate});gain=context.createGain();gain.gain.value=volume;gain.connect(context.destination);}
        await context.resume();
        try {
          if(!source){
            const response=await fetch(url);if(!response.ok)throw new Error(`BGM 加载失败：HTTP ${response.status}`);
            const buffer=await context.decodeAudioData(await response.arrayBuffer());
            if(buffer.numberOfChannels!==2||buffer.duration<loopEnd-1/rate)throw new Error('BGM 声道或长度不符合循环参数');
            source=context.createBufferSource();source.buffer=buffer;source.loop=true;source.loopStart=loopStart;source.loopEnd=loopEnd;
            source.connect(gain);source.start(0);
          }
        }catch(error){await context.suspend();throw error;}
      },
      async pause(){if(context)await context.suspend();},
      setVolume(value){volume=Math.max(0,Math.min(1,value));if(gain)gain.gain.setValueAtTime(volume,context.currentTime);}
    };
  }
  return {create,rate,loopStart,loopEnd};
})();
