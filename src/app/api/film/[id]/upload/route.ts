import { Readable } from 'node:stream';
import { z } from 'zod';
import { AppError } from '../../../../../core/errors.ts';
import { savePiece } from '../../../../../core/upload.ts';
import { api, getDeps, isDemo } from '../../../../../server/context.ts';
import { DEMO_ADMIN } from '../../../../../server/demo.ts';

const query = z.object({ name: z.uuid(), offset: z.coerce.number().int().min(0), total: z.coerce.number().int().min(1) });

export const PUT = (request: Request, { params }: { params: Promise<{ id: string }> }) => api(async (viewer) => {
  const { id } = await params;
  const piece = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!z.uuid().safeParse(id).success || !piece.success || !request.body) throw new AppError('not_found');
  if (isDemo() && viewer.email === DEMO_ADMIN) throw new AppError('demo');
  await savePiece(getDeps(), viewer, id, { ...piece.data, body: Readable.fromWeb(request.body as import('node:stream/web').ReadableStream) });
  return Response.json({});
});
