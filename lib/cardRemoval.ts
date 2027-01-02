import type { CreditCard } from '../types';

/**
 * Undoable card removal.
 *
 * Removing a card used to be instant and final: one mis-tap on the
 * small trash icon and the card silently left the wallet, so every
 * later answer reasoned about a wallet missing a card the user still
 * holds (re-adding meant remembering and retyping the exact name).
 * The established pattern for a reversible single-item removal is
 * act immediately, then offer Undo in a snackbar for a few seconds —
 * not a confirmation dialog on every removal, which users learn to
 * click through. These pure helpers capture what was removed and put
 * it back safely; App.tsx owns the snackbar and its timer.
 */

/** How long the Undo snackbar stays up (Material snackbar range). */
export const UNDO_WINDOW_MS = 10_000;

export interface RemovedCard {
  card: CreditCard;
  /** Position the card held, so Undo restores the wallet order. */
  index: number;
}

export function removeCardById(
  cards: readonly CreditCard[],
  id: string,
): { cards: CreditCard[]; removed: RemovedCard | null } {
  const index = cards.findIndex((c) => c.id === id);
  if (index === -1) return { cards: [...cards], removed: null };
  return {
    cards: cards.filter((c) => c.id !== id),
    removed: { card: cards[index], index },
  };
}

export type RestoreResult =
  | { cards: CreditCard[]; restored: true }
  | { cards: CreditCard[]; restored: false; reason: 'full' | 'duplicate' };

export function restoreRemovedCard(
  cards: readonly CreditCard[],
  removed: RemovedCard,
  maxCards: number,
): RestoreResult {
  // Already back — restored once, or re-added by hand under a new id
  // while the snackbar was up. A second copy would break the wallet's
  // one-entry-per-card rule, so this is a no-op, not an error.
  const name = removed.card.name.trim().toLowerCase();
  if (cards.some((c) => c.id === removed.card.id || c.name.trim().toLowerCase() === name)) {
    return { cards: [...cards], restored: false, reason: 'duplicate' };
  }
  if (cards.length >= maxCards) {
    return { cards: [...cards], restored: false, reason: 'full' };
  }
  const next = [...cards];
  // Clamp: other cards may have been removed since, shrinking the list.
  next.splice(Math.min(removed.index, next.length), 0, removed.card);
  return { cards: next, restored: true };
}
