import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Turns one uploaded file into streaming segments with ffmpeg. The file comes from outside, so it is not trusted. */
export const SEGMENT_SECONDS = 4;
export const THUMB = { every: 10, width: 160, height: 90, columns: 10 } as const;
const LADDER = [
  { height: 240, rate: 350, crf: 26 }, { height: 360, rate: 800, crf: 25 }, { height: 480, rate: 1400, crf: 24 }, { height: 720, rate: 2800, crf: 23 },
] as const;
const MAX_SECONDS = 4 * 3600;
const QUIET_MS = 180_000;

/** Only plain video files from the disk. A playlist or a remote address inside the file could make the server read other files or call other hosts. */
const SAFE_INPUT = ['-protocol_whitelist', 'file', '-format_whitelist', 'matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,ogg'];

export class VideoError extends Error {}

function run(program: 'ffmpeg' | 'ffprobe', args: string[], onLine: (line: string) => void = () => {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const kill = () => child.kill('SIGKILL');
    process.once('exit', kill); // never outlives the worker
    let problem = '';
    let rest = '';
    let timer = setTimeout(kill, QUIET_MS);
    child.stdout.on('data', (chunk: Buffer) => {
      clearTimeout(timer);
      timer = setTimeout(kill, QUIET_MS); // no sign of life
      const lines = (rest + chunk.toString()).split('\n');
      rest = lines.pop() ?? '';
      lines.forEach(onLine);
    });
    child.stderr.on('data', (chunk: Buffer) => { problem = (problem + chunk.toString()).slice(-2000); });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code) => {
      process.off('exit', kill);
      clearTimeout(timer);
      if (rest) onLine(rest);
      if (code === 0) resolve(); else reject(new VideoError(problem.trim() || `${program} was stopped`));
    });
  });
}

/** `height` and `aspect` are what a person sees, after turning a phone video and stretching wide pixels. */
export type Probe = { seconds: number; height: number; aspect: number; audio: boolean };
export async function probe(file: string): Promise<Probe> {
  const lines: string[] = [];
  await run('ffprobe', ['-v', 'error', ...SAFE_INPUT, '-show_entries', 'stream=codec_type,width,height,sample_aspect_ratio:stream_side_data=rotation:format=duration', '-of', 'json', file], (l) => lines.push(l));
  const found: unknown = JSON.parse(lines.join('\n'));
  const { streams = [], format = {} } = found as { streams?: { codec_type?: string; width?: number; height?: number; sample_aspect_ratio?: string; side_data_list?: { rotation?: number }[] }[]; format?: { duration?: string } };
  const video = streams.find((s) => s.codec_type === 'video');
  const seconds = Number(format.duration);
  if (!video?.width || !video.height) throw new VideoError('There is no picture in this file.');
  if (!(seconds >= 1 && seconds <= MAX_SECONDS)) throw new VideoError('The film must be between 1 second and 4 hours long.');
  if (video.width > 4096 || video.height > 4096) throw new VideoError('The picture is larger than 4096 pixels.');
  const [across = 1, down = 1] = (video.sample_aspect_ratio ?? '').split(':').map(Number).filter((n) => n > 0);
  const wide = (video.width * across) / down;
  const turned = Math.abs(video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
  const aspect = turned ? video.height / wide : wide / video.height;
  if (aspect > 5 || aspect < 0.2) throw new VideoError('The picture is too wide or too tall.');
  return { seconds, height: turned ? video.width : video.height, aspect, audio: streams.some((s) => s.codec_type === 'audio') };
}

export type Encoded = { seconds: number; renditions: { height: number; width: number; bandwidth: number; initBytes: number; segments: { seconds: number; bytes: number }[] }[] };

/** Writes <out>/<height>/00000.m4s and so on, a poster, and one image with small pictures for the seek bar. */
export async function encode(file: string, out: string, onPercent: (percent: number) => void): Promise<Encoded> {
  const input = await probe(file);
  const steps = LADDER.filter((step, i) => i === 0 || step.height <= input.height);
  await rm(out, { recursive: true, force: true });
  for (const step of steps) await mkdir(join(out, String(step.height)), { recursive: true });
  const widthOf = (height: number) => 2 * Math.round((input.aspect * height) / 2);

  const labels = steps.map((_, i) => `[s${i}]`).join('');
  const filter = [`[0:v:0]format=yuv420p,split=${steps.length}${labels}`,
    ...steps.map((step, i) => `[s${i}]scale=${widthOf(step.height)}:${step.height},setsar=1[v${i}]`)].join(';');
  const outputs = steps.flatMap((step, i) => [
    '-map', `[v${i}]`, '-map', input.audio ? '0:a:0' : '1:a:0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-fpsmax', '30', '-crf', String(step.crf), '-maxrate', `${step.rate}k`, '-bufsize', `${step.rate * 2}k`,
    '-force_key_frames', `expr:gte(t,n_forced*${SEGMENT_SECONDS})`, '-sc_threshold', '0', // every size is cut at the same moments
    '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', step.height <= 240 ? '48k' : '96k', '-t', String(input.seconds),
    '-f', 'hls', '-hls_time', String(SEGMENT_SECONDS), '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4',
    '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', join(out, String(step.height), '%05d.m4s'), join(out, String(step.height), 'index.m3u8'),
  ]);
  const silence = input.audio ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
  await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', ...SAFE_INPUT, '-i', file, ...silence, '-filter_complex', filter, ...outputs], (line) => {
    const at = /^out_time_us=(\d+)/.exec(line);
    if (at) onPercent(Math.min(98, Math.floor(Number(at[1]) / 1e4 / input.seconds)));
  });

  const source = join(out, String(steps.at(-1)!.height), 'index.m3u8');
  const own = ['-protocol_whitelist', 'file']; // our own playlist
  const thumbs = Math.max(1, Math.ceil(input.seconds / THUMB.every));
  await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', ...own, '-i', source, '-vf',
    `fps=1/${THUMB.every}:start_time=0:eof_action=pass,scale=${THUMB.width}:${THUMB.height}:force_original_aspect_ratio=decrease,pad=${THUMB.width}:${THUMB.height}:-1:-1,tile=${THUMB.columns}x${Math.ceil(thumbs / THUMB.columns)}`,
    '-frames:v', '1', '-q:v', '6', join(out, 'thumbs.jpg')]);
  await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', ...own, '-ss', String(input.seconds * 0.3), '-i', source, '-frames:v', '1', '-q:v', '3', join(out, 'poster.jpg')]);

  const renditions: Encoded['renditions'] = [];
  for (const step of steps) {
    const folder = join(out, String(step.height));
    const times = [...(await readFile(join(folder, 'index.m3u8'), 'utf8')).matchAll(/^#EXTINF:([\d.]+)/gm)].map((m) => Number(m[1]));
    const segments = await Promise.all(times.map(async (seconds, n) => ({ seconds, bytes: (await stat(join(folder, segmentFile(n)))).size })));
    renditions.push({ height: step.height, width: widthOf(step.height), initBytes: (await stat(join(folder, 'init.mp4'))).size, segments,
      bandwidth: Math.ceil(Math.max(...segments.map((s) => (s.bytes * 8) / Math.max(s.seconds, 0.5)))) });
  }
  if (new Set(renditions.map((r) => r.segments.length)).size !== 1) throw new VideoError('The picture sizes were cut differently. Try another file.');
  return { seconds: renditions[0]!.segments.reduce((sum, s) => sum + s.seconds, 0), renditions };
}

export const segmentFile = (n: number) => `${String(n).padStart(5, '0')}.m4s`;
