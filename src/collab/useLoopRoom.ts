import { useCallback, useEffect, useRef, useState } from 'react';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  DEFAULT_ROOM_SETTINGS,
  DEFAULT_TRACKS,
  PIANO_ROLL_NOTES,
  type PeerAwareness,
  type RoomSettings,
  type StepCell,
  type SynthParams,
  type TrackConfig,
} from '../../shared/types.ts';
import {
  pianoRollKey,
  readSettingsFromDoc,
  stepKey,
  Y_PIANOROLL_KEY,
  Y_SETTINGS_KEY,
  Y_STEPS_KEY,
  Y_TRACKS_KEY,
} from '../../shared/yjsSchema.ts';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const LOCAL_ORIGIN = Symbol('local-user');

const PEER_COLORS = ['#E85D1A', '#1B3B6F', '#246A47', '#B86B11', '#8C2D4A'];

function getOrCreateUserProfile(): { name: string; color: string } {
  const storedName = localStorage.getItem('looproom:name');
  const storedColor = localStorage.getItem('looproom:color');
  if (storedName && storedColor) {
    return { name: storedName, color: storedColor };
  }
  const name = `Peer-${Math.floor(10 + Math.random() * 89)}`;
  const color = PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)];
  localStorage.setItem('looproom:name', name);
  localStorage.setItem('looproom:color', color);
  return { name, color };
}

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export function useLoopRoom(roomId: string) {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [settings, setSettings] = useState<RoomSettings>(DEFAULT_ROOM_SETTINGS);
  const [tracks, setTracks] = useState<TrackConfig[]>(DEFAULT_TRACKS);
  const [steps, setSteps] = useState<Map<string, StepCell>>(() => new Map());
  const [pianoRoll, setPianoRoll] = useState<Map<string, number>>(() => new Map());
  const [peers, setPeers] = useState<PeerAwareness[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [userProfile, setUserProfile] = useState(getOrCreateUserProfile);

  const docRef = useRef<Y.Doc | null>(null);
  const undoRef = useRef<Y.UndoManager | null>(null);
  const awarenessRef = useRef<awarenessProtocol.Awareness | null>(null);
  const latestSnapshotRef = useRef<{
    settings: RoomSettings;
    tracks: TrackConfig[];
    steps: Map<string, StepCell>;
    pianoRoll: Map<string, number>;
  }>({
    settings: DEFAULT_ROOM_SETTINGS,
    tracks: DEFAULT_TRACKS,
    steps: new Map(),
    pianoRoll: new Map(),
  });

  useEffect(() => {
    const doc = new Y.Doc();
    docRef.current = doc;

    const settingsMap = doc.getMap<unknown>(Y_SETTINGS_KEY);
    const tracksMap = doc.getMap<TrackConfig>(Y_TRACKS_KEY);
    const stepsMap = doc.getMap<StepCell>(Y_STEPS_KEY);
    const pianoMap = doc.getMap<number>(Y_PIANOROLL_KEY);

    const undoManager = new Y.UndoManager([settingsMap, tracksMap, stepsMap, pianoMap], {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      captureTimeout: 400,
    });
    undoRef.current = undoManager;

    const updateUndoFlags = () => {
      setCanUndo(undoManager.canUndo());
      setCanRedo(undoManager.canRedo());
    };
    undoManager.on('stack-item-added', updateUndoFlags);
    undoManager.on('stack-item-popped', updateUndoFlags);
    undoManager.on('stack-cleared', updateUndoFlags);

    const syncReactState = () => {
      const nextSettings = readSettingsFromDoc(doc);
      const trackOrder = DEFAULT_TRACKS.map((t) => t.id);
      const nextTracks: TrackConfig[] = [];
      for (const id of trackOrder) {
        const t = tracksMap.get(id);
        if (t) nextTracks.push(t);
      }
      for (const [id, t] of tracksMap.entries()) {
        if (!trackOrder.includes(id)) nextTracks.push(t);
      }
      const nextSteps = new Map<string, StepCell>();
      for (const [k, v] of stepsMap.entries()) {
        nextSteps.set(k, v);
      }
      const nextPiano = new Map<string, number>();
      for (const [k, v] of pianoMap.entries()) {
        nextPiano.set(k, v);
      }

      const finalTracks = nextTracks.length > 0 ? nextTracks : DEFAULT_TRACKS;
      latestSnapshotRef.current = {
        settings: nextSettings,
        tracks: finalTracks,
        steps: nextSteps,
        pianoRoll: nextPiano,
      };
      setSettings(nextSettings);
      setTracks(finalTracks);
      setSteps(nextSteps);
      setPianoRoll(nextPiano);
    };

    settingsMap.observe(syncReactState);
    tracksMap.observe(syncReactState);
    stepsMap.observe(syncReactState);
    pianoMap.observe(syncReactState);

    const awareness = new awarenessProtocol.Awareness(doc);
    awarenessRef.current = awareness;
    awareness.setLocalState({
      name: userProfile.name,
      color: userProfile.color,
      isSupporter: false,
      hoveredCell: null,
      selectedTrackId: 'lead',
    });

    const syncPeers = () => {
      const list: PeerAwareness[] = [];
      for (const [clientId, state] of awareness.getStates().entries()) {
        if (clientId === doc.clientID || !state) continue;
        list.push({
          clientId,
          name: String(state.name ?? 'Peer'),
          color: String(state.color ?? '#E85D1A'),
          isSupporter: Boolean(state.isSupporter),
          hoveredCell: state.hoveredCell ?? null,
          selectedTrackId: state.selectedTrackId ?? null,
        });
      }
      setPeers(list);
    };
    awareness.on('change', syncPeers);

    let ws: WebSocket | null = null;
    let closedByEffect = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const sendRaw = (data: Uint8Array) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    };

    const onDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'ws-remote') return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      sendRaw(encoding.toUint8Array(encoder));
    };

    const onAwarenessUpdate = (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown,
    ) => {
      if (origin === 'ws-remote') return;
      const changed = added.concat(updated, removed);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changed),
      );
      sendRaw(encoding.toUint8Array(encoder));
    };

    doc.on('update', onDocUpdate);
    awareness.on('update', onAwarenessUpdate);

    const connect = () => {
      if (closedByEffect) return;
      setStatus('connecting');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/${encodeURIComponent(roomId)}`;
      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        attempt = 0;
        setStatus('connected');

        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_SYNC);
        syncProtocol.writeSyncStep1(encoder, doc);
        sendRaw(encoding.toUint8Array(encoder));

        const awEncoder = encoding.createEncoder();
        encoding.writeVarUint(awEncoder, MSG_AWARENESS);
        encoding.writeVarUint8Array(
          awEncoder,
          awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID]),
        );
        sendRaw(encoding.toUint8Array(awEncoder));
      };

      ws.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        const data = new Uint8Array(event.data);
        const decoder = decoding.createDecoder(data);
        const msgType = decoding.readVarUint(decoder);

        if (msgType === MSG_SYNC) {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MSG_SYNC);
          syncProtocol.readSyncMessage(decoder, encoder, doc, 'ws-remote');
          if (encoding.length(encoder) > 1) {
            sendRaw(encoding.toUint8Array(encoder));
          }
        } else if (msgType === MSG_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(
            awareness,
            decoding.readVarUint8Array(decoder),
            'ws-remote',
          );
        }
      };

      ws.onclose = () => {
        setStatus('disconnected');
        if (!closedByEffect) {
          const delay = Math.min(4000, 400 * Math.pow(1.5, attempt));
          attempt += 1;
          reconnectTimer = setTimeout(connect, delay);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      doc.off('update', onDocUpdate);
      awareness.off('update', onAwarenessUpdate);
      awareness.destroy();
      undoManager.destroy();
      ws?.close();
      doc.destroy();
      docRef.current = null;
      undoRef.current = null;
      awarenessRef.current = null;
    };
  }, [roomId]);

  const updateUserName = useCallback((name: string) => {
    const clean = name.trim().slice(0, 20) || 'Producer';
    localStorage.setItem('looproom:name', clean);
    setUserProfile((prev) => {
      const next = { ...prev, name: clean };
      awarenessRef.current?.setLocalStateField('name', clean);
      return next;
    });
  }, []);

  const setHoveredCell = useCallback((cell: { trackId: string; step: number } | null) => {
    awarenessRef.current?.setLocalStateField('hoveredCell', cell);
  }, []);

  const setPeerSupporter = useCallback((isSupporter: boolean) => {
    awarenessRef.current?.setLocalStateField('isSupporter', isSupporter);
  }, []);

  const setSelectedTrackAwareness = useCallback((trackId: string | null) => {
    awarenessRef.current?.setLocalStateField('selectedTrackId', trackId);
  }, []);

  const toggleStep = useCallback((trackId: string, step: number, defaultNote?: number) => {
    const doc = docRef.current;
    if (!doc) return;
    const stepsMap = doc.getMap<StepCell>(Y_STEPS_KEY);
    const key = stepKey(trackId, step);
    const existing = stepsMap.get(key);

    doc.transact(() => {
      if (existing?.active) {
        stepsMap.delete(key);
      } else {
        stepsMap.set(key, {
          active: true,
          velocity: 0.85,
          ...(defaultNote !== undefined ? { note: existing?.note ?? defaultNote } : {}),
        });
      }
    }, LOCAL_ORIGIN);
  }, []);

  const setStepNote = useCallback((trackId: string, step: number, note: number) => {
    const doc = docRef.current;
    if (!doc) return;
    const stepsMap = doc.getMap<StepCell>(Y_STEPS_KEY);
    const key = stepKey(trackId, step);
    const existing = stepsMap.get(key);
    doc.transact(() => {
      stepsMap.set(key, {
        active: true,
        velocity: existing?.velocity ?? 0.85,
        note,
      });
    }, LOCAL_ORIGIN);
  }, []);

  const setPianoRollCell = useCallback(
    (trackId: string, midi: number, step: number, active: boolean) => {
      const doc = docRef.current;
      if (!doc) return;
      const pianoMap = doc.getMap<number>(Y_PIANOROLL_KEY);
      const key = pianoRollKey(trackId, midi, step);
      const currentlyHas = pianoMap.has(key);
      if (currentlyHas === active) return;

      doc.transact(() => {
        if (active) {
          pianoMap.set(key, 0.82);
        } else {
          pianoMap.delete(key);
        }
      }, LOCAL_ORIGIN);
    },
    [],
  );

  const clearPianoRoll = useCallback((trackId: string) => {
    const doc = docRef.current;
    if (!doc) return;
    const pianoMap = doc.getMap<number>(Y_PIANOROLL_KEY);
    const prefix = `${trackId}:`;
    doc.transact(() => {
      for (const k of Array.from(pianoMap.keys())) {
        if (k.startsWith(prefix)) pianoMap.delete(k);
      }
    }, LOCAL_ORIGIN);
  }, []);

  const applyPianoStencil = useCallback((trackId: string, grid: string[]) => {
    const doc = docRef.current;
    if (!doc) return;
    const pianoMap = doc.getMap<number>(Y_PIANOROLL_KEY);
    const prefix = `${trackId}:`;
    doc.transact(() => {
      for (const k of Array.from(pianoMap.keys())) {
        if (k.startsWith(prefix)) pianoMap.delete(k);
      }
      for (let r = 0; r < PIANO_ROLL_NOTES.length && r < grid.length; r++) {
        const midi = PIANO_ROLL_NOTES[r].midi;
        const rowStr = grid[r];
        for (let c = 0; c < rowStr.length; c++) {
          if (rowStr[c] === 'X') {
            pianoMap.set(pianoRollKey(trackId, midi, c), 0.78);
          }
        }
      }
    }, LOCAL_ORIGIN);
  }, []);

  const updateSetting = useCallback(<K extends keyof RoomSettings>(key: K, value: RoomSettings[K]) => {
    const doc = docRef.current;
    if (!doc) return;
    const settingsMap = doc.getMap<unknown>(Y_SETTINGS_KEY);
    doc.transact(() => {
      settingsMap.set(key, value);
    }, LOCAL_ORIGIN);
  }, []);

  const updateTrack = useCallback((trackId: string, patch: Partial<TrackConfig>) => {
    const doc = docRef.current;
    if (!doc) return;
    const tracksMap = doc.getMap<TrackConfig>(Y_TRACKS_KEY);
    const current = tracksMap.get(trackId);
    if (!current) return;
    doc.transact(() => {
      tracksMap.set(trackId, { ...current, ...patch });
    }, LOCAL_ORIGIN);
  }, []);

  const updateTrackSynth = useCallback((trackId: string, patch: Partial<SynthParams>) => {
    const doc = docRef.current;
    if (!doc) return;
    const tracksMap = doc.getMap<TrackConfig>(Y_TRACKS_KEY);
    const current = tracksMap.get(trackId);
    if (!current || !current.synth) return;
    doc.transact(() => {
      tracksMap.set(trackId, {
        ...current,
        synth: { ...current.synth!, ...patch },
      });
    }, LOCAL_ORIGIN);
  }, []);

  const clearTrack = useCallback((trackId: string) => {
    const doc = docRef.current;
    if (!doc) return;
    const stepsMap = doc.getMap<StepCell>(Y_STEPS_KEY);
    const pianoMap = doc.getMap<number>(Y_PIANOROLL_KEY);
    const prefix = `${trackId}:`;
    doc.transact(() => {
      for (const key of Array.from(stepsMap.keys())) {
        if (key.startsWith(prefix)) stepsMap.delete(key);
      }
      for (const key of Array.from(pianoMap.keys())) {
        if (key.startsWith(prefix)) pianoMap.delete(key);
      }
    }, LOCAL_ORIGIN);
  }, []);

  const loadQuickPreset = useCallback((preset: 'house' | 'lofi' | 'trap' | 'clear') => {
    const doc = docRef.current;
    if (!doc) return;
    const settingsMap = doc.getMap<unknown>(Y_SETTINGS_KEY);
    const stepsMap = doc.getMap<StepCell>(Y_STEPS_KEY);
    const pianoMap = doc.getMap<number>(Y_PIANOROLL_KEY);

    doc.transact(() => {
      for (const k of Array.from(stepsMap.keys())) stepsMap.delete(k);
      for (const k of Array.from(pianoMap.keys())) pianoMap.delete(k);

      if (preset === 'clear') return;

      if (preset === 'house') {
        settingsMap.set('bpm', 122);
        settingsMap.set('swing', 0.08);
        settingsMap.set('stepCount', 16);
        for (const s of [0, 4, 8, 12]) stepsMap.set(stepKey('kick', s), { active: true, velocity: 0.95 });
        for (const s of [4, 12]) stepsMap.set(stepKey('clap', s), { active: true, velocity: 0.8 });
        for (const s of [2, 6, 10, 14]) stepsMap.set(stepKey('hat', s), { active: true, velocity: 0.78 });
        for (const [s, n] of [[0, 48], [3, 48], [6, 51], [8, 53], [11, 55], [14, 51]] as const) {
          stepsMap.set(stepKey('bass', s), { active: true, velocity: 0.88, note: n });
        }
        for (const [s, n] of [[2, 60], [7, 63], [10, 67], [15, 70]] as const) {
          stepsMap.set(stepKey('lead', s), { active: true, velocity: 0.7, note: n });
        }
      } else if (preset === 'lofi') {
        settingsMap.set('bpm', 84);
        settingsMap.set('swing', 0.24);
        settingsMap.set('stepCount', 16);
        for (const s of [0, 7, 10]) stepsMap.set(stepKey('kick', s), { active: true, velocity: 0.88 });
        for (const s of [4, 12]) stepsMap.set(stepKey('snare', s), { active: true, velocity: 0.72 });
        for (const s of [0, 2, 4, 6, 8, 10, 12, 14]) {
          stepsMap.set(stepKey('hat', s), { active: true, velocity: s % 4 === 2 ? 0.55 : 0.35 });
        }
        for (const [s, n] of [[0, 48], [8, 53], [12, 55]] as const) {
          stepsMap.set(stepKey('bass', s), { active: true, velocity: 0.8, note: n });
        }
        // Warm 7th chords in Piano Roll
        for (const m of [60, 63, 67, 70]) pianoMap.set(pianoRollKey('lead', m, 0), 0.65);
        for (const m of [53, 60, 65, 68]) pianoMap.set(pianoRollKey('lead', m, 8), 0.62);
      } else if (preset === 'trap') {
        settingsMap.set('bpm', 140);
        settingsMap.set('swing', 0.04);
        settingsMap.set('stepCount', 16);
        for (const s of [0, 3, 6, 11, 14]) stepsMap.set(stepKey('kick', s), { active: true, velocity: 0.96 });
        for (const s of [8]) stepsMap.set(stepKey('snare', s), { active: true, velocity: 0.9 });
        for (const s of [8]) stepsMap.set(stepKey('clap', s), { active: true, velocity: 0.78 });
        for (const s of [0, 2, 4, 5, 6, 8, 10, 11, 12, 14, 15]) {
          stepsMap.set(stepKey('hat', s), { active: true, velocity: s % 2 === 1 ? 0.45 : 0.78 });
        }
        for (const [s, n] of [[0, 48], [3, 48], [6, 51], [11, 56], [14, 55]] as const) {
          stepsMap.set(stepKey('bass', s), { active: true, velocity: 0.92, note: n });
        }
        for (const [s, n] of [[0, 60], [4, 67], [8, 63], [12, 70]] as const) {
          stepsMap.set(stepKey('lead', s), { active: true, velocity: 0.68, note: n });
        }
      }
    }, LOCAL_ORIGIN);
  }, []);

  const undo = useCallback(() => {
    undoRef.current?.undo();
  }, []);

  const redo = useCallback(() => {
    undoRef.current?.redo();
  }, []);

  return {
    status,
    settings,
    tracks,
    steps,
    pianoRoll,
    peers,
    userProfile,
    canUndo,
    canRedo,
    latestSnapshotRef,
    updateUserName,
    setHoveredCell,
    setPeerSupporter,
    setSelectedTrackAwareness,
    toggleStep,
    setStepNote,
    setPianoRollCell,
    clearPianoRoll,
    applyPianoStencil,
    updateSetting,
    updateTrack,
    updateTrackSynth,
    clearTrack,
    loadQuickPreset,
    undo,
    redo,
  };
}
