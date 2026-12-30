// Values shared with the firmware (firmware/include/limits.h). Keep in sync.
export const SCREEN_W = 172;
export const SCREEN_H = 320;

export const CONTAINER_MAGIC = 'HCL1';
export const CONTAINER_VERSION = 1;
export const HEADER_SIZE = 32;
export const FRAME_ENTRY_SIZE = 12;

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_FRAMES = 300;
export const MIN_FRAME_MS = 20;
export const MAX_FRAME_MS = 60_000;
export const MAX_STRIP_PIXELS = 8192 * 172; // decoded scroll strip must fit in PSRAM
export const MIN_SCROLL_SPEED = 1;
export const MAX_SCROLL_SPEED = 1000;
export const MIN_FRAME_BYTES = 8;

export const Kind = { Still: 0, Anim: 1, Scroll: 2 } as const;
export type Kind = (typeof Kind)[keyof typeof Kind];
export const Codec = { Jpeg: 1, Png: 2 } as const;
export type Codec = (typeof Codec)[keyof typeof Codec];

export type Orientation = 'portrait' | 'landscape';
export function screenSize(o: Orientation): { w: number; h: number } {
  return o === 'portrait' ? { w: SCREEN_W, h: SCREEN_H } : { w: SCREEN_H, h: SCREEN_W };
}
