import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createClient, type Client, type InValue } from '@libsql/client';
import {
  isCreatorUsername,
  type AuthUser,
  type DonationRecord,
  type PublishedBeatMeta,
  type SnapshotMeta,
} from '../shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
const DB_PATH = path.join(DATA_DIR, 'looproom.db');

export interface StoredUserRow {
  id: string;
  username: string;
  password_hash: string;
  is_supporter: number;
  created_at: number;
}

type SqlParam = string | number | Uint8Array | null;

export class RoomStore {
  private localDb: DatabaseSync | null = null;
  private tursoClient: Client | null = null;

  async init(): Promise<void> {
    const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
    if (tursoUrl) {
      this.tursoClient = createClient({
        url: tursoUrl,
        authToken: process.env.TURSO_AUTH_TOKEN?.trim(),
      });
      console.log('LoopRoom store: connected to Turso');
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      this.localDb = new DatabaseSync(DB_PATH);
      this.localDb.exec('PRAGMA journal_mode = WAL;');
      console.log('LoopRoom store: using local SQLite at', DB_PATH);
    }

    const statements = [
      `CREATE TABLE IF NOT EXISTS rooms (
        room_id TEXT PRIMARY KEY,
        yjs_state BLOB NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        bpm INTEGER NOT NULL,
        step_count INTEGER NOT NULL,
        yjs_state BLOB NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_snapshots_room ON snapshots(room_id, created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        is_supporter INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS published_beats (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        bpm INTEGER NOT NULL,
        step_count INTEGER NOT NULL,
        likes INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        yjs_state BLOB NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_beats_created ON published_beats(created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS donations (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        amount REAL NOT NULL,
        currency TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_donations_created ON donations(created_at DESC)`,
    ];

    for (const sql of statements) {
      await this.run(sql);
    }

    try {
      await this.run('ALTER TABLE users ADD COLUMN is_supporter INTEGER NOT NULL DEFAULT 0');
    } catch {
      // Column already exists
    }
  }

  private async run(sql: string, args: SqlParam[] = []): Promise<number> {
    if (this.tursoClient) {
      const res = await this.tursoClient.execute({ sql, args: args as InValue[] });
      return res.rowsAffected;
    }
    const info = this.localDb!.prepare(sql).run(...args);
    return Number(info.changes);
  }

  private async get<T>(sql: string, args: SqlParam[] = []): Promise<T | null> {
    if (this.tursoClient) {
      const res = await this.tursoClient.execute({ sql, args: args as InValue[] });
      return (res.rows[0] as unknown as T) ?? null;
    }
    const row = this.localDb!.prepare(sql).get(...args) as T | undefined;
    return row ?? null;
  }

  private async all<T>(sql: string, args: SqlParam[] = []): Promise<T[]> {
    if (this.tursoClient) {
      const res = await this.tursoClient.execute({ sql, args: args as InValue[] });
      return res.rows as unknown as T[];
    }
    return this.localDb!.prepare(sql).all(...args) as T[];
  }

  async loadRoomState(roomId: string): Promise<Uint8Array | null> {
    const row = await this.get<{ yjs_state: Uint8Array | ArrayBuffer }>(
      'SELECT yjs_state FROM rooms WHERE room_id = ?',
      [roomId],
    );
    return row ? new Uint8Array(row.yjs_state) : null;
  }

  async saveRoomState(roomId: string, state: Uint8Array): Promise<void> {
    await this.run(
      `INSERT INTO rooms (room_id, yjs_state, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(room_id) DO UPDATE SET
         yjs_state = excluded.yjs_state,
         updated_at = excluded.updated_at`,
      [roomId, state, Date.now()],
    );
  }

