import { createHash, randomUUID } from 'node:crypto';
import { readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Account, Viewer } from './auth.ts';
import { inTx, type Deps } from './db.ts';
import { AppError } from './errors.ts';
import { encode, VideoError, type Encoded } from './video.ts';

export const LICENCES = { 'CC BY 3.0': 'https://creativecommons.org/licenses/by/3.0/', 'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/', 'CC BY-SA 2.5': 'https://creativecommons.org/licenses/by-sa/2.5/',
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/', CC0: 'https://creativecommons.org/publicdomain/zero/1.0/', 'Public domain': null, 'Own work': null } as const;
export type Licence = keyof typeof LICENCES;
export type Film = { id: string; slug: string; title: string; year: number; credit: string; synopsis: string; genre: string; minAge: number; licence: Licence; sourceUrl: string; seconds: number };
export type Card = Film & { at: number | null; saved: boolean };
export type Scene = { id: string; kind: 'intro' | 'credits' | 'scary'; starts: number; ends: number };

const FILM = `f.id, f.slug, f.title, f.year, f.credit, f.synopsis, f.genre, f.min_age AS "minAge", f.licence, f.source_url AS "sourceUrl", f.seconds`;
const CARDS = `SELECT ${FILM}, p.seconds AS at, s.film_id IS NOT NULL AS saved FROM films f
  LEFT JOIN progress p ON p.film_id = f.id AND p.profile_id = $1 LEFT JOIN saved s ON s.film_id = f.id AND s.profile_id = $1 WHERE f.published AND f.min_age <= $2`;

/** Only films that fit the profile. A film for adults does not even show up for a child. */
export const listFilms = async (deps: Deps, viewer: Viewer): Promise<Card[]> =>
  (await deps.db.query<Card>(`${CARDS} ORDER BY p.updated_at DESC NULLS LAST, f.created_at, f.title`, [viewer.profile.id, viewer.profile.maxAge])).rows;

export async function getFilm(deps: Deps, viewer: Viewer, slug: string): Promise<{ film: Card; scenes: Scene[]; captions: { lang: string; label: string }[] }> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw new AppError('not_found');
  const film = (await deps.db.query<Card>(`${CARDS} AND f.slug = $3`, [viewer.profile.id, viewer.profile.maxAge, slug])).rows[0];
  if (!film) throw new AppError('not_found');
  return { film, scenes: (await deps.db.query<Scene>('SELECT id, kind, starts, ends FROM scenes WHERE film_id = $1 ORDER BY starts', [film.id])).rows,
    captions: (await deps.db.query<{ lang: string; label: string }>('SELECT lang, label FROM captions WHERE film_id = $1 ORDER BY lang', [film.id])).rows };
}
export async function getCaptions(deps: Deps, viewer: Viewer, filmId: string, lang: string): Promise<string> {
  if (!/^[a-z]{2}$/.test(lang)) throw new AppError('not_found');
  const { rows } = await deps.db.query<{ vtt: string }>('SELECT c.vtt FROM captions c JOIN films f ON f.id = c.film_id WHERE f.id = $1 AND c.lang = $2 AND f.published AND f.min_age <= $3', [filmId, lang, viewer.profile.maxAge]);
  if (!rows[0]) throw new AppError('not_found');
  return rows[0].vtt;
}
export async function setSaved(deps: Deps, viewer: Viewer, filmId: string, saved: boolean): Promise<void> {
  await deps.db.query(saved ? 'INSERT INTO saved (profile_id, film_id) SELECT $1, id FROM films WHERE id = $2 AND published ON CONFLICT DO NOTHING' : 'DELETE FROM saved WHERE profile_id = $1 AND film_id = $2', [viewer.profile.id, filmId]);
}

// Admin ------------------------------------------------------------------------
export const requireAdmin = (account: Account) => { if (!account.isAdmin || account.profile?.maxAge !== 18) throw new AppError('forbidden'); };
export type NewFilm = Omit<Film, 'id' | 'slug' | 'seconds'>;
export const slugOf = (title: string) => title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-$/, '') || `film-${createHash('sha256').update(title).digest('hex').slice(0, 8)}`;

