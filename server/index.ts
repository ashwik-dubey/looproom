import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { WebSocket, WebSocketServer } from 'ws';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  readSettingsFromDoc,
  restoreSnapshotIntoDoc,
  seedDefaultRoom,
} from '../shared/yjsSchema.ts';
import { isCreatorUsername } from '../shared/types.ts';
import { validatePassword, validateUsername } from '../shared/validation.ts';
import { RoomStore } from './store.ts';

const PORT = Number(process.env.PORT ?? 3001);
const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const SESSION_COOKIE = 'lr_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface RoomContext {
  roomId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Map<WebSocket, Set<number>>;
  saveTimer: ReturnType<typeof setTimeout> | null;
}

const store = new RoomStore();
const rooms = new Map<string, RoomContext>();
const authAttempts = new Map<string, number[]>();
const wsConnectionsByIp = new Map<string, number>();
const MAX_WS_PER_IP = 25;

async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // Turnstile not configured; fall back to rate-limit + honeypot
  if (!token) return false;
  try {
    const form = new URLSearchParams({
      secret,
      response: token,
      remoteip: ip,
    });
    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
    });
    const data = (await resp.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  }
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  if (authAttempts.size > 1000) {
    for (const [k, tsList] of authAttempts.entries()) {
      const fresh = tsList.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) authAttempts.delete(k);
      else authAttempts.set(k, fresh);
    }
  }
  const list = (authAttempts.get(ip) ?? []).filter((ts) => now - ts < windowMs);
  if (list.length >= 20) {
    authAttempts.set(ip, list);
    return true;
  }
  list.push(now);
  authAttempts.set(ip, list);
  return false;
}

function isOriginAllowed(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients (curl/Node) omit Origin
  const host = req.headers.host;
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.host === host) return true;
    const fwdHost = req.headers['x-forwarded-host'];
    if (typeof fwdHost === 'string' && parsed.host === fwdHost) return true;

    // Allow local dev proxy (Vite on localhost:5173 or laptop LAN IP -> API on localhost:3001)
    const hostNameOnly = host.split(':')[0];
    const isLocalHost = hostNameOnly === 'localhost' || hostNameOnly === '127.0.0.1';
    if (isLocalHost && process.env.NODE_ENV !== 'production') {
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    }

    const extra = (process.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return extra.includes(origin);
  } catch {
    return false;
  }
}

function setSecurityHeaders(res: http.ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self' ws: wss:; img-src 'self' data: blob:; media-src 'self' blob:;",
  );
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hashHex] = stored.split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function parseCookies(req: http.IncomingMessage): Record<string, string> {
  const raw = req.headers.cookie ?? '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

async function getSessionUser(req: http.IncomingMessage) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  return store.getUserBySession(token);
}

