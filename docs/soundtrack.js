// One sample-accurate clock. Muting or changing gain never resets the film.
export class Soundtrack {
  constructor(duration, onChange) {
    this.duration = duration;
    this.change = onChange;
    this.position = 0;
    this.muted = false;
    this.playing = false;
    this.volume = .72;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (Audio) {
      try { this.context = new Audio({latencyHint:'interactive', sampleRate:48000}); }
      catch { try { this.context = new Audio(); } catch { /* Silent clock remains usable. */ } }
    }
    if (!this.context && window.Audio) return new MediaTrack(duration,onChange);
    if (this.context) this.context.onstatechange = () => {
      if (this.playing && !this.live && this.context.state === 'running') this.join();
      this.change();
    };
  }

  async load() {
    if (!this.context) return false;
    if (this.buffer) return true;
    if (this.fetching) return this.fetching;
    this.fetching = (async () => {
      for (const file of ['soundtrack.m4a', 'soundtrack.ogg']) {
        try {
          const response = await fetch('./assets/' + file);
          if (!response.ok) throw new Error('Music unavailable');
          const sound = await this.context.decodeAudioData(await response.arrayBuffer());
          const count = Math.round(this.duration * sound.sampleRate);
          if (Math.abs(count - sound.length) > 4096) throw new Error('Invalid soundtrack duration');
          if (sound.length === count) this.buffer = sound;
          else {
            this.buffer = this.context.createBuffer(sound.numberOfChannels, count, sound.sampleRate);
            for (let c = 0; c < sound.numberOfChannels; c++) this.buffer.copyToChannel(sound.getChannelData(c).subarray(0,count), c);
          }
          this.format = file;
          this.join();
          this.change();
          return true;
        } catch (err) {
          if (file.endsWith('ogg')) console.warn('Music could not start. Use the speaker to retry.', err);
        }
      }
      return false;
    })();
    try { return await this.fetching; }
    finally { this.fetching = null; this.change(); }
  }

  unlock() {
    if (this.context && this.context.state !== 'running') this.context.resume().then(() => {
      this.join(); this.change();
    }).catch(() => this.change());
    if (!this.buffer && !this.fetching) this.load();
  }

  get available() {
    return !!this.buffer && this.context?.state === 'running';
  }
  get elapsed() {
    if (!this.playing) return this.position;
    if (this.live) return Math.max(0, this.context.currentTime - this.live.start);
    return this.position + (performance.now() - this.origin) / 1000;
  }
  get time() { return this.elapsed % this.duration; }

  join() {
    if (!this.playing || !this.available || this.live) return;
    this.stopTail();
    const elapsed = this.elapsed, ctx = this.context;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = this.buffer;
    src.loop = true;
    src.loopEnd = this.duration;
    src.connect(gain).connect(ctx.destination);
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(this.muted ? 0 : this.volume, now + .055);
    src.start(now, elapsed % this.duration);
    const handle = {src, gain, start:now-elapsed};
    this.live = handle;
    src.onended = () => {
      src.disconnect(); gain.disconnect();
      if (this.tail === handle) this.tail = null;
      if (this.live === handle) this.live = null;
    };
  }

  stopTail() {
    if (!this.tail) return;
    this.tail.src.stop();
    this.tail = null;
  }

  pause(fade = .018) {
    if (!this.playing) return;
    this.position = this.elapsed;
    this.playing = false;
    if (this.live) {
      this.stopTail();
      const {src, gain} = this.live;
      const t = this.context.currentTime;
      const from = gain.gain.value;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(from, t);
      gain.gain.linearRampToValueAtTime(from * .25, t + fade/2);
      gain.gain.linearRampToValueAtTime(0, t + fade);
      src.stop(t + fade);
      this.tail = this.live;
      this.live = null;
    }
    this.change();
  }
  play(restart = false) {
    if (this.playing) this.pause();
    this.stopTail();
    if (restart) this.position = 0;
    this.origin = performance.now();
    this.playing = true;
    this.join();
    this.change();
  }
  seek(seconds) {
    const wasPlaying = this.playing;
    this.pause();
    this.position = seconds;
    if (wasPlaying) this.play();
  }
  setVolume(value) {
    this.volume = Math.min(1, Math.max(0, value));
    this.muted = this.volume === 0;
    this.level();
  }
  toggle() {
    if (!this.available) { this.muted = false; this.unlock(); }
    else this.muted = !this.muted;
    if (!this.muted && !this.volume) this.volume = .72;
    this.level();
  }
  level() {
    if (this.live) {
      const t = this.context.currentTime;
      const param = this.live.gain.gain;
      const value = param.value;
      param.cancelScheduledValues(t);
      param.setValueAtTime(value, t);
      param.linearRampToValueAtTime(this.muted ? 0 : this.volume, t + .06);
    }
    this.change();
  }
}

