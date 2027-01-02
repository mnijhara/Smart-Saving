// Auto-growing chat composer bounds. These mirror the textarea's
// existing CSS limits (min-h-[56px] / max-h-32) so the JS sizing and
// the stylesheet can never disagree about the one-line floor or the
// cap: the box grows with a multi-line question (typed, pasted, a
// restored draft, or dictated) instead of scrolling inside a fixed
// one-line box, then stops at the cap and scrolls internally so a
// long question cannot push the chat off a small screen.
export const COMPOSER_MIN_HEIGHT_PX = 56;
export const COMPOSER_MAX_HEIGHT_PX = 128;

export interface ComposerHeight {
  heightPx: number;
  overflowY: 'hidden' | 'auto';
}

// Pure decision from a measured content height (scrollHeight after
// collapsing the box). Anything unmeasurable falls back to the
// one-line minimum rather than collapsing or exploding the composer.
export const composerHeightFor = (scrollHeight: unknown): ComposerHeight => {
  if (typeof scrollHeight !== 'number' || !Number.isFinite(scrollHeight) || scrollHeight <= 0) {
    return { heightPx: COMPOSER_MIN_HEIGHT_PX, overflowY: 'hidden' };
  }
  const heightPx = Math.min(
    COMPOSER_MAX_HEIGHT_PX,
    Math.max(COMPOSER_MIN_HEIGHT_PX, Math.ceil(scrollHeight)),
  );
  return {
    heightPx,
    overflowY: scrollHeight > COMPOSER_MAX_HEIGHT_PX ? 'auto' : 'hidden',
  };
};
