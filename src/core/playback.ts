import { join } from 'node:path';
import type { Viewer } from './auth.ts';
import { inTx, type Deps, type Tx } from './db.ts';
import { AppError } from './errors.ts';
import { planBudget, type Plan, type Rendition } from './planner.ts';
import { segmentFile } from './video.ts';

/** Who may watch, on how many screens, for how long and with how much data. Every segment is checked, not only the start. */
export const MAX_SCREENS = 2;
const SEEN_MS = 90_000;
const MB = 1_000_000;
const DHAKA = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' });
export const dayOf = (now: Date) => DHAKA.format(now);

type FilmRow = { id: string; min_age: number; published: boolean; seconds: number };
export async function openFilm(tx: Tx, viewer: Viewer, filmId: string): Promise<FilmRow> {
  const { rows } = await tx.query<FilmRow>('SELECT id, min_age, published, seconds FROM films WHERE id = $1', [filmId]);
  if (!rows[0]?.published) throw new AppError('not_found');
  if (rows[0].min_age > viewer.profile.maxAge) throw new AppError('too_old');
  return rows[0];
}

/** Seconds of film sent today. Watching a part again counts again, in any picture size. */
const SENT_TODAY = `SELECT coalesce(sum(seconds * times), 0) AS seconds FROM served WHERE profile_id = $1 AND day = $2`;
export async function minutesLeft(db: Tx | Deps['db'], now: Date, profile: Viewer['profile']): Promise<number | null> {
  if (profile.dailyMinutes === null) return null;
  const { rows } = await db.query<{ seconds: number }>(SENT_TODAY, [profile.id, dayOf(now)]);
  return Math.max(0, profile.dailyMinutes - rows[0]!.seconds / 60);
}

async function loadRenditions(tx: Tx, filmId: string): Promise<{ renditions: Rendition[]; starts: number[] }> {
  const { rows } = await tx.query<{ height: number; init_bytes: number; bytes: number[]; seconds: number[] }>(
    `SELECT r.height, r.init_bytes, array_agg(s.bytes ORDER BY s.n) AS bytes, array_agg(s.seconds ORDER BY s.n) AS seconds
     FROM renditions r JOIN segments s USING (film_id, height) WHERE film_id = $1 GROUP BY r.height, r.init_bytes ORDER BY r.height`, [filmId]);
  if (!rows[0]) throw new AppError('not_ready');
  let at = 0;
  const starts = rows[0].seconds.map((s) => { const start = at; at += s; return start; });
  return { renditions: rows.map((r) => ({ height: r.height, initBytes: r.init_bytes, bytes: r.bytes })), starts };
}
/** One part earlier than needed, because players like to load a little before the start. */
const segmentAt = (starts: number[], seconds: number) => Math.max(0, starts.findLastIndex((s) => s <= seconds) - 1);

/** Part of the budget stays free, because a weak connection makes the player load some parts twice. */
const spare = (renditions: Rendition[]) => 2 * Math.max(...renditions[0]!.bytes);
const usable = (renditions: Rendition[], budget: number) => budget * 0.94 - spare(renditions);
const needed = (renditions: Rendition[], bytes: number) => Math.ceil((bytes + spare(renditions)) / 0.94 / MB);

export type Offer = { smallestMb: number; largestMb: number; plans: { mb: number; share: Record<number, number> }[] };
/** What the rest of the film costs, from the smallest to the sharpest picture, with some budgets in between. */
export const getOffer = (deps: Deps, viewer: Viewer, filmId: string, from: number): Promise<Offer> => inTx(deps, async (tx) => {
  await openFilm(tx, viewer, filmId);
  const { renditions, starts } = await loadRenditions(tx, filmId);
  const first = segmentAt(starts, from);
  const { smallest, largest } = planBudget(renditions, first, Infinity)!;
  const [low, high] = [needed(renditions, smallest), needed(renditions, largest)];
  const budgets = [...new Set([0, 0.25, 0.5, 0.75, 1].map((part) => Math.ceil(low + (high - low) * part)))];
  return { smallestMb: low, largestMb: high, plans: budgets.map((mb) => ({ mb, share: shareOf(planBudget(renditions, first, usable(renditions, mb * MB))!, first) })) };
});
function shareOf(plan: Plan, from: number): Record<number, number> {
  const rest = plan.heights.slice(from);
  const share: Record<number, number> = {};
  for (const h of rest) share[h] = (share[h] ?? 0) + 1 / rest.length;
  return share;
}

