import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ActionForm, Choice, Field, Submit } from '../../../components/form.tsx';
import { getProfiles, isAdult } from '../../../core/auth.ts';
import { minutesLeft } from '../../../core/playback.ts';
import { addProfileAction, logoutAction, removeProfileAction, setPinAction } from '../../../server/actions.ts';
import { getDeps, requireViewer } from '../../../server/context.ts';

export const metadata: Metadata = { title: 'Account' };

export default async function AccountPage() {
  const viewer = await requireViewer();
  if (!isAdult(viewer.profile)) redirect('/browse');
  const deps = getDeps();
  const profiles = await Promise.all((await getProfiles(deps, viewer)).map(async (p) => ({ ...p, left: await minutesLeft(deps.db, deps.now(), p) })));
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-6">
      <div><h1 className="title">Account</h1><p className="text-dim">{viewer.email}</p></div>
      <section className="card grid gap-3">
        <h2 className="font-semibold">Parental PIN: {viewer.hasPin ? 'set' : 'not set'}</h2>
        <p className="text-sm text-dim">Profiles without limits then ask for these four digits. A child cannot leave their own profile without it.</p>
        <ActionForm action={setPinAction} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"><Field label="Your password" name="password" type="password" autoComplete="current-password" maxLength={200} /><Field label="New PIN" name="pin" type="password" inputMode="numeric" maxLength={4} autoComplete="off" /><Submit className="btn-soft">Save PIN</Submit></ActionForm>
      </section>
      <section className="card grid gap-3">
        <h2 className="font-semibold">Profiles</h2>
        <ul className="divide-y divide-line">{profiles.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span><span className="font-medium">{p.name}</span> <span className="text-sm text-dim">{p.maxAge === 18 ? 'all films' : `films up to ${p.maxAge}+`}{p.dailyMinutes !== null && `, ${p.dailyMinutes} minutes a day, ${Math.ceil(p.left ?? 0)} left today`}</span></span>
            {p.id !== viewer.profile.id && <details className="text-sm"><summary className="grid min-h-9 place-items-center text-dim">Remove</summary><ActionForm action={removeProfileAction} className="grid"><input type="hidden" name="profileId" value={p.id} /><Submit className="btn-bad">Remove {p.name}</Submit></ActionForm></details>}
          </li>))}</ul>
        <ActionForm action={addProfileAction} className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" name="name" maxLength={30} />
          <Choice label="Films" name="maxAge" defaultValue="6" options={[{ value: '6', label: 'Up to 6+' }, { value: '12', label: 'Up to 12+' }, { value: '18', label: 'All films' }]} />
          <Choice label="Time per day" name="minutes" defaultValue="" options={[{ value: '', label: 'No limit' }, ...['30', '60', '90', '120'].map((m) => ({ value: m, label: `${m} minutes` }))]} optional />
          <Submit className="btn-main self-end">Add profile</Submit>
        </ActionForm>
      </section>
      <form action={logoutAction}><button className="btn-soft">Sign out</button></form>
    </div>
  );
}
