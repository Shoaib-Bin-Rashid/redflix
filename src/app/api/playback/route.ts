import { z } from 'zod';
import { startPlayback } from '../../../core/playback.ts';
import { api, getDeps } from '../../../server/context.ts';
import { readJson } from '../../../server/json.ts';

const body = z.object({ filmId: z.uuid(), from: z.number().min(0).max(20_000), budgetMb: z.number().int().min(1).max(20_000).nullable(), stopOthers: z.boolean() });

export const POST = (request: Request) => api(async (viewer) => {
  const start = await readJson(request, body);
  return start ? Response.json(await startPlayback(getDeps(), viewer, start)) : new Response('Bad request', { status: 400 });
});
