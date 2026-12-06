import { midiToFreq, type DrumVoice, type SynthParams } from '../../shared/types.ts';

const noiseBufferCache = new WeakMap<BaseAudioContext, AudioBuffer>();

function getNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = noiseBufferCache.get(ctx);
  if (cached) return cached;

  const length = ctx.sampleRate; // 1 second
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBufferCache.set(ctx, buffer);
  return buffer;
}

export function triggerDrum(
  ctx: BaseAudioContext,
  dest: AudioNode,
  voice: DrumVoice,
  time: number,
  velocity: number,
  trackVolume: number,
): void {
  const level = Math.max(0.001, velocity * trackVolume);

  switch (voice) {
    case 'kick': {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(155, time);
      osc.frequency.exponentialRampToValueAtTime(42, time + 0.085);

      gain.gain.setValueAtTime(level * 1.1, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.36);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(time);
      osc.stop(time + 0.38);

      // Subtle beater click
      const clickOsc = ctx.createOscillator();
      const clickGain = ctx.createGain();
      clickOsc.type = 'triangle';
      clickOsc.frequency.setValueAtTime(900, time);
      clickOsc.frequency.exponentialRampToValueAtTime(120, time + 0.015);
      clickGain.gain.setValueAtTime(level * 0.35, time);
      clickGain.gain.exponentialRampToValueAtTime(0.001, time + 0.02);
      clickOsc.connect(clickGain);
      clickGain.connect(dest);
      clickOsc.start(time);
      clickOsc.stop(time + 0.025);
      break;
    }

    case 'snare': {
      // Noise component
      const noise = ctx.createBufferSource();
      noise.buffer = getNoiseBuffer(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(1400, time);
      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(level * 0.75, time);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(dest);
      noise.start(time);
      noise.stop(time + 0.2);

      // Body tone
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(215, time);
      osc.frequency.exponentialRampToValueAtTime(115, time + 0.08);
      oscGain.gain.setValueAtTime(level * 0.65, time);
      oscGain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);

      osc.connect(oscGain);
      oscGain.connect(dest);
      osc.start(time);
      osc.stop(time + 0.12);
      break;
    }

    case 'closedHat': {
      const noise = ctx.createBufferSource();
      noise.buffer = getNoiseBuffer(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(7200, time);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(10200, time);
      bp.Q.setValueAtTime(1.4, time);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(level * 0.55, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.055);

      noise.connect(hp);
      hp.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      noise.start(time);
      noise.stop(time + 0.07);
      break;
    }

    case 'clap': {
      const offsets = [0, 0.011, 0.022];
      offsets.forEach((offset, idx) => {
        const t = time + offset;
        const noise = ctx.createBufferSource();
        noise.buffer = getNoiseBuffer(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1250, t);
        bp.Q.setValueAtTime(1.8, t);

        const gain = ctx.createGain();
        const isLast = idx === offsets.length - 1;
        const dur = isLast ? 0.19 : 0.028;
        gain.gain.setValueAtTime(level * (isLast ? 0.8 : 0.5), t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

        noise.connect(bp);
        bp.connect(gain);
        gain.connect(dest);
        noise.start(t);
        noise.stop(t + dur + 0.01);
      });
      break;
    }
  }
}

export function triggerSynth(
  ctx: BaseAudioContext,
  dest: AudioNode,
  midiNote: number,
  params: SynthParams,
  time: number,
  gateDuration: number,
  velocity: number,
  trackVolume: number,
): void {
  const osc = ctx.createOscillator();
  osc.type = params.waveform;
  osc.frequency.setValueAtTime(midiToFreq(midiNote), time);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.max(80, Math.min(14000, params.cutoff)), time);
  filter.Q.setValueAtTime(Math.max(0.5, Math.min(20, params.resonance)), time);

  const env = ctx.createGain();
  const peak = Math.max(0.001, velocity * trackVolume * 0.55);
  const sustainLevel = Math.max(0.001, peak * params.sustain);
  const attackEnd = time + Math.max(0.004, params.attack);
  const decayEnd = attackEnd + Math.max(0.01, params.decay);
  const noteOff = Math.max(attackEnd + 0.01, time + gateDuration);
  const releaseEnd = noteOff + Math.max(0.02, params.release);

  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime(peak, attackEnd);
  env.gain.exponentialRampToValueAtTime(sustainLevel, decayEnd);
  env.gain.setValueAtTime(sustainLevel, noteOff);
  env.gain.exponentialRampToValueAtTime(0.0001, releaseEnd);

  osc.connect(filter);
  filter.connect(env);
  env.connect(dest);

  osc.start(time);
  osc.stop(releaseEnd + 0.02);
}
