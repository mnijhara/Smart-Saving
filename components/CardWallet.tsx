import React, { useState, useRef, useEffect } from 'react';
import { CreditCard, PRESET_CARDS } from '../types';
import { MAX_CARD_NAME_LENGTH, MAX_CARDS } from '../lib/sanitize';
import { filterPresetCards } from '../lib/cardSearch';
import { inputErrorAria } from '../lib/formError';
import {
  MAX_WALLET_BACKUP_CHARS,
  parseWalletBackup,
  serializeWalletBackup,
  walletBackupFileName,
} from '../lib/walletBackup';
import { Plus, Trash2, CreditCard as CardIcon, Wallet, Download, Upload } from 'lucide-react';

interface CardWalletProps {
  cards: CreditCard[];
  /** Returns false when the card was not added (duplicate / wallet full). */
  onAddCard: (name: string) => boolean;
  onRemoveCard: (id: string) => void;
  /** Merges imported backup names into the wallet; reports added/skipped. */
  onImportCards: (names: string[]) => { added: number; skipped: number };
}

const CardWallet: React.FC<CardWalletProps> = ({ cards, onAddCard, onRemoveCard, onImportCards }) => {
  const [newCardName, setNewCardName] = useState('');
  const [showPresets, setShowPresets] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  // True only when the feedback is an error in the card-name input
  // itself (duplicate / wallet full), so the input can report
  // aria-invalid + aria-describedby; backup results are status only.
  const [feedbackIsInputError, setFeedbackIsInputError] = useState(false);
  const showFeedback = (text: string | null, inputError = false) => {
    setFeedback(text);
    setFeedbackIsInputError(inputError);
  };
  const containerRef = useRef<HTMLDivElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setShowPresets(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // A rejected add (duplicate, wallet full) must say so and keep the
  // typed name; silently clearing the input looked like a successful
  // save for a card that never entered the wallet.
  const explainRejection = (name: string) => {
    showFeedback(
      cards.some(c => c.name.toLowerCase() === name.trim().toLowerCase())
        ? 'That card is already in your wallet.'
        : cards.length >= MAX_CARDS
          ? `Your wallet is full (${MAX_CARDS} cards). Remove one to add another.`
          : 'That card could not be added.',
      true,
    );
  };

  const handleAdd = () => {
    if (!newCardName.trim()) return;
    if (onAddCard(newCardName.trim())) {
      setNewCardName('');
      setShowPresets(false);
      showFeedback(null);
    } else {
      explainRejection(newCardName);
    }
  };

  const handleSelectPreset = (name: string) => {
    if (onAddCard(name)) {
      setShowPresets(false);
      setNewCardName('');
      showFeedback(null);
    } else {
      explainRejection(name);
    }
  };

  // The wallet lives only on this device (cloud sync is off), so a
  // backup file is the way to survive a phone switch or cleared site
  // data. Export downloads card names only; import merges, never
  // overwrites, and says exactly what was added or skipped.
  const handleExportBackup = () => {
    try {
      const now = new Date();
      const blob = new Blob([serializeWalletBackup(cards, now)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = walletBackupFileName(now);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showFeedback(`Backup downloaded (${cards.length} card${cards.length === 1 ? '' : 's'}). Keep it somewhere safe.`);
    } catch {
      showFeedback('That backup could not be downloaded in this browser.');
    }
  };

  const handleImportBackup = async (file: File) => {
    // Size first: an oversized file is refused before it is read.
    if (file.size > MAX_WALLET_BACKUP_CHARS) {
      showFeedback('That file is too large to be a wallet backup.');
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      showFeedback('That file could not be read.');
      return;
    }
    const parsed = parseWalletBackup(text);
    if (!parsed.ok) {
      showFeedback(
        parsed.reason === 'empty'
          ? 'That backup has no cards in it.'
          : 'That file is not a smartsaving wallet backup.',
      );
      return;
    }
    const { added, skipped } = onImportCards(parsed.names);
    showFeedback(
      added > 0
        ? `Imported ${added} card${added === 1 ? '' : 's'}${skipped > 0 ? `; ${skipped} skipped (already in your wallet or wallet full)` : ''}.`
        : 'Nothing imported — those cards are already in your wallet, or it is full.',
    );
  };

  const getCardStyle = (name: string) => {
    const hash = name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
    const hues = [
      'from-blue-600 to-blue-800',
      'from-purple-600 to-purple-800',
      'from-emerald-600 to-emerald-800',
      'from-amber-600 to-amber-800',
      'from-rose-600 to-rose-800',
      'from-slate-600 to-slate-800',
      'from-indigo-600 to-indigo-800'
    ];
    return hues[hash % hues.length];
  };

  const suggestions = filterPresetCards(PRESET_CARDS, newCardName, cards.map(c => c.name));

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-sm dark:shadow-lg border border-gray-200 dark:border-gray-700 transition-colors duration-300" ref={containerRef}>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-semibold flex items-center gap-2 text-gray-900 dark:text-white">
          <Wallet className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          My Wallet
        </h2>
        <span className="text-sm text-gray-500 dark:text-gray-400 font-medium">{cards.length} cards</span>
      </div>

      {/* Card List */}
      <div className="space-y-3 mb-6 max-h-[300px] overflow-y-auto pr-2 custom-scrollbar">
        {cards.length === 0 ? (
          <div className="text-center py-8 text-gray-500 dark:text-gray-500 border-2 border-dashed border-gray-300 dark:border-gray-700 rounded-lg">
            <p className="text-sm font-medium">No cards added yet.</p>
            <p className="text-xs mt-1 opacity-60">Add your credit cards to start saving.</p>
          </div>
        ) : (
          cards.map((card) => (
            <div 
              key={card.id} 
              className={`relative group overflow-hidden rounded-lg p-4 bg-gradient-to-br ${getCardStyle(card.name)} shadow-md transition-all hover:translate-y-[-2px]`}
            >
              <div className="flex justify-between items-start z-10 relative">
                <div className="flex flex-col">
                  <span className="text-[9px] text-white/60 uppercase tracking-widest font-black">Saved Card</span>
                  <span className="text-base font-bold text-white mt-1 leading-tight">{card.name}</span>
                </div>
                <button
                  onClick={() => onRemoveCard(card.id)}
                  aria-label={`Remove ${card.name} from wallet`}
                  className="text-white/60 hover:text-white p-1 rounded-md hover:bg-white/10 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <CardIcon className="absolute bottom-[-10px] right-[-10px] w-20 h-20 text-white/5 rotate-[-15deg]" />
            </div>
          ))
        )}
      </div>

      {/* Add Card Input */}
      <div className="relative">
        <div className="flex gap-2 relative z-20">
          <div className="relative flex-1">
            <input
              type="text"
              value={newCardName}
              onChange={(e) => { setNewCardName(e.target.value); showFeedback(null); setShowPresets(true); }}
              placeholder="e.g. HDFC Infinia"
              aria-label="Card name to add to your wallet"
              {...inputErrorAria(feedback !== null, feedbackIsInputError, 'wallet-feedback')}
              maxLength={MAX_CARD_NAME_LENGTH}
              className="w-full bg-gray-100 dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-lg py-2.5 px-4 text-base text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all"
              onKeyDown={(e) => {
                // Enter during IME composition confirms composed text.
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleAdd();
                // First Escape closes the preset list only; a second
                // one (list already closed) reaches the mobile drawer.
                if (e.key === 'Escape' && showPresets) { e.stopPropagation(); setShowPresets(false); }
              }}
              onFocus={() => setShowPresets(true)}
            />
            {showPresets && suggestions.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl z-50 max-h-48 overflow-y-auto overflow-x-hidden p-1 backdrop-blur-xl">
                <div className="px-3 py-2 text-[10px] text-gray-500 font-black uppercase tracking-[0.2em]">{newCardName.trim() ? 'Matching Cards' : 'Popular Options'}</div>
                {/* Filtered by the typed text (lib/cardSearch.ts); cards
                    already in the wallet under any casing are excluded,
                    matching the add-time duplicate check. */}
                {suggestions.map(preset => (
                  <button
                    key={preset}
                    onClick={() => handleSelectPreset(preset)}
                    className="w-full text-left px-3 py-2.5 text-xs text-gray-700 dark:text-gray-300 hover:bg-indigo-50 dark:hover:bg-indigo-600 hover:text-indigo-700 dark:hover:text-white rounded-lg transition-all"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            onClick={handleAdd}
            disabled={!newCardName.trim()}
            aria-label="Add card to wallet"
            className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-30 disabled:grayscale text-white px-4 rounded-lg font-bold transition-all flex items-center justify-center shrink-0"
          >
            <Plus className="w-5 h-5" />
          </button>
        </div>
        {feedback && (
          <p id="wallet-feedback" role="status" aria-live="polite" className="text-xs font-medium text-amber-600 dark:text-amber-400 mt-2">
            {feedback}
          </p>
        )}
      </div>

      {/* Backup: export/import card names as a JSON file. */}
      <div className="mt-5 pt-4 border-t border-gray-200 dark:border-gray-700">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleExportBackup}
            disabled={cards.length === 0}
            className="flex-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-400 disabled:opacity-40 disabled:cursor-not-allowed active:scale-95 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export backup
          </button>
          <button
            type="button"
            onClick={() => backupInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-400 active:scale-95 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            Import backup
          </button>
          <input
            ref={backupInputRef}
            type="file"
            accept=".json,application/json"
            aria-label="Choose a wallet backup file to import"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              // Reset so choosing the same file again still fires.
              e.target.value = '';
              if (file) void handleImportBackup(file);
            }}
          />
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-2 leading-relaxed">
          Your wallet is stored only on this device. Export a backup (card names only) before switching phones; importing merges into this wallet.
        </p>
      </div>
    </div>
  );
};

export default CardWallet;