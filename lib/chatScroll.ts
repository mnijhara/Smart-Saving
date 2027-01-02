/**
 * Stick-to-bottom rules for the chat transcript.
 *
 * Follow new content only while the reader is already at (or near) the
 * bottom. Someone who scrolled up to re-read an earlier answer must not
 * be yanked back down when the next answer lands — they get a
 * "Jump to latest" button instead, and following resumes once they
 * return to the bottom. The one exception is the reader's own question:
 * sending always brings their message (and the pending answer) into
 * view, even if they sent it from a quick-action chip while reading
 * history.
 *
 * Pure functions over plain scroll metrics so the rules are testable
 * without a browser.
 */

export interface ScrollMetrics {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

/**
 * How far from the bottom still counts as "at the bottom". Exact
 * equality is too strict (fractional scrollTop, a few pixels of
 * rounding, stopping just short when scrolling back down), so allow a
 * small tolerance — roughly a couple of lines of text.
 */
export const NEAR_BOTTOM_THRESHOLD_PX = 120;

export const distanceFromBottom = (metrics: ScrollMetrics): number => {
  const distance = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  // Overscroll / rubber-banding can push this negative; a non-scrollable
  // transcript (content shorter than the viewport) is at the bottom.
  return Number.isFinite(distance) ? Math.max(0, distance) : 0;
};

export const isNearBottom = (
  metrics: ScrollMetrics,
  thresholdPx: number = NEAR_BOTTOM_THRESHOLD_PX,
): boolean => distanceFromBottom(metrics) <= thresholdPx;

export const shouldFollowLatest = (options: {
  /** Was the reader at/near the bottom before this update? */
  nearBottom: boolean;
  /** Role of the newest message, if any. */
  lastRole: 'user' | 'assistant' | undefined;
}): boolean => options.nearBottom || options.lastRole === 'user';

/**
 * Smooth scrolling moves the whole viewport on the reader's behalf and
 * can trigger vestibular discomfort; a script-passed 'smooth' overrides
 * any CSS reduced-motion guard, so the choice must be made here.
 * Reduced motion gets an instant jump ('auto' with no CSS
 * scroll-behavior set), everyone else gets the glide.
 */
export const scrollBehaviorFor = (prefersReducedMotion: boolean): ScrollBehavior =>
  prefersReducedMotion ? 'auto' : 'smooth';
