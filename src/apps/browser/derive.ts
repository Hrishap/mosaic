export type ScoreState = "Healthy" | "Watch" | "Failing";

// Text state, so the score is never conveyed by colour alone.
export const scoreState = (s: number): ScoreState => (s >= 80 ? "Healthy" : s >= 60 ? "Watch" : "Failing");

export const W = 520;
export const H = 150;

/** Polyline points scaled to the 0..100 score range inside a W x H box. */
export function chartPoints(scores: number[]): [number, number][] {
  const step = W / (scores.length - 1);
  return scores.map((s, i) => [Math.round(i * step), Math.round(H - (s / 100) * H)]);
}

export const linePath = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join("");
export const areaPath = (pts: [number, number][]) => `${linePath(pts)}L${W} ${H}L0 ${H}Z`;

export const summary = (days: string[], scores: number[]) =>
  `Pulse score from ${days[0]} to ${days[days.length - 1]}: ${scores[0]} rising to ${scores[scores.length - 1]}`;
