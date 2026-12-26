import { z } from 'zod';
import { steerRoom, visitRoom } from '../../../../core/rooms.ts';
import { api, getDeps } from '../../../../server/context.ts';
import { readJson } from '../../../../server/json.ts';

type Context = { params: Promise<{ code: string }> };
export const GET = (_: Request, { params }: Context) => api(async (viewer) => Response.json(await visitRoom(getDeps(), viewer, (await params).code), { headers: { 'Cache-Control': 'no-store' } }));
export const POST = (request: Request, { params }: Context) => api(async (viewer) => {
  const body = await readJson(request, z.object({ playing: z.boolean(), position: z.number().min(0).max(20_000) }));
  if (!body) return new Response('Bad request', { status: 400 });
  await steerRoom(getDeps(), viewer, (await params).code, body.playing, body.position);
  return Response.json({});
});
