// The unsent question is easy to lose: a refresh, a mobile browser tab
// eviction, or tapping a quick-action chip used to wipe whatever was
// typed in the composer. Persist the draft in this browser only (the
// same localStorage the wallet and chat history already use — it is
// never uploaded; cloud sync is off and never sees it) and restore it
// on load. Sending the typed question, clearing the composer, or
// Reset App removes it.

export const DRAFT_STORAGE_KEY = 'smartwallet_draft';

// Sanity cap so a pathological paste can't bloat localStorage. Well
// above the 2,000-character send limit, so an over-long draft (voice
// input can push past the textarea cap) is preserved whole for
// trimming rather than silently truncated on restore.
export const MAX_DRAFT_CHARS = 10_000;

interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function loadDraft(storage: DraftStorage | null): string {
  if (!storage) return '';
  try {
    const raw = storage.getItem(DRAFT_STORAGE_KEY);
    if (typeof raw !== 'string' || raw.length === 0) return '';
    return raw.length > MAX_DRAFT_CHARS ? raw.slice(0, MAX_DRAFT_CHARS) : raw;
  } catch {
    return '';
  }
}

export function saveDraft(storage: DraftStorage | null, draft: string): void {
  if (!storage) return;
  try {
    if (draft.length === 0) {
      storage.removeItem(DRAFT_STORAGE_KEY);
    } else {
      storage.setItem(
        DRAFT_STORAGE_KEY,
        draft.length > MAX_DRAFT_CHARS ? draft.slice(0, MAX_DRAFT_CHARS) : draft
      );
    }
  } catch {
    // localStorage unavailable/full — the draft just won't survive a reload.
  }
}

export function clearDraft(storage: DraftStorage | null): void {
  if (!storage) return;
  try {
    storage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// Only a send of the composer's own text empties the composer (and so
// the saved draft). A quick-action chip, an empty-state prompt, or a
// Try-again retry sends text that did not come from the composer and
// must not destroy a half-typed next question sitting in it.
export function sendClearsComposer(overrideText: string | undefined): boolean {
  return overrideText === undefined;
}
