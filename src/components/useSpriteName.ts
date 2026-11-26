import { t } from '../lib/strings';
import { useApp } from '../state/app-store';
import { useActiveSkin } from '../state/appearance-store';
import { useCompositeFailed } from './compositeLoader';
import type { SpriteState } from './spriteState';

/**
 * Accessible name and tooltip of the floating sprite. A state-composite skin (and only while its art is really shown, i.e. the
 * backend reported a known mode) is named 「魚先生 · 地端 · 待命」: skin · where the model runs · state. Every other case keeps
 * the plain state text; sleep ('休眠') and do-not-disturb ('勿擾') differ in text for every skin.
 */
export function useSpriteName(state: SpriteState): { describe: string; label: string } {
  const skin = useActiveSkin();
  const mode = useApp((s) => s.executionMode.mode);
  const failed = useCompositeFailed(skin.id);
  if (skin.kind === 'state-composite' && mode !== 'unknown' && !failed) {
    const name = t.sprite.compositeName(skin.name, mode, state);
    return { describe: name, label: name };
  }
  return { describe: t.sprite.describe[state], label: t.sprite.label[state] };
}
