import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { CompositeMode, CompositeState } from '../skins/states';
import { COMPOSITE_CHARACTER_FRACTION, type CompositeArt } from '../skins/composite/schema';
import { resolveComposite } from '../skins/composite/resolver';
import { markCompositeFailed, preloadComposite } from './compositeLoader';
import { pickScale, useDevicePixelRatio, useReducedMotion } from './spriteRuntime';
import './composite-sprite.css';

/**
 * The state-composite sprite (魚先生): ONE complete transparent <img> per mode and state. No layers, no blink, no
 * float, no tilt: this is not the 2.5D format and fakes none of it.
 *
 *  - box: `size` is the sprite box (96 px in the floating entry). The image box is the 128 px canvas of the delivery
 *    (character ~75% of it), so it is centred on the sprite box and extends beyond it (16 px each side at 96). It never
 *    captures the pointer and never changes layout; nothing here crops or re-trims the image (object-fit: contain).
 *  - scale: @1x (192) or @2x (384) from the rendered image size x devicePixelRatio.
 *  - preload: all 14 images of the skin at that scale as soon as a sprite of the skin mounts.
 *  - change of state or mode: ordinary changes cross-fade opacity (the manifest's transitionMs, 160 ms) with at most TWO
 *    images mounted, the old one unmounted afterwards. Reduced motion, a paused or sleep target, and `animate={false}`
 *    switch directly (one image, no animation). No filter, no blur, no looping animation, no canvas.
 *  - the sprite never claims small-size optimisation: below 48 px the same image is simply scaled down.
 */

const SLACK_MS = 20;

export function CompositeSprite({
  art,
  mode,
  state,
  size,
  name,
  animate = true,
  className = '',
}: {
  art: CompositeArt;
  mode: CompositeMode;
  state: CompositeState;
  /** the sprite box in CSS px, or a CSS length such as '100%' */
  size: number | string;
  /** accessible name; '' when a parent (button) already carries it */
  name: string;
  /** false: static picture, always a direct switch (settings previews) */
  animate?: boolean;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const dpr = useDevicePixelRatio();
  const rootRef = useRef<HTMLSpanElement>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (typeof size === 'number' || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setMeasured(el.getBoundingClientRect().width));
    ro.observe(el);
    setMeasured(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, [size]);
  const boxPx = typeof size === 'number' ? size : (measured ?? 96);
  const scale = pickScale(boxPx / COMPOSITE_CHARACTER_FRACTION, dpr);

  useEffect(() => preloadComposite(art, scale), [art, scale]);

  const now = resolveComposite(art, mode, state, { scale, reducedMotion: reduced });
  const key = `${now.mode}/${now.state}`;
  const instant = !animate || now.transitionMs === 0;
  /* the previous image stays mounted for the fade only; derived during render so there is no frame without it */
  const [shown, setShown] = useState<{ cur: string; prev: string | null }>({ cur: key, prev: null });
  if (shown.cur !== key) setShown({ cur: key, prev: instant ? null : shown.cur });
  useEffect(() => {
    if (!shown.prev) return;
    const id = window.setTimeout(() => setShown((s) => (s.prev ? { cur: s.cur, prev: null } : s)), now.transitionMs + SLACK_MS);
    return () => window.clearTimeout(id);
  }, [shown.prev, shown.cur, now.transitionMs]);

  const srcOf = (k: string) => {
    const [m, s] = k.split('/') as [CompositeMode, CompositeState];
    return art.modes[m][s].url[scale];
  };
  const keys = shown.prev && art.maxMountedLayers >= 2 ? [shown.prev, shown.cur] : [shown.cur];

  const canvas = 100 / COMPOSITE_CHARACTER_FRACTION; // % of the sprite box
  const canvasStyle: CSSProperties = {
    width: `${canvas}%`,
    height: `${canvas}%`,
    left: `${(100 - canvas) / 2}%`,
    top: `${(100 - canvas) / 2}%`,
  };
  const style = { width: size, height: size, '--cs-ms': `${art.transitionMs}ms` } as CSSProperties;

  return (
    <span
      ref={rootRef}
      className={`csprite ${className}`}
      style={style}
      role={name === '' ? undefined : 'img'}
      aria-label={name === '' ? undefined : name}
      aria-hidden={name === '' ? true : undefined}
      title={name === '' ? undefined : name}
      data-skin={art.id}
      data-kind="state-composite"
      data-mode={shown.cur.split('/')[0]}
      data-state={shown.cur.split('/')[1]}
      data-scale={scale}
    >
      <span className="csprite__canvas" style={canvasStyle}>
        {keys.map((k) => (
          <img
            key={k}
            className={`csprite__img ${shown.prev && k === shown.cur ? 'csprite__img--in' : ''}`}
            src={srcOf(k)}
            alt=""
            draggable={false}
            decoding="sync"
            data-image={k}
            onError={() => markCompositeFailed(art.id, `${k} did not load`)}
          />
        ))}
      </span>
    </span>
  );
}
