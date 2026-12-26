'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';

const PIECE = 8_000_000;

/** Sends the file in pieces. A slow or broken connection repeats one piece and not the whole film. */
export function Upload({ filmId }: { filmId: string }) {
  const id = useId();
  const router = useRouter();
  const [state, setState] = useState<{ percent?: number; error?: string }>({});
  const send = async (file: File) => {
    const name = crypto.randomUUID();
    for (let offset = 0; offset < file.size; offset += PIECE) {
      setState({ percent: Math.floor((offset / file.size) * 100) });
      for (let attempt = 1; ; attempt += 1) {
        const answer = await fetch(`/api/film/${filmId}/upload?name=${name}&offset=${offset}&total=${file.size}`, { method: 'PUT', body: file.slice(offset, offset + PIECE) }).catch(() => null);
        if (answer?.ok) break;
        if (answer && answer.status < 500 && answer.status !== 408) { const why = (await answer.json().catch(() => ({}))) as { message?: string }; setState({ error: why.message ?? 'The upload failed. Try again.' }); return; }
        if (attempt === 6) { setState({ error: 'The upload was interrupted. Try again.' }); return; }
        await new Promise((done) => setTimeout(done, attempt * 2000));
      }
    }
    setState({ percent: 100 });
    router.refresh();
  };
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">Video file (MP4, MOV, WebM, MKV or OGG, up to 4 GB)</label>
      <input id={id} type="file" accept="video/*,.mkv" disabled={state.percent !== undefined} onChange={(e) => { const file = e.target.files?.[0]; if (file) void send(file); }} className="input py-2.5 text-sm" />
      <p role="status" className={`text-sm ${state.error ? 'text-bad' : 'text-dim'}`}>{state.error ?? (state.percent === undefined ? '' : `${state.percent}% sent`)}</p>
    </div>
  );
}

/** Keeps the page fresh while a film is being encoded. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => { const timer = setInterval(() => { if (document.visibilityState === 'visible') router.refresh(); }, seconds * 1000); return () => clearInterval(timer); }, [router, seconds]);
  return null;
}
