/** Fits a film into a data budget. Pure logic: exact segment sizes in, one picture height per segment out. */
export type Rendition = { height: number; initBytes: number; bytes: number[] };
export type Plan = { heights: number[]; bytes: number; smallest: number; largest: number };

/** Quality changes at most once per chunk, so the picture does not flicker between sizes. */
const CHUNK = 3;

/** What a picture height is worth. Each step up is worth less than the one before, as for the eye. */
const worth = (height: number) => Math.log(height);

/**
 * Starts with the smallest picture everywhere and buys the upgrades with the best worth per byte until the budget
 * is used. Quiet scenes cost little, so they become sharp first, and the saved bytes go to busy scenes.
 * Segments before `from` were watched already and cost nothing. Null when even the smallest picture is too big.
 */
export function planBudget(renditions: Rendition[], from: number, budget: number): Plan | null {
  const sorted = [...renditions].sort((a, b) => a.height - b.height);
  const low = sorted[0];
  if (!low) return null;
  const count = low.bytes.length;
  const heights = Array<number>(count).fill(low.height);
  const cost = (r: Rendition, chunk: number[]) => chunk.reduce((sum, n) => sum + r.bytes[n]!, 0);
  const all = Array.from({ length: Math.max(0, count - from) }, (_, i) => from + i);
  const init = sorted.reduce((sum, r) => sum + r.initBytes, 0); // each size may be used, so all headers count
  const smallest = init + cost(low, all);
  const largest = init + cost(sorted.at(-1)!, all);
  if (smallest > budget) return null;

  type Step = { chunk: number; order: number; height: number; bytes: number; rate: number };
  const chunks = Array.from({ length: Math.ceil(all.length / CHUNK) }, (_, i) => all.slice(i * CHUNK, (i + 1) * CHUNK));
  const steps: Step[] = [];
  for (const [index, chunk] of chunks.entries()) {
    // Only keep sizes that are worth their bytes compared with every other size (the convex hull).
    let at = { height: low.height, bytes: cost(low, chunk) };
    let order = 0;
    for (;;) {
      let best: Step | undefined;
      for (const r of sorted) {
        if (r.height <= at.height) continue;
        const bytes = cost(r, chunk) - at.bytes;
        const rate = bytes <= 0 ? Infinity : (worth(r.height) - worth(at.height)) * chunk.length / bytes;
        if (!best || rate >= best.rate) best = { chunk: index, order, height: r.height, bytes, rate };
      }
      if (!best) break;
      steps.push(best);
      at = { height: best.height, bytes: at.bytes + best.bytes };
      order += 1;
    }
  }
  steps.sort((a, b) => b.rate - a.rate || a.chunk - b.chunk || a.order - b.order);
  let bytes = smallest;
  const full = new Set<number>();
  for (const step of steps) {
    if (full.has(step.chunk)) continue;
    if (bytes + step.bytes > budget) { full.add(step.chunk); continue; }
    bytes += step.bytes;
    for (const n of chunks[step.chunk]!) heights[n] = step.height;
  }
  return { heights, bytes, smallest, largest };
}
