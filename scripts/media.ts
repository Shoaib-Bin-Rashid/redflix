import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { encode, type Encoded } from '../src/core/video.ts';
import type { NewFilm, Scene } from '../src/core/films.ts';

export type DemoFilm = NewFilm & { id: string; file: string; sha1: string; scenes?: Omit<Scene, 'id'>[] };
export const CATALOGUE = JSON.parse(readFileSync(new URL('./films.json', import.meta.url), 'utf8')) as DemoFilm[];

/** Two short generated clips for automatic tests, so they need no download. */
export const TEST_FILMS: DemoFilm[] = [['Test Card', 0], ['Late Night Test', 18]].map(([title, minAge], i) => ({
  id: `00000000-0000-4000-9000-00000000000${i + 1}`, title: String(title), year: 2026, credit: 'Generated', synopsis: 'A generated test picture with a tone.', genre: 'Test', minAge: Number(minAge),
  licence: 'Own work', sourceUrl: 'https://example.org/test', file: '', sha1: '', scenes: [{ kind: 'intro', starts: 2, ends: 12 }, { kind: 'credits', starts: 50, ends: 60 }] }));

async function fetchFilm(film: DemoFilm, folder: string): Promise<string> {
  const path = join(folder, `${film.id}.webm`);
  if (existsSync(path)) return path;
  if (!film.file) {
    const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=60', '-f', 'lavfi', '-i', 'sine=f=300:d=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'matroska', path], { stdio: 'inherit' });
    if (made.status !== 0) throw new Error('ffmpeg could not make the test film');
    return path;
  }
  for (let attempt = 1; ; attempt += 1) {
    const answer = await fetch(film.file, { headers: { 'User-Agent': 'kholaporda-demo/1.0 (open film demo)' } });
    if (answer.ok && answer.body) { await pipeline(Readable.fromWeb(answer.body as import('node:stream/web').ReadableStream), createWriteStream(`${path}.part`)); break; }
    if (attempt === 5) throw new Error(`${film.title}: the download failed with ${answer.status}`);
    await new Promise((done) => setTimeout(done, attempt * 10_000));
  }
  const sum = createHash('sha1');
  for await (const chunk of createReadStream(`${path}.part`)) sum.update(chunk as Buffer);
  if (sum.digest('hex') !== film.sha1) throw new Error(`${film.title}: the file is not the one whose licence was checked`);
  renameSync(`${path}.part`, path);
  return path;
}

/** Downloads and encodes what is missing. The result is kept, so later starts are quick. */
export async function prepareMedia(films: DemoFilm[], mediaDir: string): Promise<Map<string, Encoded>> {
  const folder = '.local-films';
  mkdirSync(folder, { recursive: true });
  const done = new Map<string, Encoded>();
  for (const film of films) {
    const note = join(mediaDir, film.id, 'encoded.json');
    if (!existsSync(note)) {
      console.log(`Preparing ${film.title}`);
      const encoded = await encode(await fetchFilm(film, folder), join(mediaDir, film.id), () => {});
      writeFileSync(note, JSON.stringify(encoded));
    }
    done.set(film.id, JSON.parse(readFileSync(note, 'utf8')) as Encoded);
  }
  return done;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await prepareMedia(CATALOGUE, process.env.MEDIA_DIR ?? '.local-media');
