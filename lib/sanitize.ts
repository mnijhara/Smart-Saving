import type {
  ChatMessage,
  ComparisonRow,
  CreditCard,
  GroundingSource,
  RecommendationResult,
} from '../types';

/**
 * Deep shape validation for data the UI did not just create itself:
 * localStorage contents (old app versions, manual edits, partial writes)
 * and advisor API responses (model output relayed by the server).
 *
 * Checking only `Array.isArray` is not enough — a stored `[null]` card or a
 * non-string extracted-card name used to crash rendering (`c.name.toLowerCase()`)
 * and white-screen the app on every reload, with no way for the user to recover
 * short of clearing site data. These helpers drop or repair malformed entries
 * and keep every well-formed one.
 */

export const MAX_CARD_NAME_LENGTH = 80;
export const MAX_CARDS = 50; // matches the /api/advisor server cap
export const MAX_MESSAGE_LENGTH = 2000; // matches the /api/advisor server cap
export const MAX_STORED_MESSAGES = 500;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const cleanString = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
};

// Ids key React lists and identify the card/message to remove, so they
// must be unique within the restored list: stored duplicates (old app
// versions, partial writes) made removing one card remove every card
// sharing its id. Missing or duplicate ids get a fresh restored id.
const uniqueId = (value: unknown, seen: Set<string>, fallbackBase: string): string => {
  const cleaned = cleanString(value, 100);
  if (cleaned && !seen.has(cleaned)) {
    seen.add(cleaned);
    return cleaned;
  }
  let candidate = fallbackBase;
  let suffix = 1;
  while (seen.has(candidate)) candidate = `${fallbackBase}-${suffix++}`;
  seen.add(candidate);
  return candidate;
};

export const sanitizeCards = (value: unknown): CreditCard[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const seenIds = new Set<string>();
  const cards: CreditCard[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const name = cleanString(entry.name, MAX_CARD_NAME_LENGTH);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const card: CreditCard = {
      id: uniqueId(entry.id, seenIds, `restored-${cards.length}`),
      name,
    };
    const issuer = cleanString(entry.issuer, MAX_CARD_NAME_LENGTH);
    if (issuer) card.issuer = issuer;
    const color = cleanString(entry.color, MAX_CARD_NAME_LENGTH);
    if (color) card.color = color;
    cards.push(card);
    if (cards.length >= MAX_CARDS) break;
  }
  return cards;
};

export const sanitizeExtractedCards = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const entry of value) {
    const name = cleanString(entry, MAX_CARD_NAME_LENGTH);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length >= 20) break;
  }
  return names;
};

export const sanitizeSources = (value: unknown): GroundingSource[] => {
  if (!Array.isArray(value)) return [];
  const sources: GroundingSource[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const uri = cleanString(entry.uri, 2048);
    if (!uri) continue;
    let parsed: URL;
    try {
      parsed = new URL(uri);
    } catch {
      continue;
    }
    // Only web links may become hrefs — never javascript:/data: from storage or model output.
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
    // Reject embedded credentials: https://bank.example@evil.example/
    // displays a trusted name while navigating to the host after the @.
    if (parsed.username || parsed.password) continue;
    // Dedupe on the normalised URL (default port, trailing slash and
    // host casing collapse in the parser) so repeated grounding chunks
    // do not fill the three visible source chips with copies of one link.
    const normalised = parsed.toString();
    if (seen.has(normalised)) continue;
    seen.add(normalised);
    sources.push({
      title: cleanString(entry.title, 200) ?? parsed.hostname,
      uri: normalised,
    });
    if (sources.length >= 10) break;
  }
  return sources;
};

const sanitizeComparisonRow = (value: unknown): ComparisonRow | null => {
  if (!isRecord(value)) return null;
  const cardName = cleanString(value.cardName, MAX_CARD_NAME_LENGTH);
  if (!cardName) return null;
  return {
    cardName,
    categoryDetected: cleanString(value.categoryDetected, 100) ?? '',
    rewardRate: cleanString(value.rewardRate, 100) ?? '',
    estimatedValue:
      typeof value.estimatedValue === 'number' && Number.isFinite(value.estimatedValue)
        ? value.estimatedValue
        : 0,
    explanation: cleanString(value.explanation, 500) ?? '',
  };
};

export const sanitizeRecommendation = (value: unknown): RecommendationResult | undefined => {
  if (!isRecord(value)) return undefined;
  const recommendedCardName = cleanString(value.recommendedCardName, MAX_CARD_NAME_LENGTH);
  if (!recommendedCardName) return undefined;
  const comparison = Array.isArray(value.comparison)
    ? value.comparison
        .map(sanitizeComparisonRow)
        .filter((row): row is ComparisonRow => row !== null)
        .slice(0, MAX_CARDS)
    : [];
  return {
    recommendedCardId: cleanString(value.recommendedCardId, 100),
    recommendedCardName,
    reason: cleanString(value.reason, 1000) ?? '',
    comparison,
  };
};

export const sanitizeMessages = (value: unknown): ChatMessage[] => {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set<string>();
  const messages: ChatMessage[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    if (entry.role !== 'user' && entry.role !== 'assistant') continue;
    if (typeof entry.text !== 'string' || !entry.text.trim()) continue;
    const timestamp =
      typeof entry.timestamp === 'string' && !Number.isNaN(Date.parse(entry.timestamp))
        ? entry.timestamp
        : new Date(0).toISOString();
    const message: ChatMessage = {
      id: uniqueId(entry.id, seenIds, `restored-${messages.length}`),
      role: entry.role,
      text: entry.text.slice(0, 20000),
      timestamp,
    };
    const recommendation = sanitizeRecommendation(entry.recommendation);
    if (recommendation) message.recommendation = recommendation;
    const sources = sanitizeSources(entry.sources);
    if (sources.length > 0) message.sources = sources;
    messages.push(message);
  }
  // Keep the most recent history; unbounded growth eventually breaks
  // localStorage writes (quota) for every future message.
  return messages.slice(-MAX_STORED_MESSAGES);
};

export const sanitizeEmail = (value: unknown): string | null => {
  const email = cleanString(value, 254);
  return email && email.includes('@') ? email : null;
};

/**
 * Merge advisor-detected card names into the CURRENT wallet.
 *
 * The advisor round-trip can take up to ~75s, during which the user may
 * add or remove cards. Merging into the wallet as it was when the
 * question was sent silently clobbered those changes (added cards
 * vanished, removed cards came back), so callers must pass the latest
 * wallet, not a send-time snapshot. Returns the original array when
 * nothing new is added, so callers can skip a state update.
 */
export const mergeExtractedCards = (
  cards: CreditCard[],
  extractedNames: string[],
  makeId: () => string,
): CreditCard[] => {
  const seen = new Set(cards.map(c => c.name.toLowerCase()));
  const additions: CreditCard[] = [];
  for (const rawName of extractedNames) {
    if (cards.length + additions.length >= MAX_CARDS) break;
    const name = cleanString(rawName, MAX_CARD_NAME_LENGTH);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    additions.push({ id: makeId(), name });
  }
  return additions.length > 0 ? [...cards, ...additions] : cards;
};

/**
 * The last stored message is an unanswered user question when a send was
 * interrupted (tab closed, reload during the advisor wait) or failed
 * before this recovery existed. Returns it so the UI can offer an exact
 * retry instead of leaving a question hanging in history forever.
 */
export const unansweredQuestion = (
  messages: ChatMessage[],
): { id: string; text: string } | null => {
  const last = messages[messages.length - 1];
  return last && last.role === 'user' && last.text.trim()
    ? { id: last.id, text: last.text }
    : null;
};
