import type { Item } from '../store/db';

const urls = new Map<number, { blob: Blob; url: string }>();
/** Object URL for an item's thumbnail, reused until the thumbnail changes. */
export function thumbUrl(item: Item) {
  const c = urls.get(item.id);
  if (c && c.blob === item.thumb) return c.url;
  if (c) URL.revokeObjectURL(c.url);
  const url = URL.createObjectURL(item.thumb);
  urls.set(item.id, { blob: item.thumb, url });
  return url;
}
