import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { currentAccount, getDeps } from '../../../../server/context.ts';

/** Posters and seek bar pictures. The front page shows posters, so films for everyone are open; others need a fitting profile. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string; file: string }> }): Promise<Response> {
  const { id, file } = await params;
  if (!z.uuid().safeParse(id).success || (file !== 'poster.jpg' && file !== 'thumbs.jpg')) return new Response('Not found', { status: 404 });
  const account = await currentAccount();
  const { rows } = await getDeps().db.query<{ min_age: number; published: boolean }>('SELECT min_age, published FROM films WHERE id = $1', [id]);
  const allowed = rows[0] && (rows[0].published || account?.isAdmin) && rows[0].min_age <= (account?.profile?.maxAge ?? 0);
  const picture = allowed ? await readFile(join(/* turbopackIgnore: true */ getDeps().mediaDir, id, file)).catch(() => null) : null;
  return picture ? new Response(new Uint8Array(picture), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' } }) : new Response('Not found', { status: 404 });
}
