import { resolve } from 'node:path';
import { createDeps, type Deps } from '../core/db.ts';

const store = globalThis as typeof globalThis & { kholapordaDeps?: Deps };

export function getDeps(): Deps {
  if (store.kholapordaDeps) return store.kholapordaDeps;
  const { DATABASE_URL, MEDIA_DIR } = process.env;
  if (!DATABASE_URL || !MEDIA_DIR) throw new Error('DATABASE_URL and MEDIA_DIR must be set. See .env.example.');
  store.kholapordaDeps = createDeps(DATABASE_URL, resolve(/* turbopackIgnore: true */ MEDIA_DIR));
  return store.kholapordaDeps;
}