export async function addFilm(deps: Deps, account: Account, f: NewFilm): Promise<string> {
  requireAdmin(account);
  return inTx(deps, async (tx) => (await tx.query<{ id: string }>(
    'INSERT INTO films (slug, title, year, credit, synopsis, genre, min_age, licence, source_url) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id',
    [slugOf(f.title), f.title, f.year, f.credit, f.synopsis, f.genre, f.minAge, f.licence, f.sourceUrl])).rows[0]!.id);
}
export type AdminFilm = Film & { status: 'empty' | 'waiting' | 'working' | 'ready' | 'failed'; percent: number; problem: string | null; published: boolean; views: number; gigabytes: number; scenes: Scene[] };
export async function listAll(deps: Deps, account: Account): Promise<AdminFilm[]> {
  requireAdmin(account);
  return (await deps.db.query<AdminFilm>(`SELECT ${FILM}, f.status, f.percent, f.problem, f.published, (SELECT count(*) FROM playbacks p WHERE p.film_id = f.id) AS views,
    (SELECT coalesce(sum(s.bytes::bigint * s.times), 0) / 1e9 FROM served s JOIN playbacks p ON p.id = s.playback_id WHERE p.film_id = f.id)::float8 AS gigabytes,
    (SELECT coalesce(json_agg(json_build_object('id', c.id, 'kind', c.kind, 'starts', c.starts, 'ends', c.ends) ORDER BY c.starts), '[]') FROM scenes c WHERE c.film_id = f.id) AS scenes
    FROM films f ORDER BY f.created_at DESC, f.title`)).rows;
}
export const uploadPath = (deps: Deps, filmId: string) => join(/* turbopackIgnore: true */ deps.mediaDir, 'uploads', filmId);

export async function canUpload(deps: Deps, account: Account, filmId: string): Promise<void> {
  requireAdmin(account);
  const { rows } = await deps.db.query<{ status: string }>('SELECT status FROM films WHERE id = $1', [filmId]);
  if (!rows[0]) throw new AppError('not_found');
  if (rows[0].status !== 'empty' && rows[0].status !== 'failed') throw new AppError('duplicate');
}
/** False when the film was removed or is queued already. */
export async function queueFilm(deps: Deps, filmId: string): Promise<boolean> {
  const { rowCount } = await deps.db.query("UPDATE films SET status = 'waiting', percent = 0, problem = NULL WHERE id = $1 AND status IN ('empty', 'failed')", [filmId]);
  return rowCount === 1;
}
export async function setPublished(deps: Deps, account: Account, filmId: string, published: boolean): Promise<void> {
  requireAdmin(account);
  const { rowCount } = await deps.db.query("UPDATE films SET published = $2 WHERE id = $1 AND status = 'ready'", [filmId, published]);
  if (!rowCount) throw new AppError('not_ready');
}
export async function removeFilm(deps: Deps, account: Account, filmId: string): Promise<void> {
  requireAdmin(account);
  const { rowCount } = await deps.db.query('DELETE FROM films WHERE id = $1', [filmId]);
  if (!rowCount) throw new AppError('not_found');
  await rm(join(/* turbopackIgnore: true */ deps.mediaDir, filmId), { recursive: true, force: true });
  await rm(uploadPath(deps, filmId), { force: true });
}
export async function addScene(deps: Deps, account: Account, filmId: string, scene: Omit<Scene, 'id'>): Promise<void> {
  requireAdmin(account);
  const { rowCount } = await deps.db.query('INSERT INTO scenes (film_id, kind, starts, ends) SELECT id, $2, $3, $4 FROM films WHERE id = $1', [filmId, scene.kind, scene.starts, scene.ends]);
  if (!rowCount) throw new AppError('not_found');
}
export async function removeScene(deps: Deps, account: Account, id: string): Promise<void> { requireAdmin(account); await deps.db.query('DELETE FROM scenes WHERE id = $1', [id]); }
export async function setCaptions(deps: Deps, account: Account, filmId: string, lang: string, label: string, vtt: string): Promise<void> {
  requireAdmin(account);
  const text = vtt.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  if (!/^WEBVTT(\s|$)/.test(text) || !/\d\d:\d\d\.\d{3} --> /.test(text) || text.includes('\0')) throw new AppError('bad_captions');
  await deps.db.query('INSERT INTO captions (film_id, lang, label, vtt) SELECT id, $2, $3, $4 FROM films WHERE id = $1 ON CONFLICT (film_id, lang) DO UPDATE SET label = EXCLUDED.label, vtt = EXCLUDED.vtt', [filmId, lang, label, text]);
}

