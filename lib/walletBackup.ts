import type { CreditCard } from '../types';
import { mergeExtractedCards, sanitizeCards } from './sanitize';

/**
 * Wallet backup export/import.
 *
 * Cloud sync is off (see types.ts), so the wallet lives only in this
 * device's localStorage: clearing site data or switching phones loses
 * every card with no way back short of retyping each name. A backup is
 * a small, self-describing JSON file the user keeps wherever they like
 * and can import on another device.
 *
 * The file holds card NAMES only — never ids (device-local, could
 * collide on import) and never anything else. Import treats the file
 * as untrusted input: size-capped before parsing, shape-checked, then
 * run through the same sanitizeCards validation as stored data, and
 * merged (never overwriting the current wallet).
 */

export const WALLET_BACKUP_APP = 'smartsaving.cards';
export const WALLET_BACKUP_VERSION = 1;
// 50 cards x 80 chars pretty-prints to well under 10k; anything larger
// is not a wallet backup and must not be parsed into memory unchecked.
export const MAX_WALLET_BACKUP_CHARS = 64 * 1024;

export type WalletBackupParse =
  | { ok: true; names: string[] }
  | { ok: false; reason: 'too-large' | 'invalid-json' | 'wrong-shape' | 'empty' };

export const serializeWalletBackup = (
  cards: CreditCard[],
  exportedAt: Date | string,
): string => {
  const names = sanitizeCards(cards).map(card => ({ name: card.name }));
  return JSON.stringify(
    {
      app: WALLET_BACKUP_APP,
      version: WALLET_BACKUP_VERSION,
      exportedAt: exportedAt instanceof Date ? exportedAt.toISOString() : exportedAt,
      cards: names,
    },
    null,
    2,
  );
};

export const walletBackupFileName = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `smartsaving-wallet-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const parseWalletBackup = (text: string): WalletBackupParse => {
  if (text.length > MAX_WALLET_BACKUP_CHARS) return { ok: false, reason: 'too-large' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'invalid-json' };
  }
  // Accept our exported object, or a bare array (hand-made lists).
  // An object naming a different app, or a newer format version than
  // this build understands, is refused rather than guessed at.
  let entries: unknown;
  if (Array.isArray(data)) {
    entries = data;
  } else if (isRecord(data)) {
    if (data.app !== undefined && data.app !== WALLET_BACKUP_APP) {
      return { ok: false, reason: 'wrong-shape' };
    }
    if (data.version !== undefined
        && (typeof data.version !== 'number' || data.version > WALLET_BACKUP_VERSION)) {
      return { ok: false, reason: 'wrong-shape' };
    }
    entries = data.cards;
  }
  if (!Array.isArray(entries)) return { ok: false, reason: 'wrong-shape' };
  // Entries may be {name} objects (our format) or plain strings.
  const normalized = entries.map(entry =>
    typeof entry === 'string' ? { name: entry } : entry,
  );
  const names = sanitizeCards(normalized).map(card => card.name);
  return names.length > 0 ? { ok: true, names } : { ok: false, reason: 'empty' };
};

/**
 * Merge imported names into the CURRENT wallet: duplicates (any casing)
 * and names beyond the MAX_CARDS cap are skipped and counted, existing
 * cards are never removed or reordered.
 */
export const mergeImportedCards = (
  cards: CreditCard[],
  names: string[],
  makeId: () => string,
): { cards: CreditCard[]; added: number; skipped: number } => {
  const next = mergeExtractedCards(cards, names, makeId);
  const added = next.length - cards.length;
  return { cards: next, added, skipped: names.length - added };
};
