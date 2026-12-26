import Link from 'next/link';
import type { Card } from '../core/films.ts';
import { ageLabel, minutes } from '../core/text.ts';

export function FilmGrid({ films }: { films: Card[] }) {
  return (
    <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
      {films.map((f) => (
        <li key={f.id}>
          <Link href={`/film/${f.slug}`} className="group grid gap-2">
            <span className="relative block overflow-hidden rounded-xl bg-card">
              <img src={`/art/${f.id}/poster.jpg`} alt="" loading="lazy" className="aspect-video w-full object-cover transition group-hover:scale-105 motion-reduce:transition-none" />
              {f.at !== null && <span className="absolute inset-x-0 bottom-0 h-1 bg-black/60"><span className="block h-1 bg-brand" style={{ width: `${Math.min(100, (f.at / f.seconds) * 100)}%` }} /></span>}
            </span>
            <span><span className="block font-semibold">{f.title}</span><span className="text-sm text-dim">{f.year} · {minutes(f.seconds)} · {ageLabel(f.minAge)}</span></span>
          </Link>
        </li>))}
    </ul>
  );
}