  async createSnapshot(meta: SnapshotMeta, state: Uint8Array): Promise<void> {
    await this.run(
      `INSERT INTO snapshots (id, room_id, name, created_by, created_at, bpm, step_count, yjs_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        meta.id,
        meta.roomId,
        meta.name,
        meta.createdBy,
        meta.createdAt,
        meta.bpm,
        meta.stepCount,
        state,
      ],
    );
  }

  async listSnapshots(roomId: string): Promise<SnapshotMeta[]> {
    const rows = await this.all<{
      id: string;
      room_id: string;
      name: string;
      created_by: string;
      created_at: number;
      bpm: number;
      step_count: number;
    }>(
      `SELECT id, room_id, name, created_by, created_at, bpm, step_count
       FROM snapshots
       WHERE room_id = ?
       ORDER BY created_at DESC`,
      [roomId],
    );

    return rows.map((r) => ({
      id: r.id,
      roomId: r.room_id,
      name: r.name,
      createdBy: r.created_by,
      createdAt: Number(r.created_at),
      bpm: Number(r.bpm),
      stepCount: Number(r.step_count),
    }));
  }

  async getSnapshotState(snapshotId: string, roomId?: string): Promise<Uint8Array | null> {
    const row = roomId
      ? await this.get<{ yjs_state: Uint8Array | ArrayBuffer }>(
          'SELECT yjs_state FROM snapshots WHERE id = ? AND room_id = ?',
          [snapshotId, roomId],
        )
      : await this.get<{ yjs_state: Uint8Array | ArrayBuffer }>(
          'SELECT yjs_state FROM snapshots WHERE id = ?',
          [snapshotId],
        );
    return row ? new Uint8Array(row.yjs_state) : null;
  }

  async deleteSnapshot(snapshotId: string, roomId: string): Promise<boolean> {
    const changes = await this.run('DELETE FROM snapshots WHERE id = ? AND room_id = ?', [
      snapshotId,
      roomId,
    ]);
    return changes > 0;
  }

  async createUser(id: string, username: string, passwordHash: string): Promise<AuthUser> {
    const createdAt = Date.now();
    const isCreator = isCreatorUsername(username);
    await this.run(
      'INSERT INTO users (id, username, password_hash, is_supporter, created_at) VALUES (?, ?, ?, ?, ?)',
      [id, username, passwordHash, isCreator ? 1 : 0, createdAt],
    );
    return { id, username, isSupporter: isCreator, createdAt };
  }

  async findUserByUsername(username: string): Promise<StoredUserRow | null> {
    return this.get<StoredUserRow>(
      'SELECT id, username, password_hash, is_supporter, created_at FROM users WHERE LOWER(username) = LOWER(?)',
      [username],
    );
  }

  async markUserSupporter(username: string): Promise<void> {
    await this.run('UPDATE users SET is_supporter = 1 WHERE LOWER(username) = LOWER(?)', [
      username,
    ]);
  }

  async createSession(token: string, userId: string, expiresAt: number): Promise<void> {
    const now = Date.now();
    await this.run('DELETE FROM sessions WHERE expires_at <= ?', [now]);
    await this.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', [
      token,
      userId,
      expiresAt,
    ]);
  }

  async getUserBySession(token: string): Promise<AuthUser | null> {
    const now = Date.now();
    const row = await this.get<{
      id: string;
      username: string;
      is_supporter: number;
      created_at: number;
    }>(
      `SELECT u.id, u.username, u.is_supporter, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ?`,
      [token, now],
    );
    return row
      ? {
          id: row.id,
          username: row.username,
          isSupporter: Boolean(row.is_supporter) || isCreatorUsername(row.username),
          createdAt: Number(row.created_at),
        }
      : null;
  }

  async deleteSession(token: string): Promise<void> {
    await this.run('DELETE FROM sessions WHERE token = ?', [token]);
  }

  async deleteUserAccount(userId: string): Promise<void> {
    await this.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
    await this.run('DELETE FROM published_beats WHERE author_id = ?', [userId]);
    await this.run('DELETE FROM users WHERE id = ?', [userId]);
  }

  async recordDonation(record: DonationRecord): Promise<void> {
    await this.run(
      `INSERT OR IGNORE INTO donations (id, username, amount, currency, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.username,
        record.amount,
        record.currency,
        record.message,
        record.createdAt,
      ],
    );
    await this.markUserSupporter(record.username);
  }

  async listDonations(limit = 50): Promise<DonationRecord[]> {
    const rows = await this.all<{
      id: string;
      username: string;
      amount: number;
      currency: string;
      message: string;
      created_at: number;
    }>(
      `SELECT id, username, amount, currency, message, created_at
       FROM donations
       ORDER BY created_at DESC
       LIMIT ?`,
      [limit],
    );

    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      amount: Number(r.amount),
      currency: r.currency,
      message: r.message,
      createdAt: Number(r.created_at),
    }));
  }

  async publishBeat(
    meta: PublishedBeatMeta,
    authorId: string,
    state: Uint8Array,
  ): Promise<void> {
    await this.run(
      `INSERT INTO published_beats (id, slug, title, author_id, author_name, bpm, step_count, likes, created_at, yjs_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        meta.id,
        meta.slug,
        meta.title,
        authorId,
        meta.authorName,
        meta.bpm,
        meta.stepCount,
        meta.likes,
        meta.createdAt,
        state,
      ],
    );
  }

  async listPublishedBeats(limit = 30): Promise<PublishedBeatMeta[]> {
    const rows = await this.all<{
      id: string;
      slug: string;
      title: string;
      author_name: string;
      is_supporter: number | null;
      bpm: number;
      step_count: number;
      likes: number;
      created_at: number;
    }>(
      `SELECT pb.id, pb.slug, pb.title, pb.author_name, u.is_supporter, pb.bpm, pb.step_count, pb.likes, pb.created_at
       FROM published_beats pb
       LEFT JOIN users u ON u.id = pb.author_id
       ORDER BY pb.created_at DESC
       LIMIT ?`,
      [limit],
    );

    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      authorName: r.author_name,
      authorIsSupporter: Boolean(r.is_supporter) || isCreatorUsername(r.author_name),
      bpm: Number(r.bpm),
      stepCount: Number(r.step_count),
      likes: Number(r.likes),
      createdAt: Number(r.created_at),
    }));
  }

  async getPublishedBeatState(slug: string): Promise<Uint8Array | null> {
    const row = await this.get<{ yjs_state: Uint8Array | ArrayBuffer }>(
      'SELECT yjs_state FROM published_beats WHERE slug = ?',
      [slug],
    );
    return row ? new Uint8Array(row.yjs_state) : null;
  }

  async likePublishedBeat(slug: string): Promise<number | null> {
    const changes = await this.run(
      'UPDATE published_beats SET likes = likes + 1 WHERE slug = ?',
      [slug],
    );
    if (changes === 0) return null;
    const row = await this.get<{ likes: number }>(
      'SELECT likes FROM published_beats WHERE slug = ?',
      [slug],
    );
    return row ? Number(row.likes) : null;
  }
}
