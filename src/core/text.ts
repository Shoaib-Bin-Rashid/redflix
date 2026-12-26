/** 65 becomes 1:05, and 3725 becomes 1:02:05. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const [h, m, rest] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, String(s % 60).padStart(2, '0')];
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}
export const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
export const ageLabel = (age: number) => (age === 0 ? 'All ages' : `${age}+`);
