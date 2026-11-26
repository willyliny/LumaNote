import { useEffect, type CSSProperties } from 'react';
import { t } from '../lib/strings';
import type { SpriteState } from './spriteState';
import { APP_TO_COMPOSITE_STATE, APP_TO_SKIN_STATE, SKIN_STATES, type CompositeMode } from '../skins/states';
import type { CompleteCompositeSkin, CompleteLayeredSkin, CompleteSkin } from '../skins/types';
import { DEFAULT_SKIN } from '../skins/registry';
import type { ExecutionMode } from '../lib/ipc-types';
import { useApp } from '../state/app-store';
import { useActiveSkin } from '../state/appearance-store';
import { CompositeSprite } from './CompositeSprite';
import { useCompositeFailed } from './compositeLoader';
import { LayeredSprite } from './LayeredSprite';
import { useLayeredStatus } from './layeredLoader';
import { pickScale, useDevicePixelRatio, useReducedMotion } from './spriteRuntime';
import './sprite.css';

/** Below this rendered size (panel avatar, docked strip, 48 px lists) the flat SVG is used: the 2.5D art is for >= 64. */
export const MIN_LAYERED_PX = 64;

function cssPx(size: number | string | undefined): number | null {
  if (typeof size === 'number') return size;
  const m = typeof size === 'string' ? /^(\d+(?:\.\d+)?)px$/.exec(size) : null;
  return m ? Number(m[1]) : null; // '100%' etc.: unknown, so flat
}

/**
 * Renders the active skin's art for a state as an <img> (never inlined), so SVG content can neither
 * execute nor restyle the page. Which file belongs to which state is decided in skins/states.ts.
 * A state with no file is never replaced by another skin's art: complete skins always have all six.
 */
export type SpriteVariant = 'state' | 'avatar' | 'collapsed';

const preloaded = new Set<string>();
function preload(skin: CompleteLayeredSkin) {
  const urls = [...SKIN_STATES.map((s) => skin.assets.states[s]), skin.assets.collapsed, skin.assets.avatar];
  for (const u of urls) {
    if (preloaded.has(u)) continue;
    preloaded.add(u);
    const img = new Image();
    img.decoding = 'async';
    img.src = u;
  }
}

export interface SpriteProps {
  state: SpriteState;
  size?: number | string;
  /** accessible name; pass '' when a parent button already carries the name */
  title?: string;
  variant?: SpriteVariant;
  /** preview a specific skin (settings page); defaults to the active skin */
  skin?: CompleteSkin;
  /**
   * state-composite skins only: preview this mode explicitly (settings preview, tests). Without it the sprite follows the
   * backend's execution mode. Never derived from anything else.
   */
  mode?: CompositeMode;
  className?: string;
  /** 2.5D / composite art: false renders a still picture (no timers, listeners, animation or fade) */
  animate?: boolean;
  /** 2.5D art only: tilt towards the pointer / with a drag (the floating sprite) */
  interactive?: boolean;
  /** flat art only: no drop-shadow/halo filter (for cards that sit on their own surface) */
  plain?: boolean;
}

/**
 * Entry point. Picks the art by the skin's kind:
 *  - layered-svg (the six original skins): flat SVG <img> or the 2.5D set; the execution mode is ignored;
 *  - state-composite (finley): one image per mode and state; needs a KNOWN mode. When the backend reports `unknown`
 *    (or an image failed to load) the app's default skin art is shown instead: Finley is never drawn with a guessed
 *    mode and `unknown` is never drawn as local. The user's saved choice is not changed.
 */
export function Sprite(props: SpriteProps) {
  const active = useActiveSkin();
  const storeMode: ExecutionMode = useApp((s) => s.executionMode.mode);
  const wanted = props.skin ?? active;
  const failed = useCompositeFailed(wanted.id);
  const mode: ExecutionMode = props.mode ?? storeMode;
  if (wanted.kind === 'state-composite') {
    if (mode !== 'unknown' && !failed) return <CompositeVariant {...props} skin={wanted} mode={mode} />;
    return <ArtSprite {...props} skin={DEFAULT_SKIN as CompleteLayeredSkin} />;
  }
  return <ArtSprite {...props} skin={wanted} />;
}

function cssLength(size: number | string | undefined): number | string {
  return size ?? '100%';
}

function CompositeVariant({
  state,
  size,
  title,
  variant = 'state',
  skin,
  mode,
  className = '',
  animate = true,
}: SpriteProps & { skin: CompleteCompositeSkin; mode: CompositeMode }) {
  if (variant === 'collapsed') {
    // Finley has no collapsed art: a neutral, token-coloured strip (CSS only), never another skin's artwork
    return <span className={`csprite-strip sprite--collapsed ${className}`} data-skin={skin.id} data-kind="state-composite" aria-hidden="true" />;
  }
  const name = title ?? t.sprite.compositeName(skin.name, mode, state);
  // Panel avatar (36 px) and anything else below 64 px: the SAME image, just scaled down. No small-size art exists for
  // this skin (nothing below 48 px was designed), so nothing here claims it is optimised. The avatar shows idle.
  const shownState = variant === 'avatar' ? 'idle' : state;
  return (
    <CompositeSprite
      art={skin.composite}
      mode={mode}
      state={APP_TO_COMPOSITE_STATE[shownState]}
      size={cssLength(size)}
      name={name}
      animate={animate}
      className={className}
    />
  );
}

function ArtSprite({
  state,
  size,
  title,
  variant = 'state',
  skin,
  className = '',
  animate = true,
  interactive = false,
  plain = false,
}: SpriteProps & { skin: CompleteLayeredSkin }) {
  useEffect(() => preload(skin), [skin]);

  const src =
    variant === 'avatar'
      ? skin.assets.avatar
      : variant === 'collapsed'
        ? skin.assets.collapsed
        : skin.assets.states[APP_TO_SKIN_STATE[state]];
  const name = title ?? t.sprite.label[state];

  // 2.5D art: skin has a valid layered set, the state sprite is >= 64 CSS px, reduced motion is off.
  // Loading shows nothing (a flat flash would swap art); a load failure falls back to the flat art below.
  const reduced = useReducedMotion();
  const dpr = useDevicePixelRatio();
  const px = cssPx(size);
  const wantLayered = variant === 'state' && !!skin.layered && !reduced && px !== null && px >= MIN_LAYERED_PX;
  const layered = useLayeredStatus(wantLayered ? skin.layered : null, px ? pickScale(px, dpr) : 1);
  if (wantLayered && skin.layered && px !== null && layered.status !== 'failed') {
    if (layered.status === 'loading') {
      return <span className={`lsprite lsprite--loading ${className}`} style={{ width: px, height: px }} data-skin={skin.id} data-state={APP_TO_SKIN_STATE[state]} />;
    }
    return (
      <LayeredSprite
        art={skin.layered}
        skinState={APP_TO_SKIN_STATE[state]}
        size={px}
        scale={layered.scale}
        animate={animate}
        interactive={interactive}
        name={name}
        className={className}
      />
    );
  }

  const style: CSSProperties | undefined = size === undefined ? undefined : { width: size, height: size };

  return (
    <img
      className={`sprite sprite--${variant} sprite--${state} ${plain ? 'sprite--plain' : ''} ${className}`}
      src={src}
      alt={name}
      aria-hidden={name === '' ? true : undefined}
      title={name === '' ? undefined : name}
      draggable={false}
      decoding="async"
      style={variant === 'collapsed' ? undefined : style}
      data-skin={skin.id}
      data-state={state}
    />
  );
}
