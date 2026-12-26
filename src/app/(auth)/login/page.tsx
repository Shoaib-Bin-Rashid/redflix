import type { Metadata } from 'next';
import Link from 'next/link';
import { ActionForm, Field, Submit } from '../../../components/form.tsx';
import { loginAction } from '../../../server/actions.ts';

export const metadata: Metadata = { title: 'Sign in' };

export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return (
    <>
      <h1 className="title">Sign in</h1>
      <ActionForm action={loginAction}>
        <input type="hidden" name="next" value={typeof next === 'string' ? next : ''} />
        <Field label="Email" name="email" type="email" autoComplete="username" maxLength={200} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" maxLength={200} />
        <Submit>Sign in</Submit>
      </ActionForm>
      <p className="text-dim">New here? <Link href="/register" className="font-semibold text-brand">Create an account</Link></p>
    </>
  );
}
