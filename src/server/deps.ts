import { resolve } from 'node:path';
import { createDeps, type Deps } from '../core/db.ts';

const store = globalThis as typeof globalThis & { redflixDeps?: Deps };

export function getDeps(): Deps {
  if (store.redflixDeps) return store.redflixDeps;
  const { DATABASE_URL, MEDIA_DIR } = process.env;
  if (!DATABASE_URL || !MEDIA_DIR) throw new Error('DATABASE_URL and MEDIA_DIR must be set. See .env.example.');
  store.redflixDeps = createDeps(DATABASE_URL, resolve(/* turbopackIgnore: true */ MEDIA_DIR));
  return store.redflixDeps;
}
