import { describe, expect, it } from 'vitest';
import { FICTIONAL_NOW, formatClock } from './clock';
import { createManualScheduler } from './scheduler';

describe('formatClock', () => {
  it('formats the fictional now', () => {
    expect(formatClock(FICTIONAL_NOW)).toEqual({ hh: '14', mm: '20', day: 'FRI 27' });
  });
});

describe('manual scheduler', () => {
  it('runs due callbacks in order as time steps', () => {
    const s = createManualScheduler();
    const ran: string[] = [];
    s.after(100, () => ran.push('a'));
    s.after(50, () => ran.push('b'));
    s.step(60);
    expect(ran).toEqual(['b']);
    s.step(40);
    expect(ran).toEqual(['b', 'a']);
  });

  it('cancel prevents a run', () => {
    const s = createManualScheduler();
    const ran: string[] = [];
    const id = s.after(10, () => ran.push('a'));
    s.cancel(id);
    s.step(100);
    expect(ran).toEqual([]);
  });

  it('runs callbacks scheduled inside a callback in the same step if due', () => {
    const s = createManualScheduler();
    const ran: string[] = [];
    s.after(10, () => {
      ran.push('a');
      s.after(10, () => ran.push('b'));
      s.after(500, () => ran.push('c'));
    });
    s.step(30);
    expect(ran).toEqual(['a', 'b']);
  });
});
