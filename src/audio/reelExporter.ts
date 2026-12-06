import { PIANO_ROLL_NOTES } from '../../shared/types.ts';
import { pianoRollKey, stepKey } from '../../shared/yjsSchema.ts';
import type { LookaheadScheduler, PlaybackSnapshot } from './scheduler.ts';
import { downloadBlob } from './wavExporter.ts';

export async function recordWalkmanReel(
  scheduler: LookaheadScheduler,
  getSnapshot: () => PlaybackSnapshot,
  activeTrackId: string,
  roomId: string,
  onProgress?: (pct: number) => void,
): Promise<void> {
  const snap = getSnapshot();
  const { bpm, stepCount } = snap.settings;
  const loopMs = (stepCount * (60 / bpm / 4)) * 1000;
  const durationMs = Math.max(3200, Math.min(10000, loopMs * 2));

  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const audioStream = scheduler.getAudioStream();
  const videoStream = canvas.captureStream(30);
  const combined = new MediaStream([
    ...videoStream.getVideoTracks(),
    ...audioStream.getAudioTracks(),
  ]);

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
    ? 'video/webm;codecs=vp9,opus'
    : 'video/webm';

  const recorder = new MediaRecorder(combined, { mimeType });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const wasPlaying = scheduler.getPlaying();
  if (!wasPlaying) scheduler.start();

  const startTime = performance.now();
  let animId = 0;

  const drawFrame = (now: number) => {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / durationMs);
    onProgress?.(Math.round(progress * 100));

    const currentSnap = getSnapshot();
    const stepDurMs = (60 / currentSnap.settings.bpm / 4) * 1000;
    const currentStep = Math.floor((elapsed / stepDurMs) % currentSnap.settings.stepCount);

    // Walkman Chassis Background
    ctx.fillStyle = '#e6e1d6';
    ctx.fillRect(0, 0, 720, 720);

    // Top Walkman Blue Header Stripe
    ctx.fillStyle = '#1b3b6f';
    ctx.fillRect(32, 32, 656, 84);

    ctx.fillStyle = '#f6f3ec';
    ctx.font = '700 28px "Space Grotesk", sans-serif';
    ctx.fillText('LOOPROOM // TAPE DECK', 54, 78);

    ctx.fillStyle = '#e85d1a';
    ctx.fillRect(540, 52, 126, 42);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 18px "IBM Plex Mono", monospace';
    ctx.fillText(`${currentSnap.settings.bpm} BPM`, 562, 79);

    // Cassette Tape Spools Strip
    ctx.fillStyle = '#1c1b1a';
    ctx.fillRect(32, 132, 656, 110);

    const angle = (elapsed / 1000) * 3.2;
    for (const cx of [210, 510]) {
      ctx.save();
      ctx.translate(cx, 187);
      ctx.rotate(angle);
      ctx.strokeStyle = '#e6e1d6';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, Math.PI * 2);
      ctx.stroke();
      for (let t = 0; t < 3; t++) {
        const a = (t * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 10, Math.sin(a) * 10);
        ctx.lineTo(Math.cos(a) * 30, Math.sin(a) * 30);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.fillStyle = '#e85d1a';
    ctx.fillRect(275, 170, 170, 34);
    ctx.fillStyle = '#1c1b1a';
    ctx.font = '600 15px "IBM Plex Mono", monospace';
    ctx.fillText(`ROOM: ${roomId.toUpperCase()}`, 288, 193);

    // Piano Roll Pixel-Art Canvas
    const gridX = 32;
    const gridY = 264;
    const gridW = 656;
    const gridH = 384;
    ctx.fillStyle = '#dfd9cd';
    ctx.fillRect(gridX, gridY, gridW, gridH);
    ctx.strokeStyle = '#1c1b1a';
    ctx.lineWidth = 2;
    ctx.strokeRect(gridX, gridY, gridW, gridH);

    const cols = currentSnap.settings.stepCount;
    const rows = PIANO_ROLL_NOTES.length;
    const cellW = gridW / cols;
    const cellH = gridH / rows;

    for (let r = 0; r < rows; r++) {
      const midi = PIANO_ROLL_NOTES[r].midi;
      for (let c = 0; c < cols; c++) {
        const isPlayhead = c === currentStep;
        const hasNote = currentSnap.pianoRoll.has(pianoRollKey(activeTrackId, midi, c));
        const hasStep =
          currentSnap.steps.get(stepKey(activeTrackId, c))?.active &&
          (currentSnap.steps.get(stepKey(activeTrackId, c))?.note ?? 60) === midi;

        if (hasNote || hasStep) {
          ctx.fillStyle = isPlayhead ? '#e85d1a' : '#1b3b6f';
          ctx.fillRect(gridX + c * cellW + 2, gridY + r * cellH + 2, cellW - 4, cellH - 4);
        } else if (isPlayhead) {
          ctx.fillStyle = 'rgba(232, 93, 26, 0.14)';
          ctx.fillRect(gridX + c * cellW, gridY + r * cellH, cellW, gridH);
        }
      }
    }

    // Bottom Footer
    ctx.fillStyle = '#1c1b1a';
    ctx.font = '600 16px "IBM Plex Mono", monospace';
    ctx.fillText(`TRACK: ${activeTrackId.toUpperCase()}  ·  STEP ${String(currentStep + 1).padStart(2, '0')}/${cols}`, 32, 684);

    if (elapsed < durationMs) {
      animId = requestAnimationFrame(drawFrame);
    }
  };

  await new Promise<void>((resolve) => {
    recorder.onstop = () => {
      cancelAnimationFrame(animId);
      if (!wasPlaying) scheduler.stop();
      const blob = new Blob(chunks, { type: mimeType });
      downloadBlob(blob, `${roomId}-tape-reel.webm`);
      resolve();
    };
    recorder.start(100);
    animId = requestAnimationFrame(drawFrame);
    setTimeout(() => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, durationMs);
  });
}
