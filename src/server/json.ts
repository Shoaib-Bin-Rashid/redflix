import type { z } from 'zod';

/** A form on another site cannot send this type, and the session cookie is SameSite=Lax, so other sites cannot act for a visitor. */
export async function readJson<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S> | null> {
  if (request.headers.get('content-type') !== 'application/json') return null;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}
