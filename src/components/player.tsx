'use client';

import Hls from 'hls.js';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { Offer } from '../core/playback.ts';
import type { Room } from '../core/rooms.ts';
import { clock } from '../core/text.ts';

type Scene = { kind: 'intro' | 'credits' | 'scary'; starts: number; ends: number };
type Props = {
  film: { id: string; slug: string; title: string; seconds: number; at: number }; scenes: Scene[]; captions: { lang: string; label: string }[];
  thumb: { every: number; width: number; height: number; columns: number }; roomCode: string | null; skipScary: boolean;
};
type Problem = { code: string; message: string };

async function call<T>(url: string, body?: unknown): Promise<{ data: T } | { problem: Problem }> {
  try {
    const answer = await fetch(url, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json: unknown = await answer.json();
    return answer.ok ? { data: json as T } : { problem: json as Problem };
  } catch {
    return { problem: { code: 'offline', message: 'No connection. Check your internet and try again.' } };
  }
}

const describe = (share: Record<number, number>) => Object.entries(share).sort((a, b) => Number(b[0]) - Number(a[0])).filter(([, part]) => part >= 0.005)
  .map(([height, part]) => (part > 0.995 ? `all in ${height}p` : `${Math.round(part * 100)}% in ${height}p`)).join(', ');

export function Player({ film, scenes, captions, thumb, roomCode, skipScary }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const hls = useRef<Hls | null>(null);
  const playback = useRef<string | null>(null);
  const attempt = useRef(0); // grows when a start is cancelled
  const begun = useRef(false); // true once the film really plays at the right place
  const later = useRef<Problem | null>(null); // shown when the loaded part is over
  const [from, setFrom] = useState(film.at);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [choice, setChoice] = useState('auto');
  const [stage, setStage] = useState<'ask' | 'loading' | 'on'>('ask');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [now, setNow] = useState(film.at);
  const [buffered, setBuffered] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [height, setHeight] = useState(0);
  const [used, setUsed] = useState<{ usedMb: number; minutesLeft: number | null } | null>(null);
  const [planned, setPlanned] = useState<number | null>(null);
  const [volume, setVolume] = useState(1);
  const [subtitle, setSubtitle] = useState('');
  const [hover, setHover] = useState<number | null>(null);
  const [scary, setScary] = useState(skipScary);
  const [drag, setDrag] = useState<number | null>(null);
  const [idle, setIdle] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);
  const [closed, setClosed] = useState(false);
  const guest = room !== null && !room.isHost;

  useEffect(() => {
    let stopped = false;
    void call<Offer>(`/api/film/${film.id}/offer?from=${Math.floor(from)}`).then((answer) => { if (stopped) return; if ('data' in answer) setOffer(answer.data); else setProblem(answer.problem); });
    return () => { stopped = true; };
  }, [film.id, from]);

  const stop = useCallback(() => {
    attempt.current += 1;
    begun.current = false;
    later.current = null;
    hls.current?.destroy();
    hls.current = null;
    const id = playback.current;
    playback.current = null;
    if (id) navigator.sendBeacon(`/api/playback/${id}/end`);
  }, []);
  useEffect(() => { window.addEventListener('pagehide', stop); return () => { window.removeEventListener('pagehide', stop); stop(); }; }, [stop]);

  const fail = useCallback((p: Problem) => { const at = begun.current ? video.current?.currentTime ?? 0 : 0; stop(); video.current?.pause(); setProblem(p); setStage('ask'); if (at > 1) setFrom(at); }, [stop]);

  /** Tells the server where we are, and learns the data use and why a request was refused. */
  const report = useCallback(async () => {
    const id = playback.current;
    if (!id || !video.current || !begun.current) return;
    const answer = await call<{ usedMb: number; minutesLeft: number | null }>(`/api/playback/${id}/position`, { seconds: video.current.currentTime });
    if (playback.current !== id) return;
    if ('data' in answer) setUsed(answer.data); else if (answer.problem.code !== 'offline') fail(answer.problem);
  }, [fail]);

  const start = async (stopOthers = false) => {
    const element = video.current;
    if (!element) return;
    const begin = room ? Math.min(room.position, film.seconds - 1) : from;
    const mine = attempt.current += 1;
    setProblem(null);
    setStage('loading');
    const answer = await call<{ id: string; plannedMb: number | null }>('/api/playback', { filmId: film.id, from: begin, budgetMb: choice === 'auto' ? null : Number(choice), stopOthers });
    if (attempt.current !== mine) { if ('data' in answer) navigator.sendBeacon(`/api/playback/${answer.data.id}/end`); return; } // the person left meanwhile
    if ('problem' in answer) { setProblem(answer.problem); setStage('ask'); return; }
    playback.current = answer.data.id;
    setPlanned(answer.data.plannedMb);
    const source = `/api/playback/${answer.data.id}/master.m3u8`;
    if (Hls.isSupported()) {
      // Without a worker the content policy can stay strict. A short buffer wastes less data when someone stops.
      const player = new Hls({ enableWorker: false, startPosition: begin, maxBufferLength: 24, maxMaxBufferLength: 30, backBufferLength: 60, capLevelToPlayerSize: true });
      hls.current = player;
      let repairs = 0;
      player.on(Hls.Events.ERROR, (_, data) => {
        const status = data.response?.code ?? 0;
        if (status >= 400 && status < 500) { 
          player.stopLoad();
          void call<unknown>(data.frag?.url ?? source).then((why) => {
            if (attempt.current !== mine) return;
            const problem = 'problem' in why && why.problem.code !== 'offline' ? why.problem : { code: 'refused', message: 'Playback stopped. Start it again.' };
            // What was loaded is paid for, so it plays to its end first.
            if ((problem.code === 'time_up' || problem.code === 'budget_used') && element.readyState > 2) later.current = problem; else fail(problem);
          });
          return;
        }
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && (repairs += 1) <= 2) player.recoverMediaError();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) fail({ code: 'broken', message: 'This browser cannot play the film.' });
        else fail({ code: 'offline', message: 'The connection was lost. Press play to continue here.' });
      });
      player.on(Hls.Events.FRAG_CHANGED, () => setHeight(element.videoHeight));
      player.loadSource(source);
      player.attachMedia(element);
    } else {
      element.src = source;
      element.addEventListener('loadedmetadata', () => { element.currentTime = begin; }, { once: true });
      element.addEventListener('error', () => void report(), { once: true });
    }
    setStage('on');
    element.play().catch(() => setPlaying(false));
    frame.current?.focus();
  };

  useEffect(() => {
    if (stage !== 'on') return;
    const timer = setInterval(() => { if (!video.current?.paused) void report(); }, 5000);
    return () => clearInterval(timer);
  }, [stage, report]);

  // Watch together: the host tells, the guests follow.
  const steer = useCallback((moving: boolean) => { if (room?.isHost && video.current && begun.current) void call(`/api/room/${room.code}`, { playing: moving, position: video.current.currentTime }); }, [room?.isHost, room?.code]);
  useEffect(() => {
    if (!roomCode) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const visit = async () => {
      const answer = await call<Room>(`/api/room/${roomCode}`);
      if (stopped) return;
      if ('problem' in answer) { if (answer.problem.code === 'no_room' || answer.problem.code === 'too_many') { setRoom(null); setClosed(true); return; } } else {
        setRoom(answer.data);
        const element = video.current;
        if (!answer.data.isHost && element && playback.current && element.readyState > 0 && answer.data.position < film.seconds - 2) {
          if (Math.abs(element.currentTime - answer.data.position) > 1.5) element.currentTime = answer.data.position;
          if (answer.data.playing && element.paused) element.play().catch(() => {}); else if (!answer.data.playing && !element.paused) element.pause();
        }
      }
      timer = setTimeout(visit, 2000);
    };
    void visit();
    return () => { stopped = true; clearTimeout(timer); };
  }, [roomCode, film.seconds]);

  useEffect(() => { if (video.current) for (const track of video.current.textTracks) track.mode = track.language === subtitle ? 'showing' : 'disabled'; }, [subtitle]);
  useEffect(() => { if (!playing) { setIdle(false); return; } const timer = setTimeout(() => setIdle(true), 3000); return () => clearTimeout(timer); }, [playing, idle, now === 0]);

  const seek = (to: number) => {
    if (!video.current || guest) return;
    const at = Math.min(Math.max(0, to), film.seconds - 0.5);
    video.current.currentTime = at;
    setNow(at);
  };
  // Jump when the slider rests. Jumping during the drag would download parts nobody watches.
  useEffect(() => { if (drag === null) return; const timer = setTimeout(() => { seek(drag); setDrag(null); }, 250); return () => clearTimeout(timer); }, [drag]);
  const toggle = () => { const v = video.current; if (!v || guest) return; if (v.paused) v.play().catch(() => {}); else v.pause(); };
  const full = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void frame.current?.requestFullscreen?.(); };
  const onTime = () => {
    const v = video.current!;
    setNow(v.currentTime);
    if (v.buffered.length) setBuffered(v.buffered.end(v.buffered.length - 1));
    const scene = scary && !guest && scenes.find((s) => s.kind === 'scary' && v.currentTime >= s.starts && v.currentTime < Math.min(s.ends, film.seconds - 1) - 0.5);
    if (scene) seek(scene.ends);
  };
  const onKey = (event: KeyboardEvent) => {
    if (stage !== 'on' || event.target !== frame.current) return; // buttons and the seek bar handle their own keys
    const keys: Record<string, () => void> = { ' ': toggle, k: toggle, ArrowLeft: () => seek(now - 10), ArrowRight: () => seek(now + 10), f: full, m: () => { if (video.current) video.current.muted = !video.current.muted; } };
    const act = keys[event.key];
    if (act && !event.metaKey && !event.ctrlKey) { event.preventDefault(); act(); }
  };
  const point = (event: PointerEvent<HTMLInputElement>) => { const box = event.currentTarget.getBoundingClientRect(); setHover(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * film.seconds); };
  const skip = !guest && scenes.find((s) => s.kind !== 'scary' && now >= s.starts && now < s.ends - 1);
  // A guest cannot jump, so the scene is covered and silent instead.
  const covered = scary && guest && scenes.some((s) => s.kind === 'scary' && now >= s.starts && now < s.ends);
  useEffect(() => { if (!covered || !video.current) return; const v = video.current; const was = v.muted; v.muted = true; return () => { v.muted = was; }; }, [covered]);
  const cell = hover === null ? 0 : Math.floor(hover / thumb.every);
  const button = (label: string, act: () => void, icon: ReactNode, off = false) => (
    <button type="button" aria-label={label} title={label} onClick={act} disabled={off} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-white/15 disabled:opacity-40">
      <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>
    </button>
  );

  return (
    <div className="grid gap-4">
      <div ref={frame} tabIndex={-1} onKeyDown={onKey} onPointerMove={() => setIdle(false)} data-testid="player"
        className={`relative grid aspect-video max-h-[80dvh] w-full place-items-center overflow-hidden bg-black text-white outline-none sm:rounded-2xl ${idle && stage === 'on' ? 'cursor-none' : ''}`}>
        <video ref={video} playsInline className="size-full" onClick={toggle} onTimeUpdate={onTime} onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); steer(false); void report(); }}
          onSeeked={(e) => steer(!e.currentTarget.paused)} onPlaying={() => { begun.current = true; setWaiting(false); steer(true); }}
          onWaiting={() => { setWaiting(true); if (later.current) fail(later.current); else steer(false); }} onVolumeChange={(e) => setVolume(e.currentTarget.muted ? 0 : e.currentTarget.volume)}>
          {captions.map((c) => <track key={c.lang} kind="subtitles" srcLang={c.lang} label={c.label} src={`/api/film/${film.id}/captions/${c.lang}`} />)}
        </video>
        {covered && <p className="absolute inset-0 grid place-items-center bg-black">A scary scene is hidden</p>}
        {stage !== 'on' && <img src={`/art/${film.id}/poster.jpg`} alt="" className="absolute inset-0 size-full object-cover opacity-40" />}
        {stage === 'loading' || (stage === 'on' && waiting) ? <p role="status" className="absolute rounded-full bg-black/70 px-4 py-2 text-sm">Loading</p> : null}
        {stage === 'on' && skip && <button type="button" className="btn absolute bottom-24 right-4 bg-white text-black" onClick={() => seek(skip.ends)}>{skip.kind === 'intro' ? 'Skip intro' : 'Skip credits'}</button>}
        {stage === 'on' && (
          <div className={`absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 to-transparent px-3 pb-2 pt-10 transition-opacity focus-within:opacity-100 ${idle ? 'opacity-0' : ''}`}>
            <div className="relative">
              {hover !== null && (
                <div className="pointer-events-none absolute bottom-6 -translate-x-1/2 text-center text-xs" style={{ left: `clamp(80px, ${(hover / film.seconds) * 100}%, calc(100% - 80px))` }}>
                  <div className="rounded-lg border border-white/40" style={{ width: thumb.width, height: thumb.height, backgroundImage: `url(/art/${film.id}/thumbs.jpg)`, backgroundPosition: `-${(cell % thumb.columns) * thumb.width}px -${Math.floor(cell / thumb.columns) * thumb.height}px` }} />
                  {clock(hover)}
                </div>)}
              <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded bg-white/25"><div className="h-1 rounded bg-white/40" style={{ width: `${Math.min(100, (buffered / film.seconds) * 100)}%` }} /></div>
              <input type="range" aria-label="Position" aria-valuetext={`${clock(now)} of ${clock(film.seconds)}`} min={0} max={film.seconds} step={1} value={drag ?? now} disabled={guest} onChange={(e) => setDrag(Number(e.target.value))}
                onPointerMove={point} onPointerLeave={() => setHover(null)} className="relative block h-6 w-full cursor-pointer accent-brand" />
            </div>
            <div className="flex items-center gap-1">
              {button(playing ? 'Pause' : 'Play', toggle, playing ? <path d="M8 5v14M16 5v14" /> : <path d="M7 5l12 7-12 7z" fill="currentColor" />, guest)}
              {button('Back 10 seconds', () => seek(now - 10), <path d="M11 6L5 12l6 6M19 6l-6 6 6 6" />, guest)}
              {button('Forward 10 seconds', () => seek(now + 10), <path d="M13 6l6 6-6 6M5 6l6 6-6 6" />, guest)}
              {button(volume === 0 ? 'Sound on' : 'Mute', () => { video.current!.muted = !video.current!.muted; }, volume === 0 ? <path d="M4 10v4h4l5 4V6L8 10zM17 10l4 4M21 10l-4 4" /> : <path d="M4 10v4h4l5 4V6L8 10zM17 9c1.5 2 1.5 4 0 6" />)}
              <span className="px-2 text-sm tabular-nums" data-testid="time">{clock(now)} / {clock(film.seconds)}</span>
              <span className="flex-1" />
              {height > 0 && <span className="hidden text-sm sm:inline">{height}p</span>}
              {captions.length > 0 && (
                <select aria-label="Captions" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} className="min-h-11 rounded-lg bg-black/60 px-2 text-sm">
                  <option value="">No captions</option>{captions.map((c) => <option key={c.lang} value={c.lang}>{c.label}</option>)}
                </select>)}
              {button('Full screen', full, <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />)}
            </div>
          </div>)}
      </div>

      {stage === 'ask' && (
        <section className="card grid gap-4" aria-label="Start">
          {problem && <p role="alert" className="font-medium text-bad">{problem.message}</p>}
          {problem?.code === 'screens' && <button type="button" className="btn-bad justify-self-start" onClick={() => void start(true)}>Stop the others and play here</button>}
          <fieldset className="grid gap-2">
            <legend className="mb-2 font-semibold">How much data may this film use?</legend>
            {[{ value: 'auto', title: 'As much as it needs', text: 'The picture follows your connection' },
              ...(offer?.plans.map((p) => ({ value: String(p.mb), title: `At most ${p.mb} MB`, text: describe(p.share) })) ?? [])].map((o) => (
              <label key={o.value} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line px-3 py-2 has-checked:border-brand has-checked:bg-brand-soft">
                <input type="radio" name="budget" value={o.value} checked={choice === o.value} onChange={() => setChoice(o.value)} className="size-5 accent-brand" />
                <span><span className="block font-medium">{o.title}</span><span className="block text-sm text-dim">{o.text}</span></span>
              </label>))}
          </fieldset>
          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn-main" onClick={() => void start()}>{room && !room.isHost ? 'Join' : from > 1 && !room ? `Continue at ${clock(from)}` : 'Play'}</button>
            {from > 1 && !room && <button type="button" className="btn-soft" onClick={() => { setFrom(0); setChoice('auto'); }}>Start from the beginning</button>}
          </div>
        </section>)}
      {stage === 'on' && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-3 text-sm text-dim sm:px-0">
          <span data-testid="used">{(used?.usedMb ?? 0).toFixed(1)} MB used{planned !== null && ` of ${planned.toFixed(1)} MB planned`}</span>
          {used?.minutesLeft != null && <span>{Math.ceil(used.minutesLeft)} minutes left today</span>}
          {scenes.some((s) => s.kind === 'scary') && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 accent-brand" checked={scary} onChange={(e) => setScary(e.target.checked)} />Skip scary scenes</label>}
        </div>)}
      {closed && <p role="status" className="card font-medium">This room is closed or the code is wrong. You can watch on your own.</p>}
      {room && (
        <section className="card grid gap-1">
          <h2 className="font-semibold">Watching together: <span className="font-mono text-brand">{room.code}</span></h2>
          <p className="text-sm text-dim">{room.people.join(', ')}. {room.isHost ? 'You control the film. Give the code to your friends. They enter it under Browse.' : 'The host controls the film.'}</p>
        </section>)}
      <h1 className="px-3 text-2xl font-bold sm:px-0">{film.title} <Link href={`/film/${film.slug}`} className="text-base font-medium text-brand">Details</Link></h1>
    </div>
  );
}
