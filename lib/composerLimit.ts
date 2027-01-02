// Character-limit state for the chat composer.
//
// The counter used to mount only once the draft came within 200
// characters of MAX_MESSAGE_LENGTH, as a bare "1801/2000" paragraph
// with aria-live. Two problems for screen-reader users: a live region
// inserted into the DOM at the moment it first has something to say
// is often never announced, and nothing told them a limit existed at
// all when they focused the textarea (maxLength alone is not reliably
// announced). USWDS character-count guidance: associate the count
// message with the field via aria-describedby so it is announced on
// focus, and keep the message element in the markup from the start.
//
// So the hint element now always renders: visually hidden with a
// static "You can enter up to N characters." while far from the limit
// (static, so the polite live region stays silent per keystroke), and
// switching to the visible counter plus a remaining-characters hint
// inside the warning zone, exactly where the old counter appeared.

export const COMPOSER_COUNTER_THRESHOLD = 200;

export interface ComposerLimitState {
  /** Show the visible counter (draft is inside the warning zone). */
  showCounter: boolean;
  /** Characters left before the cap, clamped at 0. */
  remaining: number;
  /** Draft has reached the cap. */
  atLimit: boolean;
  /** Text for the aria-describedby hint element. */
  hint: string;
  /** Visible counter text, e.g. "1801/2000". */
  counterText: string;
}

export function composerLimitState(length: number, max: number): ComposerLimitState {
  const safeMax = Number.isFinite(max) && max > 0 ? Math.floor(max) : 0;
  const safeLength =
    Number.isFinite(length) && length > 0 ? Math.min(Math.floor(length), safeMax) : 0;
  const remaining = safeMax - safeLength;
  const atLimit = safeMax > 0 && safeLength >= safeMax;
  // Same boundary as the previous inline rule
  // (length > MAX - 200); with a max at or below the threshold the
  // whole field is warning zone, so the counter always shows.
  const showCounter = safeMax > 0 && safeLength > safeMax - COMPOSER_COUNTER_THRESHOLD;

  const hint = atLimit
    ? `Character limit reached. ${safeMax} of ${safeMax} characters used.`
    : showCounter
      ? `${remaining} of ${safeMax} characters remaining.`
      : `You can enter up to ${safeMax} characters.`;

  return {
    showCounter,
    remaining,
    atLimit,
    hint,
    counterText: `${safeLength}/${safeMax}`,
  };
}
