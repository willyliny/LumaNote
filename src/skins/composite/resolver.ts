/**
 * Which image shows for a mode and state, and how it changes.
 * A TypeScript reimplementation of the designer's reference resolver
 * (docs/design/skins/finley/assets-v1/resolve-state.mjs), same behaviour:
 *  - an unknown MODE throws (it must never be shown as local; callers handle `unknown` before getting here);
 *  - an unknown state falls back to idle;
 *  - transitionMs is 0 for reduced motion and for the paused and sleep targets (direct switch), else the manifest's.
 * Pure and scale-free apart from the `scale` argument.
 */
import { COMPOSITE_INSTANT_STATES, COMPOSITE_STATES, type CompositeMode, type CompositeState } from '../states';
import type { CompositeArt, CompositeScale } from './schema';

export interface ResolvedComposite {
  mode: CompositeMode;
  state: CompositeState;
  src: string;
  transitionMs: number;
}

export function resolveComposite(
  art: CompositeArt,
  mode: string,
  state: string,
  opts: { scale?: CompositeScale; reducedMotion?: boolean } = {},
): ResolvedComposite {
  if (!Object.hasOwn(art.modes, mode)) throw new Error('Unknown execution mode');
  const m = mode as CompositeMode;
  const resolved: CompositeState = (COMPOSITE_STATES as readonly string[]).includes(state) ? (state as CompositeState) : 'idle';
  const entry = art.modes[m][resolved];
  const instant = opts.reducedMotion === true || COMPOSITE_INSTANT_STATES.includes(resolved);
  return { mode: m, state: resolved, src: entry.url[opts.scale ?? 2], transitionMs: instant ? 0 : art.transitionMs };
}
