let sfxCtx: AudioContext | null = null;
let sfxNoise: AudioBuffer | null = null;
let sfxEnabled = true;

function getSfxContext(): AudioContext | null {
  if (!sfxEnabled) return null;
  if (typeof window === 'undefined') return null;
  if (!sfxCtx) {
    sfxCtx = new AudioContext();
  }
  if (sfxCtx.state === 'suspended') {
    void sfxCtx.resume();
  }
  if (!sfxNoise) {
    const len = Math.floor(sfxCtx.sampleRate * 0.05);
    sfxNoise = sfxCtx.createBuffer(1, len, sfxCtx.sampleRate);
    const data = sfxNoise.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }
  return sfxCtx;
}

export function setUiSfxEnabled(enabled: boolean): void {
  sfxEnabled = enabled;
}

export function getUiSfxEnabled(): boolean {
  return sfxEnabled;
}

export type ClickKind = 'soft' | 'clunk' | 'paint';

export function playWalkmanClick(kind: ClickKind = 'soft'): void {
  const ctx = getSfxContext();
  if (!ctx || !sfxNoise) return;

  const now = ctx.currentTime;

  if (kind === 'clunk') {
    // Deep Walkman cassette transport latch clunk
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(340, now);
    body.frequency.exponentialRampToValueAtTime(85, now + 0.032);
    bodyGain.gain.setValueAtTime(0.16, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    body.connect(bodyGain);
    bodyGain.connect(ctx.destination);
    body.start(now);
    body.stop(now + 0.045);

    const snap = ctx.createBufferSource();
    snap.buffer = sfxNoise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2900, now);
    bp.Q.setValueAtTime(2.4, now);
    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(0.11, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
    snap.connect(bp);
    bp.connect(snapGain);
    snapGain.connect(ctx.destination);
    snap.start(now);
    snap.stop(now + 0.02);
    return;
  }

  if (kind === 'paint') {
    // Crisp micro-detent tick for drawing pixels
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1450, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.014);
    g.gain.setValueAtTime(0.055, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.016);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.02);
    return;
  }

  // 'soft': Tactile mechanical micro-switch click
  const pop = ctx.createOscillator();
  const popGain = ctx.createGain();
  pop.type = 'sine';
  pop.frequency.setValueAtTime(1600, now);
  pop.frequency.exponentialRampToValueAtTime(380, now + 0.014);
  popGain.gain.setValueAtTime(0.085, now);
  popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
  pop.connect(popGain);
  popGain.connect(ctx.destination);
  pop.start(now);
  pop.stop(now + 0.022);

  const clickNoise = ctx.createBufferSource();
  clickNoise.buffer = sfxNoise;
  const hp = ctx.createBiquadFilter();
  hp.type = 'bandpass';
  hp.frequency.setValueAtTime(3600, now);
  hp.Q.setValueAtTime(2.0, now);
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.06, now);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.012);
  clickNoise.connect(hp);
  hp.connect(nGain);
  nGain.connect(ctx.destination);
  clickNoise.start(now);
  clickNoise.stop(now + 0.015);
}
