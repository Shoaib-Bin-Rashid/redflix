import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';

const LARGE = { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 };

async function open(browser: Browser, options: Parameters<Browser['newContext']>[0] = {}): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/Content Security Policy|hydrat/i.test(message.text())) errors.push(message.text()); });
  page.on('close', () => expect(errors).toEqual([]));
  return page;
}
async function demo(browser: Browser, who: RegExp, options = {}): Promise<Page> {
  const page = await open(browser, options);
  await page.goto('/');
  await page.getByRole('button', { name: who }).click();
  await expect(page.getByRole('heading', { name: 'Who is watching?' })).toBeVisible();
  return page;
}
async function adult(browser: Browser, options = {}): Promise<Page> {
  const page = await demo(browser, /family account/, options);
  await page.getByLabel('PIN for Nadia').fill('2468');
  await page.getByRole('button', { name: 'Watch as Nadia' }).click();
  await expect(page).toHaveURL(/\/browse/);
  return page;
}
async function newAccount(browser: Browser, name: string, options = {}): Promise<Page> {
  const page = await open(browser, options);
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(`${name.toLowerCase()}-${Date.now()}@example.org`);
  await page.getByLabel('Password').fill('mango-river-42');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: `Watch as ${name}` }).click();
  await expect(page).toHaveURL(/\/browse/);
  return page;
}
const position = (page: Page) => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime);
const plays = (page: Page, after = 1) => expect.poll(() => position(page), { timeout: 20_000 }).toBeGreaterThan(after);
/** Nothing may be wider than the phone. */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('a new person signs up, watches, skips the intro and continues later', async ({ browser }) => {
  const page = await newAccount(browser, 'Tania');
  await fits(page);
  await page.getByRole('link', { name: /Test Card/ }).first().click();
  await fits(page);
  await page.getByRole('link', { name: 'Watch', exact: true }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await plays(page, 2.2);
  await fits(page);
  await page.getByRole('button', { name: 'Skip intro' }).click();
  await plays(page, 12);
  await page.getByTestId('player').hover();
  await page.getByRole('slider', { name: 'Position' }).fill('30');
  await plays(page, 30.5);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByTestId('used')).not.toHaveText(/^0\.0 MB/);
  await page.goto('/browse');
  await expect(page.getByRole('heading', { name: 'Continue watching' })).toBeVisible();
  await page.getByRole('link', { name: /Test Card/ }).first().click();
  await page.getByRole('link', { name: /Continue at 0:3\d/ }).click();
  await page.getByRole('button', { name: /Continue at/ }).click();
  await plays(page, 30);
  await page.close();
});

test('a data budget is kept to the last scene', async ({ browser }) => {
  const page = await newAccount(browser, 'Budget', LARGE);
  await page.goto('/watch/test-card');
  const options = page.getByRole('radio', { name: /At most \d+ MB/ });
  await expect(options).toHaveCount(5);
  const limit = Number(await options.nth(1).getAttribute('value'));
  const sizes: Promise<number>[] = [];
  page.on('response', (r) => { if (/\.(m4s|mp4)$/.test(r.url())) sizes.push(r.request().sizes().then((x) => x.responseBodySize)); });
  await options.nth(1).check();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await plays(page);
  await page.locator('video').evaluate((v: HTMLVideoElement) => { v.playbackRate = 8; });
  await plays(page, 58);
  const received = (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
  expect(received).toBeGreaterThan(limit * 1e6 * 0.5);
  expect(received).toBeLessThanOrEqual(limit * 1e6);
  await page.close();
});

test('a child sees only fitting films and cannot get out without the PIN', async ({ browser }) => {
  const page = await demo(browser, /family account/);
  await page.getByRole('button', { name: /Watch as Rafi/ }).click();
  await expect(page.getByText('30 min left')).toBeVisible();
  await expect(page.getByRole('link', { name: /Test Card/ }).first()).toBeVisible();
  await expect(page.getByText('Late Night Test')).toHaveCount(0);
  expect((await page.goto('/film/late-night-test'))!.status()).toBe(404);
  expect((await page.request.get('/art/00000000-0000-4000-9000-000000000002/poster.jpg')).status()).toBe(404);
  await page.goto('/account');
  await expect(page).toHaveURL(/\/browse/);
  await page.goto('/profiles');
  await page.getByLabel('PIN for Nadia').fill('0000');
  await page.getByRole('button', { name: 'Watch as Nadia' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'That PIN is wrong.' })).toBeVisible();
  await page.close();
});

test('a third screen can take over, and the link of a film part is useless elsewhere', async ({ browser }) => {
  const page = await newAccount(browser, 'Screens', LARGE);
  const context = page.context();
  let part = '';
  page.on('request', (r) => { if (r.url().endsWith('.m4s')) part = r.url(); });
  const pages = [page, await context.newPage(), await context.newPage()];
  for (const [i, p] of pages.entries()) {
    await p.goto('/watch/test-card');
    await p.getByRole('button', { name: /^(Play|Continue)/ }).click();
    if (i < 2) await plays(p);
  }
  await expect(pages[2]!.getByRole('alert').filter({ hasText: 'two screens' })).toBeVisible();
  await pages[2]!.getByRole('button', { name: 'Stop the others and play here' }).click();
  await plays(pages[2]!);
  await expect(page.getByRole('alert').filter({ hasText: 'another screen' })).toBeVisible({ timeout: 20_000 });
  const stranger = await newAccount(browser, 'Stranger');
  expect((await stranger.request.get(part)).status()).toBe(404);
  expect((await (await browser.newContext()).request.get(part)).status()).toBe(401);
  await context.close();
});

