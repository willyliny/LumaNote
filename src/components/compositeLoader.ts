/**
 * Preloads every image of a state-composite skin (7 states x 2 modes = 14 at one scale) when the skin becomes active,
 * so a state or mode change never shows a gap, and tracks failure so the caller can fall back to the app's default
 * skin art (there is no flat art for a composite skin). Image objects are held for the life of the window so
 * decoded bitmaps are not dropped early.
 */
import { useSyncExternalStore } from 'react';
import type { CompositeArt, CompositeScale } from '../skins/composite/schema';

const held = new Map<string, HTMLImageElement>();
const failedSkins = new Set<string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export function markCompositeFailed(id: string, reason: string) {
  if (failedSkins.has(id)) return;
  failedSkins.add(id);
  console.error(`[sprite] composite art of "${id}" failed (${reason}); using the default skin art`);
  emit();
}

export function preloadComposite(art: CompositeArt, scale: CompositeScale) {
  for (const url of art.urls[scale]) {
    if (held.has(url)) continue;
    const img = new Image();
    img.decoding = 'async';
    img.onerror = () => markCompositeFailed(art.id, `${url} did not load`);
    img.src = url;
    held.set(url, img);
    img.decode().catch(() => markCompositeFailed(art.id, `${url} did not decode`));
  }
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
/** true once any image of this composite skin failed to load */
export const useCompositeFailed = (id: string): boolean =>
  useSyncExternalStore(subscribe, () => failedSkins.has(id), () => false);