function setSessionCookie(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  token: string,
): void {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const isHttps = req.headers['x-forwarded-proto'] === 'https';
  const secureFlag = isHttps ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secureFlag}`,
  );
}

function clearSessionCookie(res: http.ServerResponse): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
  );
}

function sanitizeRoomId(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 40);
  return cleaned || 'lobby';
}

function generateRoomId(): string {
  return `jam-${crypto.randomBytes(3).toString('hex')}`;
}

function generateBeatSlug(): string {
  return `beat-${crypto.randomBytes(3).toString('hex')}`;
}

function sendBinary(ws: WebSocket, data: Uint8Array): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(data, (err) => {
      if (err) ws.terminate();
    });
  }
}

function scheduleSave(ctx: RoomContext): void {
  if (ctx.saveTimer) clearTimeout(ctx.saveTimer);
  ctx.saveTimer = setTimeout(() => {
    ctx.saveTimer = null;
    void store.saveRoomState(ctx.roomId, Y.encodeStateAsUpdate(ctx.doc));
  }, 400);
}

async function getOrCreateRoom(rawRoomId: string): Promise<RoomContext> {
  const roomId = sanitizeRoomId(rawRoomId);
  const existing = rooms.get(roomId);
  if (existing) return existing;

  const doc = new Y.Doc();
  const saved = await store.loadRoomState(roomId);
  if (saved) {
    Y.applyUpdate(doc, saved, 'load');
  } else {
    seedDefaultRoom(doc, 'seed');
    await store.saveRoomState(roomId, Y.encodeStateAsUpdate(doc));
  }

  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null);

  const ctx: RoomContext = {
    roomId,
    doc,
    awareness,
    conns: new Map(),
    saveTimer: null,
  };

  doc.on('update', (update: Uint8Array, origin: unknown) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MSG_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    const payload = encoding.toUint8Array(encoder);

    for (const conn of ctx.conns.keys()) {
      if (conn !== origin) {
        sendBinary(conn, payload);
      }
    }
    scheduleSave(ctx);
  });

  awareness.on(
    'update',
    (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown,
    ) => {
      const changedClients = added.concat(updated, removed);
      if (origin instanceof WebSocket) {
        const controlled = ctx.conns.get(origin);
        if (controlled) {
          for (const id of added) controlled.add(id);
          for (const id of removed) controlled.delete(id);
        }
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients),
      );
      const payload = encoding.toUint8Array(encoder);
      for (const conn of ctx.conns.keys()) {
        sendBinary(conn, payload);
      }
    },
  );

  rooms.set(roomId, ctx);
  return ctx;
}

function readRawBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 1_000_000) {
        req.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof Error && err.message === 'Invalid JSON object') throw err;
    throw new Error('Invalid JSON');
  }
}

function jsonResponse(res: http.ServerResponse, status: number, body: unknown): void {
  setSecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

const DIST_DIR = path.resolve(process.cwd(), 'dist');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const pathname = url.pathname;
  const clientIp = req.socket.remoteAddress ?? 'unknown';

  try {
    // Ko-fi webhook is called server-to-server (authenticated via verification_token)
    if (pathname === '/api/webhooks/kofi' && req.method === 'POST') {
      const expectedToken = process.env.KOFI_VERIFICATION_TOKEN;
      if (!expectedToken) {
        jsonResponse(res, 503, { error: 'Ko-fi webhook token not configured on server.' });
        return;
      }
      const raw = await readRawBody(req);
      const form = new URLSearchParams(raw);
      const dataStr = form.get('data');
      if (!dataStr) {
        jsonResponse(res, 400, { error: 'Missing Ko-fi data payload' });
        return;
      }
      const payload = JSON.parse(dataStr) as Record<string, unknown>;
      const provided = Buffer.from(String(payload.verification_token ?? ''), 'utf8');
      const expected = Buffer.from(expectedToken, 'utf8');
      if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
        jsonResponse(res, 403, { error: 'Invalid verification token' });
        return;
      }

      const fromName = String(payload.from_name ?? 'Anonymous').trim().slice(0, 40) || 'Anonymous';
      const message = String(payload.message ?? '').trim().slice(0, 140);
      const amount = Number(payload.amount ?? 0);
      const currency = String(payload.currency ?? 'USD').trim().slice(0, 8) || 'USD';
      const txId = String(payload.kofi_transaction_id ?? crypto.randomUUID()).slice(0, 80);

      // Allow supporter to put @looproom_username in their Ko-fi message or match from_name
      const mentionMatch = message.match(/@([a-zA-Z0-9_-]{3,24})/);
      const displayUser = mentionMatch ? mentionMatch[1] : fromName;

      await store.recordDonation({
        id: txId,
        username: displayUser,
        amount: Number.isFinite(amount) ? amount : 0,
        currency,
        message,
        createdAt: Date.now(),
      });
      if (mentionMatch && fromName !== displayUser) {
        await store.markUserSupporter(fromName);
      }

      jsonResponse(res, 200, { ok: true });
      return;
    }

    if ((req.method === 'POST' || req.method === 'DELETE') && !isOriginAllowed(req)) {
      jsonResponse(res, 403, { error: 'Forbidden origin' });
      return;
    }

    if (pathname === '/api/donations' && req.method === 'GET') {
      jsonResponse(res, 200, { donations: await store.listDonations() });
      return;
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      jsonResponse(res, 200, { ok: true });
      return;
    }

    // --- Safe Auth Routes ---
    if (pathname === '/api/auth/me' && req.method === 'GET') {
      const user = await getSessionUser(req);
      jsonResponse(res, 200, { user });
      return;
    }

    if (pathname === '/api/auth/register' && req.method === 'POST') {
      if (isRateLimited(clientIp)) {
        jsonResponse(res, 429, { error: 'Too many attempts. Try again later.' });
        return;
      }
      const body = await readJsonBody(req);
      if (String(body.hp ?? '').trim().length > 0) {
        jsonResponse(res, 400, { error: 'Bot check failed.' });
        return;
      }
      const turnstileOk = await verifyTurnstile(String(body.turnstileToken ?? ''), clientIp);
      if (!turnstileOk) {
        jsonResponse(res, 403, { error: 'Bot verification failed. Please retry.' });
        return;
      }
      const username = String(body.username ?? '').trim();
      const password = String(body.password ?? '');
      if (body.consent !== true) {
        jsonResponse(res, 400, {
          error: 'You must agree to the Privacy Policy and Terms of Service to sign up.',
        });
        return;
      }

      const userErr = validateUsername(username);
      if (userErr) {
        jsonResponse(res, 400, { error: userErr });
        return;
      }
      const passErr = validatePassword(password, username);
      if (passErr) {
        jsonResponse(res, 400, { error: passErr });
        return;
      }
      if (await store.findUserByUsername(username)) {
        jsonResponse(res, 409, { error: 'Username is already taken.' });
        return;
      }

      const user = await store.createUser(crypto.randomUUID(), username, hashPassword(password));
      const token = crypto.randomBytes(32).toString('hex');
      await store.createSession(token, user.id, Date.now() + SESSION_TTL_MS);
      setSessionCookie(req, res, token);
      jsonResponse(res, 201, { user });
      return;
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      if (isRateLimited(clientIp)) {
        jsonResponse(res, 429, { error: 'Too many attempts. Try again later.' });
        return;
      }
      const body = await readJsonBody(req);
      if (String(body.hp ?? '').trim().length > 0) {
        jsonResponse(res, 400, { error: 'Bot check failed.' });
        return;
      }
      const turnstileOk = await verifyTurnstile(String(body.turnstileToken ?? ''), clientIp);
      if (!turnstileOk) {
        jsonResponse(res, 403, { error: 'Bot verification failed. Please retry.' });
        return;
      }
      const username = String(body.username ?? '').trim();
      const password = String(body.password ?? '');

      const found = await store.findUserByUsername(username);
      if (!found || !verifyPassword(password, found.password_hash)) {
        jsonResponse(res, 401, { error: 'Invalid username or password.' });
        return;
      }

      const token = crypto.randomBytes(32).toString('hex');
      await store.createSession(token, found.id, Date.now() + SESSION_TTL_MS);
      setSessionCookie(req, res, token);
      jsonResponse(res, 200, {
        user: {
          id: found.id,
          username: found.username,
          isSupporter: Boolean(found.is_supporter) || isCreatorUsername(found.username),
          createdAt: found.created_at,
        },
      });
      return;
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const token = parseCookies(req)[SESSION_COOKIE];
      if (token) await store.deleteSession(token);
      clearSessionCookie(res);
      jsonResponse(res, 200, { ok: true });
      return;
    }

    if (pathname === '/api/auth/account' && req.method === 'DELETE') {
      const user = await getSessionUser(req);
      if (!user) {
        jsonResponse(res, 401, { error: 'Sign in required.' });
        return;
      }
      const body = await readJsonBody(req);
      const password = String(body.password ?? '');
      const stored = await store.findUserByUsername(user.username);
      if (!stored || !verifyPassword(password, stored.password_hash)) {
        jsonResponse(res, 401, { error: 'Incorrect password.' });
        return;
      }
      await store.deleteUserAccount(user.id);
      clearSessionCookie(res);
      jsonResponse(res, 200, { ok: true });
      return;
    }

    // --- Public Beat Gallery Routes (Auth Required) ---
    if (pathname === '/api/beats' && req.method === 'GET') {
      const user = await getSessionUser(req);
      if (!user) {
        jsonResponse(res, 401, { error: 'Sign in required to view the Beat Gallery.' });
        return;
      }
      jsonResponse(res, 200, { beats: await store.listPublishedBeats() });
      return;
    }

    if (pathname === '/api/beats' && req.method === 'POST') {
      const user = await getSessionUser(req);
      if (!user) {
        jsonResponse(res, 401, { error: 'Sign in required to publish a beat.' });
        return;
      }
      const body = await readJsonBody(req);
      const roomId = sanitizeRoomId(String(body.roomId ?? 'studio-01'));
      const title = String(body.title ?? '').trim().slice(0, 60) || 'Untitled LoopRoom Beat';
      const ctx = await getOrCreateRoom(roomId);
      const settings = readSettingsFromDoc(ctx.doc);

      const meta = {
        id: crypto.randomUUID(),
        slug: generateBeatSlug(),
        title,
        authorName: user.username,
        bpm: settings.bpm,
        stepCount: settings.stepCount,
        likes: 0,
        createdAt: Date.now(),
      };
      await store.publishBeat(meta, user.id, Y.encodeStateAsUpdate(ctx.doc));
      jsonResponse(res, 201, { beat: meta });
      return;
    }

    const beatLoadMatch = pathname.match(/^\/api\/beats\/([^/]+)\/load$/);
    if (beatLoadMatch && req.method === 'POST') {
      const slug = decodeURIComponent(beatLoadMatch[1]);
      const state = await store.getPublishedBeatState(slug);
      if (!state) {
        jsonResponse(res, 404, { error: 'Published beat not found.' });
        return;
      }
      const newRoomId = generateRoomId();
      await store.saveRoomState(newRoomId, state);
      jsonResponse(res, 201, { roomId: newRoomId });
      return;
    }

    const beatLikeMatch = pathname.match(/^\/api\/beats\/([^/]+)\/like$/);
    if (beatLikeMatch && req.method === 'POST') {
      const user = await getSessionUser(req);
      if (!user) {
        jsonResponse(res, 401, { error: 'Sign in required to like a beat.' });
        return;
      }
      const slug = decodeURIComponent(beatLikeMatch[1]);
      const likes = await store.likePublishedBeat(slug);
      if (likes === null) {
        jsonResponse(res, 404, { error: 'Published beat not found.' });
        return;
      }
      jsonResponse(res, 200, { likes });
      return;
    }

    // --- Room Snapshot & Fork Routes (Auth Required) ---
    const snapListMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/snapshots$/);
    if (snapListMatch) {
      const user = await getSessionUser(req);
      if (!user) {
        jsonResponse(res, 401, { error: 'Sign in required to access snapshots.' });
        return;
      }
      const roomId = sanitizeRoomId(decodeURIComponent(snapListMatch[1]));
      if (req.method === 'GET') {
        jsonResponse(res, 200, { snapshots: await store.listSnapshots(roomId) });
        return;
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        const ctx = await getOrCreateRoom(roomId);
        const settings = readSettingsFromDoc(ctx.doc);
        const name = String(body.name ?? '').trim().slice(0, 60) || `Snapshot ${new Date().toLocaleTimeString()}`;
        const createdBy = String(body.createdBy ?? '').trim().slice(0, 30) || 'Producer';
        const meta = {
          id: crypto.randomUUID(),
          roomId,
          name,
          createdBy,
          createdAt: Date.now(),
          bpm: settings.bpm,
          stepCount: settings.stepCount,
        };
        await store.createSnapshot(meta, Y.encodeStateAsUpdate(ctx.doc));
        jsonResponse(res, 201, { snapshot: meta });
        return;
      }
    }

    const snapRestoreMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/snapshots\/([^/]+)\/restore$/);
    if (snapRestoreMatch && req.method === 'POST') {
      const user = await getSessionUser(req);
      if (!user) {
        jsonResponse(res, 401, { error: 'Sign in required to restore snapshots.' });
        return;
      }
      const roomId = sanitizeRoomId(decodeURIComponent(snapRestoreMatch[1]));
      const snapshotId = decodeURIComponent(snapRestoreMatch[2]);
      const snapState = await store.getSnapshotState(snapshotId, roomId);
      if (!snapState) {
        jsonResponse(res, 404, { error: 'Snapshot not found' });
        return;
      }
      const ctx = await getOrCreateRoom(roomId);
      restoreSnapshotIntoDoc(ctx.doc, snapState, 'snapshot-restore');
      await store.saveRoomState(roomId, Y.encodeStateAsUpdate(ctx.doc));
      jsonResponse(res, 200, { ok: true });
      return;
    }

    const snapDeleteMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/snapshots\/([^/]+)$/);
    if (snapDeleteMatch && req.method === 'DELETE') {
      const user = await getSessionUser(req);
      if (!user) {
        jsonResponse(res, 401, { error: 'Sign in required to delete snapshots.' });
        return;
      }
      const roomId = sanitizeRoomId(decodeURIComponent(snapDeleteMatch[1]));
      const snapshotId = decodeURIComponent(snapDeleteMatch[2]);
      const deleted = await store.deleteSnapshot(snapshotId, roomId);
      if (!deleted) {
        jsonResponse(res, 404, { error: 'Snapshot not found' });
        return;
      }
      jsonResponse(res, 200, { ok: true });
      return;
    }

    const forkMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/fork$/);
    if (forkMatch && req.method === 'POST') {
      const user = await getSessionUser(req);
      if (!user) {
        jsonResponse(res, 401, { error: 'Sign in required to fork a room.' });
        return;
      }
      const roomId = sanitizeRoomId(decodeURIComponent(forkMatch[1]));
      const body = await readJsonBody(req);
      const snapshotId = typeof body.snapshotId === 'string' ? body.snapshotId : null;

      let sourceState: Uint8Array | null = null;
      if (snapshotId) {
        sourceState = await store.getSnapshotState(snapshotId, roomId);
      } else {
        const ctx = await getOrCreateRoom(roomId);
        sourceState = Y.encodeStateAsUpdate(ctx.doc);
      }

      if (!sourceState) {
        jsonResponse(res, 404, { error: 'Source state not found' });
        return;
      }

      const newRoomId = generateRoomId();
      await store.saveRoomState(newRoomId, sourceState);
      jsonResponse(res, 201, { roomId: newRoomId });
      return;
    }

    // Serve built frontend in production if dist/ exists
    if (fs.existsSync(DIST_DIR)) {
      const relPath = pathname === '/' ? '/index.html' : pathname;
      const resolved = path.resolve(DIST_DIR, '.' + relPath);
      const inDist = resolved === DIST_DIR || resolved.startsWith(DIST_DIR + path.sep);
      const filePath =
        inDist && fs.existsSync(resolved) && fs.statSync(resolved).isFile()
          ? resolved
          : path.join(DIST_DIR, 'index.html');
      const ext = path.extname(filePath);
      setSecurityHeaders(res);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    jsonResponse(res, 404, { error: 'Not found' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'Invalid JSON' || msg === 'Invalid JSON object' || msg === 'Body too large') {
      jsonResponse(res, 400, { error: msg });
      return;
    }
    console.error('HTTP error:', err);
    jsonResponse(res, 500, { error: 'Internal server error' });
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

server.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  if (!url.pathname.startsWith('/ws') || !isOriginAllowed(req)) {
    socket.destroy();
    return;
  }

  const clientIp = req.socket.remoteAddress ?? 'unknown';
  const currentCount = wsConnectionsByIp.get(clientIp) ?? 0;
  if (currentCount >= MAX_WS_PER_IP) {
    socket.destroy();
    return;
  }
  wsConnectionsByIp.set(clientIp, currentCount + 1);

  const rawRoom = url.pathname.replace(/^\/ws\/?/, '') || url.searchParams.get('room') || 'lobby';
  const roomId = sanitizeRoomId(decodeURIComponent(rawRoom));

  try {
    const ctx = await getOrCreateRoom(roomId);
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.once('close', () => {
        const c = wsConnectionsByIp.get(clientIp) ?? 1;
        if (c <= 1) wsConnectionsByIp.delete(clientIp);
        else wsConnectionsByIp.set(clientIp, c - 1);
      });
      wss.emit('connection', ws, ctx);
    });
  } catch {
    const c = wsConnectionsByIp.get(clientIp) ?? 1;
    if (c <= 1) wsConnectionsByIp.delete(clientIp);
    else wsConnectionsByIp.set(clientIp, c - 1);
    socket.destroy();
  }
});

wss.on('connection', (ws: WebSocket, ctx: RoomContext) => {
  ctx.conns.set(ws, new Set());

  const syncEncoder = encoding.createEncoder();
  encoding.writeVarUint(syncEncoder, MSG_SYNC);
  syncProtocol.writeSyncStep1(syncEncoder, ctx.doc);
  sendBinary(ws, encoding.toUint8Array(syncEncoder));

  const awarenessStates = ctx.awareness.getStates();
  if (awarenessStates.size > 0) {
    const awEncoder = encoding.createEncoder();
    encoding.writeVarUint(awEncoder, MSG_AWARENESS);
    encoding.writeVarUint8Array(
      awEncoder,
      awarenessProtocol.encodeAwarenessUpdate(ctx.awareness, Array.from(awarenessStates.keys())),
    );
    sendBinary(ws, encoding.toUint8Array(awEncoder));
  }

  ws.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
    try {
      const data = raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : Array.isArray(raw)
          ? new Uint8Array(Buffer.concat(raw))
          : new Uint8Array(raw);

      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MSG_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, ctx.doc, ws);
        if (encoding.length(encoder) > 1) {
          sendBinary(ws, encoding.toUint8Array(encoder));
        }
      } else if (messageType === MSG_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(
          ctx.awareness,
          decoding.readVarUint8Array(decoder),
          ws,
        );
      }
    } catch {
      ws.close(1003, 'Invalid protocol frame');
    }
  });

  ws.on('close', () => {
    const controlled = ctx.conns.get(ws);
    ctx.conns.delete(ws);
    if (controlled && controlled.size > 0) {
      awarenessProtocol.removeAwarenessStates(ctx.awareness, Array.from(controlled), null);
    }
    if (ctx.conns.size === 0) {
      if (ctx.saveTimer) {
        clearTimeout(ctx.saveTimer);
        ctx.saveTimer = null;
      }
      void store.saveRoomState(ctx.roomId, Y.encodeStateAsUpdate(ctx.doc));
    }
  });
});

await store.init();
server.listen(PORT, () => {
  console.log(`LoopRoom server listening on http://localhost:${PORT}`);
});
