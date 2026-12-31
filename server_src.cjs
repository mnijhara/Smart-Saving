// smartsaving.cards server source.
// Build the deployable bundle with: npm run build:server
// (esbuild bundles this file + express into server.cjs, which is what
// `npm start` runs on the host.)
//
// SECURITY: the Gemini API key is read ONLY from the server environment
// (GEMINI_API_KEY, or API_KEY as a fallback name). It must never be baked
// into the client bundle, committed to the repo, or sent to the browser.
// The browser talks to POST /api/advisor; this server calls Gemini.
const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const MODEL = process.env.GEMINI_MODEL || 'gemini-3-flash-preview';

app.disable('x-powered-by');
// Only trust X-Forwarded-For when the host is known to sit behind a
// reverse proxy that sets it (TRUST_PROXY=1). Without this, req.ip is the
// proxy's address and every visitor shares one rate-limit bucket; with it
// enabled on a directly-exposed server, clients could spoof their IP.
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self)');
  next();
});

// --- Advisor proxy -------------------------------------------------------

// Simple per-IP rate limit: the proxy spends real Gemini quota, so cap
// abuse. In-memory is fine for a single-instance host.
const RATE_LIMIT = 60; // requests per window per IP
const RATE_WINDOW_MS = 60 * 60 * 1000;
const rateBuckets = new Map();

function rateLimited(ip) {
  const now = Date.now();
  if (rateBuckets.size > 1000) {
    for (const [key, bucket] of rateBuckets) {
      if (now - bucket.start > RATE_WINDOW_MS) rateBuckets.delete(key);
    }
  }
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start > RATE_WINDOW_MS) {
    bucket = { start: now, count: 0 };
    rateBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= RATE_LIMIT) return 0;
  return Math.max(1, Math.ceil((bucket.start + RATE_WINDOW_MS - now) / 1000));
}

// Card names are interpolated into the system instruction, so they must
// not be able to break out of the wallet list: strip control characters
// (incl. newlines), brackets and backticks, collapse whitespace, drop
// empties and case-insensitive duplicates. Extracted card names come from
// model output and are persisted client-side, so this is not only about
// the requesting user.
function sanitizeCardNames(cards) {
  const seen = new Set();
  const clean = [];
  for (const card of cards) {
    const name = card.replace(/[\u0000-\u001f\u007f[\]`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    const key = name.toLowerCase();
    if (name && !seen.has(key)) { seen.add(key); clean.push(name); }
  }
  return clean;
}

function buildSystemInstruction(cardNames) {
  return `
    You are 'smartsaving.cards', an elite financial strategy AI for India.
    USER WALLET: [${cardNames}]

    CORE OBJECTIVE:
    Identify the absolute best payment method for the user's specific purchase query.
    Prioritize "Instant Bank Discounts" over "Reward Points".
    Your offers and rates are estimates: if you are not sure an offer is
    currently live, say so instead of presenting it as confirmed.

    STRICT FORMATTING:
    1. SUMMARY: Max 60 words conversational text.
    2. JSON BLOCK: At the very end, strictly as follows:
    \`\`\`json
    {
      "extractedCards": [],
      "recommendation": {
        "recommendedCardName": "Best Card Name",
        "reason": "Short benefit",
        "comparison": [
          {"cardName": "Card Name", "categoryDetected": "Merchant", "rewardRate": "10% Off", "estimatedValue": 1000, "explanation": "Discount info"}
        ]
      }
    }
    \`\`\`
  `;
}

// The reply text is capped at 20k chars downstream, so a multi-MB
// upstream body is never legitimate here: stop reading instead of
// buffering/parsing unbounded model output into memory.
const MAX_UPSTREAM_BYTES = 1024 * 1024;

async function readJsonBounded(res) {
  if (!res.body || typeof res.body.getReader !== 'function') return res.json();
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_UPSTREAM_BYTES) {
      try { await reader.cancel(); } catch { /* already closed */ }
      const err = new Error('Gemini response exceeded size cap');
      err.nonRetryable = true; // retrying would fetch the same oversized body
      throw err;
    }
    chunks.push(value);
  }
  const text = Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('Gemini returned invalid JSON');
    err.nonRetryable = true;
    throw err;
  }
}

