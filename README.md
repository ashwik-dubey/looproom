# LoopRoom

A multiplayer drum machine and synth sequencer in the browser. Open a room link, drop it to friends, and make beats together live without installing anything.

## What's in here

- **Step sequencer + polyphonic Piano Roll:** 4 synthesized drum tracks (kick, snare, closed hat, clap) and 2 synth tracks (analog bass, poly lead) with cutoff, resonance, and ADSR controls.
- **Draw Beat mode:** FL-style click-and-drag piano roll where you can paint notes or stamp pixel-art shapes (skull, heart, arcade) and hear what they sound like.
- **Sample-accurate timing:** Web Audio API lookahead scheduler (`AudioContext.currentTime`) instead of `setInterval`, so the rhythm doesn't drift when the UI updates.
- **Multiplayer sync + personal undo:** Built on Yjs CRDTs over WebSockets. `Ctrl+Z` only undoes your own edits without reverting someone else's pattern.
- **Exports:** Client-side `OfflineAudioContext` 16-bit `.wav` mixdown, individual track stems, and `.webm` tape-reel video loops.
- **Accounts & gallery:** Salted `scrypt` auth with `HttpOnly` cookies, room snapshots, room forking, public beat gallery, and Ko-fi webhook support.

## Running locally

Requires Node.js 22+ (uses built-in `node:sqlite` when Turso env vars aren't set).

```bash
npm install
npm run dev
```

Frontend runs on `http://localhost:5173` and proxies `/api` and `/ws` to the backend on port `3001`.

Note for Windows PowerShell: if `npm` fails with an execution policy error for `npm.ps1`, use `npm.cmd install` and `npm.cmd run dev`.

## Environment variables

Locally, none are required. For production (see `DEPLOY.md` and `render.yaml`):

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP/WebSocket port (defaults to `3001`) |
| `TURSO_DATABASE_URL` | Turso `libsql://` URL (falls back to `server/data/looproom.db` if unset) |
| `TURSO_AUTH_TOKEN` | Turso read/write token |
| `ALLOWED_ORIGINS` | Comma-separated allowed origins for production proxies |
| `KOFI_VERIFICATION_TOKEN` | Token from Ko-fi webhook settings |
| `VITE_KOFI_URL` | Public Ko-fi link shown in the Supporters drawer |
| `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile server secret (optional) |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile site key (optional) |

## Stack

- React 19, TypeScript, Vite
- Web Audio API (`AudioContext`, `OfflineAudioContext`, `MediaRecorder`)
- Yjs + `y-protocols` + `ws`
- `node:sqlite` locally, `@libsql/client` (Turso) in production
