'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import * as auth from '../core/auth.ts';
import { AppError } from '../core/errors.ts';
import * as films from '../core/films.ts';
import { createRoom, visitRoom } from '../core/rooms.ts';
import { cookieOptions, getDeps, isDemo, limitByAddress, networkAddress, requireAccount, requireViewer, safePath, SESSION_COOKIE } from './context.ts';
import { DEMO_ADMIN, DEMO_EMAIL } from './demo.ts';

export type FormState = { error?: string; ok?: string };

const id = z.uuid();
const line = (max: number, what: string) => z.string().trim().refine((s) => s.length > 0, `Enter ${what}.`).refine((s) => s.length <= max, `Keep ${what} under ${max} characters.`).regex(/^\P{Cc}*$/u, 'Use normal letters only.');
const email = z.string().trim().max(200).pipe(z.email('Enter a valid email address.'));
const password = z.string().max(200, 'This password is too long.');
const pin = z.string().regex(/^\d{4}$/, 'The PIN has 4 digits.');
const next = z.string().max(500).optional();
const seconds = (what: string) => z.string().trim().transform((text, ctx) => {
  const parts = /^(?:(\d):)?(\d{1,3}):([0-5]\d)$/.exec(text);
  if (parts) return Number(parts[1] ?? 0) * 3600 + Number(parts[2]) * 60 + Number(parts[3]);
  ctx.addIssue({ code: 'custom', message: `Write ${what} like 1:05.` });
  return z.NEVER;
});

/** Validates the form, runs the work and turns expected errors into a message. Anything else is a real bug and is thrown. */
async function run<S extends z.ZodType>(schema: S, form: FormData, work: (input: z.output<S>) => Promise<FormState | string>): Promise<FormState> {
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  let result: FormState | string;
  try {
    result = await work(parsed.data);
  } catch (error) {
    if (error instanceof AppError) return { error: error.message };
    throw error;
  }
  if (typeof result === 'string') redirect(result);
  revalidatePath('/', 'layout');
  return result;
}
async function signIn(token: string, to = '/profiles'): Promise<string> {
  (await cookies()).set(SESSION_COOKIE, token, { ...cookieOptions, maxAge: auth.SESSION_MS / 1000 });
  return to;
}
/** Many visitors share the demo accounts, so nobody may change them for the others. */
const refuseInDemo = (account: auth.Account) => { if (isDemo() && [DEMO_EMAIL, DEMO_ADMIN].includes(account.email)) throw new AppError('demo'); };

export async function registerAction(_: FormState, form: FormData) {
  return run(z.object({ name: line(30, 'your name'), email, password }), form, async (r) => { await limitByAddress('register', 10); return signIn(await auth.register(getDeps(), r.email, r.password, r.name)); });
}
export async function loginAction(_: FormState, form: FormData) {
  return run(z.object({ email, password, next }), form, async (r) => {
    await limitByAddress('login', 100);
    return signIn(await auth.login(getDeps(), r.email, r.password, await networkAddress()), r.next ? `/profiles?next=${encodeURIComponent(safePath(r.next))}` : '/profiles');
  });
}
export async function demoLoginAction(_: FormState, form: FormData) {
  return run(z.object({ who: z.enum(['family', 'admin']) }), form, async ({ who }) => { if (!isDemo()) throw new AppError('forbidden'); return signIn(await auth.openDemoSession(getDeps(), who === 'admin' ? DEMO_ADMIN : DEMO_EMAIL)); });
}
export async function logoutAction(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await auth.logout(getDeps(), token);
  jar.delete(SESSION_COOKIE);
  redirect('/');
}

