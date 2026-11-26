/**
 * The app's sprite states. `sleep` (F4) is its own state: the assistant is asleep (no model or background work
 * until woken), which is NOT do-not-disturb (`dnd`: the user must not be interrupted, work may continue).
 * Source of truth for both is backend state; priority is decided in state/app-store.ts (deriveSpriteState).
 */
export type SpriteState = 'idle' | 'listening' | 'working' | 'awaiting' | 'suggestion' | 'dnd' | 'sleep';
export const SPRITE_STATES: readonly SpriteState[] = [
  'idle',
  'listening',
  'working',
  'awaiting',
  'suggestion',
  'dnd',
  'sleep',
];
/** The six states every flat / 2.5D skin has art for (previews of those skins show exactly these). */
export const LEGACY_SPRITE_STATES: readonly SpriteState[] = SPRITE_STATES.filter((s) => s !== 'sleep');
