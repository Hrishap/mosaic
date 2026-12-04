// Local-time components keep the value timezone independent.
export const FICTIONAL_NOW = new Date(2026, 10, 27, 14, 20);

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const pad = (n: number) => String(n).padStart(2, '0');

export function formatClock(d: Date): { hh: string; mm: string; day: string } {
  return { hh: pad(d.getHours()), mm: pad(d.getMinutes()), day: `${DAYS[d.getDay()]} ${d.getDate()}` };
}