// Worker -----------------------------------------------------------------------
const DEAD_MS = 5 * 60_000;

export type Claim = { id: string; claim: string };
/** Takes one waiting film. Several workers never take the same one, and work of a dead worker is taken again. */
export async function claimFilm(deps: Deps): Promise<Claim | null> {
  const now = deps.now();
  const { rows } = await deps.db.query<Claim>(
    `UPDATE films SET status = 'working', percent = 0, claimed_at = $1, claim = $3 WHERE id = (SELECT id FROM films WHERE status = 'waiting' OR (status = 'working' AND claimed_at < $2)
     ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id, claim`, [now, new Date(now.getTime() - DEAD_MS), randomUUID()]);
  return rows[0] ?? null;
}

/** With a claim, the result only counts if this worker still owns the film. `place` moves the files before the change becomes visible. */
export async function saveEncoded(deps: Deps, filmId: string, encoded: Encoded, claim: string | null = null, place = async () => {}): Promise<void> {
  await inTx(deps, async (tx) => {
    const { rowCount } = await tx.query('SELECT 1 FROM films WHERE id = $1 AND claim IS NOT DISTINCT FROM $2 FOR UPDATE', [filmId, claim]);
    if (!rowCount) throw new AppError('not_found');
    await tx.query('DELETE FROM renditions WHERE film_id = $1', [filmId]);
    for (const r of encoded.renditions) {
      await tx.query('INSERT INTO renditions (film_id, height, width, bandwidth, init_bytes) VALUES ($1, $2, $3, $4, $5)', [filmId, r.height, r.width, r.bandwidth, r.initBytes]);
      await tx.query('INSERT INTO segments (film_id, height, n, seconds, bytes) SELECT $1, $2, i - 1, s, b FROM unnest($3::float8[], $4::int[]) WITH ORDINALITY t(s, b, i)', [filmId, r.height, r.segments.map((s) => s.seconds), r.segments.map((s) => s.bytes)]);
    }
    await tx.query("UPDATE films SET status = 'ready', percent = 100, problem = NULL, claim = NULL, claimed_at = NULL, seconds = $2 WHERE id = $1", [filmId, encoded.seconds]);
    await place();
  });
}

/** Encodes one film. Returns false when nothing waits. */
export async function workOnce(deps: Deps, onError: (error: unknown) => void = () => {}): Promise<boolean> {
  const taken = await claimFilm(deps);
  if (!taken) return false;
  const { id, claim } = taken;
  const media = (name: string) => join(/* turbopackIgnore: true */ deps.mediaDir, name);
  const folder = `${id}.${claim}`; // own folder, so a stalled worker cannot write into this one
  for (const name of await readdir(/* turbopackIgnore: true */ deps.mediaDir)) if (name.startsWith(`${id}.`)) await rm(media(name), { recursive: true, force: true });
  const own = 'WHERE id = $1 AND claim = $2';
  const alive = setInterval(() => { deps.db.query(`UPDATE films SET claimed_at = $3 ${own}`, [id, claim, deps.now()]).catch(onError); }, 30_000);
  try {
    const encoded = await encode(uploadPath(deps, id), media(folder), (percent) => { deps.db.query(`UPDATE films SET percent = $3 ${own} AND percent < $3`, [id, claim, percent]).catch(onError); });
    await saveEncoded(deps, id, encoded, claim, async () => { await rm(media(id), { recursive: true, force: true }); await rename(media(folder), media(id)); });
    await rm(uploadPath(deps, id), { force: true });
  } catch (error) {
    onError(error);
    const problem = error instanceof VideoError && !/[/\\]/.test(error.message) ? error.message : 'This file could not be read as a video.'; // details with server paths stay in the log
    await deps.db.query(`UPDATE films SET status = 'failed', problem = $3, claim = NULL, claimed_at = NULL ${own}`, [id, claim, problem]);
    await rm(media(folder), { recursive: true, force: true });
    if (!(await deps.db.query('SELECT 1 FROM films WHERE id = $1', [id])).rowCount) await rm(uploadPath(deps, id), { force: true }); // removed meanwhile
  } finally {
    clearInterval(alive);
  }
  return true;
}
