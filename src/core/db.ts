import pg from 'pg';
import { AppError } from './errors.ts';

pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

export type Tx = pg.PoolClient;
export type Deps = { db: pg.Pool; now: () => Date; mediaDir: string };

export function createDeps(connectionString: string, mediaDir: string): Deps {
  const db = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 5_000 });
  db.on('error', (error) => console.error('A database connection was lost:', error.message)); // without this the process would end
  return { db, now: () => new Date(), mediaDir };
}

/** `work` runs a second time if PostgreSQL stopped it to end a deadlock. */
export async function inTx<T>(deps: Deps, work: (tx: Tx) => Promise<T>, retry = true): Promise<T> {
  const tx = await deps.db.connect();
  let broken: Error | undefined;
  let again = false;
  try {
    await tx.query('BEGIN');
    const result = await work(tx);
    await tx.query('COMMIT');
    return result;
  } catch (error) {
    await tx.query('ROLLBACK').catch((e: Error) => { broken = e; });
    if (error instanceof pg.DatabaseError && error.code === '23505') throw new AppError(error.constraint === 'accounts_email_key' ? 'email_taken' : 'duplicate');
    again = retry && error instanceof pg.DatabaseError && error.code === '40P01';
    if (!again) throw error;
  } finally {
    tx.release(broken);
  }
  return inTx(deps, work, false);
}

/** Fixed-window counter in the database, so the limit holds across several app servers. */
export async function rateLimit(deps: Deps, key: string, max: number, windowMs: number): Promise<void> {
  const now = deps.now();
  const { rows } = await deps.db.query<{ hits: number }>(
    `INSERT INTO rate_limits AS r (key, window_start, hits) VALUES ($1, $2, 1)
     ON CONFLICT (key) DO UPDATE SET
       hits = CASE WHEN r.window_start <= $3 THEN 1 ELSE r.hits + 1 END,
       window_start = CASE WHEN r.window_start <= $3 THEN $2 ELSE r.window_start END
     RETURNING hits`,
    [key, now, new Date(now.getTime() - windowMs)]);
  if (rows[0]!.hits > max) throw new AppError('too_many');
}
