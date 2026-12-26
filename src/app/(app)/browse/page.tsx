import type { Metadata } from 'next';
import Link from 'next/link';
import { FilmGrid } from '../../../components/films.tsx';
import { ActionForm, Submit } from '../../../components/form.tsx';
import { listFilms } from '../../../core/films.ts';
import { ageLabel, minutes } from '../../../core/text.ts';
import { joinRoomAction } from '../../../server/actions.ts';
import { getDeps, requireViewer } from '../../../server/context.ts';

export const metadata: Metadata = { title: 'Browse' };

export default async function Browse({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const viewer = await requireViewer();
  const { q } = await searchParams;
  const search = typeof q === 'string' ? q.trim().slice(0, 100) : '';
  const all = await listFilms(getDeps(), viewer);
  const found = all.filter((f) => `${f.title} ${f.credit} ${f.genre} ${f.year}`.toLowerCase().includes(search.toLowerCase()));
  const started = all.filter((f) => f.at !== null && f.at > 5 && f.at < f.seconds * 0.95);
  const saved = all.filter((f) => f.saved);
  const lead = all.find((f) => f.at === null) ?? all[0];
  const part = (title: string, films: typeof all) => films.length > 0 && <section key={title} className="grid gap-3"><h2 className="text-xl font-semibold">{title}</h2><FilmGrid films={films} /></section>;
  return (
    <>
      {!search && lead && (
        <Link href={`/film/${lead.slug}`} className="relative block overflow-hidden rounded-3xl bg-card">
          <img src={`/art/${lead.id}/poster.jpg`} alt="" className="aspect-4/3 w-full object-cover sm:aspect-21/9" />
          <span className="absolute inset-0 grid content-end gap-1 bg-linear-to-t from-black/85 via-black/30 to-transparent p-5 text-white sm:p-8">
            <span className="text-4xl font-bold tracking-tight sm:text-5xl">{lead.title}</span>
            <span className="max-w-xl">{lead.synopsis}</span>
            <span className="text-sm opacity-80">{lead.year} · {minutes(lead.seconds)} · {ageLabel(lead.minAge)}</span>
          </span>
        </Link>)}
      <div className="grid gap-3 md:grid-cols-2">
        <form className="flex gap-2" role="search"><input name="q" defaultValue={search} aria-label="Search films" placeholder="Search by title, maker, genre or year" maxLength={100} className="input" /><button className="btn-soft">Search</button></form>
        <ActionForm action={joinRoomAction} className="flex flex-wrap gap-2"><input name="code" aria-label="Room code" placeholder="Room code from a friend" maxLength={6} required autoComplete="off" className="input w-auto flex-1 uppercase placeholder:normal-case" /><Submit className="btn-soft">Join</Submit></ActionForm>
      </div>
      {search ? (found.length ? part(`Results for "${search}"`, found) : <p className="card">Nothing found for &quot;{search}&quot;. <Link href="/browse" className="font-semibold text-brand">Show all films</Link></p>)
        : [part('Continue watching', started), part('Saved', saved), part('All films', all)]}
      {all.length === 0 && <p className="card">There are no films for this profile yet.</p>}
    </>
  );
}
