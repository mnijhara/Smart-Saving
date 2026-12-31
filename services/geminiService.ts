import { CreditCard, AdvisorResponse } from "../types";
import { sanitizeExtractedCards, sanitizeRecommendation, sanitizeSources } from "../lib/sanitize";

/**
 * Sends a message to the Gemini advisor via our own server proxy
 * (POST /api/advisor in server_src.cjs).
 *
 * The Gemini API key is held only in the server environment and is never
 * shipped to the browser. Do not reintroduce a client-side GoogleGenAI
 * client or a build-time key define — a key in the bundle can be extracted
 * and abused by anyone.
 */
/**
 * A failed advisor request. Failures must never be returned as
 * responseText: the caller would append and persist them as if they
 * were real assistant answers, and the user would have to retype the
 * question to retry. Throwing lets the UI offer an exact retry.
 */
export class AdvisorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdvisorError';
  }
}

export const sendMessageToAdvisor = async (
  cards: CreditCard[],
  userMessage: string,
  externalSignal?: AbortSignal
): Promise<AdvisorResponse> => {
  // The server may retry Gemini once (30s timeout each), so allow a
  // little over 60s — but never hang the chat forever on a dead proxy.
  // The caller may also abort (Clear Chat / Reset App) so a reply to a
  // question the user has already wiped is not delivered afterwards.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 75000);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const res = await fetch('/api/advisor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        message: userMessage,
        cards: cards.map(c => c.name),
      }),
    });

    if (res.status === 503) {
      throw new AdvisorError("The advisor isn't configured on the server yet. Please try again later.");
    }
    if (res.status === 429) {
      throw new AdvisorError("Too many questions in a short time. Please wait a bit and try again.");
    }
    if (!res.ok) {
      throw new AdvisorError("I'm having a temporary connection issue. Please try your request again in a few seconds.");
    }

    const data = await res.json();
    if (!data || typeof data.responseText !== 'string' || !data.responseText) {
      throw new AdvisorError("I'm having a temporary connection issue. Please try your request again in a few seconds.");
    }
    // Model output relayed by the server is untrusted shape-wise: a
    // non-string extracted card or malformed comparison row must not
    // crash rendering or get persisted into localStorage.
    const extractedCards = sanitizeExtractedCards(data.extractedCards);
    const sources = sanitizeSources(data.sources);
    return {
      responseText: data.responseText.slice(0, 20000),
      recommendation: sanitizeRecommendation(data.recommendation),
      extractedCards: extractedCards.length > 0 ? extractedCards : undefined,
      sources: sources.length > 0 ? sources : undefined,
    };
  } catch (error) {
    if (error instanceof AdvisorError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') {
      // Caller-initiated abort (Clear Chat / Reset App): rethrow so the
      // caller drops it silently instead of showing a timeout error for
      // a question the user already wiped.
      if (externalSignal?.aborted) throw error;
      throw new AdvisorError("That took too long, so I stopped waiting. Please try your request again.");
    }
    console.error("Advisor request failed:", error);
    throw new AdvisorError("I'm having a temporary connection issue. Please try your request again in a few seconds.");
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
};
