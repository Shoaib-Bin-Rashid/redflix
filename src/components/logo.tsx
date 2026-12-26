/** Two curtains that open to a play sign. */
export const Logo = () => (
  <span className="inline-flex items-center gap-2 text-lg font-bold tracking-tight">
    <svg viewBox="0 0 32 32" className="size-8" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--brand)" />
      <path d="M7 7c5 1 6 7 3 18H7zM25 7c-5 1-6 7-3 18h3zM14 13l6 4-6 4z" fill="var(--on-brand)" />
    </svg>
    KholaPorda
  </span>
);
