import { chooseProfile, addProfile, getAccount, getProfiles, register, setPin } from '../src/core/auth.ts';
import { saveEncoded, slugOf } from '../src/core/films.ts';
import { DEMO_ADMIN, DEMO_EMAIL, DEMO_PASSWORD, DEMO_PIN } from '../src/server/demo.ts';
import { getDeps } from '../src/server/deps.ts';
import { CATALOGUE, prepareMedia, TEST_FILMS } from './media.ts';

if (process.env.DEMO_MODE !== '1') throw new Error('Seeding needs DEMO_MODE=1, because the demo password is public.');
const deps = getDeps();
const films = process.env.DEMO_FILMS === 'test' ? TEST_FILMS : CATALOGUE;
const media = await prepareMedia(films, deps.mediaDir);

for (const [i, f] of films.entries()) {
  await deps.db.query('INSERT INTO films (id, slug, title, year, credit, synopsis, genre, min_age, licence, source_url, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
    [f.id, slugOf(f.title), f.title, f.year, f.credit, f.synopsis, f.genre, f.minAge, f.licence, f.sourceUrl, new Date(Date.now() + i)]);
  await saveEncoded(deps, f.id, media.get(f.id)!);
  await deps.db.query('UPDATE films SET published = true WHERE id = $1', [f.id]);
  for (const s of f.scenes ?? []) await deps.db.query('INSERT INTO scenes (film_id, kind, starts, ends) VALUES ($1, $2, $3, $4)', [f.id, s.kind, s.starts, s.ends]);
}
for (const [email, name] of [[DEMO_EMAIL, 'Nadia'], [DEMO_ADMIN, 'Editor']] as const) {
  const token = await register(deps, email, DEMO_PASSWORD, name);
  const read = async () => (await getAccount(deps, token))!;
  await chooseProfile(deps, await read(), (await getProfiles(deps, await read()))[0]!.id, '');
  if (email === DEMO_ADMIN) { await deps.db.query('UPDATE accounts SET is_admin = true WHERE email = $1', [email]); continue; }
  await setPin(deps, await read(), DEMO_PASSWORD, DEMO_PIN);
  await addProfile(deps, await read(), { name: 'Rafi, 5', maxAge: 6, dailyMinutes: 30 });
  await addProfile(deps, await read(), { name: 'Mitu, 11', maxAge: 12, dailyMinutes: null });
  await deps.db.query('DELETE FROM auth_sessions');
}
await deps.db.end();
console.log(`${films.length} films ready.`);
