// Copy an assistant answer from its source text (message.text), never
// from the rendered DOM — DOM text drags in button labels and loses
// markdown structure. Clipboard API first; a temporary-textarea
// fallback covers non-secure contexts / older browsers where
// navigator.clipboard is absent or rejects. Returns false honestly
// when both routes fail so the UI never claims a copy that did not
// happen.

export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

export type LegacyCopy = (text: string) => boolean;

export async function copyText(
  text: string,
  clipboard: ClipboardLike | null | undefined,
  legacyCopy?: LegacyCopy
): Promise<boolean> {
  if (!text) return false;
  if (clipboard) {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // Permission denied / document not focused — try the fallback.
    }
  }
  if (legacyCopy) {
    try {
      return legacyCopy(text);
    } catch {
      return false;
    }
  }
  return false;
}

// Browser fallback: select a temporary off-screen textarea and use
// the legacy copy command. Always removes the node and restores the
// previously focused element.
export function legacyCopyText(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const previouslyFocused = document.activeElement as HTMLElement | null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  try {
    textarea.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    previouslyFocused?.focus?.();
  }
}
