// Keyboard model for the mobile wallet drawer.
//
// The drawer covers the chat with a backdrop, so it behaves as a modal
// dialog — but it had no dialog role, Escape did not close it, focus
// stayed on the trigger behind the backdrop, and Tab could walk into
// the obscured chat. WAI-ARIA APG modal-dialog pattern: focus moves
// inside on open, Tab/Shift+Tab cycle within, Escape closes, and focus
// returns to the invoking element on close. Pure helper so the index
// maths is testable without a DOM; App.tsx owns the focus() calls and
// only intercepts Tab at the edges (mid-list Tab stays native).

export type DrawerKeyAction =
  | { type: 'close' }
  | { type: 'focus'; index: number };

export function drawerKeyAction(
  key: string,
  shiftKey: boolean,
  currentIndex: number,
  focusableCount: number,
): DrawerKeyAction | null {
  if (key === 'Escape') return { type: 'close' };
  if (key !== 'Tab' || !Number.isFinite(focusableCount) || focusableCount <= 0) {
    return null;
  }
  if (shiftKey) {
    // First (or focus somehow outside): wrap to the last element.
    if (currentIndex <= 0) return { type: 'focus', index: focusableCount - 1 };
    return null;
  }
  if (currentIndex < 0 || currentIndex >= focusableCount - 1) {
    return { type: 'focus', index: 0 };
  }
  return null;
}
