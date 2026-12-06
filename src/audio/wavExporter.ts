import { PIANO_ROLL_NOTES } from '../../shared/types.ts';
import { pianoRollKey, stepKey } from '../../shared/yjsSchema.ts';
import type { PlaybackSnapshot } from './scheduler.ts';
import { triggerDrum, triggerSynth } from './voices.ts';

function encodeWavPcm16(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export async function renderLoopToWav(
  snapshot: PlaybackSnapshot,
  onlyTrackId?: string,
): Promise<Blob> {
  const sampleRate = 44100;
  const { bpm, swing, stepCount } = snapshot.settings;
  const stepDuration = 60 / bpm / 4;
  const loopDuration = stepCount * stepDuration;
  const tailSeconds = 0.6;
  const totalSamples = Math.ceil((loopDuration + tailSeconds) * sampleRate);

  const offline = new OfflineAudioContext(2, totalSamples, sampleRate);
  const master = offline.createGain();
  master.gain.setValueAtTime(0.85, 0);
  master.connect(offline.destination);

  const anySolo = !onlyTrackId && snapshot.tracks.some((t) => t.solo);

  for (let step = 0; step < stepCount; step++) {
    const swingOffset = step % 2 === 1 ? swing * stepDuration : 0;
    const time = 0.01 + step * stepDuration + swingOffset;

    for (const track of snapshot.tracks) {
      if (onlyTrackId && track.id !== onlyTrackId) continue;
      if (!onlyTrackId) {
        if (track.muted) continue;
        if (anySolo && !track.solo) continue;
      }

      if (track.kind === 'drum' && track.drumVoice) {
        const cell = snapshot.steps.get(stepKey(track.id, step));
        if (cell?.active) {
          triggerDrum(offline, master, track.drumVoice, time, cell.velocity, track.volume);
        }
      } else if (track.kind === 'synth' && track.synth) {
        const notesToPlay = new Map<number, number>();
        const cell = snapshot.steps.get(stepKey(track.id, step));
        if (cell?.active) {
          notesToPlay.set(cell.note ?? track.defaultNote ?? 60, cell.velocity);
        }
        for (const n of PIANO_ROLL_NOTES) {
          const vel = snapshot.pianoRoll.get(pianoRollKey(track.id, n.midi, step));
          if (vel !== undefined) {
            notesToPlay.set(n.midi, vel);
          }
        }
        const count = notesToPlay.size;
        if (count > 0) {
          const polyScale = 1 / Math.sqrt(count);
          for (const [midi, vel] of notesToPlay.entries()) {
            triggerSynth(
              offline,
              master,
              midi,
              track.synth,
              time,
              stepDuration * 0.72,
              vel * polyScale,
              track.volume,
            );
          }
        }
      }
    }
  }

  const rendered = await offline.startRendering();
  return encodeWavPcm16(rendered);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
