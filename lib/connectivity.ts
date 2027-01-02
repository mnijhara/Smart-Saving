// Connectivity is a hint, not a verdict: navigator.onLine === false is
// reliable (no network interface up), but true only means "connected to
// some network" — a captive portal or dead uplink still reports true.
// So this module only drives an honest offline notice and a clearer
// failure message; it never disables sending, because a wrong "offline"
// must not discard a question that would have gone through.

export type ConnectivityEvent = 'online' | 'offline';

/** Initial state on load (events do not fire for the starting state). */
export function initialOnline(onLine: boolean | undefined): boolean {
  // Unknown (very old browser / non-browser) is treated as online so we
  // never show a false offline warning.
  return onLine !== false;
}

/** State after an online/offline event; the event name is authoritative. */
export function onlineAfterEvent(event: ConnectivityEvent): boolean {
  return event === 'online';
}

/** Only announce real transitions, so flapping cannot spam a live region. */
export function isTransition(prev: boolean, next: boolean): boolean {
  return prev !== next;
}

export const OFFLINE_NOTICE =
  "You're offline. Your wallet and chats are saved on this device, but answers need a connection — you can keep typing and send when you're back.";

export const OFFLINE_SEND_ERROR =
  "You're offline, so that question couldn't be sent. It stays here — try again when you're back online.";
