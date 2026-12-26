import { describe, expect, it } from 'vitest';
import { planBudget, type Rendition } from '../../src/core/planner.ts';

/** A small repeatable random generator, so a failure can be run again. */
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
function film(next: () => number, parts: number): Rendition[] {
  const busy = Array.from({ length: parts }, () => 0.2 + next() * 2);
  return ([[240, 90], [360, 220], [480, 400], [720, 1100]] as const).map(([height, kb]) => ({ height, initBytes: 1000, bytes: busy.map((b) => Math.round(kb * 1000 * b * (0.9 + next() * 0.2))) }));
}
const cost = (r: Rendition[], heights: number[], from: number) => 4000 + heights.slice(from).reduce((sum, h, i) => sum + r.find((x) => x.height === h)!.bytes[from + i]!, 0);

describe('data budget', () => {
  it('never goes over the budget and counts its bytes exactly, for 500 random films', () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      const next = random(seed);
      const parts = 1 + Math.floor(next() * 80);
      const r = film(next, parts);
      const from = Math.floor(next() * parts);
      const { smallest, largest } = planBudget(r, from, Infinity)!;
      const budget = smallest + next() * (largest - smallest) * 1.1;
      const plan = planBudget(r, from, budget)!;
      expect(plan.bytes).toBeLessThanOrEqual(budget);
      expect(plan.bytes).toBe(cost(r, plan.heights, from));
      expect(plan.heights).toHaveLength(parts);
    }
  });
  it('is close to the best possible plan', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const next = random(seed);
      const r = film(next, 15); // five chunks, so every one of the 4^5 plans can be tried
      const { smallest, largest } = planBudget(r, 0, Infinity)!;
      const budget = smallest + (largest - smallest) * (0.2 + next() * 0.6);
      const worth = (heights: number[]) => heights.reduce((sum, h) => sum + Math.log(h / 240), 0);
      let best = 0;
      for (let code = 0; code < 4 ** 5; code += 1) {
        const heights = Array.from({ length: 15 }, (_, n) => r[Math.floor(code / 4 ** Math.floor(n / 3)) % 4]!.height);
        if (cost(r, heights, 0) <= budget) best = Math.max(best, worth(heights));
      }
      expect(worth(planBudget(r, 0, budget)!.heights) / best).toBeGreaterThan(0.75);
    }
  });
  it('gives the smallest and the sharpest picture at the ends, and refuses less than the smallest', () => {
    const r = film(random(7), 30);
    const { smallest, largest } = planBudget(r, 0, Infinity)!;
    expect(new Set(planBudget(r, 0, smallest)!.heights)).toEqual(new Set([240]));
    expect(new Set(planBudget(r, 0, largest)!.heights)).toEqual(new Set([720]));
    expect(planBudget(r, 0, smallest - 1)).toBeNull();
    expect(planBudget([], 0, 1e9)).toBeNull();
  });
  it('needs less when a part was watched already', () => {
    const r = film(random(9), 30);
    expect(planBudget(r, 20, Infinity)!.smallest).toBeLessThan(planBudget(r, 0, Infinity)!.smallest);
  });
});
