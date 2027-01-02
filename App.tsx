import { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from 'react';
import { CLOUD_SYNC_ENABLED, CreditCard, ChatMessage as ChatMessageType } from './types';
import CardWallet from './components/CardWallet';
import ErrorBoundary from './components/ErrorBoundary';
import QuickActions from './components/QuickActions';
import { AdvisorError, sendMessageToAdvisor } from './services/geminiService';

// ChatMessage pulls in the markdown renderer + recommendation card —
// the heaviest part of the bundle — and a first-time visitor has no
// messages to render. Load it as its own chunk on first use (preloaded
// when the user focuses the input or sends, so it is ready by the time
// the advisor replies) instead of taxing every initial page load.
// services/dbService (Supabase client) is likewise dynamically imported
// only when a sync/delete actually runs; with sync off, normal use
// never downloads it at all.
const loadChatMessage = () => import('./components/ChatMessage');
const ChatMessage = lazy(loadChatMessage);
const preloadChatMessage = () => { void loadChatMessage().catch(() => { /* ErrorBoundary covers a failed render-time load */ }); };
import {
  MAX_CARD_NAME_LENGTH,
  MAX_CARDS,
  MAX_MESSAGE_LENGTH,
  MAX_STORED_MESSAGES,
  mergeExtractedCards,
  sanitizeCards,
  sanitizeEmail,
  sanitizeMessages,
  unansweredQuestion,
} from './lib/sanitize';
import { loadDraft, saveDraft, sendClearsComposer } from './lib/chatDraft';
import { isNearBottom, scrollBehaviorFor, shouldFollowLatest } from './lib/chatScroll';
import { OFFLINE_NOTICE, OFFLINE_SEND_ERROR, initialOnline, isTransition, onlineAfterEvent } from './lib/connectivity';
import { UNDO_WINDOW_MS, removeCardById, restoreRemovedCard, type RemovedCard } from './lib/cardRemoval';
import { mergeImportedCards } from './lib/walletBackup';
import { composerHeightFor } from './lib/composerHeight';
import { composerLimitState } from './lib/composerLimit';
import { menuCloseAction, nextMenuIndex } from './lib/menuNavigation';
import { replyAnnouncementFor, type ReplyAnnouncement } from './lib/replyAnnouncement';
import { drawerKeyAction } from './lib/walletDrawer';
import { ShoppingBag, Send, Square, Loader2, Menu, LogOut, CloudCheck, CloudOff, WifiOff, RotateCcw, X, Mic, MicOff, Sun, Moon, Share2, MoreVertical, ArrowDown } from 'lucide-react';

// Ids key React lists and identify cards to remove; collisions would
// remove/key-collide unrelated entries, so prefer a real UUID.
const generateId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

// Corrupted or stale-shaped localStorage must not white-screen the app:
// entries are deep-validated, malformed ones dropped, good ones kept.
const loadStored = <T,>(key: string, sanitize: (value: unknown) => T[]): T[] => {
  try {
    return sanitize(JSON.parse(localStorage.getItem(key) || '[]'));
  } catch {
    return [];
  }
};

// A full/blocked localStorage (quota, private mode) must not crash the UI;
// the in-memory state remains usable for the session.
const safeStore = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* persistence is best-effort */
  }
};

// Reading/removing can also throw where storage is blocked; never let
// that white-screen the first render.
const safeRead = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

// Accessing window.localStorage can itself throw (sandboxed iframe,
// blocked site data) — never let draft persistence crash the app.
const browserStorage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

