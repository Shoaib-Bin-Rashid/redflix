import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import * as auth from '../../src/core/auth.ts';
import { createDeps, type Deps } from '../../src/core/db.ts';
import * as films from '../../src/core/films.ts';
import * as playback from '../../src/core/playback.ts';
import { createRoom, steerRoom, visitRoom } from '../../src/core/rooms.ts';
import { savePiece } from '../../src/core/upload.ts';
import { encode, probe } from '../../src/core/video.ts';

let deps: Deps;
let clock = new Date('2027-01-10T06:00:00Z'); // noon in Dhaka
const wait = (seconds: number) => { clock = new Date(clock.getTime() + seconds * 1000); };
const folder = mkdtempSync(join(tmpdir(), 'redflix-media-'));
const clip = join(folder, 'clip.mkv');
const ffmpeg = (...args: string[]) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]); if (r.status !== 0) throw new Error(r.stderr.toString()); };
const PASSWORD = 'mango-river-42';
const film = (over: Partial<films.NewFilm> = {}): films.NewFilm => ({ title: 'Test Film', year: 2026, credit: 'Me', synopsis: 'A test.', genre: 'Test', minAge: 0, licence: 'Own work', sourceUrl: 'https://example.org/a', ...over });

beforeAll(() => {
  deps = { ...createDeps(inject('databaseUrl'), join(folder, 'media')), now: () => clock };
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=42', '-f', 'lavfi', '-i', 'sine=f=300:d=42', '-c:v', 'libx264', '-preset', 'ultrafast', clip);
});
afterAll(async () => { await deps.db.end(); rmSync(folder, { recursive: true, force: true }); });
beforeEach(async () => { await deps.db.query('TRUNCATE accounts, films, rate_limits CASCADE'); });

let people = 0;
async function person(admin = false) {
  const email = `p${people += 1}@example.org`;
  const token = await auth.register(deps, email, PASSWORD, 'Adult');
  if (admin) await deps.db.query('UPDATE accounts SET is_admin = true WHERE email = $1', [email]);
  const read = async () => (await auth.getAccount(deps, token))!;
  await auth.chooseProfile(deps, await read(), (await auth.getProfiles(deps, await read()))[0]!.id, '');
  return { email, token, read, viewer: async () => (await read()) as auth.Viewer };
}
async function family() {
  const adult = await person();
  await auth.setPin(deps, await adult.read(), PASSWORD, '2468');
  await auth.addProfile(deps, await adult.read(), { name: 'Rafi', maxAge: 6, dailyMinutes: 5 });
  await auth.addProfile(deps, await adult.read(), { name: 'Mitu', maxAge: 12, dailyMinutes: null });
  const all = await auth.getProfiles(deps, await adult.read());
  return { ...adult, id: (name: string) => all.find((p) => p.name === name)!.id, to: async (name: string, pin = '') => auth.chooseProfile(deps, await adult.read(), all.find((p) => p.name === name)!.id, pin) };
}
/** A film with invented segment sizes, for tests that do not need the video itself. */
async function ready(over: Partial<films.NewFilm> = {}, parts = 20): Promise<string> {
  const admin = await person(true);
  const id = await films.addFilm(deps, await admin.read(), film({ title: `Film ${people}`, ...over }));
  const rendition = (height: number, bytes: number) => ({ height, width: height * 2, bandwidth: bytes * 2, initBytes: 1000, segments: Array.from({ length: parts }, () => ({ seconds: 4, bytes })) });
  await films.saveEncoded(deps, id, { seconds: parts * 4, renditions: [rendition(240, 100_000), rendition(480, 400_000)] });
  await films.setPublished(deps, await admin.read(), id, true);
  return id;
}
const start = (viewer: auth.Viewer, filmId: string, over: Partial<playback.Start> = {}) => playback.startPlayback(deps, viewer, { filmId, from: 0, budgetMb: null, stopOthers: false, ...over });

