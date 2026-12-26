import { z } from 'zod';
import { AppError } from '../../../../../../core/errors.ts';
import { getCaptions } from '../../../../../../core/films.ts';
import { api, getDeps } from '../../../../../../server/context.ts';

export const GET = (_: Request, { params }: { params: Promise<{ id: string; lang: string }> }) => api(async (viewer) => {
  const { id, lang } = await params;
  if (!z.uuid().safeParse(id).success) throw new AppError('not_found');
  return new Response(await getCaptions(getDeps(), viewer, id, lang), { headers: { 'Content-Type': 'text/vtt; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } });
});