export async function chooseProfileAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({ profileId: id, pin: z.string().max(10).default(''), next }), form, async (r) => { await auth.chooseProfile(getDeps(), account, r.profileId, r.pin); return safePath(r.next); });
}
export async function setPinAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({ password, pin }), form, async (r) => { refuseInDemo(account); await auth.setPin(getDeps(), account, r.password, r.pin); return { ok: 'The PIN is set.' }; });
}
export async function addProfileAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({ name: line(30, 'a name'), maxAge: z.enum(['6', '12', '18']).transform(Number), minutes: z.enum(['', '30', '60', '90', '120']).transform((m) => (m ? Number(m) : null)) }), form, async (p) => {
    refuseInDemo(account);
    await auth.addProfile(getDeps(), account, { name: p.name, maxAge: p.maxAge, dailyMinutes: p.minutes });
    return { ok: `${p.name} added.` };
  });
}
export async function removeProfileAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({ profileId: id }), form, async (p) => { refuseInDemo(account); await auth.removeProfile(getDeps(), account, p.profileId); return { ok: 'Removed.' }; });
}
export async function saveAction(_: FormState, form: FormData) {
  const viewer = await requireViewer();
  return run(z.object({ filmId: id, saved: z.enum(['yes', 'no']) }), form, async (s) => { await films.setSaved(getDeps(), viewer, s.filmId, s.saved === 'yes'); return {}; });
}
export async function createRoomAction(_: FormState, form: FormData) {
  const viewer = await requireViewer();
  return run(z.object({ filmId: id, slug: z.string().max(80) }), form, async (r) => `/watch/${r.slug}?room=${await createRoom(getDeps(), viewer, r.filmId)}`);
}
export async function joinRoomAction(_: FormState, form: FormData) {
  const viewer = await requireViewer();
  return run(z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z2-9]{6}$/, 'The code has 6 letters or digits.') }), form, async ({ code }) => `/watch/${(await visitRoom(getDeps(), viewer, code)).slug}?room=${code}`);
}

// Admin
export async function addFilmAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({
    title: line(100, 'a title'), year: z.string().regex(/^(18[89]\d|19\d\d|20\d\d)$/, 'Enter a year from 1880.').transform(Number), credit: line(200, 'who made it'), synopsis: line(1000, 'a short description'), genre: line(30, 'a genre'),
    minAge: z.enum(['0', '6', '12', '18']).transform(Number), licence: z.enum(Object.keys(films.LICENCES) as films.Licence[]), sourceUrl: z.string().trim().max(500).pipe(z.url({ protocol: /^https$/, error: 'Enter the https address of the page that shows the licence.' })),
  }), form, async (f) => { refuseInDemo(account); await films.addFilm(getDeps(), account, f); return { ok: `${f.title} added. Now upload the video file.` }; });
}
export async function publishAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({ filmId: id, published: z.enum(['yes', 'no']) }), form, async (f) => { refuseInDemo(account); await films.setPublished(getDeps(), account, f.filmId, f.published === 'yes'); return {}; });
}
export async function removeFilmAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({ filmId: id }), form, async (f) => { refuseInDemo(account); await films.removeFilm(getDeps(), account, f.filmId); return { ok: 'Removed.' }; });
}
export async function addSceneAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({ filmId: id, kind: z.enum(['intro', 'credits', 'scary']), starts: seconds('the start'), ends: seconds('the end') }).refine((s) => s.ends > s.starts, 'The end must come after the start.'), form, async (s) => {
    refuseInDemo(account); await films.addScene(getDeps(), account, s.filmId, s); return { ok: 'Scene added.' }; });
}
export async function removeSceneAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({ sceneId: id }), form, async (s) => { refuseInDemo(account); await films.removeScene(getDeps(), account, s.sceneId); return {}; });
}
export async function captionsAction(_: FormState, form: FormData) {
  const account = await requireAccount();
  return run(z.object({ filmId: id, lang: z.string().regex(/^[a-z]{2}$/, 'Use a two-letter language code, like en.'), label: line(30, 'a label'), file: z.instanceof(File).refine((f) => f.size > 0 && f.size <= 500_000, 'Choose a caption file under 500 KB.') }), form, async (c) => {
    refuseInDemo(account); await films.setCaptions(getDeps(), account, c.filmId, c.lang, c.label, await c.file.text()); return { ok: 'Captions saved.' }; });
}
