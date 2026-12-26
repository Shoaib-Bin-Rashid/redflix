import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto grid max-w-md gap-4 px-4 py-12">
      <h1 className="title">We could not find that</h1>
      <p className="text-dim">It may have been removed, or it is not for this profile.</p>
      <Link href="/browse" className="btn-main">Browse films</Link>
    </main>
  );
}
