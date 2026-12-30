import { describe, it, expect } from 'vitest';
import { planFrames, normalizeDelay } from './gifplan';

describe('planFrames', () => {
  it('keeps every frame when under the cap', () => {
    expect(planFrames([100, 100, 100], 0, 2, 1, 300)).toEqual([
      { index: 0, durationMs: 100 }, { index: 1, durationMs: 100 }, { index: 2, durationMs: 100 },
    ]);
  });
  it('trims', () => {
    expect(planFrames([50, 60, 70, 80], 1, 2, 1, 300).map((f) => f.index)).toEqual([1, 2]);
  });
  it('applies speed', () => {
    expect(planFrames([100, 100], 0, 1, 2, 300).map((f) => f.durationMs)).toEqual([50, 50]);
  });
  it('caps frames and keeps the total length', () => {
    const delays = new Array(1000).fill(40);
    const p = planFrames(delays, 0, 999, 1, 300);
    expect(p.length).toBeLessThanOrEqual(300);
    expect(p.reduce((s, f) => s + f.durationMs, 0)).toBe(40_000);
  });
  it('treats tiny GIF delays as 100 ms', () => {
    expect(normalizeDelay(0)).toBe(100);
    expect(planFrames([0, 10], 0, 1, 1, 300).map((f) => f.durationMs)).toEqual([100, 100]);
  });
  it('never produces durations outside device limits', () => {
    const p = planFrames([20, 20, 20, 20, 20, 20], 0, 5, 4, 300); // 5 ms each after speed-up
    for (const f of p) { expect(f.durationMs).toBeGreaterThanOrEqual(20); expect(f.durationMs).toBeLessThanOrEqual(60000); }
    expect(p.length).toBeLessThan(6);
    expect(planFrames([60000], 0, 0, 0.25, 300)[0].durationMs).toBe(60000);
  });
});
