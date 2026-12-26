import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ActionForm, Submit } from '../components/form.tsx';
import { Logo } from '../components/logo.tsx';
import { demoLoginAction } from '../server/actions.ts';
import { currentAccount, getDeps, isDemo } from '../server/context.ts';

const FEATURES = [
  ['Set the megabytes', 'Say how much data a film may use. The server measures every part of the film and spends the data where you see it.'],
  ['Limits that hold', 'Age and minutes per day are checked on the server for every few seconds of film, not only in the player.'],
  ['Watch together', 'Share a six-letter code. The host plays, pauses and jumps, and everyone follows.'],
  ['Free to show', 'Each film has an open licence, with a link to its source.'],
] as const;

export default async function Landing() {
  if (await currentAccount()) redirect('/browse');
  const { rows: posters } = await getDeps().db.query<{ id: string; title: string }>('SELECT id, title FROM films WHERE published AND min_age = 0 ORDER BY created_at LIMIT 3');
  return (
    <main className="mx-auto grid max-w-6xl gap-12 px-4 py-10 md:py-16">
      <div className="flex items-center justify-between"><Logo /><Link href="/login" className="btn-soft">Sign in</Link></div>
      <section className="grid items-center gap-10 lg:grid-cols-[3fr_2fr]">
        <div className="grid gap-6">
          <h1 className="text-5xl font-bold tracking-tight md:text-7xl">Films that fit your data pack.</h1>
          <p className="max-w-xl text-lg text-dim">Tell KholaPorda you have 40 MB left, and it plays the best picture that fits, to the last scene.</p>
          <div className="flex flex-wrap gap-3"><Link href="/register" className="btn-main">Create an account</Link></div>
        </div>
        {isDemo() && (
          <section className="card grid gap-3 p-6">
            <h2 className="text-xl font-semibold">Try the demo</h2>
            <ActionForm action={demoLoginAction} className="grid gap-2">
              <Submit name="who" value="family" className="btn-main flex-col gap-0 py-3"><span>Open the family account</span><span className="text-sm font-normal">One adult and two children</span></Submit>
              <Submit name="who" value="admin" className="btn-soft flex-col gap-0 py-3"><span>Open the studio</span><span className="text-sm font-normal text-dim">Look at how films are added</span></Submit>
            </ActionForm>
          </section>)}
      </section>
      {posters.length > 0 && <ul className="grid gap-4 sm:grid-cols-3">{posters.map((p) => <li key={p.id} className="grid gap-2"><img src={`/art/${p.id}/poster.jpg`} alt="" className="aspect-video w-full rounded-2xl object-cover" /><span className="text-sm text-dim">{p.title}</span></li>)}</ul>}
      <ul className="grid gap-x-10 gap-y-6 sm:grid-cols-2">{FEATURES.map(([title, text]) => <li key={title} className="border-t border-line pt-4"><h2 className="text-lg font-semibold">{title}</h2><p className="mt-1 text-dim">{text}</p></li>)}</ul>
      <p className="text-sm text-dim">KholaPorda means &quot;open screen&quot;. This is a portfolio project.</p>
    </main>
  );
}
