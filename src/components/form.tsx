'use client';

import { createContext, startTransition, useActionState, useContext, useId, type ReactNode } from 'react';
import type { FormState } from '../server/actions.ts';

const Pending = createContext(false);

/** A form that keeps what was typed when the server returns an error. */
export function ActionForm({ action, children, className = 'grid gap-4' }: {
  action: (state: FormState, form: FormData) => Promise<FormState>; children: ReactNode; className?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  return (
    <form
      action={dispatch}
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const data = new FormData(event.currentTarget, submitter);
        if (!pending) startTransition(() => dispatch(data));
      }}
    >
      <Pending value={pending}>{children}</Pending>
      <p role="status" className={`whitespace-pre-line text-sm font-medium empty:hidden ${state.error ? 'text-bad' : 'text-good'}`}>{state.error ?? state.ok}</p>
    </form>
  );
}

export function Submit({ children, className = 'btn-main', name, value }: { children: ReactNode; className?: string; name?: string; value?: string }) {
  const pending = useContext(Pending);
  return <button type="submit" name={name} value={value} disabled={pending} className={className}>{children}</button>;
}

type FieldProps = {
  label: string; name: string; hint?: string; type?: 'text' | 'email' | 'password' | 'number' | 'date'; inputMode?: 'numeric';
  placeholder?: string; defaultValue?: string; maxLength?: number; min?: number | string; max?: number; autoComplete?: string; optional?: boolean;
};

export function Field({ label, hint, optional, type = 'text', ...input }: FieldProps) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}{optional && <span className="text-dim"> (optional)</span>}</label>
      <input id={id} type={type} className="input" required={!optional} aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
      {hint && <p id={`${id}-hint`} className="text-sm text-dim">{hint}</p>}
    </div>
  );
}

export function Choice({ label, name, options, defaultValue, optional = false }: { label: string; name: string; options: { value: string; label: string }[]; defaultValue?: string; optional?: boolean }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <select id={id} name={name} className="input" required={!optional} defaultValue={defaultValue}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
    </div>
  );
}

export function Lines({ label, name, hint, placeholder, defaultValue, rows = 5 }: { label: string; name: string; hint: string; placeholder?: string; defaultValue?: string; rows?: number }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <textarea id={id} name={name} rows={rows} required placeholder={placeholder} defaultValue={defaultValue} aria-describedby={`${id}-hint`} className="input py-3 font-mono text-sm" />
      <p id={`${id}-hint`} className="text-sm text-dim">{hint}</p>
    </div>
  );
}
