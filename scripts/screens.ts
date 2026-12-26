import { chromium, type Page } from '@playwright/test';

/** Takes the pictures for the README from a running demo: node scripts/screens.ts http://localhost:3000 */
const base = process.argv[2] ?? 'http://localhost:3000';
const browser = await chromium.launch();
const large = { baseURL: base, viewport: { width: 1280, height: 860 } };
const phone = { baseURL: base, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const shot = async (page: Page, name: string) => { await page.waitForLoadState('networkidle'); await page.screenshot({ path: `docs/images/${name}.png`, scale: 'css' }); };
async function sign(options: typeof large, who: RegExp, profile: string, pin = ''): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  await page.goto('/');
  await page.getByRole('button', { name: who }).click();
  if (pin) await page.getByLabel(`PIN for ${profile}`).fill(pin);
  await page.getByRole('button', { name: `Watch as ${profile}` }).click();
  await page.waitForURL(/browse/);
  return page;
}
const landing = await (await browser.newContext(large)).newPage();
await landing.goto('/');
await shot(landing, 'landing');

const page = await sign(large, /family/, 'Nadia', '2468');
await page.goto('/watch/spring');
await page.getByRole('radio', { name: /At most/ }).nth(2).check();
await page.locator('section[aria-label=Start]').screenshot({ path: 'docs/images/budget.png' });
await page.getByRole('button', { name: 'Play', exact: true }).click();
await page.waitForFunction(() => document.querySelector('video')!.currentTime > 1, undefined, { timeout: 20_000 });
await page.getByRole('slider', { name: 'Position' }).fill('150');
await page.waitForTimeout(6500);
const bar = (await page.getByRole('slider', { name: 'Position' }).boundingBox())!;
await page.mouse.move(bar.x + bar.width * 0.6, bar.y + bar.height / 2);
await page.waitForTimeout(500);
await page.screenshot({ path: 'docs/images/player.png' });
await page.getByRole('button', { name: 'Pause' }).click();
await page.goto('/browse');
await shot(page, 'browse');
await page.goto('/film/spring');
await shot(page, 'film');
await page.goto('/account');
await shot(page, 'account');
const child = await sign(phone, /family/, 'Rafi, 5');
await shot(child, 'child');
const studio = await sign(large, /studio/, 'Editor');
await studio.goto('/studio');
await shot(studio, 'studio');
await browser.close();
