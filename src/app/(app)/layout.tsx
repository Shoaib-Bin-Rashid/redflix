import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '../../components/logo.tsx';
import { minutesLeft } from '../../core/playback.ts';
import { getDeps, requireViewer } from '../../server/context.ts';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const viewer = await requireViewer();
  const left = await minutesLeft(getDeps().db, getDeps().now(), viewer.profile);
  const adult = viewer.profile.maxAge === 18 && viewer.profile.dailyMinutes === null;
  return (
    <>
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 px-4 pt-4">
        <Link href="/browse"><Logo /></Link>
        <nav aria-label="Main" className="flex items-center gap-1 text-sm font-medium text-dim">
          {left !== null && <span className="px-2">{Math.ceil(left)} min left</span>}
          {viewer.isAdmin && adult && <Link href="/studio" className="grid min-h-11 place-items-center px-3">Studio</Link>}
          {adult && <Link href="/account" className="grid min-h-11 place-items-center px-3">Account</Link>}
          <Link href="/profiles" className="grid min-h-11 place-items-center rounded-full bg-soft px-4 text-ink">{viewer.profile.name}</Link>
        </nav>
      </header>
      <main className="mx-auto grid max-w-6xl gap-8 px-4 pb-16 pt-6 *:min-w-0">{children}</main>
    </>
  );
}
