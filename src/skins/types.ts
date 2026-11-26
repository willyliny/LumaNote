import type { SkinState } from './states';
import type { LayeredArt } from './layered/schema';
import type { CompositeArt } from './composite/schema';

export type SkinFamily = 'quiet-desk' | 'night-voyage';
export type SkinTheme = 'light' | 'dark';

/** Shape of a delivered skin.json (v2 brief). Validated by scripts/sync-skins.mjs and again here. */
export interface SkinJson {
  id: string;
  name: string;
  family: SkinFamily;
  preferredTheme: SkinTheme;
  accent?: { light: string; dark: string };
  onAccent?: { light: string; dark: string };
  glow?: string;
}

/**
 * How a skin is drawn.
 *  - layered-svg (default, the six original skins): six flat SVG states + collapsed + avatar + skin.json, optionally
 *    with an 8-layer 2.5D set;
 *  - state-composite (finley): one complete transparent WebP per execution mode and state, defined by its own
 *    manifest instead of skin.json. Not convertible to the layered format.
 */
export type SkinKind = 'layered-svg' | 'state-composite';

/** One registry line: what we know before any asset arrives. */
export interface SkinDeclaration {
  id: string;
  name: string;
  family: SkinFamily;
  /** omitted = 'layered-svg' */
  kind?: SkinKind;
}

export type MissingReason =
  | 'asset' // a state SVG, collapsed.svg, avatar.svg or skin.json is absent
  | 'metadata' // skin.json invalid or disagrees with the registry line
  | 'family-tokens'; // the skin's family palette has not been delivered

export interface SkinAssets {
  /** present URLs only; a missing state is simply absent, never substituted */
  states: Partial<Record<SkinState, string>>;
  collapsed?: string;
  avatar?: string;
}

export interface Skin extends SkinDeclaration {
  kind: SkinKind;
  /** state-composite skins: the validated image set; null for every other skin or when the set is incomplete */
  composite: CompositeArt | null;
  /** why a composite set was refused (dev tools and tests); null when absent or fine */
  compositeProblem: string | null;
  preferredTheme: SkinTheme | null;
  accent: SkinJson['accent'] | null;
  onAccent: SkinJson['onAccent'] | null;
  glow: string | null;
  assets: SkinAssets;
  /**
   * 2.5D capability: the layered set, present only when layers.json + states.json validate and every
   * referenced PNG exists at @1x and @2x in the bundled assets. Computed, never declared.
   * Optional art: a skin without it is still complete and renders its flat SVG.
   */
  layered: LayeredArt | null;
  /** why a layered folder was ignored (dev tools and tests); null when absent or fine */
  layeredProblem: string | null;
  /** true only when every asset exists, skin.json is valid and the family palette is available */
  complete: boolean;
  /** human-readable list of what is missing (for dev tools and tests, not shown to users) */
  missing: string[];
  reasons: MissingReason[];
}

/** A flat / 2.5D skin that may be applied: all assets are guaranteed present. */
export interface CompleteLayeredSkin extends Skin {
  kind: 'layered-svg';
  complete: true;
  assets: {
    states: Record<SkinState, string>;
    collapsed: string;
    avatar: string;
  };
}

/** A composite skin that may be applied: manifest valid and every WebP present at both scales for every mode and state. */
export interface CompleteCompositeSkin extends Skin {
  kind: 'state-composite';
  complete: true;
  composite: CompositeArt;
}

/** A skin that may be applied. Narrow on `kind` before touching its art. */
export type CompleteSkin = CompleteLayeredSkin | CompleteCompositeSkin;
