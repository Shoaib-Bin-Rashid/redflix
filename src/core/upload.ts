import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat, truncate } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Account } from './auth.ts';
import type { Deps } from './db.ts';
import { AppError } from './errors.ts';
import { canUpload, queueFilm, uploadPath } from './films.ts';

export const MAX_BYTES = 4_000_000_000;
const MAX_PIECE = 10_000_000;

/** Writes one piece straight to the disk. The same piece can come twice. With the last piece the film waits for the encoder. */
export async function savePiece(deps: Deps, account: Account, filmId: string, piece: { name: string; offset: number; total: number; body: Readable }): Promise<void> {
  await canUpload(deps, account, filmId);
  if (piece.total > MAX_BYTES || piece.offset >= piece.total) throw new AppError('bad_upload', 'The limit is 4 GB.');
  const target = uploadPath(deps, filmId);
  const part = `${target}.${piece.name}.part`;
  if (piece.offset === 0) {
    await mkdir(dirname(target), { recursive: true });
    for (const old of await readdir(dirname(target))) if (old.startsWith(`${basename(target)}.`)) await rm(join(/* turbopackIgnore: true */ dirname(target), old), { force: true });
    await (await open(part, 'w')).close();
  }
  const have = await stat(part).then((s) => s.size, () => -1);
  if (have < piece.offset) throw new AppError('bad_upload');
  await truncate(part, piece.offset);
  let size = piece.offset;
  const limit = new Transform({ transform(chunk: Buffer, _, done) { size += chunk.length; if (size > piece.total || size - piece.offset > MAX_PIECE) done(new AppError('bad_upload')); else done(null, chunk); } });
  await pipeline(piece.body, limit, createWriteStream(part, { flags: 'r+', start: piece.offset }));
  if (size < piece.total) return;
  await rename(part, target);
  if (!(await queueFilm(deps, filmId))) { await rm(target, { force: true }); throw new AppError('not_found'); }
}
