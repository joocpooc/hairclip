import { MIN_FRAME_MS, MAX_FRAME_MS } from '../core/constants';

export interface PlannedFrame { index: number; durationMs: number }

/** GIF delays of ≤10 ms are shown as 100 ms by browsers; do the same. */
export const normalizeDelay = (ms: number) => (ms <= 10 ? 100 : ms);

/**
 * Choose which decoded frames to keep: trim to [start, end], apply the speed factor, and
 * keep at most `maxFrames` by merging neighbours (their time is added to the kept frame,
 * so the total length stays the same). Every duration ends up within the device's limits.
 */
export function planFrames(delaysMs: number[], start: number, end: number, speed: number, maxFrames: number): PlannedFrame[] {
  const s = Math.max(0, Math.min(start, delaysMs.length - 1));
  const e = Math.max(s, Math.min(end, delaysMs.length - 1));
  const count = e - s + 1;
  const step = Math.max(1, Math.ceil(count / Math.max(1, maxFrames)));
  const out: PlannedFrame[] = [];
  for (let i = s; i <= e; i += step) {
    let d = 0;
    for (let k = i; k < Math.min(i + step, e + 1); k++) d += normalizeDelay(delaysMs[k]) / speed;
    out.push({ index: i, durationMs: d });
  }
  // Merge frames that are still too short for the device into their predecessor.
  const merged: PlannedFrame[] = [];
  for (const f of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.durationMs < MIN_FRAME_MS) prev.durationMs += f.durationMs;
    else merged.push({ ...f });
  }
  return merged.map((f) => ({ index: f.index, durationMs: Math.round(Math.min(MAX_FRAME_MS, Math.max(MIN_FRAME_MS, f.durationMs))) }));
}
