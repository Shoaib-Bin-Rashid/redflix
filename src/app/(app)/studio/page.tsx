import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ActionForm, Choice, Field, Lines, Submit } from '../../../components/form.tsx';
import { AutoRefresh, Upload } from '../../../components/upload.tsx';
import { LICENCES, listAll, type AdminFilm } from '../../../core/films.ts';
import { ageLabel, clock } from '../../../core/text.ts';
import { addFilmAction, addSceneAction, captionsAction, publishAction, removeFilmAction, removeSceneAction } from '../../../server/actions.ts';
import { getDeps, requireViewer } from '../../../server/context.ts';

export const metadata: Metadata = { title: 'Studio' };
const options = (values: string[]) => values.map((v) => ({ value: v, label: v }));
const KIND = { intro: 'Intro', credits: 'Credits', scary: 'Scary' } as const;
const STATE = { empty: 'No video yet', waiting: 'Waiting for the encoder', working: 'Encoding', ready: 'Ready', failed: 'Failed' } as const;

function FilmRow({ f }: { f: AdminFilm }) {
  const hidden = <input type="hidden" name="filmId" value={f.id} />;
  return (
    <li className="card grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="font-semibold">{f.title} <span className="font-normal text-dim">{f.year}, {ageLabel(f.minAge)}, {f.licence}</span></h3>
          <p className="text-sm text-dim">{f.published ? 'Published' : STATE[f.status]}{f.status === 'working' && ` ${f.percent}%`} · {f.views} {f.views === 1 ? 'start' : 'starts'} · {f.gigabytes.toFixed(2)} GB sent</p>
          {f.problem && <p className="text-sm font-medium text-bad">{f.problem}</p>}</div>
        {f.status === 'ready' && <ActionForm action={publishAction} className="grid">{hidden}<Submit name="published" value={f.published ? 'no' : 'yes'} className={f.published ? 'btn-soft' : 'btn-main'}>{f.published ? 'Take offline' : 'Publish'}</Submit></ActionForm>}
      </div>
      {(f.status === 'empty' || f.status === 'failed') && <Upload key={f.status} filmId={f.id} />}
      <details><summary className="text-sm font-medium text-brand">Scenes, captions and removal</summary>
        <div className="mt-3 grid gap-5">
          {f.scenes.length > 0 && <ul className="flex flex-wrap gap-2">{f.scenes.map((s) => <li key={s.id} className="chip gap-2 bg-soft">{KIND[s.kind]} {clock(s.starts)} to {clock(s.ends)}<ActionForm action={removeSceneAction} className="grid"><input type="hidden" name="sceneId" value={s.id} /><Submit className="min-h-9 text-bad">Remove</Submit></ActionForm></li>)}</ul>}
          <ActionForm action={addSceneAction} className="grid gap-3 sm:grid-cols-4 sm:items-end">{hidden}<Choice label="Scene" name="kind" options={Object.entries(KIND).map(([value, label]) => ({ value, label }))} /><Field label="From" name="starts" placeholder="0:00" /><Field label="To" name="ends" placeholder="0:30" /><Submit className="btn-soft">Add scene</Submit></ActionForm>
          <ActionForm action={captionsAction} className="grid gap-3 sm:grid-cols-4 sm:items-end">{hidden}<Field label="Language code" name="lang" placeholder="en" maxLength={2} /><Field label="Label" name="label" placeholder="English" maxLength={30} />
            <label className="grid gap-1.5 text-sm font-medium">WebVTT file<input type="file" name="file" accept=".vtt,text/vtt" required className="input py-2.5 font-normal" /></label><Submit className="btn-soft">Save captions</Submit></ActionForm>
          <ActionForm action={removeFilmAction} className="grid gap-2">{hidden}<Submit className="btn-bad justify-self-start">Remove {f.title} and its video</Submit></ActionForm>
        </div>
      </details>
    </li>
  );
}

export default async function Studio() {
  const viewer = await requireViewer();
  if (!viewer.isAdmin || viewer.profile.maxAge !== 18) redirect('/browse');
  const films = await listAll(getDeps(), viewer);
  return (
    <>
      {films.some((f) => f.status === 'waiting' || f.status === 'working') && <AutoRefresh seconds={3} />}
      <div><h1 className="title">Studio</h1><p className="text-dim">Every film needs a licence that allows showing it, and a link that proves it.</p></div>
      <details className="card"><summary className="text-lg font-semibold">Add a film</summary>
        <ActionForm action={addFilmAction} className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Title" name="title" maxLength={100} /><Field label="Year" name="year" inputMode="numeric" maxLength={4} />
          <Field label="Who made it" name="credit" maxLength={200} /><Field label="Genre" name="genre" maxLength={30} />
          <Choice label="Age" name="minAge" options={[0, 6, 12, 18].map((a) => ({ value: String(a), label: ageLabel(a) }))} /><Choice label="Licence" name="licence" options={options(Object.keys(LICENCES))} />
          <Field label="Page that shows the licence" name="sourceUrl" placeholder="https://" maxLength={500} /><Lines label="Description" name="synopsis" rows={3} hint="One or two sentences." />
          <Submit className="btn-main justify-self-start">Add film</Submit>
        </ActionForm></details>
      <ul className="grid gap-3">{films.map((f) => <FilmRow key={f.id} f={f} />)}</ul>
    </>
  );
}
