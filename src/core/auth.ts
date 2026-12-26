import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { inTx, rateLimit, type Deps, type Tx } from './db.ts';
import { AppError } from './errors.ts';

export type Profile = { id: string; name: string; maxAge: number; dailyMinutes: number | null };
export type Account = { id: string; email: string; isAdmin: boolean; hasPin: boolean; profile: Profile | null; sessionHash: string };
export type Viewer = Account & { profile: Profile };

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const HOUR = 3_600_000;
export const SESSION_MS = 30 * 24 * HOUR;
export const isAdult = (p: Profile) => p.maxAge === 18 && p.dailyMinutes === null;

const derive = (secret: string, salt: string) => new Promise<Buffer>((resolve, reject) => {
  scrypt(secret.normalize('NFKC'), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => (error ? reject(error) : resolve(key)));
});
async function hash(secret: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await derive(secret, salt)).toString('hex')}`;
}
async function matches(secret: string, stored: string | null | undefined): Promise<boolean> {
  const [salt = 'none', key = ''] = stored?.split(':') ?? [];
  const [given, expected] = [await derive(secret.slice(0, 200), salt), Buffer.from(key, 'hex')];
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function openSession(tx: Tx | pg.Pool, deps: Deps, accountId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await tx.query('INSERT INTO auth_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)', [sha256(token), accountId, new Date(deps.now().getTime() + SESSION_MS)]);
  return token;
}

export async function register(deps: Deps, email: string, password: string, name: string): Promise<string> {
  if (password.length < 10 || password.length > 200 || new Set(password).size < 5) throw new AppError('weak_password');
  const stored = await hash(password);
  return inTx(deps, async (tx) => {
    const { rows } = await tx.query<{ id: string }>('INSERT INTO accounts (email, password_hash) VALUES ($1, $2) RETURNING id', [email.toLowerCase(), stored]);
    await tx.query('INSERT INTO profiles (account_id, name, max_age) VALUES ($1, $2, 18)', [rows[0]!.id, name]);
    return openSession(tx, deps, rows[0]!.id);
  });
}

/** Behind a proxy that names the network address, tries count per address, so a stranger cannot lock someone out. */
export async function login(deps: Deps, email: string, password: string, network = ''): Promise<string> {
  const address = email.toLowerCase();
  const key = `login:${sha256(`${address}|${network}`)}`;
  await rateLimit(deps, key, 10, HOUR / 4);
  if (network) await rateLimit(deps, `login:${sha256(address)}`, 200, HOUR / 4);
  const { rows } = await deps.db.query<{ id: string; password_hash: string }>('SELECT id, password_hash FROM accounts WHERE email = $1', [address]);
  if (!(await matches(password, rows[0]?.password_hash))) throw new AppError('bad_login');
  await deps.db.query('DELETE FROM rate_limits WHERE key = $1', [key]);
  return openSession(deps.db, deps, rows[0]!.id);
}
/** The demo button. */
export async function openDemoSession(deps: Deps, email: string): Promise<string> {
  const { rows } = await deps.db.query<{ id: string }>('SELECT id FROM accounts WHERE email = $1', [email]);
  if (!rows[0]) throw new AppError('not_found');
  return openSession(deps.db, deps, rows[0].id);
}

const PROFILE = `'id', p.id, 'name', p.name, 'maxAge', p.max_age, 'dailyMinutes', p.daily_minutes`;
export async function getAccount(deps: Deps, token: string): Promise<Account | null> {
  const { rows } = await deps.db.query<Account>(
    `SELECT a.id, a.email, a.is_admin AS "isAdmin", a.pin_hash IS NOT NULL AS "hasPin", s.token_hash AS "sessionHash", CASE WHEN p.id IS NULL THEN NULL ELSE json_build_object(${PROFILE}) END AS profile
     FROM auth_sessions s JOIN accounts a ON a.id = s.account_id LEFT JOIN profiles p ON p.id = s.profile_id WHERE s.token_hash = $1 AND s.expires_at > $2`, [sha256(token), deps.now()]);
  return rows[0] ?? null;
}
export const logout = async (deps: Deps, token: string) => { await deps.db.query('DELETE FROM auth_sessions WHERE token_hash = $1', [sha256(token)]); };

// Profiles ---------------------------------------------------------------------
export const getProfiles = async (deps: Deps, account: Account): Promise<Profile[]> => (await deps.db.query<{ p: Profile }>(
  `SELECT json_build_object(${PROFILE}) AS p FROM profiles p WHERE account_id = $1 ORDER BY max_age DESC, name`, [account.id])).rows.map((r) => r.p);

async function checkPin(deps: Deps, account: Account, pin: string) {
  // Counted per sign-in first, so a child who guesses does not lock out the parents on their own phone.
  await rateLimit(deps, `pin:${account.sessionHash}`, 5, HOUR / 4);
  await rateLimit(deps, `pin:${account.id}`, 30, HOUR / 4);
  const { rows } = await deps.db.query<{ pin_hash: string | null }>('SELECT pin_hash FROM accounts WHERE id = $1', [account.id]);
  if (!(await matches(pin, rows[0]?.pin_hash))) throw new AppError('bad_pin');
  await deps.db.query('DELETE FROM rate_limits WHERE key = ANY($1)', [[`pin:${account.id}`, `pin:${account.sessionHash}`]]);
}

/** Moving to a looser profile needs the PIN. A fresh sign-in may open a child's profile without it. */
export const needsPin = (account: Account, to: Profile): boolean => {
  const now = account.profile;
  if (!account.hasPin || to.id === now?.id) return false;
  return now ? to.maxAge > now.maxAge || now.dailyMinutes !== null : to.maxAge === 18;
};

/** Changes who is watching in this session. */
export async function chooseProfile(deps: Deps, account: Account, profileId: string, pin: string): Promise<void> {
  const profile = (await getProfiles(deps, account)).find((p) => p.id === profileId);
  if (!profile) throw new AppError('not_found');
  if (needsPin(account, profile)) await checkPin(deps, account, pin);
  await deps.db.query('UPDATE auth_sessions SET profile_id = $2 WHERE token_hash = $1', [account.sessionHash, profileId]);
}

const requireAdult = (account: Account) => { if (!account.profile || !isAdult(account.profile)) throw new AppError('forbidden'); };

/** Also works right after signing in, before a profile is chosen. That is the way back for someone who forgot the PIN. */
export async function setPin(deps: Deps, account: Account, password: string, pin: string): Promise<void> {
  if (account.profile) requireAdult(account);
  await rateLimit(deps, `setpin:${account.id}`, 5, HOUR / 4);
  const { rows } = await deps.db.query<{ password_hash: string }>('SELECT password_hash FROM accounts WHERE id = $1', [account.id]);
  if (!(await matches(password, rows[0]?.password_hash))) throw new AppError('bad_login');
  await deps.db.query('UPDATE accounts SET pin_hash = $2 WHERE id = $1', [account.id, await hash(pin)]);
}

export async function addProfile(deps: Deps, account: Account, p: Omit<Profile, 'id'>): Promise<void> {
  requireAdult(account);
  if ((p.maxAge < 18 || p.dailyMinutes !== null) && !account.hasPin) throw new AppError('need_pin');
  await inTx(deps, async (tx) => {
    await tx.query('SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE', [account.id]);
    const { rows } = await tx.query<{ n: number }>('SELECT count(*) AS n FROM profiles WHERE account_id = $1', [account.id]);
    if (rows[0]!.n >= 5) throw new AppError('too_many_profiles');
    await tx.query('INSERT INTO profiles (account_id, name, max_age, daily_minutes) VALUES ($1, $2, $3, $4)', [account.id, p.name, p.maxAge, p.dailyMinutes]);
  });
}
export async function removeProfile(deps: Deps, account: Account, profileId: string): Promise<void> {
  requireAdult(account);
  await inTx(deps, async (tx) => {
    await tx.query('SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE', [account.id]);
    await tx.query('DELETE FROM profiles WHERE id = $1 AND account_id = $2', [profileId, account.id]);
    if (!(await tx.query('SELECT 1 FROM profiles WHERE account_id = $1 AND max_age = 18 AND daily_minutes IS NULL', [account.id])).rowCount) throw new AppError('last_profile');
  });
}