describe('accounts and profiles', () => {
  it('signs in, stores no plain secrets, and stops guessing', async () => {
    const p = await person();
    await expect(auth.register(deps, p.email.toUpperCase(), PASSWORD, 'X')).rejects.toMatchObject({ code: 'email_taken' });
    await expect(auth.register(deps, 'x@example.org', 'aaaaaaaaaaaa', 'X')).rejects.toMatchObject({ code: 'weak_password' });
    expect(await auth.getAccount(deps, await auth.login(deps, p.email, PASSWORD))).toMatchObject({ email: p.email, profile: null });
    const dump = JSON.stringify([(await deps.db.query('SELECT * FROM accounts')).rows, (await deps.db.query('SELECT * FROM auth_sessions')).rows]);
    expect(dump).not.toContain(PASSWORD);
    expect(dump).not.toContain(p.token);
    for (let i = 0; i < 10; i += 1) await expect(auth.login(deps, p.email, 'wrong-password')).rejects.toMatchObject({ code: 'bad_login' });
    await expect(auth.login(deps, p.email, PASSWORD)).rejects.toMatchObject({ code: 'too_many' });
    wait(31 * 86_400);
    expect(await auth.getAccount(deps, p.token)).toBeNull();
  });
  it('a child cannot leave the profile, change it, or guess the PIN', async () => {
    const f = await family();
    await f.to('Rafi');
    for (const name of ['Adult', 'Mitu']) await expect(f.to(name)).rejects.toMatchObject({ code: 'bad_pin' });
    const child = await f.read();
    await expect(auth.addProfile(deps, child, { name: 'New', maxAge: 18, dailyMinutes: null })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(auth.removeProfile(deps, child, f.id('Rafi'))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(auth.setPin(deps, child, PASSWORD, '1111')).rejects.toMatchObject({ code: 'forbidden' });
    for (let i = 0; i < 3; i += 1) await expect(f.to('Adult', '0000')).rejects.toMatchObject({ code: 'bad_pin' });
    await expect(f.to('Adult', '2468')).rejects.toMatchObject({ code: 'too_many' });
    wait(3600);
    await f.to('Adult', '2468');
    expect((await f.viewer()).profile.name).toBe('Adult');
  });
  it('someone who forgot the PIN sets a new one after signing in, and a guessing child does not lock them out', async () => {
    const f = await family();
    await f.to('Rafi');
    for (let i = 0; i < 6; i += 1) await expect(f.to('Adult', '0000')).rejects.toThrow();
    const token = await auth.login(deps, f.email, PASSWORD);
    const fresh = async () => (await auth.getAccount(deps, token))!;
    await expect(auth.setPin(deps, await fresh(), 'wrong-password', '1357')).rejects.toMatchObject({ code: 'bad_login' });
    await auth.setPin(deps, await fresh(), PASSWORD, '1357');
    await auth.chooseProfile(deps, await fresh(), f.id('Adult'), '1357');
  });
  it('a new sign-in needs the PIN for every profile that shows all films', async () => {
    const f = await family();
    await auth.addProfile(deps, await f.read(), { name: 'Teen', maxAge: 18, dailyMinutes: 60 });
    const token = await auth.login(deps, f.email, PASSWORD);
    const fresh = (await auth.getAccount(deps, token))!;
    for (const p of await auth.getProfiles(deps, fresh)) expect(auth.needsPin(fresh, p)).toBe(p.maxAge === 18);
  });
  it('keeps one adult profile, asks for a PIN before children, and never touches another account', async () => {
    const [a, b] = [await person(), await family()];
    await expect(auth.removeProfile(deps, await a.read(), (await a.viewer()).profile.id)).rejects.toMatchObject({ code: 'last_profile' });
    await expect(auth.addProfile(deps, await a.read(), { name: 'Kid', maxAge: 6, dailyMinutes: null })).rejects.toMatchObject({ code: 'need_pin' });
    await auth.removeProfile(deps, await a.read(), b.id('Rafi'));
    expect(await auth.getProfiles(deps, await b.read())).toHaveLength(3);
    await expect(auth.chooseProfile(deps, await a.read(), b.id('Rafi'), '')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('playback', () => {
  it('hides films for older people and refuses to play them', async () => {
    const f = await family();
    const id = await ready({ minAge: 12 });
    await f.to('Rafi');
    const child = await f.viewer();
    expect(await films.listFilms(deps, child)).toEqual([]);
    await expect(start(child, id)).rejects.toMatchObject({ code: 'too_old' });
    await expect(playback.getOffer(deps, child, id, 0)).rejects.toMatchObject({ code: 'too_old' });
    await expect(createRoom(deps, child, id)).rejects.toMatchObject({ code: 'too_old' });
  });
  it('a link to a playback is useless for everyone else, also for another profile of the same account', async () => {
    const f = await family();
    const id = await ready();
    const adult = await f.viewer();
    const { id: play } = await start(adult, id);
    const stranger = await (await person()).viewer();
    for (const work of [() => playback.masterPlaylist(deps, stranger, play), () => playback.openSegment(deps, stranger, play, 240, 0), () => playback.reportPosition(deps, stranger, play, 5)]) await expect(work()).rejects.toMatchObject({ code: 'not_found' });
    await playback.endPlayback(deps, stranger, play);
    await expect(playback.masterPlaylist(deps, adult, play)).resolves.toContain('480.m3u8');
    await f.to('Rafi');
    await expect(playback.openSegment(deps, await f.viewer(), play, 240, 0)).rejects.toMatchObject({ code: 'not_found' });
  });
  it('plays on two screens, also when three start at one moment', async () => {
    const v = await (await person()).viewer();
    const id = await ready();
    const tries = await Promise.allSettled([start(v, id), start(v, id), start(v, id)]);
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(2);
    const old = tries.find((t) => t.status === 'fulfilled')!.value.id;
    const fresh = await start(v, id, { stopOthers: true });
    await expect(playback.openSegment(deps, v, old, 240, 0)).rejects.toMatchObject({ code: 'ended' });
    await expect(playback.openSegment(deps, v, fresh.id, 240, 0)).resolves.toContain('00000.m4s');
  });
  it('a screen that was paused for long does not become a third screen', async () => {
    const v = await (await person()).viewer();
    const id = await ready();
    const paused = await start(v, id);
    wait(120);
    await start(v, id); await start(v, id);
    await expect(playback.openSegment(deps, v, paused.id, 240, 0)).rejects.toMatchObject({ code: 'screens' });
  });
  it('stops a child at the daily limit, counts watching again, and starts new at midnight in Dhaka', async () => {
    const f = await family(); // Rafi has 5 minutes = 75 parts of 4 seconds
    const id = await ready({}, 100);
    await f.to('Rafi');
    const child = await f.viewer();
    const { id: play } = await start(child, id);
    for (let n = 0; n < 40; n += 1) { await playback.openSegment(deps, child, play, 240, n); }
    for (let n = 0; n < 34; n += 1) await playback.openSegment(deps, child, play, 480, n); // watching again counts, also in another size
    const last = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => playback.openSegment(deps, child, play, 240, 60 + i)));
    expect(last.filter((l) => l.status === 'fulfilled')).toHaveLength(1); // ten requests at once share the last 4 seconds
    await expect(playback.openSegment(deps, child, play, 240, 50)).rejects.toMatchObject({ code: 'time_up' });
    await expect(start(child, id)).rejects.toMatchObject({ code: 'time_up' });
    clock = new Date('2027-06-01T17:59:00Z');
    expect(playback.dayOf(clock)).toBe('2027-06-01');
    wait(60);
    expect(playback.dayOf(clock)).toBe('2027-06-02');
    await expect(start(child, id)).resolves.toBeTruthy();
  });
  it('sends at most the chosen data, whatever the player asks for', async () => {
    const v = await (await person()).viewer();
    const id = await ready();
    await expect(start(v, id, { budgetMb: 2 })).rejects.toMatchObject({ code: 'budget_small' });
    const { id: play, plannedMb } = await start(v, id, { budgetMb: 5 });
    expect(plannedMb).toBeLessThanOrEqual(5);
    expect(await playback.masterPlaylist(deps, v, play)).toContain('plan.m3u8');
    await expect(playback.mediaPlaylist(deps, v, play, 480)).rejects.toMatchObject({ code: 'not_found' });
    const list = await playback.mediaPlaylist(deps, v, play, null);
    const parts = [...list.matchAll(/^(\d+)\/(\d+)\.m4s$/gm)].map((m) => [Number(m[1]), Number(m[2])] as const);
    expect(parts).toHaveLength(20);
    expect(new Set(parts.map(([h]) => h))).toEqual(new Set([240, 480]));
    expect((list.match(/EXT-X-MAP/g) ?? []).length).toBe((list.match(/EXT-X-DISCONTINUITY$/gm) ?? []).length + 1);
    const [height, n] = parts[0]!;
    await expect(playback.openSegment(deps, v, play, height === 240 ? 480 : 240, n)).rejects.toMatchObject({ code: 'not_found' });
    for (const [h, i] of parts) await playback.openSegment(deps, v, play, h, i); // the whole film fits
    const again = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => playback.openSegment(deps, v, play, ...parts[i % 20]!)));
    expect(again.some((a) => a.status === 'rejected' && (a.reason as { code: string }).code === 'budget_used')).toBe(true);
    expect((await playback.reportPosition(deps, v, play, 80)).usedMb).toBeLessThanOrEqual(5);
  });
  it('every offered budget lasts to the end, also when some parts are loaded twice', async () => {
    const v = await (await person()).viewer();
    const id = await ready({}, 200);
    for (const { mb } of (await playback.getOffer(deps, v, id, 0)).plans) {
      const { id: play } = await start(v, id, { budgetMb: mb, stopOthers: true });
      const parts = [...(await playback.mediaPlaylist(deps, v, play, null)).matchAll(/^(\d+)\/(\d+)\.m4s$/gm)].map((m) => [Number(m[1]), Number(m[2])] as const);
      for (const [h, n] of parts) { await playback.openSegment(deps, v, play, h, n); if (n % 50 === 7) await playback.openSegment(deps, v, play, h, n); }
    }
  });
  it('remembers the position per profile, and stops when a film goes offline', async () => {
    const v = await (await person()).viewer();
    const id = await ready();
    const { id: play } = await start(v, id);
    await playback.reportPosition(deps, v, play, 9999);
    expect((await films.listFilms(deps, v))[0]).toMatchObject({ at: 80 });
    await deps.db.query('UPDATE films SET published = false');
    await expect(playback.openSegment(deps, v, play, 240, 0)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('watch together', () => {
  it('guests follow the clock of the room, and only the host steers', async () => {
    const [host, guest] = [await (await person()).viewer(), await (await person()).viewer()];
    const code = await createRoom(deps, host, await ready());
    await expect(steerRoom(deps, guest, code, true, 50)).rejects.toMatchObject({ code: 'no_room' });
    await steerRoom(deps, host, code, true, 10);
    wait(5);
    await visitRoom(deps, host, code);
    expect(await visitRoom(deps, guest, code)).toMatchObject({ playing: true, position: 15, isHost: false, people: ['Adult', 'Adult'] });
    wait(500); // the host closed the browser: everyone waits there, and the host can go on from there
    expect(await visitRoom(deps, guest, code)).toMatchObject({ playing: false, position: 25 });
    expect(await visitRoom(deps, host, code)).toMatchObject({ playing: false, position: 25 });
    expect(await visitRoom(deps, guest, code)).toMatchObject({ playing: false, position: 25 });
    await expect(visitRoom(deps, guest, '\0')).rejects.toMatchObject({ code: 'no_room' });
    wait(7 * 3600);
    await expect(visitRoom(deps, guest, code)).rejects.toMatchObject({ code: 'no_room' });
  });
  it('does not let a child into a room for an older film, or anyone try codes for long', async () => {
    const f = await family();
    const code = await createRoom(deps, await f.viewer(), await ready({ minAge: 18 }));
    await f.to('Rafi');
    const child = await f.viewer();
    await expect(visitRoom(deps, child, code)).rejects.toMatchObject({ code: 'no_room' });
    for (let i = 0; i < 29; i += 1) await expect(visitRoom(deps, child, 'AAAAAA')).rejects.toMatchObject({ code: 'no_room' });
    await expect(visitRoom(deps, child, 'AAAAAA')).rejects.toMatchObject({ code: 'too_many' });
    const open = await createRoom(deps, await (await person()).viewer(), await ready());
    await expect(visitRoom(deps, child, open)).rejects.toMatchObject({ code: 'too_many' }); // a right guess is refused as well
  });
});

describe('studio and encoder', () => {
  const upload = (id: string, from: string) => { mkdirSync(join(deps.mediaDir, 'uploads'), { recursive: true }); copyFileSync(from, films.uploadPath(deps, id)); };
  it('only an admin in an adult profile manages films', async () => {
    const v = await (await person()).read();
    const id = await ready();
    for (const work of [() => films.addFilm(deps, v, film()), () => films.listAll(deps, v), () => films.canUpload(deps, v, id), () => films.setPublished(deps, v, id, false), () => films.removeFilm(deps, v, id),
      () => films.addScene(deps, v, id, { kind: 'intro', starts: 0, ends: 5 }), () => films.removeScene(deps, v, id), () => films.setCaptions(deps, v, id, 'en', 'English', 'WEBVTT\n\n00:01.000 --> 00:02.000\nHi')]) await expect(work()).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('the database refuses a film without a known licence or source', async () => {
    const admin = await (await person(true)).read();
    await expect(films.addFilm(deps, admin, film({ licence: 'All rights reserved' as films.Licence }))).rejects.toThrow(/licence/);
    await expect(films.addFilm(deps, admin, film({ sourceUrl: 'javascript:alert(1)' }))).rejects.toThrow(/source_url/);
  });
  it('encodes an upload into aligned parts that play, then lets it be published', async () => {
    const admin = await (await person(true)).viewer();
    const id = await films.addFilm(deps, admin, film());
    await expect(films.setPublished(deps, admin, id, true)).rejects.toMatchObject({ code: 'not_ready' });
    upload(id, clip);
    await films.queueFilm(deps, id);
    await expect(films.canUpload(deps, admin, id)).rejects.toMatchObject({ code: 'duplicate' });
    expect(await films.workOnce(deps)).toBe(true);
    expect(await films.workOnce(deps)).toBe(false);
    expect(await films.listAll(deps, admin)).toMatchObject([{ status: 'ready', percent: 100, problem: null }]);
    expect(existsSync(films.uploadPath(deps, id))).toBe(false);
    await films.setPublished(deps, admin, id, true);
    const cuts = (await deps.db.query<{ height: number; at: number[] }>('SELECT height, array_agg(round(seconds::numeric, 2)::float8 ORDER BY n) AS at FROM segments GROUP BY height ORDER BY height')).rows;
    expect(cuts.map((c) => c.height)).toEqual([240, 360]); // never larger than the original
    expect(cuts[0]!.at).toEqual(cuts[1]!.at);
    const { id: play } = await start(admin, id);
    const { rows } = await deps.db.query<{ height: number; n: number; bytes: number }>('SELECT height, n, bytes FROM segments');
    for (const s of rows) expect(statSync(await playback.openSegment(deps, admin, play, s.height, s.n)).size).toBe(s.bytes);
    for (const picture of ['poster.jpg', 'thumbs.jpg']) expect(statSync(join(deps.mediaDir, id, picture)).size).toBeGreaterThan(1000);
    await films.removeFilm(deps, admin, id);
    expect(existsSync(join(deps.mediaDir, id))).toBe(false);
  });
  it('refuses files that would make the server read other files or call other hosts', async () => {
    const secret = join(folder, 'secret.ts');
    ffmpeg('-i', clip, '-t', '3', '-c', 'copy', '-f', 'mpegts', secret);
    const tricks: Record<string, string> = {
      'list.mp4': `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:3,\nfile://${secret}\n#EXT-X-ENDLIST\n`,
      'remote.mp4': '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:3,\nhttp://127.0.0.1:9/a.ts\n#EXT-X-ENDLIST\n',
      'concat.mkv': `ffconcat version 1.0\nfile '${secret}'\n`, 'text.webm': 'not a video', 'empty.mp4': '',
    };
    for (const [name, text] of Object.entries(tricks)) { writeFileSync(join(folder, name), text); await expect(probe(join(folder, name)), name).rejects.toThrow(); }
  });
  it('tells the admin about a bad file without server paths, and accepts a new upload', async () => {
    const admin = await (await person(true)).read();
    const id = await films.addFilm(deps, admin, film());
    upload(id, join(folder, 'text.webm'));
    await films.queueFilm(deps, id);
    await films.workOnce(deps);
    const [row] = await films.listAll(deps, admin);
    expect(row).toMatchObject({ status: 'failed' });
    expect(row!.problem).not.toContain('/');
    await expect(films.canUpload(deps, admin, id)).resolves.toBeUndefined();
  });
  it('encodes a silent, tall video', async () => {
    const tall = join(folder, 'tall.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=202x360:r=60:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', tall);
    const result = await encode(tall, join(folder, 'tall'), () => {});
    expect(result.renditions.map((r) => r.width % 2)).toEqual([0, 0]);
    expect(Math.abs(result.seconds - 6)).toBeLessThan(0.3);
  });
  it('two workers never take the same film, and a dead worker is replaced', async () => {
    const admin = await (await person(true)).read();
    for (const title of ['One', 'Two']) await films.queueFilm(deps, await films.addFilm(deps, admin, film({ title })));
    const taken = await Promise.all([films.claimFilm(deps), films.claimFilm(deps), films.claimFilm(deps)]);
    expect(new Set(taken.filter(Boolean)).size).toBe(2);
    expect(taken.filter((t) => t === null)).toHaveLength(1);
    wait(301);
    const next = (await films.claimFilm(deps))!;
    const old = taken.find((t) => t?.id === next.id)!;
    await expect(films.saveEncoded(deps, old.id, { seconds: 4, renditions: [] }, old.claim)).rejects.toMatchObject({ code: 'not_found' }); // the slow worker comes back
    expect((await films.listAll(deps, admin)).every((x) => x.status === 'working')).toBe(true);
  });
  it('puts an upload together from pieces, also when one comes twice or the film is gone', async () => {
    const admin = await (await person(true)).read();
    const id = await films.addFilm(deps, admin, film());
    const name = randomUUID();
    const piece = (offset: number, text: string, total = 10) => savePiece(deps, admin, id, { name, offset, total, body: Readable.from([Buffer.from(text)]) });
    await piece(0, 'hello'); await piece(5, 'wo');
    await expect(piece(9, 'x')).rejects.toMatchObject({ code: 'bad_upload' });
    await expect(piece(5, 'far too long')).rejects.toMatchObject({ code: 'bad_upload' });
    await expect(piece(0, 'x', 5e9)).rejects.toMatchObject({ code: 'bad_upload' });
    await piece(5, 'world');
    expect(readFileSync(films.uploadPath(deps, id), 'utf8')).toBe('helloworld');
    expect((await films.listAll(deps, admin))[0]!.status).toBe('waiting');
    await films.removeFilm(deps, admin, id);
    expect(await films.queueFilm(deps, id)).toBe(false);
  });
  it('shows turned phone videos and wide pixels in the right shape', async () => {
    const [flat, turned, wide] = ['flat.mp4', 'turned.mp4', 'wide.mp4'].map((n) => join(folder, n)) as [string, string, string];
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', flat);
    ffmpeg('-display_rotation', '90', '-i', flat, '-c', 'copy', turned);
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=720x576:r=24:d=5', '-vf', 'setsar=64/45', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', wide);
    expect((await encode(turned, join(folder, 'o1'), () => {})).renditions.map((r) => [r.width, r.height])).toContainEqual([270, 480]);
    expect((await encode(wide, join(folder, 'o2'), () => {})).renditions.map((r) => [r.width, r.height])).toContainEqual([854, 480]);
  });
  it('survives a lost database connection', async () => {
    const other = createDeps(inject('databaseUrl'), folder);
    const { rows } = await other.db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    await deps.db.query('SELECT pg_terminate_backend($1)', [rows[0]!.pid]);
    await new Promise((done) => setTimeout(done, 200));
    expect((await other.db.query('SELECT 1')).rowCount).toBe(1);
    await other.db.end();
  });
  it('accepts only real caption files', async () => {
    const admin = await (await person(true)).viewer();
    const id = await ready();
    await expect(films.setCaptions(deps, admin, id, 'en', 'English', '<script>alert(1)</script>')).rejects.toMatchObject({ code: 'bad_captions' });
    await films.setCaptions(deps, admin, id, 'en', 'English', '\uFEFFWEBVTT\r\n\r\n00:01.000 --> 00:02.000\r\nHello');
    expect(await films.getCaptions(deps, admin, id, 'en')).toMatch(/^WEBVTT\n/);
  });
});
