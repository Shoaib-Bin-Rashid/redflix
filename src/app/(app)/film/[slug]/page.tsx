import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, Submit } from '../../../../components/form.tsx';
import { AppError } from '../../../../core/errors.ts';
import { getFilm, LICENCES } from '../../../../core/films.ts';
import { ageLabel, clock, minutes } from '../../../../core/text.ts';
import { createRoomAction, saveAction } from '../../../../server/actions.ts';
import { getDeps, requireViewer } from '../../../../server/context.ts';

export const metadata: Metadata = { title: 'Film' };

export default async function FilmPage({ params }: { params: Promise<{ slug: string }> }) {
  const viewer = await requireViewer();
  const { film } = await getFilm(getDeps(), viewer, (await params).slug).catch((error: unknown) => { if (error instanceof AppError) notFound(); throw error; });
  const licence = LICENCES[film.licence];
  const resume = film.at !== null && film.at > 5 && film.at < film.seconds * 0.95;
  return (
    <div className="grid items-start gap-8 lg:grid-cols-[3fr_2fr]">
      <img src={`/art/${film.id}/poster.jpg`} alt="" className="aspect-video w-full rounded-3xl object-cover" />
      <div className="grid gap-5">
        <div><h1 className="title">{film.title}</h1><p className="mt-1 text-dim">{film.year} · {minutes(film.seconds)} · {film.genre} · {ageLabel(film.minAge)}</p></div>
        <p className="text-lg">{film.synopsis}</p>
        <div className="flex flex-wrap items-start gap-3">
          <Link href={`/watch/${film.slug}`} className="btn-main">{resume ? `Continue at ${clock(film.at!)}` : 'Watch'}</Link>
          <ActionForm action={createRoomAction} className="grid"><input type="hidden" name="filmId" value={film.id} /><input type="hidden" name="slug" value={film.slug} /><Submit className="btn-soft">Watch together</Submit></ActionForm>
          <ActionForm action={saveAction} className="grid"><input type="hidden" name="filmId" value={film.id} /><Submit name="saved" value={film.saved ? 'no' : 'yes'} className="btn-soft">{film.saved ? 'Remove from saved' : 'Save'}</Submit></ActionForm>
        </div>
        <section className="card text-sm">
          <h2 className="font-semibold">Who made it, and why it may be shown here</h2>
          <p className="mt-1 text-dim">{film.credit}. Licence: {licence ? <a href={licence} rel="noreferrer" className="text-brand underline">{film.licence}</a> : film.licence}. <a href={film.sourceUrl} rel="noreferrer" className="text-brand underline">Source</a>. The video was re-encoded in several sizes for streaming. The age rating was set by this site.</p>
        </section>
      </div>
    </div>
  );
}
