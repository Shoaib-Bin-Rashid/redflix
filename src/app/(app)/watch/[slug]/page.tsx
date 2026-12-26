import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Player } from '../../../../components/player.tsx';
import { AppError } from '../../../../core/errors.ts';
import { getFilm } from '../../../../core/films.ts';
import { THUMB } from '../../../../core/video.ts';
import { getDeps, requireViewer } from '../../../../server/context.ts';

export const metadata: Metadata = { title: 'Watch' };

export default async function Watch({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ room?: string | string[] }> }) {
  const viewer = await requireViewer();
  const { film, scenes, captions } = await getFilm(getDeps(), viewer, (await params).slug).catch((error: unknown) => { if (error instanceof AppError) notFound(); throw error; });
  const { room } = await searchParams;
  const roomCode = typeof room === 'string' && /^[A-Z2-9]{6}$/.test(room) ? room : null;
  const at = !roomCode && film.at !== null && film.at > 5 && film.at < film.seconds * 0.95 ? film.at : 0;
  return (
    <div className="-mx-4 sm:mx-0">
      <Player key={film.id + (roomCode ?? '')} film={{ id: film.id, slug: film.slug, title: film.title, seconds: film.seconds, at }} scenes={scenes} captions={captions} thumb={THUMB} roomCode={roomCode} skipScary={viewer.profile.maxAge < 18} />
    </div>
  );
}
