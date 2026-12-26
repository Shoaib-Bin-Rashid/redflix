import { workOnce } from '../src/core/films.ts';
import { getDeps } from '../src/server/deps.ts';

/** Encodes uploaded films, one at a time. Start more workers on other machines to encode more at once. */
const deps = getDeps();
// Another worker takes over unfinished work after five minutes.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(0));
for (;;) {
  const worked = await workOnce(deps, (error) => console.error(error)).catch((error: unknown) => { console.error(error); return false; });
  if (!worked) await new Promise((done) => setTimeout(done, 2000));
}
