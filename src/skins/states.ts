/**
 * The ONE place where the app's sprite state names meet the skin file names.
 * App side (components/spriteState.ts): idle | listening | working | awaiting | suggestion | dnd | sleep
 * Flat / 2.5D skins (kind layered-svg; design contract docs/briefs/astra-skins-v2-brief):
 *   idle | listening | processing | approval | suggestion | paused  ->  <state>.svg   (six states, no sleep art)
 * State-composite skins (kind state-composite, e.g. finley): the same six plus a real `sleep` image.
 */
import type { SpriteState } from '../components/spriteState';

export type SkinState = 'idle' | 'listening' | 'processing' | 'approval' | 'suggestion' | 'paused';

export const SKIN_STATES: readonly SkinState[] = [
  'idle',
  'listening',
  'processing',
  'approval',
  'suggestion',
  'paused',
];

/**
 * Flat and 2.5D skins have no sleep art: `sleep` shows their paused art. The sprite's accessible name and
 * tooltip still say 休眠 (strings.ts), so sleep and do-not-disturb stay distinguishable by text.
 */
export const APP_TO_SKIN_STATE: Record<SpriteState, SkinState> = {
  idle: 'idle',
  listening: 'listening',
  working: 'processing',
  awaiting: 'approval',
  suggestion: 'suggestion',
  dnd: 'paused',
  sleep: 'paused',
};

/** state-composite skins: seven states; `dnd` -> paused and `sleep` -> sleep are never merged */
export type CompositeState = SkinState | 'sleep';
export const COMPOSITE_STATES: readonly CompositeState[] = [...SKIN_STATES, 'sleep'];
export const APP_TO_COMPOSITE_STATE: Record<SpriteState, CompositeState> = {
  idle: 'idle',
  listening: 'listening',
  working: 'processing',
  awaiting: 'approval',
  suggestion: 'suggestion',
  dnd: 'paused',
  sleep: 'sleep',
};

/** Composite target states that switch directly (no cross-fade), per the designer's delivery note. */
export const COMPOSITE_INSTANT_STATES: readonly CompositeState[] = ['paused', 'sleep'];

/** Where a composite skin's mode comes from is NOT decided here: it is the backend's `get_execution_mode`. */
export type CompositeMode = 'local' | 'cloud';
export const COMPOSITE_MODES: readonly CompositeMode[] = ['local', 'cloud'];