export type Start = { filmId: string; from: number; budgetMb: number | null; stopOthers: boolean };
export const startPlayback = (deps: Deps, viewer: Viewer, start: Start): Promise<{ id: string; plannedMb: number | null }> => inTx(deps, async (tx) => {
  const now = deps.now();
  await tx.query('SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE', [viewer.id]); // two starts at one moment wait for each other
  await openFilm(tx, viewer, start.filmId);
  if ((await minutesLeft(tx, now, viewer.profile)) === 0) throw new AppError('time_up');
  if (start.stopOthers) await tx.query('UPDATE playbacks SET ended_at = $2 WHERE account_id = $1 AND ended_at IS NULL', [viewer.id, now]);
  const active = await tx.query('SELECT 1 FROM playbacks WHERE account_id = $1 AND ended_at IS NULL AND seen_at > $2', [viewer.id, new Date(now.getTime() - SEEN_MS)]);
  if ((active.rowCount ?? 0) >= MAX_SCREENS) throw new AppError('screens');
  let plan: Plan | null = null;
  if (start.budgetMb !== null) {
    const { renditions, starts } = await loadRenditions(tx, start.filmId);
    plan = planBudget(renditions, segmentAt(starts, start.from), usable(renditions, start.budgetMb * MB));
    if (!plan) throw new AppError('budget_small');
  }
  const { rows } = await tx.query<{ id: string }>(
    'INSERT INTO playbacks (account_id, profile_id, film_id, budget_bytes, plan, started_at, seen_at) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id',
    [viewer.id, viewer.profile.id, start.filmId, start.budgetMb === null ? null : start.budgetMb * MB, plan?.heights ?? null, now]);
  return { id: rows[0]!.id, plannedMb: plan && plan.bytes / MB };
});

type PlaybackRow = { id: string; film_id: string; budget_bytes: number | null; plan: number[] | null; ended_at: Date | null; seen_at: Date };
/** Belongs to this account and this profile, and runs. A playback that was quiet for long gives its place back. */
async function running(db: Tx | Deps['db'], viewer: Viewer, playbackId: string): Promise<PlaybackRow> {
  const { rows } = await db.query<PlaybackRow>('SELECT id, film_id, budget_bytes, plan, ended_at, seen_at FROM playbacks WHERE id = $1 AND account_id = $2 AND profile_id = $3', [playbackId, viewer.id, viewer.profile.id]);
  if (!rows[0]) throw new AppError('not_found');
  if (rows[0].ended_at) throw new AppError('ended');
  return rows[0];
}

/** After a long pause the place may be taken. Then this screen has to start again. */
async function keepPlace(tx: Tx, deps: Deps, viewer: Viewer, playback: PlaybackRow) {
  const now = deps.now();
  if (now.getTime() - playback.seen_at.getTime() > SEEN_MS) {
    await tx.query('SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE', [viewer.id]);
    const others = await tx.query('SELECT 1 FROM playbacks WHERE account_id = $1 AND id <> $2 AND ended_at IS NULL AND seen_at > $3', [viewer.id, playback.id, new Date(now.getTime() - SEEN_MS)]);
    if ((others.rowCount ?? 0) >= MAX_SCREENS) {
      throw new AppError('screens');
    }
  }
  await tx.query('UPDATE playbacks SET seen_at = $2 WHERE id = $1', [playback.id, now]);
}

export const CODECS = 'avc1.4d401f,mp4a.40.2';
/** The list of picture sizes. With a budget there is only one entry, and the server picks the size of each part. */
export async function masterPlaylist(deps: Deps, viewer: Viewer, playbackId: string): Promise<string> {
  const playback = await running(deps.db, viewer, playbackId);
  const { rows } = await deps.db.query<{ height: number; width: number; bandwidth: number }>('SELECT height, width, bandwidth FROM renditions WHERE film_id = $1 ORDER BY height', [playback.film_id]);
  const entries = playback.plan ? [{ ...rows.at(-1)!, name: 'plan.m3u8' }] : rows.map((r) => ({ ...r, name: `${r.height}.m3u8` }));
  return ['#EXTM3U', '#EXT-X-VERSION:7', ...entries.flatMap((r) => [
    `#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},CODECS="${CODECS}"${playback.plan ? '' : `,RESOLUTION=${r.width}x${r.height}`}`, r.name]), ''].join('\n');
}

