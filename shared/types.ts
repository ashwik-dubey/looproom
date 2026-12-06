export type TrackKind = 'drum' | 'synth';
export type DrumVoice = 'kick' | 'snare' | 'closedHat' | 'clap';
export type WaveformType = 'sawtooth' | 'square' | 'triangle' | 'sine';

export interface SynthParams {
  waveform: WaveformType;
  cutoff: number;    // Hz: 100 - 8000
  resonance: number; // Q: 0.5 - 18
  attack: number;    // sec: 0.005 - 0.5
  decay: number;     // sec: 0.05 - 1.0
  sustain: number;   // 0 - 1
  release: number;   // sec: 0.02 - 1.2
}

export interface TrackConfig {
  id: string;
  name: string;
  shortName: string;
  kind: TrackKind;
  drumVoice?: DrumVoice;
  defaultNote?: number;
  volume: number;
  muted: boolean;
  solo: boolean;
  synth?: SynthParams;
}

export interface StepCell {
  active: boolean;
  velocity: number; // 0.2 - 1.0
  note?: number;    // MIDI note number for synth tracks
}

export interface RoomSettings {
  bpm: number;
  swing: number;     // 0 - 0.45
  stepCount: 16 | 32;
}

export interface SnapshotMeta {
  id: string;
  roomId: string;
  name: string;
  createdBy: string;
  createdAt: number;
  bpm: number;
  stepCount: number;
}

export interface PeerAwareness {
  clientId: number;
  name: string;
  color: string;
  isSupporter?: boolean;
  hoveredCell: { trackId: string; step: number } | null;
  selectedTrackId: string | null;
}

export function isCreatorUsername(name: string): boolean {
  return name.trim().toLowerCase() === 'mcmusicman';
}

export interface AuthUser {
  id: string;
  username: string;
  isSupporter: boolean;
  createdAt: number;
}

export interface DonationRecord {
  id: string;
  username: string;
  amount: number;
  currency: string;
  message: string;
  createdAt: number;
}

export interface PublishedBeatMeta {
  id: string;
  slug: string;
  title: string;
  authorName: string;
  authorIsSupporter?: boolean;
  bpm: number;
  stepCount: number;
  likes: number;
  createdAt: number;
}

export const MAX_STEPS = 32;

export const DEFAULT_TRACKS: TrackConfig[] = [
  {
    id: 'kick',
    name: 'Kick 808',
    shortName: 'KCK',
    kind: 'drum',
    drumVoice: 'kick',
    volume: 0.9,
    muted: false,
    solo: false,
  },
  {
    id: 'snare',
    name: 'Snare',
    shortName: 'SNR',
    kind: 'drum',
    drumVoice: 'snare',
    volume: 0.8,
    muted: false,
    solo: false,
  },
  {
    id: 'hat',
    name: 'Closed Hat',
    shortName: 'HAT',
    kind: 'drum',
    drumVoice: 'closedHat',
    volume: 0.65,
    muted: false,
    solo: false,
  },
  {
    id: 'clap',
    name: 'Clap',
    shortName: 'CLP',
    kind: 'drum',
    drumVoice: 'clap',
    volume: 0.72,
    muted: false,
    solo: false,
  },
  {
    id: 'bass',
    name: 'Analog Bass',
    shortName: 'BAS',
    kind: 'synth',
    defaultNote: 48, // C3
    volume: 0.78,
    muted: false,
    solo: false,
    synth: {
      waveform: 'sawtooth',
      cutoff: 950,
      resonance: 4.5,
      attack: 0.01,
      decay: 0.22,
      sustain: 0.35,
      release: 0.14,
    },
  },
  {
    id: 'lead',
    name: 'Poly Lead',
    shortName: 'LED',
    kind: 'synth',
    defaultNote: 60, // C4
    volume: 0.62,
    muted: false,
    solo: false,
    synth: {
      waveform: 'triangle',
      cutoff: 2800,
      resonance: 2.2,
      attack: 0.015,
      decay: 0.28,
      sustain: 0.45,
      release: 0.25,
    },
  },
];

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  bpm: 118,
  swing: 0.08,
  stepCount: 16,
};

// Ordered low-to-high; Piano Roll renders high-to-low (C5 at top -> C3 at bottom)
export const SYNTH_SCALE_NOTES: { midi: number; label: string }[] = [
  { midi: 48, label: 'C3' },
  { midi: 50, label: 'D3' },
  { midi: 51, label: 'Eb3' },
  { midi: 53, label: 'F3' },
  { midi: 55, label: 'G3' },
  { midi: 56, label: 'Ab3' },
  { midi: 58, label: 'Bb3' },
  { midi: 60, label: 'C4' },
  { midi: 62, label: 'D4' },
  { midi: 63, label: 'Eb4' },
  { midi: 65, label: 'F4' },
  { midi: 67, label: 'G4' },
  { midi: 68, label: 'Ab4' },
  { midi: 70, label: 'Bb4' },
  { midi: 72, label: 'C5' },
];

export const PIANO_ROLL_NOTES = [...SYNTH_SCALE_NOTES].reverse();

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToLabel(midi: number): string {
  const found = SYNTH_SCALE_NOTES.find((n) => n.midi === midi);
  if (found) return found.label;
  const names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const octave = Math.floor(midi / 12) - 1;
  return `${names[midi % 12]}${octave}`;
}

// 16x15 Pixel-Art Stencils for "Do My Beat Twin" Piano Roll Drawing
// Rows map top-to-bottom onto PIANO_ROLL_NOTES (C5 down to C3)
export const PIXEL_STENCILS: Record<string, { label: string; grid: string[] }> = {
  skull: {
    label: 'Skull',
    grid: [
      '....XXXXXXXX....',
      '..XXXXXXXXXXXX..',
      '.XXXXXXXXXXXXXX.',
      '.XXXXXXXXXXXXXX.',
      '.XXX..XXXX..XXX.',
      '.XX....XX....XX.',
      '.XXX..XXXX..XXX.',
      '.XXXXXXXXXXXXXX.',
      '..XXXXX..XXXXX..',
      '...XXXX..XXXX...',
      '...XXXXXXXXXX...',
      '...XX.XX.XX.X...',
      '...XX.XX.XX.X...',
      '....XXXXXXXX....',
      '................',
    ],
  },
  heart: {
    label: 'Heart',
    grid: [
      '................',
      '..XXXX....XXXX..',
      '.XXXXXX..XXXXXX.',
      'XXXXXXXXXXXXXXXX',
      'XXXXXXXXXXXXXXXX',
      'XXXXXXXXXXXXXXXX',
      '.XXXXXXXXXXXXXX.',
      '..XXXXXXXXXXXX..',
      '...XXXXXXXXXX...',
      '....XXXXXXXX....',
      '.....XXXXXX.....',
      '......XXXX......',
      '.......XX.......',
      '................',
      '................',
    ],
  },
  invader: {
    label: 'Arcade',
    grid: [
      '................',
      '...X........X...',
      '....X......X....',
      '...XXXXXXXXXX...',
      '..XX.XXXXXX.XX..',
      '.XXXXXXXXXXXXXX.',
      '.X.XXXXXXXXXX.X.',
      '.X.X........X.X.',
      '....XX....XX....',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
  },
};
