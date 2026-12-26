import type { Metadata } from 'next';
import Link from 'next/link';
import { ActionForm, Field, Submit } from '../../../components/form.tsx';
import { registerAction } from '../../../server/actions.ts';

export const metadata: Metadata = { title: 'Create an account' };

export default function Register() {
  return (
    <>
      <h1 className="title">Create an account</h1>
      <ActionForm action={registerAction}>
        <Field label="Your name" name="name" autoComplete="name" maxLength={30} />
        <Field label="Email" name="email" type="email" autoComplete="username" maxLength={200} />
        <Field label="Password" name="password" type="password" autoComplete="new-password" maxLength={200} hint="At least 10 characters" />
        <Submit>Create account</Submit>
      </ActionForm>
      <p className="text-dim">Already have one? <Link href="/login" className="font-semibold text-brand">Sign in</Link></p>
    </>
  );
}