export async function mediaPlaylist(deps: Deps, viewer: Viewer, playbackId: string, height: number | null): Promise<string> {
  const playback = await running(deps.db, viewer, playbackId);
  if ((height === null) !== (playback.plan !== null)) throw new AppError('not_found');
  const { rows } = await deps.db.query<{ n: number; seconds: number }>(
    'SELECT n, seconds FROM segments WHERE film_id = $1 AND height = $2 ORDER BY n', [playback.film_id, height ?? playback.plan![0]]);
  if (rows.length === 0) throw new AppError('not_found');
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(...rows.map((r) => r.seconds)))}`, '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MEDIA-SEQUENCE:0'];
  let last = 0;
  for (const { n, seconds } of rows) {
    const now = height ?? playback.plan![n]!;
    if (now !== last) lines.push(...(last ? ['#EXT-X-DISCONTINUITY'] : []), `#EXT-X-MAP:URI="${now}/init.mp4"`);
    last = now;
    lines.push(`#EXTINF:${seconds.toFixed(6)},`, `${now}/${n}.m4s`);
  }
  return [...lines, '#EXT-X-ENDLIST', ''].join('\n');
}

/** Checks one request for film data, writes down what is sent, and returns the file. `n` is null for the header of a picture size. */
export const openSegment = (deps: Deps, viewer: Viewer, playbackId: string, height: number, n: number | null): Promise<string> => inTx(deps, async (tx) => {
  const playback = await running(tx, viewer, playbackId);
  const folder = join(deps.mediaDir, playback.film_id, String(height));
  const { rows } = await tx.query<{ seconds: number; bytes: number; min_age: number; published: boolean }>(
    `SELECT s.seconds, s.bytes, f.min_age, f.published FROM segments s JOIN films f ON f.id = s.film_id WHERE s.film_id = $1 AND s.height = $2 AND s.n = $3`, [playback.film_id, height, n ?? 0]);
  const part = rows[0];
  if (!part?.published || (n !== null && playback.plan && playback.plan[n] !== height)) throw new AppError('not_found');
  if (part.min_age > viewer.profile.maxAge) throw new AppError('too_old');
  if (n === null) return join(folder, 'init.mp4');
  if (viewer.profile.dailyMinutes !== null) await tx.query('SELECT 1 FROM profiles WHERE id = $1 FOR NO KEY UPDATE', [viewer.profile.id]); // one part after the other
  if ((await minutesLeft(tx, deps.now(), viewer.profile)) === 0) throw new AppError('time_up');
  await keepPlace(tx, deps, viewer, playback); // also locks this playback, so two requests cannot both take the last bytes
  if (playback.budget_bytes !== null) {
    const used = await tx.query<{ bytes: number }>(`SELECT ((SELECT coalesce(sum(bytes::bigint * times), 0) FROM served WHERE playback_id = $1) + (SELECT sum(init_bytes) FROM renditions WHERE film_id = $2))::bigint AS bytes`, [playbackId, playback.film_id]);
    if (used.rows[0]!.bytes + part.bytes > playback.budget_bytes) throw new AppError('budget_used');
  }
  await tx.query(`INSERT INTO served (playback_id, profile_id, day, n, height, seconds, bytes) VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT (playback_id, n, height, day) DO UPDATE SET times = served.times + 1`, [playbackId, viewer.profile.id, dayOf(deps.now()), n, height, part.seconds, part.bytes]);
  return join(folder, segmentFile(n));
});

/** The player reports where it is. That is only for "continue watching". Limits never use it. */
export const reportPosition = (deps: Deps, viewer: Viewer, playbackId: string, seconds: number): Promise<{ usedMb: number; minutesLeft: number | null }> => inTx(deps, async (tx) => {
  const playback = await running(tx, viewer, playbackId);
  await keepPlace(tx, deps, viewer, playback);
  await tx.query(`INSERT INTO progress (profile_id, film_id, seconds, updated_at) SELECT $1, id, least($3, films.seconds), $4 FROM films WHERE id = $2
    ON CONFLICT (profile_id, film_id) DO UPDATE SET seconds = EXCLUDED.seconds, updated_at = EXCLUDED.updated_at`, [viewer.profile.id, playback.film_id, Math.max(0, seconds), deps.now()]);
  const { rows } = await tx.query<{ bytes: number }>('SELECT coalesce(sum(bytes::bigint * times), 0)::bigint AS bytes FROM served WHERE playback_id = $1', [playbackId]);
  return { usedMb: rows[0]!.bytes / MB, minutesLeft: await minutesLeft(tx, deps.now(), viewer.profile) };
});
export const endPlayback = async (deps: Deps, viewer: Viewer, playbackId: string) => {
  await deps.db.query('UPDATE playbacks SET ended_at = $3 WHERE id = $1 AND account_id = $2 AND ended_at IS NULL', [playbackId, viewer.id, deps.now()]);
};
