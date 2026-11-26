/**
 * Types and the runtime parser for a `state-composite` skin: one complete transparent image per mode and state
 * (docs/design/skins/finley/assets-v1/DELIVERY.zh-TW.md). No layers, no eye or blink art: this is NOT the
 * eight-layer format of the other skins and is never converted into it.
 * scripts/composite-validate.mjs is the strict build-time twin; this file only has to refuse anything the
 * renderer could not draw safely (the skin is then simply unavailable: there is no flat fallback art for it).
 */
import { COMPOSITE_MODES, COMPOSITE_STATES, type CompositeMode, type CompositeState } from '../states';

/** The character fills at most this much of the square canvas (DELIVERY: 可見範圍最多 75%; 128 px canvas, ~96 px character). */
export const COMPOSITE_CHARACTER_FRACTION = 0.75;
export const MAX_COMPOSITE_MOUNTED = 2;
const MAX_TRANSITION_MS = 400;

export type CompositeScale = 1 | 2;

export interface CompositeEntry {
  /** designer's label; the UI uses strings.ts instead */
  label: string;
  /** `src` (192) and `src2x` (384), as bundled URLs */
  url: Record<CompositeScale, string>;
}

export interface CompositeArt {
  id: string;
  /** cross-fade length in ms for ordinary state changes */
  transitionMs: number;
  /** at most this many images mounted during a change */
  maxMountedLayers: number;
  modes: Record<CompositeMode, Record<CompositeState, CompositeEntry>>;
  /** every bundled URL at each scale (14 per scale), for preloading */
  urls: Record<CompositeScale, string[]>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * @param urlFor  bundled URL for a manifest path (e.g. "local/idle@1x.webp"), undefined when not shipped
 * @returns the art, or a short problem text
 */
export function parseComposite(id: string, raw: unknown, urlFor: (rel: string) => string | undefined): CompositeArt | string {
  if (raw === undefined) return 'composite manifest missing';
  if (!isObj(raw)) return 'composite manifest is not an object';
  if (raw.schemaVersion !== 1) return 'composite manifest: schemaVersion must be 1';
  if (raw.rendering !== 'state-composite') return 'composite manifest: rendering must be "state-composite"';
  if (raw.id !== id) return `composite manifest: id "${String(raw.id)}" does not match "${id}"`;
  const ms = raw.transitionMs;
  if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 0 || ms > MAX_TRANSITION_MS) return 'composite manifest: transitionMs out of range';
  const mounted = raw.maxMountedLayers;
  if (typeof mounted !== 'number' || !Number.isInteger(mounted) || mounted < 1 || mounted > MAX_COMPOSITE_MOUNTED) {
    return 'composite manifest: maxMountedLayers out of range';
  }
  if (!isObj(raw.modes)) return 'composite manifest: modes missing';
  if (Object.keys(raw.modes).sort().join(',') !== [...COMPOSITE_MODES].sort().join(',')) return 'composite manifest: modes must be exactly local and cloud';

  const modes = {} as CompositeArt['modes'];
  const urls: CompositeArt['urls'] = { 1: [], 2: [] };
  for (const mode of COMPOSITE_MODES) {
    const m = raw.modes[mode];
    if (!isObj(m) || !isObj(m.states)) return `composite manifest: modes.${mode}.states missing`;
    if (Object.keys(m.states).sort().join(',') !== [...COMPOSITE_STATES].sort().join(',')) {
      return `composite manifest: modes.${mode} must define exactly the seven states`;
    }
    const entries = {} as Record<CompositeState, CompositeEntry>;
    for (const state of COMPOSITE_STATES) {
      const s = m.states[state];
      if (!isObj(s) || typeof s.src !== 'string' || typeof s.src2x !== 'string') return `composite manifest: ${mode}/${state} has no src / src2x`;
      const u1 = urlFor(s.src);
      const u2 = urlFor(s.src2x);
      if (!u1 || !u2) return `composite art incomplete: ${!u1 ? s.src : s.src2x} is not bundled`;
      entries[state] = { label: typeof s.label === 'string' ? s.label : state, url: { 1: u1, 2: u2 } };
      urls[1].push(u1);
      urls[2].push(u2);
    }
    modes[mode] = entries;
  }
  return { id, transitionMs: ms, maxMountedLayers: mounted, modes, urls };
}
