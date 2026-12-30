// App-only preferences (localStorage). Device settings live on the clip.
import type { Orientation } from '../core/constants';
import { conn } from './conn';

/** New content is made for the clip's current orientation. */
export function defaultOrientation(): Orientation {
  const known = conn.settings?.landscape ?? localStorage.getItem('orientation') === 'landscape';
  return known ? 'landscape' : 'portrait';
}
export function rememberOrientation(landscape: boolean) {
  localStorage.setItem('orientation', landscape ? 'landscape' : 'portrait');
}
