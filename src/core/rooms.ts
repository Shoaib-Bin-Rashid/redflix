import { randomInt } from 'node:crypto';
import type { Viewer } from './auth.ts';
import { inTx, rateLimit, type Deps } from './db.ts';
import { AppError } from './errors.ts';
import { openFilm } from './playback.ts';

/** Watch together. The host's player leads, and everyone streams with their own account and limits. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // without I, O, 0 and 1
const OPEN_MS = 6 * 3_600_000;
const HERE_MS = 10_000;

export const createRoom = async (deps: Deps, viewer: Viewer, filmId: string): Promise<string> => {
  await rateLimit(deps, `room:${viewer.id}`, 20, 3_600_000);
  return inTx(deps, async (tx) => {
    await openFilm(tx, viewer, filmId);
    const code = Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    const { rows } = await tx.query<{ id: string }>('INSERT INTO rooms (code, film_id, host_id, changed_at, expires_at) VALUES ($1, $2, $3, $4, $5) RETURNING id', [code, filmId, viewer.profile.id, deps.now(), new Date(deps.now().getTime() + OPEN_MS)]);
    await tx.query('INSERT INTO room_members (room_id, profile_id, seen_at) VALUES ($1, $2, $3)', [rows[0]!.id, viewer.profile.id, deps.now()]);
    return code;
  });
};

export type Room = { code: string; slug: string; isHost: boolean; playing: boolean; position: number; people: string[] };
type Row = { id: string; code: string; film_id: string; slug: string; host_id: string; position: number; playing: boolean; changed_at: Date; seconds: number; host_seen: Date | null };

/** Called every two seconds by each player. It says "I am here" and returns where the film should be now. */
export async function visitRoom(deps: Deps, viewer: Viewer, code: string): Promise<Room> {
  const now = deps.now();
  if (!/^[A-Z2-9]{6}$/.test(code)) throw new AppError('no_room');
  const known = await deps.db.query('SELECT 1 FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE r.code = $1 AND m.profile_id = $2', [code, viewer.profile.id]);
  if (!known.rowCount) await rateLimit(deps, `roomcode:${viewer.id}`, 30, 3_600_000); // counted before the look, so guessing really ends
  const { rows } = await deps.db.query<Row>(`SELECT r.*, f.slug, f.seconds, (SELECT m.seen_at FROM room_members m WHERE m.room_id = r.id AND m.profile_id = r.host_id) AS host_seen FROM rooms r JOIN films f ON f.id = r.film_id WHERE r.code = $1 AND r.expires_at > $2 AND f.published AND f.min_age <= $3`, [code, now, viewer.profile.maxAge]);
  const room = rows[0];
  if (!room) throw new AppError('no_room');
  const isHost = room.host_id === viewer.profile.id;
  // Without the host the film waits where the host was last seen.
  const hostUntil = (room.host_seen?.getTime() ?? 0) + HERE_MS;
  const playing = room.playing && now.getTime() <= hostUntil;
  const passed = room.playing ? Math.max(0, Math.min(now.getTime(), hostUntil) - room.changed_at.getTime()) / 1000 : 0;
  const position = Math.min(room.position + passed, room.seconds);
  if (isHost && room.playing && !playing) await deps.db.query('UPDATE rooms SET playing = false, position = $2, changed_at = $3 WHERE id = $1', [room.id, position, now]);
  await deps.db.query('INSERT INTO room_members (room_id, profile_id, seen_at) VALUES ($1, $2, $3) ON CONFLICT (room_id, profile_id) DO UPDATE SET seen_at = EXCLUDED.seen_at', [room.id, viewer.profile.id, now]);
  const people = await deps.db.query<{ name: string }>('SELECT p.name FROM room_members m JOIN profiles p ON p.id = m.profile_id WHERE m.room_id = $1 AND m.seen_at > $2 ORDER BY p.name', [room.id, new Date(now.getTime() - HERE_MS)]);
  return { code: room.code, slug: room.slug, isHost, playing, position, people: people.rows.map((p) => p.name) };
}
export async function steerRoom(deps: Deps, viewer: Viewer, code: string, playing: boolean, position: number): Promise<void> {
  const { rowCount } = await deps.db.query('UPDATE rooms SET playing = $3, position = $4, changed_at = $5 WHERE code = $1 AND host_id = $2 AND expires_at > $5', [code, viewer.profile.id, playing, Math.max(0, position), deps.now()]);
  if (!rowCount) throw new AppError('no_room');
  await deps.db.query('UPDATE room_members m SET seen_at = $3 FROM rooms r WHERE r.id = m.room_id AND r.code = $1 AND m.profile_id = $2', [code, viewer.profile.id, deps.now()]);
}
