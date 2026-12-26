import { z } from 'zod';
import { AppError } from '../../../../../core/errors.ts';
import { getOffer } from '../../../../../core/playback.ts';
import { api, getDeps } from '../../../../../server/context.ts';

export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => api(async (viewer) => {
  const { id } = await params;
  const from = z.coerce.number().min(0).max(20_000).safeParse(new URL(request.url).searchParams.get('from') ?? 0);
  if (!z.uuid().safeParse(id).success || !from.success) throw new AppError('not_found');
  return Response.json(await getOffer(getDeps(), viewer, id, from.data));
});
