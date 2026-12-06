import { useEffect, useState } from 'react';
import {
  PIANO_ROLL_NOTES,
  PIXEL_STENCILS,
  type TrackConfig,
} from '../../shared/types.ts';
import { pianoRollKey } from '../../shared/yjsSchema.ts';
import { playWalkmanClick } from '../audio/uiClickSfx.ts';
import { InfoTip } from './InfoTip.tsx';

interface PianoRollCanvasProps {
  synthTracks: TrackConfig[];
  selectedTrack: TrackConfig;
  stepCount: 16 | 32;
  playheadStep: number | null;
  pianoRoll: Map<string, number>;
  onSelectTrack: (trackId: string) => void;
  onPaintCell: (trackId: string, midi: number, step: number, active: boolean) => void;
  onApplyStencil: (trackId: string, grid: string[]) => void;
  onClearCanvas: (trackId: string) => void;
  onAuditionNote: (track: TrackConfig, midi: number) => void;
}

export function PianoRollCanvas({
  synthTracks,
  selectedTrack,
  stepCount,
  playheadStep,
  pianoRoll,
  onSelectTrack,
  onPaintCell,
  onApplyStencil,
  onClearCanvas,
  onAuditionNote,
}: PianoRollCanvasProps) {
  const [brushMode, setBrushMode] = useState<'draw' | 'erase'>('draw');
  const [dragState, setDragState] = useState<'draw' | 'erase' | null>(null);

  useEffect(() => {
    const stopDrag = () => setDragState(null);
    window.addEventListener('pointerup', stopDrag);
    return () => window.removeEventListener('pointerup', stopDrag);
  }, []);

  const steps = Array.from({ length: stepCount }, (_, i) => i);

  const handleCellDown = (
    e: React.PointerEvent,
    midi: number,
    step: number,
    isCurrentlyActive: boolean,
  ) => {
    e.preventDefault();
    const isRightClick = e.button === 2;
    const mode: 'draw' | 'erase' =
      isRightClick || brushMode === 'erase'
        ? 'erase'
        : isCurrentlyActive
          ? 'erase'
          : 'draw';

    setDragState(mode);
    onPaintCell(selectedTrack.id, midi, step, mode === 'draw');
    if (mode === 'draw') {
      playWalkmanClick('paint');
      onAuditionNote(selectedTrack, midi);
    } else {
      playWalkmanClick('soft');
    }
  };

  const handleCellEnter = (midi: number, step: number, isCurrentlyActive: boolean) => {
    if (!dragState) return;
    const shouldBeActive = dragState === 'draw';
    if (isCurrentlyActive !== shouldBeActive) {
      onPaintCell(selectedTrack.id, midi, step, shouldBeActive);
      if (shouldBeActive) {
        playWalkmanClick('paint');
      }
    }
  };

  return (
    <section className="piano-deck" aria-label="FL-Style Piano Roll Draw Canvas">
      <div className="piano-toolbar">
        <div className="piano-toolbar-left">
          <span className="piano-badge">DRAW BEAT · PIANO ROLL</span>
          <InfoTip text="Click and drag to paint notes or pixel-art shapes (like a skull!). Right-click to erase. Top rows are higher notes." />
          <div className="synth-tabs">
            {synthTracks.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`synth-tab ${selectedTrack.id === t.id ? 'active' : ''}`}
                onClick={() => {
                  playWalkmanClick('soft');
                  onSelectTrack(t.id);
                }}
              >
                {t.shortName} · {t.name}
              </button>
            ))}
          </div>
        </div>

        <div className="piano-toolbar-right">
          <div className="param-readout">
            <label>TOOL</label>
            <button
              type="button"
              className={`hw-btn small ${brushMode === 'draw' ? 'play-active' : ''}`}
              onClick={() => {
                playWalkmanClick('soft');
                setBrushMode('draw');
              }}
            >
              DRAW
            </button>
            <button
              type="button"
              className={`hw-btn small ${brushMode === 'erase' ? 'accent' : ''}`}
              onClick={() => {
                playWalkmanClick('soft');
                setBrushMode('erase');
              }}
            >
              ERASE
            </button>
          </div>

          <div className="param-readout">
            <label>STENCILS</label>
            <InfoTip text="Stamp a ready-made pixel-art shape onto the grid and hear what that picture sounds like." />
            {Object.entries(PIXEL_STENCILS).map(([key, stencil]) => (
              <button
                key={key}
                type="button"
                className="hw-btn small"
                onClick={() => {
                  playWalkmanClick('clunk');
                  onApplyStencil(selectedTrack.id, stencil.grid);
                }}
                title={`Stamp ${stencil.label} pixel-art onto ${selectedTrack.name}`}
              >
                {stencil.label.toUpperCase()}
              </button>
            ))}
            <button
              type="button"
              className="hw-btn small"
              onClick={() => {
                playWalkmanClick('soft');
                onClearCanvas(selectedTrack.id);
              }}
            >
              CLEAR
            </button>
          </div>
        </div>
      </div>

      <div
        className="piano-grid-scroll"
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="piano-grid-wrap">
          <div className="piano-ruler">
            <div className="piano-key-corner">PITCH</div>
            <div
              className="piano-step-nums"
              style={{ gridTemplateColumns: `repeat(${stepCount}, minmax(0, 1fr))` }}
            >
              {steps.map((s) => (
                <div
                  key={s}
                  className={`step-num ${s % 4 === 0 ? 'beat-start' : ''} ${
                    playheadStep === s ? 'is-playhead' : ''
                  }`}
                >
                  {String(s + 1).padStart(2, '0')}
                </div>
              ))}
            </div>
          </div>

          {PIANO_ROLL_NOTES.map((note) => {
            const isRoot = note.label.startsWith('C');
            return (
              <div
                key={note.midi}
                className={`piano-row ${isRoot ? 'root-row' : ''}`}
              >
                <button
                  type="button"
                  className={`piano-key-btn ${isRoot ? 'root-key' : ''}`}
                  onClick={() => {
                    playWalkmanClick('paint');
                    onAuditionNote(selectedTrack, note.midi);
                  }}
                >
                  {note.label}
                </button>
                <div
                  className="piano-cells"
                  style={{ gridTemplateColumns: `repeat(${stepCount}, minmax(0, 1fr))` }}
                >
                  {steps.map((step) => {
                    const active = pianoRoll.has(
                      pianoRollKey(selectedTrack.id, note.midi, step),
                    );
                    const altBeat = Math.floor(step / 4) % 2 === 1;
                    const isPlayhead = playheadStep === step;
                    return (
                      <div
                        key={step}
                        role="button"
                        tabIndex={-1}
                        className={[
                          'piano-cell',
                          altBeat ? 'alt-beat' : '',
                          active ? 'active-note' : '',
                          isPlayhead ? 'is-playhead' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onPointerDown={(e) => handleCellDown(e, note.midi, step, active)}
                        onPointerEnter={() => handleCellEnter(note.midi, step, active)}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