export default function App() {
  const [email, setEmail] = useState<string | null>(() => sanitizeEmail(safeRead('smartwallet_email')));
  const [cards, setCards] = useState<CreditCard[]>(() => loadStored('smartwallet_cards', sanitizeCards));
  const [messages, setMessages] = useState<ChatMessageType[]>(() => loadStored('smartwallet_messages', sanitizeMessages));
  
  // Restore an unsent draft: a refresh or tab eviction must not wipe a
  // half-typed question. Saved on this device only (see lib/chatDraft).
  const [input, setInput] = useState(() => loadDraft(browserStorage()));
  // Character-limit hint/counter state (see lib/composerLimit): the
  // hint element always renders so aria-describedby can announce the
  // limit on focus and the live region exists before it first speaks.
  const composerLimit = composerLimitState(input.length, MAX_MESSAGE_LENGTH);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [showMobileWallet, setShowMobileWallet] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [isListening, setIsListening] = useState(false);
  // A failed/interrupted send, tied to the exact question so Try again
  // resends it without duplicating the user message or retyping.
  const [sendError, setSendError] = useState<{ question: string; questionId?: string; message: string } | null>(null);
  // True while the reader has scrolled up away from the newest message;
  // offers a way back instead of auto-scrolling over their reading.
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  // Browser connectivity hint (see lib/connectivity): drives an offline
  // notice only, never blocks sending.
  const [isOnline, setIsOnline] = useState(() => initialOnline(typeof navigator !== 'undefined' ? navigator.onLine : undefined));
  // The most recently removed card, kept briefly so a mis-tap on the
  // trash icon can be undone from the snackbar instead of the card
  // silently leaving the wallet (see lib/cardRemoval). One at a time:
  // removing another card commits the previous removal.
  const [removedCard, setRemovedCard] = useState<RemovedCard | null>(null);
  // Screen-reader-only "New answer ready." for the dedicated live
  // region below; set only when a fresh assistant reply commits, so
  // restored history and the user's own questions stay silent
  // (see lib/replyAnnouncement).
  const [replyAnnouncement, setReplyAnnouncement] = useState<ReplyAnnouncement | null>(null);
  
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const stored = safeRead('smartwallet_theme');
      if (stored === 'light' || stored === 'dark') return stored;
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'dark';
  });

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // Whether the reader was at/near the bottom before the latest update.
  // Starts true so a restored history opens on the newest message.
  const nearBottomRef = useRef(true);
  const sendingRef = useRef(false);
  const recognitionRef = useRef<any>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const moreMenuItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  // Index to focus once the menu next renders open (keyboard open only;
  // a pointer open leaves focus where the pointer put it).
  const pendingMenuFocusRef = useRef<number | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const walletTriggerRef = useRef<HTMLButtonElement>(null);
  const walletDrawerRef = useRef<HTMLDivElement>(null);
  const walletCloseRef = useRef<HTMLButtonElement>(null);

  // Latest committed wallet/history, mirrored synchronously by every
  // mutation below. Async completions (the advisor reply can land ~75s
  // after sending) must merge into these, never into the state captured
  // when the question was sent — that snapshot clobbered cards added or
  // removed during the wait.
  const cardsRef = useRef(cards);
  const messagesRef = useRef(messages);
  const commitCards = (next: CreditCard[]) => { cardsRef.current = next; setCards(next); };
  const commitMessages = (next: ChatMessageType[]) => { messagesRef.current = next; setMessages(next); };

  // Bumped by Clear Chat / Reset App / cloud overwrite. A send captures
  // the epoch at dispatch; if it changed by the time the reply lands,
  // the reply (and its auto-detected cards) is dropped instead of
  // resurrecting data the user just deleted. The in-flight request is
  // also aborted so the send guard frees up immediately.
  const epochRef = useRef(0);
  const sendAbortRef = useRef<AbortController | null>(null);
  const invalidateInFlightSend = () => {
    epochRef.current += 1;
    sendAbortRef.current?.abort();
  };

  // Set only by the Stop button, so the send path can tell "the user
  // stopped this question" apart from a Clear/Reset abort (epoch bump,
  // dropped silently) and from a timeout/network failure. Aborting the
  // fetch also closes the connection to our server, which aborts the
  // upstream Gemini call — a stopped question stops spending quota,
  // it does not just hide the spinner.
  const stopRequestedRef = useRef(false);
  const handleStopSending = () => {
    if (!sendingRef.current) return;
    stopRequestedRef.current = true;
    sendAbortRef.current?.abort();
  };

  // Fire-and-forget cloud sync. While sync is disabled (or no email is
  // set) this returns before importing dbService, so the Supabase
  // client is never downloaded in normal use.
  const syncInBackground = (nextCards: CreditCard[], nextMessages: ChatMessageType[]) => {
    if (!CLOUD_SYNC_ENABLED || !email) return;
    void import('./services/dbService')
      .then(m => m.syncUserData(email, nextCards, nextMessages))
      .catch(() => { /* sync is best-effort; local state is already saved */ });
  };

  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopUndoTimer = () => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = null;
  };
  // The Undo snackbar dismisses itself after the undo window; hovering
  // or focusing it pauses the countdown so it cannot vanish mid-reach
  // or while a keyboard/screen-reader user is on the Undo button.
  const armUndoTimer = () => {
    stopUndoTimer();
    undoTimerRef.current = setTimeout(() => setRemovedCard(null), UNDO_WINDOW_MS);
  };
  const dismissRemovedCard = () => {
    stopUndoTimer();
    setRemovedCard(null);
  };
  useEffect(() => stopUndoTimer, []);

  // Sync theme to DOM
  useEffect(() => {
    if (theme === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    safeStore('smartwallet_theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme(prev => prev === 'dark' ? 'light' : 'dark');

  // Mobile wallet drawer as a modal dialog (see lib/walletDrawer):
  // focus moves to its Close button on open, Tab cycles inside,
  // Escape/backdrop/Close dismiss it and return focus to the trigger.
  useEffect(() => {
    if (showMobileWallet) walletCloseRef.current?.focus();
  }, [showMobileWallet]);

  const closeMobileWallet = () => {
    setShowMobileWallet(false);
    walletTriggerRef.current?.focus();
  };

  const handleWalletDrawerKeyDown = (event: React.KeyboardEvent) => {
    const drawer = walletDrawerRef.current;
    if (!drawer) return;
    const focusable = Array.from(
      drawer.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.getClientRects().length > 0);
    const action = drawerKeyAction(
      event.key,
      event.shiftKey,
      focusable.indexOf(document.activeElement as HTMLElement),
      focusable.length,
    );
    if (!action) return;
    event.preventDefault();
    if (action.type === 'close') closeMobileWallet();
    else focusable[action.index]?.focus();
  };

  // Persistence
  useEffect(() => {
    safeStore('smartwallet_cards', JSON.stringify(cards));
  }, [cards]);

  useEffect(() => {
    safeStore('smartwallet_messages', JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)));
  }, [messages]);

  // Persist the unsent draft on this device only; it clears when the
  // composer empties (sent, deleted, or Reset App).
  useEffect(() => {
    saveDraft(browserStorage(), input);
  }, [input]);

  // Grow the composer with its content (see lib/composerHeight):
  // collapse to measure, then set the capped height. Runs on every
  // input change — typing, paste, a restored draft, dictation, and
  // clearing on send all shrink/grow correctly, none of which fire a
  // reliable 'input' event — and on window resize, where rewrapping
  // changes the line count without the text changing. Layout effect
  // so the box never paints at the wrong height first.
  useLayoutEffect(() => {
    const resizeComposer = () => {
      const el = composerRef.current;
      if (!el) return;
      el.style.height = 'auto';
      const { heightPx, overflowY } = composerHeightFor(el.scrollHeight);
      el.style.height = `${heightPx}px`;
      el.style.overflowY = overflowY;
    };
    resizeComposer();
    window.addEventListener('resize', resizeComposer);
    return () => window.removeEventListener('resize', resizeComposer);
  }, [input]);

  useEffect(() => {
    if (email) safeStore('smartwallet_email', email);
    else {
      try { localStorage.removeItem('smartwallet_email'); } catch { /* best-effort */ }
    }
  }, [email]);

  // A send interrupted by reload/tab-close leaves an unanswered user
  // question as the last stored message; offer an exact retry on load
  // unless the user already dismissed that question.
  useEffect(() => {
    const pending = unansweredQuestion(messagesRef.current);
    if (pending && safeRead('smartwallet_dismissed_unanswered') !== pending.id) {
      setSendError({
        question: pending.text,
        questionId: pending.id,
        message: "That question didn't get an answer — it may have been interrupted.",
      });
    }
    // Mount only: later unanswered states are handled by the send path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dismissSendError = () => {
    if (sendError?.questionId) safeStore('smartwallet_dismissed_unanswered', sendError.questionId);
    setSendError(null);
  };

  // Click outside listener for more menu
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // APG menu-button keyboard model (see lib/menuNavigation): arrows /
  // Home / End move between enabled items, Escape closes and returns
  // focus to the trigger, Tab closes and moves on.
  useEffect(() => {
    if (showMoreMenu && pendingMenuFocusRef.current !== null) {
      moreMenuItemRefs.current[pendingMenuFocusRef.current]?.focus();
      pendingMenuFocusRef.current = null;
    }
  }, [showMoreMenu]);

  const handleMoreMenuKeyDown = (event: React.KeyboardEvent) => {
    const items = moreMenuItemRefs.current;
    const disabled = items.flatMap((el, i) => (el?.disabled ? [i] : []));
    const close = menuCloseAction(event.key);
    if (close && showMoreMenu) {
      if (event.key === 'Escape') event.preventDefault();
      setShowMoreMenu(false);
      if (close.refocusTrigger) moreMenuTriggerRef.current?.focus();
      return;
    }
    const current = items.findIndex((el) => el === document.activeElement);
    const next = nextMenuIndex(event.key, current, items.length, disabled);
    if (next === null) return;
    event.preventDefault();
    if (showMoreMenu) {
      items[next]?.focus();
    } else {
      pendingMenuFocusRef.current = next;
      setShowMoreMenu(true);
    }
  };

  // Track connectivity changes for the offline notice. Only real
  // transitions update state, so a flapping connection cannot thrash
  // the live region with repeated announcements.
  useEffect(() => {
    const update = (event: 'online' | 'offline') => {
      const next = onlineAfterEvent(event);
      setIsOnline(prev => (isTransition(prev, next) ? next : prev));
    };
    const onOnline = () => update('online');
    const onOffline = () => update('offline');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Speech Recognition Setup
  useEffect(() => {
    if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = false;
      recognitionRef.current.interimResults = false;
      recognitionRef.current.lang = 'en-IN';

      recognitionRef.current.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        // Append to anything already typed instead of discarding it.
        setInput(prev => (prev.trim() ? `${prev.trimEnd()} ${transcript}` : transcript));
        setIsListening(false);
      };

      recognitionRef.current.onerror = () => setIsListening(false);
      recognitionRef.current.onend = () => setIsListening(false);
    }
    return () => {
      // Never leave the microphone running after unmount.
      try { recognitionRef.current?.abort(); } catch { /* already stopped */ }
    };
  }, []);

  const toggleListening = () => {
    if (!recognitionRef.current) {
      alert("Speech recognition is not supported in this browser.");
      return;
    }
    if (isListening) {
      recognitionRef.current.stop();
    } else {
      if (navigator.vibrate) navigator.vibrate(20);
      try {
        // start() throws InvalidStateError if a previous session has not
        // fully ended yet (rapid double-tap); that must not crash the UI.
        recognitionRef.current.start();
        setIsListening(true);
      } catch {
        setIsListening(false);
      }
    }
  };

  const handleShareApp = async () => {
    const text = "Maximize your credit card rewards with smartsaving.cards! 🇮🇳💳";
    if (navigator.share) {
      try {
        await navigator.share({ title: 'smartsaving.cards', text, url: window.location.href });
      } catch (err) {}
    } else {
      try {
        await navigator.clipboard.writeText(`${text}\n${window.location.href}`);
        alert("Link copied to clipboard!");
      } catch (err) {}
    }
    setShowMoreMenu(false);
  };

  const handleTranscriptScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const near = isNearBottom(el);
    nearBottomRef.current = near;
    setShowJumpToLatest(prev => (prev === !near ? prev : !near));
  };

  const jumpToLatest = () => {
    nearBottomRef.current = true;
    setShowJumpToLatest(false);
    // User-initiated, so a glide is welcome — unless they asked their
    // system for reduced motion, in which case jump instantly.
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    messagesEndRef.current?.scrollIntoView({ behavior: scrollBehaviorFor(reduced) });
  };

  // Follow new content only while the reader is at the bottom (or just
  // sent their own question). Auto-following is an instant jump, not a
  // smooth glide: it happens on the reader's behalf, possibly many
  // screens from where they were, and smooth script scrolling ignores
  // reduced-motion CSS guards. A reader who scrolled up keeps their
  // place and gets the Jump to latest button instead.
  useEffect(() => {
    if (messages.length === 0) {
      nearBottomRef.current = true;
      setShowJumpToLatest(false);
      return;
    }
    if (shouldFollowLatest({
      nearBottom: nearBottomRef.current,
      lastRole: messages[messages.length - 1]?.role,
    })) {
      nearBottomRef.current = true;
      setShowJumpToLatest(false);
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
    } else {
      setShowJumpToLatest(true);
    }
  }, [messages, loading]);

  const handleSync = async () => {
    if (!CLOUD_SYNC_ENABLED) {
      alert("Cloud sync is turned off for now: it previously identified you by email alone, without a sign-in, which wasn't safe for your wallet data. Your cards and chats stay on this device.");
      return;
    }
    // Loaded on demand: the Supabase client is not in the initial bundle.
    let db: typeof import('./services/dbService');
    try {
      db = await import('./services/dbService');
    } catch {
      setSyncError(true);
      return;
    }
    if (!email) {
      const newEmail = prompt("Enter your email to sync data across devices:");
      if (newEmail && newEmail.includes('@')) {
        setSyncing(true);
        const data = await db.fetchUserData(newEmail);
        let pushLocal = true;
        if (data) {
          if (confirm("Found existing data in the cloud. Overwrite local data?")) {
            invalidateInFlightSend(); // a pending reply belongs to the old history
            dismissRemovedCard(); // an Undo must not resurrect a pre-overwrite card
            commitCards(sanitizeCards(data.cards));
            commitMessages(sanitizeMessages(data.messages));
            pushLocal = false; // cloud copy wins; don't overwrite it with stale local state
          } else if (!confirm("Keep this device's data and replace the cloud copy with it?")) {
            pushLocal = false;
          }
        }
        setEmail(newEmail);
        if (pushLocal) await db.syncUserData(newEmail, cardsRef.current, messagesRef.current);
        setSyncing(false);
      }
    } else {
      setSyncing(true);
      const success = await db.syncUserData(email, cardsRef.current, messagesRef.current);
      setSyncError(!success);
      setSyncing(false);
      if (success) {
        setTimeout(() => setSyncError(false), 3000);
      }
    }
  };

  const handleClearChat = () => {
    if (messages.length > 0 && confirm("Are you sure you want to clear the entire chat history?")) {
      // Drop any in-flight reply too, or it would resurrect the chat
      // the user just cleared when it lands.
      invalidateInFlightSend();
      setSendError(null);
      commitMessages([]);
      setLoading(false);
      setShowMoreMenu(false);
    }
  };

  const handleResetApp = async () => {
    const scope = email
      ? "This will permanently delete ALL cards and messages from this device AND from cloud sync. Continue?"
      : "This will permanently delete ALL cards and messages from this device. Continue?";
    if (!confirm(scope)) return;
    if (email) {
      // dbService loads on demand; a failed chunk load (offline, stale
      // tab after a redeploy) counts as "couldn't delete", same as a
      // failed delete, so the user still gets the local-only choice.
      const deleted = await import('./services/dbService')
        .then(m => m.deleteUserData(email))
        .catch(() => false);
      if (!deleted && !confirm("We couldn't delete the cloud copy (you may be offline). Reset this device anyway? The cloud copy may still exist.")) {
        return;
      }
    }
    // A reply landing after the reset must not resurrect deleted cards
    // or messages, and dictation must not refill the cleared input.
    invalidateInFlightSend();
    dismissRemovedCard(); // Undo must not resurrect a card after a reset
    try { recognitionRef.current?.abort(); } catch { /* already stopped */ }
    setIsListening(false);
    setSendError(null);
    setInput('');
    setLoading(false);
    setEmail(null);
    commitCards([]);
    commitMessages([]);
    // Remove only this app's keys (localStorage.clear() would also wipe
    // unrelated data on the origin and the user's theme choice).
    try {
      localStorage.removeItem('smartwallet_email');
      localStorage.removeItem('smartwallet_cards');
      localStorage.removeItem('smartwallet_messages');
      localStorage.removeItem('smartwallet_dismissed_unanswered');
      localStorage.removeItem('smartwallet_draft');
    } catch { /* best-effort */ }
    setShowMoreMenu(false);
  };

  // Returns false when nothing was added (empty, duplicate, wallet
  // full) so the wallet UI can say why instead of silently clearing
  // the input as if the card had been saved.
  const handleAddCard = (rawName: string): boolean => {
    const name = rawName.trim().slice(0, MAX_CARD_NAME_LENGTH);
    const current = cardsRef.current;
    if (!name || current.length >= MAX_CARDS
        || current.some(c => c.name.toLowerCase() === name.toLowerCase())) {
      return false;
    }
    const newCard: CreditCard = { id: generateId(), name };
    const next = [...current, newCard];
    commitCards(next);
    syncInBackground(next, messagesRef.current);
    return true;
  };

  // Importing a wallet backup merges into the CURRENT wallet (never
  // overwrites it); duplicates and over-cap names are skipped/counted
  // by lib/walletBackup so the wallet UI can report them honestly.
  const handleImportCards = (names: string[]): { added: number; skipped: number } => {
    const result = mergeImportedCards(cardsRef.current, names, generateId);
    if (result.added > 0) {
      commitCards(result.cards);
      syncInBackground(result.cards, messagesRef.current);
    }
    return { added: result.added, skipped: result.skipped };
  };

  const handleRemoveCard = (id: string) => {
    const { cards: updatedCards, removed } = removeCardById(cardsRef.current, id);
    if (!removed) return;
    commitCards(updatedCards);
    syncInBackground(updatedCards, messagesRef.current);
    setRemovedCard(removed);
    armUndoTimer();
  };

  const handleUndoRemoveCard = () => {
    if (!removedCard) return;
    const result = restoreRemovedCard(cardsRef.current, removedCard, MAX_CARDS);
    if (result.restored) {
      commitCards(result.cards);
      syncInBackground(result.cards, messagesRef.current);
      dismissRemovedCard();
    } else if (result.reason === 'duplicate') {
      dismissRemovedCard(); // already back in the wallet; nothing to do
    } else {
      // Wallet filled up meanwhile: keep the offer (and restart its
      // window) so removing another card still leaves Undo reachable.
      armUndoTimer();
    }
  };

  const handleSendMessage = async (overrideText?: string, opts?: { appendUserMessage?: boolean; questionId?: string }) => {
    // One question at a time: Enter, quick actions and the empty-state
    // prompts can otherwise fire parallel sends whose stale cards/messages
    // closures overwrite each other's results.
    if (sendingRef.current) return;
    const textToSend = (overrideText || input).trim();
    if (!textToSend) return;
    if (textToSend.length > MAX_MESSAGE_LENGTH) {
      // The server rejects longer questions; say so plainly and keep the
      // text in the box instead of clearing it behind a generic error.
      alert(`Please shorten your question to ${MAX_MESSAGE_LENGTH} characters or less (currently ${textToSend.length}).`);
      return;
    }

    if (navigator.vibrate) navigator.vibrate(10);
    setShowMobileWallet(false);
    preloadChatMessage(); // ready to render the question + reply

    const userMsg: ChatMessageType = {
      id: generateId(),
      role: 'user',
      text: textToSend,
      timestamp: new Date().toISOString()
    };

    sendingRef.current = true;
    stopRequestedRef.current = false;
    setSendError(null);
    if (opts?.appendUserMessage !== false) {
      commitMessages([...messagesRef.current, userMsg]);
    }
    // Only sending the composer's own text empties it (and the saved
    // draft). A quick-action chip or a Try-again retry must not wipe a
    // half-typed next question. A failed typed send loses nothing: the
    // question stays in the chat with an exact-retry banner.
    if (sendClearsComposer(overrideText)) setInput('');
    setLoading(true);
    const epoch = epochRef.current;
    const abortController = new AbortController();
    sendAbortRef.current = abortController;

    try {
      const response = await sendMessageToAdvisor(cardsRef.current, userMsg.text, abortController.signal);

      // Clear Chat / Reset App / cloud overwrite happened while waiting:
      // this reply belongs to history the user already wiped. Drop it
      // (and its auto-detected cards) instead of resurrecting them.
      if (epochRef.current !== epoch) return;

      // Auto-add cards the AI detects, merging into the CURRENT wallet:
      // cards added or removed during the wait must not be clobbered by
      // the wallet as it was when the question was sent.
      const nextCards = mergeExtractedCards(
        cardsRef.current,
        response.extractedCards ?? [],
        generateId,
      );
      if (nextCards !== cardsRef.current) commitCards(nextCards);

      const botMsg: ChatMessageType = {
        id: generateId(),
        role: 'assistant',
        text: response.responseText,
        recommendation: response.recommendation,
        sources: response.sources,
        timestamp: new Date().toISOString()
      };

      const nextMessages = [...messagesRef.current, botMsg];
      commitMessages(nextMessages);
      setReplyAnnouncement(replyAnnouncementFor(botMsg));
      syncInBackground(nextCards, nextMessages);
    } catch (err) {
      // Clear/Reset during the wait already dropped this question; a
      // genuine failure offers an exact retry instead of persisting a
      // fake assistant answer and forcing the user to retype.
      if (epochRef.current === epoch) {
        setSendError({
          question: textToSend,
          questionId: opts?.questionId ?? userMsg.id,
          // A user stop is not an error: say what happened and offer
          // the same exact retry (no duplicate user message) instead
          // of blaming the connection.
          message: stopRequestedRef.current
            ? "You stopped that question before it was answered."
            : !initialOnline(navigator.onLine)
              ? OFFLINE_SEND_ERROR
              : err instanceof AdvisorError
              ? err.message
              : "I'm having a temporary connection issue. Please try your request again in a few seconds.",
        });
      }
    } finally {
      sendingRef.current = false;
      if (sendAbortRef.current === abortController) sendAbortRef.current = null;
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-[100dvh] bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100 overflow-hidden w-full relative touch-none transition-colors duration-300">
      {/* Skip link (WCAG 2.4.1): first focusable element, off-screen
          until keyboard focus, so keyboard users can bypass the header
          and wallet sidebar straight to the chat. Never display:none,
          which would remove it from the tab order. */}
      <a
        href="#main-content"
        className="absolute -top-16 left-3 z-[70] px-4 py-2 rounded-lg bg-white dark:bg-gray-900 text-sm font-bold shadow-lg border border-gray-200 dark:border-gray-700 transition-all focus:top-3 focus:bg-indigo-600 focus:text-white focus:outline-none focus:ring-2 focus:ring-indigo-400"
      >
        Skip to main content
      </a>
      <header className="bg-white/80 dark:bg-gray-900/50 backdrop-blur-md border-b border-gray-200 dark:border-gray-800 p-3 md:p-4 flex items-center justify-between shrink-0 z-50 h-16">
        <div className="flex items-center gap-2">
          <button
            ref={walletTriggerRef}
            onClick={() => setShowMobileWallet(true)}
            aria-label="Open my wallet"
            aria-haspopup="dialog"
            aria-expanded={showMobileWallet}
            className="md:hidden p-2 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg active:scale-95 transition-all"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <div className="bg-indigo-600 p-1.5 rounded-lg shadow-lg shadow-indigo-500/20">
              <ShoppingBag className="w-4 h-4 text-white" />
            </div>
            <h1 className="text-base md:text-lg font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-600 to-purple-600 dark:from-indigo-400 dark:to-purple-400 truncate">
              smartsaving
            </h1>
          </div>
        </div>
        
        <div className="flex items-center gap-1.5 md:gap-3">
          <button 
            onClick={handleSync} 
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-all active:scale-95 ${
              email 
                ? (syncError ? 'bg-red-50 text-red-600 dark:bg-red-900/20' : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/20') 
                : 'bg-gray-100 dark:bg-gray-800 text-gray-500 hover:bg-gray-200'
            }`}
          >
            {syncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : email ? (
              syncError ? <WifiOff className="w-3.5 h-3.5" /> : <CloudCheck className="w-3.5 h-3.5" />
            ) : (
              <CloudOff className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">{!CLOUD_SYNC_ENABLED ? 'Sync off' : email ? (syncError ? 'Failed' : 'Synced') : 'Sync'}</span>
          </button>

          <div className="relative" ref={moreMenuRef}>
            <button
              ref={moreMenuTriggerRef}
              onClick={() => setShowMoreMenu(!showMoreMenu)}
              onKeyDown={handleMoreMenuKeyDown}
              aria-label="More options"
              aria-haspopup="menu"
              aria-expanded={showMoreMenu}
              aria-controls={showMoreMenu ? 'more-options-menu' : undefined}
              className="p-2 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg active:scale-95 transition-all"
            >
              <MoreVertical className="w-5 h-5" />
            </button>
            {showMoreMenu && (
              <div id="more-options-menu" role="menu" aria-label="More options" onKeyDown={handleMoreMenuKeyDown} className="absolute right-0 mt-2 w-48 bg-white dark:bg-gray-900 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-800 py-2 animate-in fade-in zoom-in-95 duration-100 z-[60]">
                <button 
                  ref={(el) => { moreMenuItemRefs.current[0] = el; }} role="menuitem" onClick={toggleTheme} 
                  className="w-full text-left px-4 py-3 text-sm flex items-center gap-3 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4 text-indigo-500" />}
                  <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
                </button>
                <button 
                  ref={(el) => { moreMenuItemRefs.current[1] = el; }} role="menuitem" onClick={handleShareApp} 
                  className="w-full text-left px-4 py-3 text-sm flex items-center gap-3 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                >
                  <Share2 className="w-4 h-4 text-indigo-500" />
                  <span>Share App</span>
                </button>
                <div className="h-px bg-gray-100 dark:bg-gray-800 my-1" />
                <button 
                  ref={(el) => { moreMenuItemRefs.current[2] = el; }} role="menuitem" onClick={handleClearChat} 
                  disabled={messages.length === 0}
                  className="w-full text-left px-4 py-3 text-sm flex items-center gap-3 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors disabled:opacity-30"
                >
                  <RotateCcw className="w-4 h-4 text-orange-500" />
                  <span>Clear Chat</span>
                </button>
                <button 
                  ref={(el) => { moreMenuItemRefs.current[3] = el; }} role="menuitem" onClick={handleResetApp} 
                  className="w-full text-left px-4 py-3 text-sm flex items-center gap-3 hover:bg-red-50 dark:hover:bg-red-900/10 text-red-600 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Reset App</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden relative w-full">
        {/* Desktop Sidebar */}
        <aside className="hidden md:block w-80 lg:w-96 bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 p-6 overflow-y-auto custom-scrollbar">
          <CardWallet cards={cards} onAddCard={handleAddCard} onRemoveCard={handleRemoveCard} onImportCards={handleImportCards} />
          <div className="mt-8 p-4 bg-indigo-50 dark:bg-indigo-900/20 rounded-2xl border border-indigo-100 dark:border-indigo-800/50">
            <h3 className="text-xs font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-2">How it works</h3>
            <p className="text-[11px] leading-relaxed text-indigo-900/70 dark:text-indigo-300/60 font-medium">
              Ask about a store or purchase and the AI estimates which card from your wallet may save you the most, based on known offers and reward rates. Offers change often — always confirm the final discount before you pay.
            </p>
          </div>
        </aside>

        {/* Mobile Sidebar (Drawer) */}
        {showMobileWallet && (
          <div className="absolute inset-0 z-[60] md:hidden">
            <div className="absolute inset-0 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200" onClick={closeMobileWallet} />
            <div
              ref={walletDrawerRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="mobile-wallet-title"
              onKeyDown={handleWalletDrawerKeyDown}
              className="absolute top-0 left-0 bottom-0 w-[85%] max-w-sm bg-white dark:bg-gray-900 shadow-2xl animate-in slide-in-from-left duration-300 flex flex-col"
            >
              <div className="flex justify-between items-center p-6 border-b border-gray-100 dark:border-gray-800">
                <h2 id="mobile-wallet-title" className="text-lg font-bold">My Wallet</h2>
                <button ref={walletCloseRef} onClick={closeMobileWallet} aria-label="Close my wallet" className="p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg">
                  <X className="w-6 h-6" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
                <CardWallet cards={cards} onAddCard={handleAddCard} onRemoveCard={handleRemoveCard} onImportCards={handleImportCards} />
              </div>
            </div>
          </div>
        )}

        {/* Chat Main Area */}
        <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col relative w-full overflow-hidden bg-gray-50 dark:bg-gray-950 outline-none">
          <div className="relative flex-1 flex flex-col min-h-0">
          <div ref={scrollContainerRef} onScroll={handleTranscriptScroll} className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4 overscroll-contain custom-scrollbar">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-8 opacity-60">
                <div className="bg-indigo-100 dark:bg-indigo-900/30 p-6 rounded-3xl mb-6">
                  <ShoppingBag className="w-16 h-16 text-indigo-500 animate-bounce" />
                </div>
                <h2 className="text-2xl font-black mb-2 tracking-tight">Ready to save?</h2>
                <p className="text-sm max-w-xs mb-8 font-medium">Mention what you're buying (e.g., "iPhone 15 on Flipkart") and I'll find the best card for you.</p>
                <div className="grid grid-cols-1 gap-3 w-full max-w-xs">
                  <button onClick={() => handleSendMessage("Best card for Amazon shopping today?")} className="bg-white dark:bg-gray-800 p-4 rounded-2xl text-xs font-bold shadow-sm border border-gray-200 dark:border-gray-700 text-left hover:border-indigo-500 transition-all active:scale-95">
                    "Best card for Amazon today?"
                  </button>
                  <button onClick={() => handleSendMessage("How can I save on flight bookings?")} className="bg-white dark:bg-gray-800 p-4 rounded-2xl text-xs font-bold shadow-sm border border-gray-200 dark:border-gray-700 text-left hover:border-indigo-500 transition-all active:scale-95">
                    "Save on flight bookings?"
                  </button>
                </div>
              </div>
            ) : (
              <div className="max-w-4xl mx-auto w-full">
                <ErrorBoundary>
                  <Suspense fallback={
                    <div role="status" aria-label="Loading messages" className="flex items-center gap-2 p-4 bg-white dark:bg-gray-800/40 rounded-2xl w-fit border border-gray-100 dark:border-transparent animate-pulse ml-2">
                      <div className="w-2 h-2 bg-indigo-600 rounded-full animate-bounce" />
                      <div className="w-2 h-2 bg-indigo-600 rounded-full animate-bounce [animation-delay:-0.15s]" />
                      <div className="w-2 h-2 bg-indigo-600 rounded-full animate-bounce [animation-delay:-0.3s]" />
                    </div>
                  }>
                    {messages.map((msg) => (
                      <ChatMessage key={msg.id} message={msg} />
                    ))}
                  </Suspense>
                </ErrorBoundary>
                {loading && (
                  <div role="status" aria-label="Checking which card saves you the most" className="flex items-center gap-2 p-4 bg-white dark:bg-gray-800/40 rounded-2xl w-fit border border-gray-100 dark:border-transparent animate-pulse ml-2">
                    <div className="w-2 h-2 bg-indigo-600 rounded-full animate-bounce" />
                    <div className="w-2 h-2 bg-indigo-600 rounded-full animate-bounce [animation-delay:-0.15s]" />
                    <div className="w-2 h-2 bg-indigo-600 rounded-full animate-bounce [animation-delay:-0.3s]" />
                    <span className="text-xs font-medium text-gray-500 dark:text-gray-400">Checking offers…</span>
                  </div>
                )}
                <div ref={messagesEndRef} className="h-4" />
              </div>
            )}
          </div>
          {showJumpToLatest && messages.length > 0 && (
            <button
              type="button"
              onClick={jumpToLatest}
              aria-label="Jump to latest message"
              className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-3.5 py-2 rounded-full shadow-lg shadow-indigo-600/30 active:scale-95 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-950"
            >
              <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
              Jump to latest
            </button>
          )}
          </div>

          {/* Input Bar Section */}
          <div className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(0,0,0,0.03)]">
            <div className="max-w-4xl mx-auto">
              {!isOnline && (
                <div role="status" aria-live="polite" className="flex items-center gap-2 mb-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 text-xs font-medium text-amber-800 dark:text-amber-200">
                  <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{OFFLINE_NOTICE}</span>
                </div>
              )}
              {sendError && (
                <div role="alert" className="flex flex-wrap items-center gap-2 mb-2 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/50 text-xs font-medium text-red-700 dark:text-red-300">
                  <span className="flex-1 min-w-[12rem]">{sendError.message}</span>
                  <button
                    onClick={() => handleSendMessage(sendError.question, { appendUserMessage: false, questionId: sendError.questionId })}
                    disabled={loading}
                    className="px-3 py-1.5 rounded-full bg-red-600 text-white font-bold hover:bg-red-700 disabled:opacity-50 active:scale-95 transition-all"
                  >
                    Try again
                  </button>
                  <button
                    onClick={dismissSendError}
                    disabled={loading}
                    className="px-3 py-1.5 rounded-full border border-red-300 dark:border-red-700 font-bold hover:bg-red-100 dark:hover:bg-red-900/40 disabled:opacity-50 active:scale-95 transition-all"
                  >
                    Dismiss
                  </button>
                </div>
              )}
              <QuickActions onSelect={(q) => handleSendMessage(q)} disabled={loading} />
              <div className="flex items-end gap-2 mt-2">
                <div className="flex-1 bg-gray-100 dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 flex items-center focus-within:ring-2 ring-indigo-500/50 focus-within:border-transparent transition-all">
                  <textarea
                    ref={composerRef}
                    value={input}
                    onFocus={preloadChatMessage}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      // Enter during IME composition confirms the composed
                      // text; it must not send the half-written question.
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleSendMessage();
                      }
                    }}
                    aria-label="What are you planning to buy?"
                    aria-describedby="composer-limit"
                    maxLength={MAX_MESSAGE_LENGTH}
                    placeholder="What are you planning to buy?"
                    className="w-full bg-transparent border-none text-base p-4 focus:ring-0 resize-none max-h-32 min-h-[56px] custom-scrollbar"
                    rows={1}
                  />
                  <button 
                    onClick={toggleListening} 
                    className={`p-3 mr-1 rounded-xl transition-all active:scale-90 ${isListening ? 'text-red-500 animate-pulse bg-red-50 dark:bg-red-900/20' : 'text-gray-400 hover:text-indigo-600'}`}
                    aria-label={isListening ? "Stop voice input" : "Voice input"}
                    aria-pressed={isListening}
                    title="Voice input"
                  >
                    {isListening ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                  </button>
                </div>
                {loading ? (
                  // An answer can take over a minute (the server may
                  // retry Gemini once). Stop takes Send's slot so the
                  // user is never trapped waiting on a question they
                  // no longer want answered; the question itself stays
                  // in the chat with a Try again option.
                  <button
                    onClick={handleStopSending}
                    aria-label="Stop waiting for the answer"
                    title="Stop"
                    className="bg-red-600 hover:bg-red-700 text-white rounded-2xl w-14 h-14 flex items-center justify-center shadow-lg shadow-red-600/30 active:scale-95 transition-all shrink-0"
                  >
                    <Square className="w-6 h-6 fill-current" />
                  </button>
                ) : (
                  <button
                    onClick={() => handleSendMessage()}
                    aria-label="Send question"
                    disabled={!input.trim()}
                    className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-2xl w-14 h-14 flex items-center justify-center shadow-lg shadow-indigo-600/30 active:scale-95 transition-all shrink-0"
                  >
                    <Send className="w-6 h-6" />
                  </button>
                )}
              </div>
              {/* Always in the DOM (visually hidden until the warning
                  zone) so the textarea's aria-describedby announces the
                  limit on focus and the polite live region is present
                  before its first update — a live region mounted only
                  when the counter appears is often never announced. */}
              <p
                id="composer-limit"
                className={composerLimit.showCounter ? "text-[10px] text-right text-gray-400 mt-1 font-medium" : "sr-only"}
                aria-live="polite"
              >
                {composerLimit.showCounter && <span aria-hidden="true">{composerLimit.counterText} </span>}
                <span className={composerLimit.showCounter ? "sr-only" : undefined}>{composerLimit.hint}</span>
              </p>
              <p className="text-[9px] text-center text-gray-400 mt-2 font-medium">
                smartsaving uses AI to estimate the best card for you. Offers change — please verify before paying.
              </p>
              <nav aria-label="Legal" className="flex justify-center gap-4 mt-1 text-[11px] font-medium text-gray-400">
                <a href="/privacy.html" className="hover:text-indigo-500 underline-offset-2 hover:underline">Privacy</a>
                <a href="/terms.html" className="hover:text-indigo-500 underline-offset-2 hover:underline">Terms</a>
              </nav>
            </div>
          </div>
        </main>
      </div>

      {/* Dedicated polite live region for finished replies. Always
          mounted (a region inserted together with its first message
          is often missed); the keyed span is replaced per reply so
          identical wording announces again. Visually hidden — sighted
          users see the answer itself arrive. */}
      <div role="status" aria-live="polite" className="sr-only">
        {replyAnnouncement && <span key={replyAnnouncement.key}>{replyAnnouncement.text}</span>}
      </div>

      {/* Undo for the last card removal. Fixed (and above the mobile
          wallet drawer) so it is reachable wherever the card was
          removed from; hover/focus pauses the auto-dismiss. */}
      {removedCard && (
        <div
          role="status"
          aria-live="polite"
          onMouseEnter={stopUndoTimer}
          onMouseLeave={armUndoTimer}
          onFocus={stopUndoTimer}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) armUndoTimer(); }}
          className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[70] flex items-center gap-3 max-w-[calc(100vw-2rem)] bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 text-sm font-medium pl-4 pr-2 py-2 rounded-full shadow-2xl"
        >
          <span className="truncate">Removed {removedCard.card.name}</span>
          <button
            type="button"
            onClick={handleUndoRemoveCard}
            aria-label={`Undo removal of ${removedCard.card.name}`}
            className="shrink-0 px-3 py-1.5 rounded-full font-bold text-indigo-300 dark:text-indigo-700 hover:bg-white/10 dark:hover:bg-gray-900/10 active:scale-95 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            Undo
          </button>
          <button
            type="button"
            onClick={dismissRemovedCard}
            aria-label="Dismiss"
            className="shrink-0 p-1.5 rounded-full opacity-70 hover:opacity-100 hover:bg-white/10 dark:hover:bg-gray-900/10 active:scale-95 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