async function callGemini(apiKey, cardNames, message, useSearch, clientSignal) {
  const body = {
    systemInstruction: { parts: [{ text: buildSystemInstruction(cardNames) }] },
    contents: [{ role: 'user', parts: [{ text: message }] }],
    generationConfig: { temperature: 0.2 },
  };
  if (useSearch) body.tools = [{ google_search: {} }];

  // Abort the upstream call when EITHER the 30s deadline passes or the
  // browser goes away (tab closed, Clear Chat / Reset App abort): a
  // reply nobody will read must not keep spending Gemini quota, and
  // must not trigger the no-search retry below.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const onClientAbort = () => controller.abort();
  if (clientSignal) {
    if (clientSignal.aborted) controller.abort();
    else clientSignal.addEventListener('abort', onClientAbort, { once: true });
  }
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Key travels in a header, never in the URL (URLs get logged).
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      // Free the socket instead of leaving the error body unread.
      try { await res.body?.cancel(); } catch { /* already closed */ }
      const err = new Error(`Gemini request failed with status ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await readJsonBounded(res);
  } finally {
    clearTimeout(timer);
    clientSignal?.removeEventListener('abort', onClientAbort);
  }
}

function parseGeminiResponse(data) {
  const candidate = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
  const parts = candidate && candidate.content && Array.isArray(candidate.content.parts)
    ? candidate.content.parts
    : [];
  const rawText = parts.map(p => (typeof p.text === 'string' ? p.text : '')).join('');
  if (!rawText) throw new Error('Empty response from AI');

  const sources = [];
  const chunks = candidate.groundingMetadata && candidate.groundingMetadata.groundingChunks;
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) {
      const uri = chunk && chunk.web && chunk.web.uri;
      const title = chunk && chunk.web && chunk.web.title;
      if (typeof uri === 'string' && typeof title === 'string' && uri.length <= 2048
          && /^https?:\/\//i.test(uri) && sources.length < 10
          && !sources.some(s => s.uri === uri)) {
        sources.push({ title: title.slice(0, 200), uri });
      }
    }
  }

  let recommendation;
  let extractedCards;
  let displayText = rawText;
  const jsonRegex = /```json\s*([\s\S]*?)\s*```/g;
  const matches = [...rawText.matchAll(jsonRegex)];
  if (matches.length > 0) {
    try {
      const parsed = JSON.parse(matches[matches.length - 1][1].trim());
      if (parsed && typeof parsed === 'object') {
        if (parsed.recommendation && typeof parsed.recommendation === 'object') {
          recommendation = parsed.recommendation;
        }
        if (Array.isArray(parsed.extractedCards)) {
          extractedCards = parsed.extractedCards
            .filter(name => typeof name === 'string' && name.trim())
            .map(name => name.trim().slice(0, 80))
            .slice(0, 10);
        }
        displayText = rawText.replace(jsonRegex, '').trim();
      }
    } catch (e) {
      // Keep the raw text if the model returned malformed JSON.
    }
  }

  return { responseText: (displayText || rawText).slice(0, 20000), recommendation, extractedCards, sources };
}

app.post('/api/advisor', express.json({ limit: '64kb' }), async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'advisor_not_configured' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message || message.length > 2000) {
    return res.status(400).json({ error: 'message must be a string of 1-2000 characters' });
  }
  const cards = Array.isArray(body.cards) ? body.cards : [];
  if (cards.length > 50 || cards.some(c => typeof c !== 'string' || c.length > 80)) {
    return res.status(400).json({ error: 'cards must be an array of up to 50 card names' });
  }
  // Rate-limit only well-formed requests: malformed traffic must not burn
  // a real user's quota (e.g. behind a shared NAT/proxy address).
  const retryAfter = rateLimited(req.ip || 'unknown');
  if (retryAfter) {
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({ error: 'rate_limited' });
  }
  const cleanCards = sanitizeCardNames(cards);
  const cardNames = cleanCards.length > 0 ? cleanCards.join(', ') : 'No cards added yet';

  // Fires when the browser disconnects before we finish responding
  // (tab close, Clear Chat / Reset App abort). 'close' also fires after
  // a normal response, hence the writableEnded guard.
  const clientAbort = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) clientAbort.abort();
  });

  try {
    let data;
    try {
      data = await callGemini(apiKey, cardNames, message, true, clientAbort.signal);
    } catch (firstError) {
      // Fallback: retry once without search grounding, as the old
      // client-side implementation did — but never when the client is
      // gone, and never for failures a second identical call cannot fix
      // (bad/revoked key 401/403, quota 429, oversized/invalid body):
      // those only double the quota spend and the user's wait.
      const status = firstError && firstError.status;
      if (clientAbort.signal.aborted || firstError?.nonRetryable
          || status === 401 || status === 403 || status === 429) {
        throw firstError;
      }
      data = await callGemini(apiKey, cardNames, message, false, clientAbort.signal);
    }
    if (clientAbort.signal.aborted || res.destroyed) return;
    return res.json(parseGeminiResponse(data));
  } catch (error) {
    if (clientAbort.signal.aborted || res.destroyed) return; // nobody to answer
    console.error('Advisor error:', error && error.message ? error.message : error);
    return res.status(502).json({ error: 'advisor_unavailable' });
  }
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    advisorConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.API_KEY),
  });
});

// Unknown API routes and malformed JSON get JSON errors, not the SPA shell.
app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'payload_too_large' });
  }
  if (err instanceof SyntaxError) {
    return res.status(400).json({ error: 'invalid_json' });
  }
  return next(err);
});

// --- Static site ---------------------------------------------------------

app.use(express.static(path.join(__dirname, 'dist'), {
  setHeaders(res, filePath) {
    if (filePath.includes(`${path.sep}assets${path.sep}`)) {
      // Vite asset filenames are content-hashed: safe to cache forever.
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (filePath.endsWith('.html')) {
      // HTML must revalidate so a new deploy (new hashed assets) is
      // picked up immediately instead of serving a stale shell.
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));
app.get('*', (req, res) => {
  // A missing file-like path (old hashed asset, /server.cjs, /.env, ...)
  // is a real 404, not the SPA shell with a 200: soft-404s break stale-tab
  // detection and pollute search indexing. Extensionless paths still get
  // the shell so shared/deep links keep working.
  if (path.posix.extname(req.path) || req.path.split('/').some(seg => seg.startsWith('.'))) {
    return res.status(404).type('text/plain').send('Not found');
  }
  res.setHeader('Cache-Control', 'no-cache');
  return res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
