// Sintetizador de áudio leve via Web Audio API (zero arquivos externos)

class AuraAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.volume = 0.65;
    this.engineOsc = null;
    this.engineFilter = null;
    this.engineGain = null;
    this.noiseBuffer = null;
    this.nitroGain = null;
    this.sirenOsc = null;
    this.sirenGain = null;
    this.running = false;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume;
    this.masterGain.connect(this.ctx.destination);

    // Buffer de ruído reutilizável para nitro/derrapagem
    const sr = this.ctx.sampleRate;
    this.noiseBuffer = this.ctx.createBuffer(1, sr, sr);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < sr; i++) data[i] = Math.random() * 2 - 1;
  }

  setVolume(val01) {
    this.volume = Math.max(0, Math.min(1, val01));
    if (this.masterGain) this.masterGain.gain.value = this.volume;
  }

  playClick() {
    this.init();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, this.ctx.currentTime + 0.05);
    g.gain.setValueAtTime(0.12, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.06);
    osc.connect(g).connect(this.masterGain);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.065);
  }

  playBeep(freq = 440, dur = 0.14) {
    this.init();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.18, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
    osc.connect(g).connect(this.masterGain);
    osc.start();
    osc.stop(this.ctx.currentTime + dur + 0.01);
  }

  startRaceAudio() {
    this.init();
    if (!this.ctx || this.running) return;
    this.running = true;

    // Motor
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;

    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 260;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.09;

    this.engineOsc.connect(this.engineFilter).connect(this.engineGain).connect(this.masterGain);
    this.engineOsc.start();

    // Nitro whoosh
    const nitroSrc = this.ctx.createBufferSource();
    nitroSrc.buffer = this.noiseBuffer;
    nitroSrc.loop = true;
    const nitroFilter = this.ctx.createBiquadFilter();
    nitroFilter.type = 'bandpass';
    nitroFilter.frequency.value = 900;
    this.nitroGain = this.ctx.createGain();
    this.nitroGain.gain.value = 0;
    nitroSrc.connect(nitroFilter).connect(this.nitroGain).connect(this.masterGain);
    nitroSrc.start();
    this._nitroSrc = nitroSrc;

    // Sirene polícia
    this.sirenOsc = this.ctx.createOscillator();
    this.sirenOsc.type = 'square';
    this.sirenOsc.frequency.value = 680;
    this.sirenGain = this.ctx.createGain();
    this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenGain).connect(this.masterGain);
    this.sirenOsc.start();
  }

  updateRaceAudio(speedNorm, usingNitro, policeActive, timeSec) {
    if (!this.ctx || !this.running) return;
    const now = this.ctx.currentTime;
    const gearFreq = 48 + (speedNorm * 135) + (usingNitro ? 28 : 0);
    this.engineOsc.frequency.setTargetAtTime(gearFreq, now, 0.04);
    this.engineFilter.frequency.setTargetAtTime(220 + speedNorm * 680, now, 0.05);
    this.engineGain.gain.setTargetAtTime(0.08 + speedNorm * 0.07, now, 0.05);

    this.nitroGain.gain.setTargetAtTime(usingNitro ? 0.14 : 0, now, 0.05);

    if (policeActive) {
      const sirenFreq = Math.sin(timeSec * 6.5) > 0 ? 860 : 620;
      this.sirenOsc.frequency.setTargetAtTime(sirenFreq, now, 0.03);
      this.sirenGain.gain.setTargetAtTime(0.035, now, 0.05);
    } else {
      this.sirenGain.gain.setTargetAtTime(0, now, 0.05);
    }
  }

  stopRaceAudio() {
    if (!this.running) return;
    this.running = false;
    try { this.engineOsc?.stop(); } catch (_) {}
    try { this._nitroSrc?.stop(); } catch (_) {}
    try { this.sirenOsc?.stop(); } catch (_) {}
    this.engineOsc = null;
    this._nitroSrc = null;
    this.sirenOsc = null;
  }
}

export const auraAudio = new AuraAudio();
