/**
 * Procedural Web Audio API soundscape for Bike Around Tskaltubo.
 * Synthesizes:
 * - Authentic metallic bicycle bell (B)
 * - Tire roll noise (asphalt vs Central Park stone pavers)
 * - Freewheel coasting tick
 * - Rubber skid screech (C)
 * - Gentle Colchis breeze & occasional park birdsong
 * - Find discovered chord & camera shutter click (P)
 */
export class BikeAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.started = false;
    this.tireGain = null;
    this.tireFilter = null;
    this.windGain = null;
    this.skidGain = null;
    this.lastClickTime = 0;
    this.lastBirdTime = 0;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this._setupContinuousNodes();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.started = true;
  }

  _setupContinuousNodes() {
    const ctx = this.ctx;
    const bufferSize = ctx.sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // Tire roll loop
    const tireSrc = ctx.createBufferSource();
    tireSrc.buffer = noiseBuf;
    tireSrc.loop = true;
    this.tireFilter = ctx.createBiquadFilter();
    this.tireFilter.type = 'bandpass';
    this.tireFilter.frequency.value = 260;
    this.tireFilter.Q.value = 1.4;
    this.tireGain = ctx.createGain();
    this.tireGain.gain.value = 0.0;
    tireSrc.connect(this.tireFilter).connect(this.tireGain).connect(ctx.destination);
    tireSrc.start();

    // Gentle park breeze
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 340;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.014;
    windSrc.connect(windFilter).connect(this.windGain).connect(ctx.destination);
    windSrc.start();

    // Skid rubber screech
    const skidSrc = ctx.createBufferSource();
    skidSrc.buffer = noiseBuf;
    skidSrc.loop = true;
    const skidFilter = ctx.createBiquadFilter();
    skidFilter.type = 'bandpass';
    skidFilter.frequency.value = 1480;
    skidFilter.Q.value = 5.5;
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0.0;
    skidSrc.connect(skidFilter).connect(this.skidGain).connect(ctx.destination);
    skidSrc.start();
  }

  setEnabled(flag) {
    this.enabled = flag;
    if (!this.ctx) return;
    if (!flag) {
      if (this.tireGain) this.tireGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      if (this.windGain) this.windGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      if (this.skidGain) this.skidGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    } else {
      this.unlock();
    }
  }

  /** Authentic classic brass bicycle bell ("brrring!"). */
  playBell() {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    const partials = [
      { freq: 1860, gain: 0.16, dur: 0.85 },
      { freq: 3728, gain: 0.08, dur: 0.52 },
      { freq: 5210, gain: 0.04, dur: 0.3 },
    ];
    for (const strikeOffset of [0, 0.075]) {
      for (const p of partials) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(p.freq, now + strikeOffset);
        g.gain.setValueAtTime(0.0001, now + strikeOffset);
        g.gain.exponentialRampToValueAtTime(p.gain, now + strikeOffset + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, now + strikeOffset + p.dur);
        osc.connect(g).connect(this.ctx.destination);
        osc.start(now + strikeOffset);
        osc.stop(now + strikeOffset + p.dur + 0.05);
      }
    }
  }

  /** Warm musical discovery chime for Finds. */
  playFindChime() {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.075;
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.09, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.65);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.7);
    });
  }

  playShutter() {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1200, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.045);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  playHop() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.09);
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  _playFreewheelTick() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(2450, now);
    g.gain.setValueAtTime(0.016, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.012);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.015);
  }

  _playBirdChirp() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const base = 2600 + Math.random() * 1400;
    for (let i = 0; i < 2; i++) {
      const t0 = now + i * 0.14;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base, t0);
      osc.frequency.exponentialRampToValueAtTime(base * 1.28, t0 + 0.06);
      osc.frequency.exponentialRampToValueAtTime(base * 0.92, t0 + 0.11);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.018, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.13);
    }
  }

  update(speedMps, isPedaling, isSkidding, isParkSurface, inPark, isNight) {
    if (!this.enabled || !this.ctx || !this.started) return;
    const now = this.ctx.currentTime;
    const absSpeed = Math.abs(speedMps);

    // Tire roll sound
    if (this.tireGain && this.tireFilter) {
      const targetVol = Math.min(0.07, absSpeed * 0.0065);
      this.tireGain.gain.setTargetAtTime(targetVol, now, 0.08);
      this.tireFilter.frequency.setTargetAtTime(isParkSurface ? 420 : 210 + absSpeed * 18, now, 0.1);
    }

    // Wind rush increases with speed
    if (this.windGain) {
      this.windGain.gain.setTargetAtTime(0.012 + Math.min(0.045, absSpeed * 0.003), now, 0.12);
    }

    // Rubber skid screech
    if (this.skidGain) {
      this.skidGain.gain.setTargetAtTime(isSkidding && absSpeed > 2.0 ? 0.085 : 0, now, 0.04);
    }

    // Subtle freewheel ratchet click when coasting at speed
    if (!isPedaling && absSpeed > 2.2) {
      const interval = Math.max(0.032, 0.14 / Math.max(1, absSpeed * 0.35));
      if (now - this.lastClickTime > interval) {
        this.lastClickTime = now;
        this._playFreewheelTick();
      }
    }

    // Occasional Colchis birdsong in Central Park during daytime
    if (!isNight && inPark && now - this.lastBirdTime > 6 + Math.random() * 8) {
      this.lastBirdTime = now;
      this._playBirdChirp();
    }
  }
}
