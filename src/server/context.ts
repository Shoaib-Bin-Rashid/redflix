import 'server-only';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getAccount, type Account, type Viewer } from '../core/auth.ts';
import { rateLimit } from '../core/db.ts';
import { AppError } from '../core/errors.ts';
import { getDeps } from './deps.ts';

export { getDeps } from './deps.ts';
export const isDemo = () => process.env.DEMO_MODE === '1';
export const SESSION_COOKIE = 'kholaporda_session';
export const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' } as const;

export const currentAccount = cache(async (): Promise<Account | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? getAccount(getDeps(), token) : null;
});
export const hasProfile = (account: Account | null): account is Viewer => Boolean(account?.profile);

/** Only a path inside this app. "//evil.example" and "/\evil.example" would leave it. */
export const safePath = (path: string | null | undefined): string => (path && /^\/[a-z][\w\-/?=&.]*$/.test(path) ? path : '/browse');
const here = async () => { const path = safePath((await headers()).get('x-kholaporda-path')); return path === '/browse' ? '' : `?next=${encodeURIComponent(path)}`; }; // set in proxy.ts

export async function requireAccount(): Promise<Account> {
  return (await currentAccount()) ?? redirect(`/login${await here()}`);
}
export async function requireViewer(): Promise<Viewer> {
  const account = await requireAccount();
  return hasProfile(account) ? account : redirect(`/profiles${await here()}`);
}

export const networkAddress = async (): Promise<string | undefined> =>
  process.env.TRUST_PROXY === '1' ? (await headers()).get('x-forwarded-for')?.split(',').at(-1)?.trim() : undefined;
/** Limits tries per network address. Only behind a proxy that sets the header, because visitors can fake it otherwise. */
export async function limitByAddress(action: string, max: number): Promise<void> {
  const address = await networkAddress();
  if (address) await rateLimit(getDeps(), `${action}:${address}`, max, 3_600_000);
}

const STATUS: Partial<Record<AppError['code'], number>> = { not_found: 404, no_room: 404, forbidden: 403, too_old: 403, time_up: 403, budget_used: 403, ended: 409, screens: 409, too_many: 429 };
/** For API routes: runs the work for a signed-in profile, and sends expected errors as { code, message }. */
export async function api(work: (viewer: Viewer) => Promise<Response>): Promise<Response> {
  const account = await currentAccount();
  if (!hasProfile(account)) return Response.json({ code: 'signed_out', message: 'Sign in again.' }, { status: 401 });
  try {
    return await work(account);
  } catch (error) {
    if (error instanceof AppError) return Response.json({ code: error.code, message: error.message }, { status: STATUS[error.code] ?? 400, headers: { 'Cache-Control': 'no-store' } });
    throw error;
  }
}
