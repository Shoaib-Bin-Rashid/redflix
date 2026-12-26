import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { endPlayback, masterPlaylist, mediaPlaylist, openSegment, reportPosition } from '../../../../../core/playback.ts';
import { AppError } from '../../../../../core/errors.ts';
import { api, getDeps } from '../../../../../server/context.ts';
import { readJson } from '../../../../../server/json.ts';

type Context = { params: Promise<{ id: string; path: string[] }> };
const playlist = (text: string) => new Response(text, { headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'private, no-store' } });

export const GET = (_: Request, { params }: Context) => api(async (viewer) => {
  const { id, path } = await params;
  const name = path.join('/');
  if (!z.uuid().safeParse(id).success) throw new AppError('not_found');
  if (name === 'master.m3u8') return playlist(await masterPlaylist(getDeps(), viewer, id));
  const list = /^(plan|\d{3,4})\.m3u8$/.exec(name);
  if (list) return playlist(await mediaPlaylist(getDeps(), viewer, id, list[1] === 'plan' ? null : Number(list[1])));
  const part = /^(\d{3,4})\/(?:(init)\.mp4|(\d{1,5})\.m4s)$/.exec(name);
  if (!part) throw new AppError('not_found');
  // Only numbers from the address reach the file name.
  const file = await openSegment(getDeps(), viewer, id, Number(part[1]), part[2] ? null : Number(part[3]));
  const { size } = await stat(file);
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(size), 'Cache-Control': 'private, no-store' } });
});

export const POST = (request: Request, { params }: Context) => api(async (viewer) => {
  const { id, path } = await params;
  if (!z.uuid().safeParse(id).success) throw new AppError('not_found');
  if (path.join('/') === 'position') {
    const body = await readJson(request, z.object({ seconds: z.number().min(0).max(20_000) }));
    return body ? Response.json(await reportPosition(getDeps(), viewer, id, body.seconds)) : new Response('Bad request', { status: 400 });
  }
  if (path.join('/') === 'end') { await endPlayback(getDeps(), viewer, id); return Response.json({}); }
  throw new AppError('not_found');
});
