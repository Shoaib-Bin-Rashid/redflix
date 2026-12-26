'use client';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto grid max-w-md gap-4 px-4 py-12">
      <h1 className="title">Something went wrong</h1>
      <p className="text-dim">Try again.</p>
      <button className="btn-main" onClick={reset}>Try again</button>
      <a href="/browse" className="btn-soft">Browse films</a>
    </main>
  );
}
