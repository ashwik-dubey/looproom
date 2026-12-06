import * as Y from 'yjs';
import {
  DEFAULT_ROOM_SETTINGS,
  DEFAULT_TRACKS,
  type RoomSettings,
  type StepCell,
  type TrackConfig,
} from './types.ts';

export const Y_SETTINGS_KEY = 'settings';
export const Y_TRACKS_KEY = 'tracks';
export const Y_STEPS_KEY = 'steps';
export const Y_PIANOROLL_KEY = 'pianoroll';

export function stepKey(trackId: string, step: number): string {
  return `${trackId}:${step}`;
}

export function pianoRollKey(trackId: string, midi: number, step: number): string {
  return `${trackId}:${midi}:${step}`;
}

export function parsePianoRollKey(
  key: string,
): { trackId: string; midi: number; step: number } | null {
  const parts = key.split(':');
  if (parts.length !== 3) return null;
  const midi = Number(parts[1]);
  const step = Number(parts[2]);
  if (!Number.isFinite(midi) || !Number.isFinite(step)) return null;
  return { trackId: parts[0], midi, step };
}

export function seedDefaultRoom(doc: Y.Doc, origin: unknown = 'seed'): void {
  const tracksMap = doc.getMap<TrackConfig>(Y_TRACKS_KEY);
  const settingsMap = doc.getMap<unknown>(Y_SETTINGS_KEY);
  const stepsMap = doc.getMap<StepCell>(Y_STEPS_KEY);

  if (tracksMap.size > 0) return;

  doc.transact(() => {
    settingsMap.set('bpm', DEFAULT_ROOM_SETTINGS.bpm);
    settingsMap.set('swing', DEFAULT_ROOM_SETTINGS.swing);
    settingsMap.set('stepCount', DEFAULT_ROOM_SETTINGS.stepCount);

    for (const track of DEFAULT_TRACKS) {
      tracksMap.set(track.id, structuredClone(track));
    }

    const kickSteps = [0, 4, 8, 12];
    const snareSteps = [4, 12];
    const hatSteps = [0, 2, 4, 6, 8, 10, 12, 14, 15];
    const clapSteps = [12];
    const bassPattern: Record<number, number> = {
      0: 48,
      3: 48,
      6: 51,
      8: 53,
      11: 55,
      14: 51,
    };
    const leadPattern: Record<number, number> = {
      2: 60,
      7: 63,
      10: 67,
      15: 70,
    };

    for (const s of kickSteps) {
      stepsMap.set(stepKey('kick', s), { active: true, velocity: 0.95 });
    }
    for (const s of snareSteps) {
      stepsMap.set(stepKey('snare', s), { active: true, velocity: 0.85 });
    }
    for (const s of hatSteps) {
      stepsMap.set(stepKey('hat', s), {
        active: true,
        velocity: s % 4 === 2 ? 0.8 : 0.48,
      });
    }
    for (const s of clapSteps) {
      stepsMap.set(stepKey('clap', s), { active: true, velocity: 0.75 });
    }
    for (const [stepStr, note] of Object.entries(bassPattern)) {
      stepsMap.set(stepKey('bass', Number(stepStr)), {
        active: true,
        velocity: 0.88,
        note,
      });
    }
    for (const [stepStr, note] of Object.entries(leadPattern)) {
      stepsMap.set(stepKey('lead', Number(stepStr)), {
        active: true,
        velocity: 0.72,
        note,
      });
    }
  }, origin);
}

export function readSettingsFromDoc(doc: Y.Doc): RoomSettings {
  const settingsMap = doc.getMap<unknown>(Y_SETTINGS_KEY);
  const bpm = Number(settingsMap.get('bpm') ?? DEFAULT_ROOM_SETTINGS.bpm);
  const swing = Number(settingsMap.get('swing') ?? DEFAULT_ROOM_SETTINGS.swing);
  const stepCountRaw = Number(settingsMap.get('stepCount') ?? DEFAULT_ROOM_SETTINGS.stepCount);
  return {
    bpm: Number.isFinite(bpm) ? Math.min(180, Math.max(60, bpm)) : DEFAULT_ROOM_SETTINGS.bpm,
    swing: Number.isFinite(swing) ? Math.min(0.45, Math.max(0, swing)) : DEFAULT_ROOM_SETTINGS.swing,
    stepCount: stepCountRaw === 32 ? 32 : 16,
  };
}

export function restoreSnapshotIntoDoc(
  targetDoc: Y.Doc,
  snapshotUpdate: Uint8Array,
  origin: unknown = 'snapshot-restore',
): void {
  const tempDoc = new Y.Doc();
  Y.applyUpdate(tempDoc, snapshotUpdate);

  const srcSettings = tempDoc.getMap<unknown>(Y_SETTINGS_KEY);
  const srcTracks = tempDoc.getMap<TrackConfig>(Y_TRACKS_KEY);
  const srcSteps = tempDoc.getMap<StepCell>(Y_STEPS_KEY);
  const srcPiano = tempDoc.getMap<number>(Y_PIANOROLL_KEY);

  const dstSettings = targetDoc.getMap<unknown>(Y_SETTINGS_KEY);
  const dstTracks = targetDoc.getMap<TrackConfig>(Y_TRACKS_KEY);
  const dstSteps = targetDoc.getMap<StepCell>(Y_STEPS_KEY);
  const dstPiano = targetDoc.getMap<number>(Y_PIANOROLL_KEY);

  targetDoc.transact(() => {
    for (const key of Array.from(dstSettings.keys())) {
      if (!srcSettings.has(key)) dstSettings.delete(key);
    }
    for (const [k, v] of srcSettings.entries()) {
      dstSettings.set(k, v);
    }

    for (const key of Array.from(dstTracks.keys())) {
      if (!srcTracks.has(key)) dstTracks.delete(key);
    }
    for (const [k, v] of srcTracks.entries()) {
      dstTracks.set(k, structuredClone(v));
    }

    for (const key of Array.from(dstSteps.keys())) {
      if (!srcSteps.has(key)) dstSteps.delete(key);
    }
    for (const [k, v] of srcSteps.entries()) {
      dstSteps.set(k, structuredClone(v));
    }

    for (const key of Array.from(dstPiano.keys())) {
      if (!srcPiano.has(key)) dstPiano.delete(key);
    }
    for (const [k, v] of srcPiano.entries()) {
      dstPiano.set(k, v);
    }
  }, origin);

  tempDoc.destroy();
}
