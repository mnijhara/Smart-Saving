// Keyboard navigation for the header "More options" menu.
//
// The trigger already declared aria-haspopup="menu" and
// aria-expanded, but the popup had no menu/menuitem roles, Escape did
// not close it, and arrow keys did nothing — a screen reader promised
// a menu the keyboard could not operate. WAI-ARIA APG menu-button
// pattern: ArrowDown/ArrowUp move between items (wrapping), Home/End
// jump to first/last, Escape closes and returns focus to the trigger,
// Tab closes and moves on. Disabled items (e.g. Clear Chat with no
// messages) are skipped. Pure helpers so the index maths is testable
// without a DOM; App.tsx owns the actual focus() calls.

export function nextMenuIndex(
  key: string,
  current: number,
  count: number,
  disabled: readonly number[] = [],
): number | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const blocked = new Set(disabled);
  const enabled = Array.from({ length: count }, (_, i) => i).filter((i) => !blocked.has(i));
  if (enabled.length === 0) return null;

  switch (key) {
    case 'Home':
      return enabled[0];
    case 'End':
      return enabled[enabled.length - 1];
    case 'ArrowDown': {
      const next = enabled.find((i) => i > current);
      return next ?? enabled[0];
    }
    case 'ArrowUp': {
      const prev = [...enabled].reverse().find((i) => i < current);
      return prev ?? enabled[enabled.length - 1];
    }
    default:
      return null;
  }
}

export interface MenuCloseAction {
  close: true;
  /** Escape returns focus to the trigger; Tab lets focus move on. */
  refocusTrigger: boolean;
}

export function menuCloseAction(key: string): MenuCloseAction | null {
  if (key === 'Escape') return { close: true, refocusTrigger: true };
  if (key === 'Tab') return { close: true, refocusTrigger: false };
  return null;
}