test('two people watch together', async ({ browser }) => {
  const [host, guest] = [await newAccount(browser, 'Host', LARGE), await newAccount(browser, 'Guest')];
  await host.goto('/film/test-card');
  await host.getByRole('button', { name: 'Watch together' }).click();
  await expect(host).toHaveURL(/room=/);
  const code = new URL(host.url()).searchParams.get('room')!;
  await guest.getByLabel('Room code').fill(code.toLowerCase());
  await guest.getByRole('button', { name: 'Join' }).click();
  await expect(guest.getByText('The host controls the film.')).toBeVisible();
  await host.getByRole('button', { name: 'Play', exact: true }).click();
  await guest.getByRole('button', { name: 'Join' }).click();
  await plays(host); await plays(guest);
  await host.getByRole('slider', { name: 'Position' }).fill('40');
  await plays(host, 39);
  await plays(guest, 39);
  expect(Math.abs((await position(host)) - (await position(guest)))).toBeLessThan(3);
  await host.getByRole('button', { name: 'Pause' }).click();
  await expect.poll(() => guest.locator('video').evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await expect(guest.getByRole('slider', { name: 'Position' })).toBeDisabled();
  await host.close(); await guest.close();
});

test('a host who reloads goes on at the same place, and a closed room gives the controls back', async ({ browser }) => {
  const [host, guest] = [await newAccount(browser, 'Hostb', LARGE), await newAccount(browser, 'Guestb', LARGE)];
  await host.goto('/film/test-card');
  await host.getByRole('button', { name: 'Watch together' }).click();
  await expect(host).toHaveURL(/room=/);
  const code = new URL(host.url()).searchParams.get('room')!;
  await host.getByRole('button', { name: 'Play', exact: true }).click();
  await plays(host);
  await host.getByRole('slider', { name: 'Position' }).fill('30');
  await plays(host, 30);
  await guest.goto(`/watch/test-card?room=${code}`);
  await guest.getByRole('button', { name: 'Join' }).click();
  await plays(guest, 29);
  await host.reload();
  await expect(host.getByText('You control the film.')).toBeVisible();
  await host.getByRole('button', { name: 'Play', exact: true }).click();
  await plays(host, 30);
  expect(await position(guest)).toBeGreaterThan(29);
  const db = new pg.Client('postgres://kholaporda@127.0.0.1:54352/postgres');
  await db.connect();
  await db.query('DELETE FROM rooms WHERE code = $1', [code]);
  await db.end();
  await expect(guest.getByText('This room is closed')).toBeVisible();
  await expect(guest.getByRole('slider', { name: 'Position' })).toBeEnabled();
  await host.close(); await guest.close();
});

test('leaving during the start plays nothing, and a slow start keeps the old position', async ({ browser }) => {
  const page = await newAccount(browser, 'Leaver', LARGE);
  await page.goto('/film/test-card');
  await page.getByRole('link', { name: 'Watch', exact: true }).click();
  let parts = 0;
  page.on('request', (r) => { if (r.url().includes('/api/playback/') && r.method() === 'GET') parts += 1; });
  await page.route('**/api/playback', async (route) => { await new Promise((done) => setTimeout(done, 1500)); await route.continue(); });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('link', { name: 'KholaPorda' }).click();
  await expect(page).toHaveURL(/browse/);
  await page.waitForTimeout(2500);
  expect(parts).toBe(0);
  await page.unroute('**/api/playback');
  const reports: string[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/position')) reports.push(r.postData() ?? ''); });
  await page.route('**/*.m4s', async (route) => { await new Promise((done) => setTimeout(done, 7000)); await route.continue().catch(() => {}); });
  await page.goto('/watch/test-card');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForTimeout(6500);
  expect(reports).toEqual([]);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.close();
});

test('an admin adds a film, uploads it, and publishes it', async ({ browser }, info) => {
  const file = info.outputPath('small.mp4');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=426x240:r=24:d=9', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
  const page = await newAccount(browser, 'Editor', LARGE);
  await page.goto('/studio');
  await expect(page).toHaveURL(/\/browse/); // not an admin yet
  await page.goto('/account');
  const email = await page.getByText(/^editor-\d+@example\.org$/).innerText();
  spawnSync(process.execPath, ['scripts/make-admin.ts', email], { env: { ...process.env, DATABASE_URL: 'postgres://kholaporda@127.0.0.1:54352/postgres', MEDIA_DIR: '.local-test-media' } });
  await page.goto('/studio');
  await page.getByText('Add a film', { exact: true }).click();
  for (const [label, value] of [['Title', 'My Short'], ['Year', '2026'], ['Who made it', 'Editor'], ['Genre', 'Test'], ['Page that shows the licence', 'https://example.org/licence'], ['Description', 'Nine seconds.']] as const) await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByLabel('Licence', { exact: true }).selectOption('Own work');
  await page.getByLabel('Age', { exact: true }).selectOption('0');
  await page.getByRole('button', { name: 'Add film' }).click();
  await page.getByLabel(/^Video file/).setInputFiles(file);
  await page.getByRole('button', { name: 'Publish' }).click({ timeout: 60_000 });
  await page.goto('/watch/my-short');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await plays(page, 3);
  await page.close();
});

test('the shared demo cannot be changed', async ({ browser }) => {
  const page = await adult(browser, LARGE);
  await page.goto('/account');
  await page.getByLabel('Name', { exact: true }).fill('Mine');
  await page.getByRole('button', { name: 'Add profile' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'shared demo' })).toBeVisible();
  const admin = await demo(browser, /studio/, LARGE);
  await admin.getByRole('button', { name: 'Watch as Editor' }).click();
  await admin.getByRole('link', { name: 'Studio' }).click();
  await admin.getByRole('button', { name: 'Take offline' }).first().click();
  await expect(admin.getByRole('status').filter({ hasText: 'shared demo' }).first()).toBeVisible();
  await page.close(); await admin.close();
});
