import {
  PIANO_ROLL_NOTES,
  type RoomSettings,
  type StepCell,
  type TrackConfig,
} from '../../shared/types.ts';
import { pianoRollKey, stepKey } from '../../shared/yjsSchema.ts';
import { triggerDrum, triggerSynth } from './voices.ts';

export interface PlaybackSnapshot {
  settings: RoomSettings;
  tracks: TrackConfig[];
  steps: Map<string, StepCell>;
  pianoRoll: Map<string, number>;
}

interface VisualEvent {
  step: number;
  time: number;
}

export class LookaheadScheduler {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private isPlaying = false;
  private currentStep = 0;
  private nextNoteTime = 0;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private rafId: number | null = null;
  private visualQueue: VisualEvent[] = [];
  private getSnapshot: () => PlaybackSnapshot;
  private onStepChange: (step: number | null) => void;

  private readonly lookaheadMs = 25;
  private readonly scheduleAheadSec = 0.11;

  constructor(
    getSnapshot: () => PlaybackSnapshot,
    onStepChange: (step: number | null) => void,
  ) {
    this.getSnapshot = getSnapshot;
    this.onStepChange = onStepChange;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-10, this.ctx.currentTime);
      compressor.ratio.setValueAtTime(4, this.ctx.currentTime);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.85, this.ctx.currentTime);

      this.streamDest = this.ctx.createMediaStreamDestination();

      this.masterGain.connect(compressor);
      compressor.connect(this.ctx.destination);
      compressor.connect(this.streamDest);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  getAudioStream(): MediaStream {
    this.ensureContext();
    return this.streamDest!.stream;
  }

  start(): void {
    if (this.isPlaying) return;
    const ctx = this.ensureContext();
    this.isPlaying = true;
    this.currentStep = 0;
    this.nextNoteTime = ctx.currentTime + 0.04;
    this.visualQueue = [];

    this.timerId = setInterval(() => this.schedulerTick(), this.lookaheadMs);
    this.visualLoop();
  }

  stop(): void {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.visualQueue = [];
    this.onStepChange(null);
  }

  getPlaying(): boolean {
    return this.isPlaying;
  }

  previewTrackNote(track: TrackConfig, note?: number): void {
    const ctx = this.ensureContext();
    if (!this.masterGain) return;
    const now = ctx.currentTime + 0.01;
    if (track.kind === 'drum' && track.drumVoice) {
      triggerDrum(ctx, this.masterGain, track.drumVoice, now, 0.9, track.volume);
    } else if (track.kind === 'synth' && track.synth) {
      triggerSynth(
        ctx,
        this.masterGain,
        note ?? track.defaultNote ?? 60,
        track.synth,
        now,
        0.18,
        0.85,
        track.volume,
      );
    }
  }

  private schedulerTick(): void {
    if (!this.ctx || !this.masterGain || !this.isPlaying) return;
    const snap = this.getSnapshot();
    const { bpm, swing, stepCount } = snap.settings;
    const stepDuration = 60 / bpm / 4;

    while (this.nextNoteTime < this.ctx.currentTime + this.scheduleAheadSec) {
      const step = this.currentStep % stepCount;
      const swingOffset = step % 2 === 1 ? swing * stepDuration : 0;
      const playTime = this.nextNoteTime + swingOffset;

      this.scheduleStep(step, playTime, stepDuration, snap);
      this.visualQueue.push({ step, time: playTime });

      this.nextNoteTime += stepDuration;
      this.currentStep = (this.currentStep + 1) % stepCount;
    }
  }

  private scheduleStep(
    step: number,
    time: number,
    stepDuration: number,
    snap: PlaybackSnapshot,
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const anySolo = snap.tracks.some((t) => t.solo);

    for (const track of snap.tracks) {
      if (track.muted) continue;
      if (anySolo && !track.solo) continue;

      if (track.kind === 'drum' && track.drumVoice) {
        const cell = snap.steps.get(stepKey(track.id, step));
        if (cell?.active) {
          triggerDrum(
            this.ctx,
            this.masterGain,
            track.drumVoice,
            time,
            cell.velocity,
            track.volume,
          );
        }
      } else if (track.kind === 'synth' && track.synth) {
        // Collect both step-sequencer note and polyphonic Piano Roll notes
        const notesToPlay = new Map<number, number>();
        const cell = snap.steps.get(stepKey(track.id, step));
        if (cell?.active) {
          notesToPlay.set(cell.note ?? track.defaultNote ?? 60, cell.velocity);
        }
        for (const n of PIANO_ROLL_NOTES) {
          const vel = snap.pianoRoll.get(pianoRollKey(track.id, n.midi, step));
          if (vel !== undefined) {
            notesToPlay.set(n.midi, vel);
          }
        }

        const chordCount = notesToPlay.size;
        if (chordCount > 0) {
          const polyScale = 1 / Math.sqrt(chordCount);
          for (const [midi, vel] of notesToPlay.entries()) {
            triggerSynth(
              this.ctx,
              this.masterGain,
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

  private visualLoop = (): void => {
    if (!this.isPlaying || !this.ctx) return;
    const now = this.ctx.currentTime;
    let latestStep: number | null = null;

    while (this.visualQueue.length > 0 && this.visualQueue[0].time <= now + 0.015) {
      const ev = this.visualQueue.shift();
      if (ev) latestStep = ev.step;
    }

    if (latestStep !== null) {
      this.onStepChange(latestStep);
    }
    this.rafId = requestAnimationFrame(this.visualLoop);
  };

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
      this.streamDest = null;
    }
  }
}
