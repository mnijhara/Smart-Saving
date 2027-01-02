/**
 * Screen-reader announcement for a finished advisor reply.
 *
 * The transcript itself is not a live region (that would read every
 * restored/user message too), and the "Checking offers…" status
 * vanishing is not a reliable signal — so a reply landing was silent
 * for screen-reader users (WCAG 4.1.3 Status Messages). App keeps one
 * dedicated, always-mounted polite live region and fills it only when
 * a new assistant reply is committed: never on restore from storage,
 * never for the user's own question.
 *
 * The announcement is a fixed short phrase, not the answer text: the
 * answer is long markdown the user will navigate to and read at their
 * own pace, and speaking it unprompted would talk over whatever they
 * are doing. `key` carries the message id so two consecutive replies
 * with identical wording still replace the live-region node and are
 * announced again instead of being swallowed as "no change".
 */
export interface ReplyAnnouncement {
  key: string;
  text: string;
}

interface AnnounceableMessage {
  id?: string;
  role?: string;
  text?: string;
}

export function replyAnnouncementFor(
  message: AnnounceableMessage | null | undefined,
): ReplyAnnouncement | null {
  if (!message || message.role !== 'assistant') return null;
  if (typeof message.text !== 'string' || message.text.trim().length === 0) return null;
  return { key: message.id ? message.id : 'reply', text: 'New answer ready.' };
}
