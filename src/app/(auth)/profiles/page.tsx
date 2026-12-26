import type { Metadata } from 'next';
import { ActionForm, Field, Submit } from '../../../components/form.tsx';
import { getProfiles, isAdult, needsPin } from '../../../core/auth.ts';
import { chooseProfileAction, logoutAction, setPinAction } from '../../../server/actions.ts';
import { getDeps, isDemo, requireAccount } from '../../../server/context.ts';
import { DEMO_PIN } from '../../../server/demo.ts';

export const metadata: Metadata = { title: 'Who is watching?' };

export default async function Profiles({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const account = await requireAccount();
  const { next } = await searchParams;
  const profiles = await getProfiles(getDeps(), account);
  return (
    <>
      <h1 className="title">Who is watching?</h1>
      {isDemo() && account.hasPin && <p className="text-dim">The PIN of this demo is <strong className="text-ink">{DEMO_PIN}</strong>.</p>}
      <ul className="grid gap-3">{profiles.map((p) => {
        return (
          <li key={p.id} className="card">
            <ActionForm action={chooseProfileAction} className="grid gap-3">
              <input type="hidden" name="profileId" value={p.id} /><input type="hidden" name="next" value={typeof next === 'string' ? next : ''} />
              <div><h2 className="text-lg font-semibold">{p.name}</h2><p className="text-sm text-dim">{p.maxAge === 18 ? 'All films' : `Films up to ${p.maxAge}+`}{p.dailyMinutes !== null && `, ${p.dailyMinutes} minutes a day`}</p></div>
              {needsPin(account, p) && <Field label={`PIN for ${p.name}`} name="pin" type="password" inputMode="numeric" maxLength={4} autoComplete="off" />}
              <Submit className={isAdult(p) ? 'btn-soft' : 'btn-main'}>Watch as {p.name}</Submit>
            </ActionForm>
          </li>);
      })}</ul>
      {account.hasPin && !account.profile && (
        <details><summary className="min-h-11 text-sm font-medium text-dim">Forgot the PIN?</summary>
          <ActionForm action={setPinAction} className="mt-3 grid gap-3"><Field label="Password of this account" name="password" type="password" autoComplete="current-password" maxLength={200} /><Field label="New PIN" name="pin" type="password" inputMode="numeric" maxLength={4} autoComplete="off" /><Submit className="btn-soft">Save new PIN</Submit></ActionForm>
        </details>)}
      {account.hasPin && account.profile && !isAdult(account.profile) && <p className="text-sm text-dim">Forgot the PIN? Sign out, sign in with the password, and set a new one here.</p>}
      <form action={logoutAction}><button className="min-h-11 text-sm font-medium text-dim">Sign out</button></form>
    </>
  );
}
