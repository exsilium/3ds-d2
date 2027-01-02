// How long a stretch of time is, in words: "12 s", "3 min 20 s", "1 h 4 min". One place for
// both sides of the lab (the dashboard and its agents), which say how long an agent was away.
export function howLong(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