// Some browser ports have HTML media support without a Web Audio context.
// Use the element's playback position as the clock in those browsers.
class MediaTrack {
  constructor(duration,change) {
    this.duration=duration;
    this.change=change;
    this.position=0;
    this.playing=false;
    this.muted=false;
    this.volume=.72;
    this.epoch=0;
    this.attempt=0;
    this.media=new Audio();
    this.media.loop=true;
    this.media.preload='auto';
    this.media.setAttribute('playsinline','');
    this.media.onplaying=()=>{
      if (!this.playing) return;
      this.live=true;
      this.change();
    };
    this.media.onerror=()=>{
      this.failed=true;
      this.live=false;
      this.change();
    };
  }
  async load() {
    if (this.loaded) return true;
    if (this.fetching) return this.fetching;
    this.fetching=(async()=>{
      for (const [file,type] of [['soundtrack.m4a','audio/mp4'],['soundtrack.ogg','audio/ogg']]) {
        if (!this.media.canPlayType(type)) continue;
        try {
          const r=await fetch('./assets/'+file);
          if (!r.ok) continue;
          const blob=new Blob([await r.arrayBuffer()],{type});
          if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
          this.objectUrl=URL.createObjectURL(blob);
          this.failed=false;
          const ok=await new Promise(resolve=>{
            const cleanup=value=>{
              clearTimeout(timer);
              this.media.removeEventListener('loadedmetadata',ready);
              this.media.removeEventListener('error',failed);
              resolve(value);
            };
            const ready=()=>cleanup(Math.abs(this.media.duration-this.duration)<.12);
            const failed=()=>cleanup(false);
            const timer=setTimeout(failed,6000);
            this.media.addEventListener('loadedmetadata',ready);
            this.media.addEventListener('error',failed);
            this.media.src=this.objectUrl;
            this.media.load();
          });
          if (ok) {
            this.loaded=true;
            this.format=file;
            if (this.playing) this.start();
            return true;
          }
        } catch { /* The silent player stays usable and can retry. */ }
      }
      return false;
    })();
    try {return await this.fetching;}
    finally {this.fetching=null;this.change();}
  }
  get available() {return !!this.loaded && !this.failed;}
  get elapsed() {
    if (!this.playing) return this.position;
    if (!this.live) return this.position+(performance.now()-this.origin)/1000;
    const t=this.media.currentTime;
    if (t+this.duration/2<this.last) this.epoch++;
    this.last=t;
    return this.epoch*this.duration + Math.min(t,this.duration-.00001);
  }
  get time() {return this.elapsed%this.duration;}
  unlock() {
    if (!this.loaded) this.load();
    else if (this.playing && !this.live) this.start();
  }
  start() {
    const id=++this.attempt, at=this.elapsed;
    this.epoch=Math.floor(at/this.duration);
    this.last=at%this.duration;
    this.media.currentTime=this.last;
    this.level();
    this.media.play().then(()=>{
      if (id!==this.attempt) return;
      this.live=true;this.failed=false;this.change();
    }).catch(()=>{
      if (id!==this.attempt) return;
      this.live=false;this.failed=true;this.change();
    });
  }
  play(restart=false) {
    this.stopTail();
    if (restart) this.position=0;
    this.origin=performance.now();
    this.playing=true;
    if (this.loaded) this.start();
    else this.load();
    this.change();
  }
  stopTail() {
    if (!this.tail) return;
    clearInterval(this.tail);
    this.tail=null;
    this.media.pause();
  }
  pause(fade=0) {
    if (!this.playing) return;
    this.position=this.elapsed;
    this.playing=false;
    this.attempt++;
    const initial=this.media.volume;
    if (fade>0 && this.live) {
      const t=performance.now();
      this.tail=setInterval(()=>{
        const ratio=Math.max(0,1-(performance.now()-t)/(fade*1000));
        this.media.volume=initial*ratio*ratio;
        if (ratio===0) this.stopTail();
      },32);
    } else this.media.pause();
    this.live=false;
    this.change();
  }
  seek(t) {const run=this.playing;this.pause();this.position=t;if(run)this.play();}
  level() {
    this.media.muted=this.muted;
    this.media.volume=this.volume;
    this.change();
  }
  setVolume(x) {this.volume=x;this.muted=x===0;this.level();}
  toggle() {
    if (!this.available) {this.muted=false;this.unlock();}
    else this.muted=!this.muted;
    if (!this.muted && !this.volume) this.volume=.72;
    this.level();
  }
}
