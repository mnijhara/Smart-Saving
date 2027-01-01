import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  failed: boolean;
}

/**
 * Keeps a rendering failure (e.g. the lazily loaded chat-message chunk
 * 404ing after a redeploy, while an old tab is still open) from
 * white-screening the whole app. The header, wallet and input stay
 * usable; only the wrapped area is replaced, with a reload to pick up
 * the current deploy. Error details are never shown to the user.
 */
class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('Chat display failed:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="p-4 bg-white dark:bg-gray-800/40 rounded-2xl border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-300"
      >
        <p className="font-medium">Your messages couldn't be displayed.</p>
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          Your wallet and saved chats are still on this device. Reloading
          usually fixes this, especially after an update.
        </p>
        <button
          onClick={() => window.location.reload()}
          className="mt-3 px-3 py-1.5 rounded-full bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 active:scale-95 transition-all"
        >
          Reload
        </button>
      </div>
    );
  }
}

export default ErrorBoundary;
