import { describe, it, expect } from 'vitest';
import { floodFill, hexToPacked, packedToHex, History } from './tools';

describe('floodFill', () => {
  it('fills an open area and stops at walls', () => {
    const w = 5, h = 4;
    const px = new Uint32Array(w * h);
    for (let y = 0; y < h; y++) px[y * w + 2] = 9; // wall at x=2
    expect(floodFill(px, w, h, 0, 0, 7)).toBe(true);
    for (let y = 0; y < h; y++) {
      expect([px[y * w], px[y * w + 1], px[y * w + 2], px[y * w + 3]]).toEqual([7, 7, 9, 0]);
    }
  });
  it('fills everything on an empty canvas', () => {
    const px = new Uint32Array(172 * 320);
    floodFill(px, 172, 320, 171, 319, 5, 40);
    expect(px.every((v) => v === 5)).toBe(true);
  });
  it('fills around a diagonal', () => {
    const w = 6, h = 6, px = new Uint32Array(w * h);
    for (let i = 0; i < 6; i++) px[i * w + i] = 1;
    floodFill(px, w, h, 5, 0, 2);
    expect(px.filter((v) => v === 2).length).toBe(15);
  });
  it('is a no-op on same colour', () => expect(floodFill(new Uint32Array(4).fill(3), 2, 2, 0, 0, 3)).toBe(false));
});
describe('colour packing', () => {
  it('round trips', () => expect(packedToHex(hexToPacked('#12ab9f'))).toBe('#12ab9f'));
});
describe('History', () => {
  it('undo/redo', () => {
    const hh = new History(1);
    hh.push(2); hh.push(3);
    expect(hh.undo()).toBe(2); expect(hh.undo()).toBe(1); expect(hh.canUndo).toBe(false);
    expect(hh.redo()).toBe(2); hh.push(9); expect(hh.canRedo).toBe(false);
  });
});
