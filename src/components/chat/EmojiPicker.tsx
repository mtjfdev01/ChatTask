import React, { useMemo, useState } from 'react';
import { Search, Clock, Smile, Hand, Heart, Briefcase, Sparkles } from 'lucide-react';

interface EmojiEntry {
  emoji: string;
  keywords: string;
}

interface EmojiCategory {
  id: string;
  label: string;
  icon: React.ReactNode;
  items: EmojiEntry[];
}

const RECENT_STORAGE_KEY = 'chattask_recent_emojis';
const DEFAULT_RECENT = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '✅'];

const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: <Smile className="w-3.5 h-3.5" />,
    items: [
      { emoji: '😀', keywords: 'grin happy smile' },
      { emoji: '😃', keywords: 'happy smile joy' },
      { emoji: '😄', keywords: 'laugh happy smile' },
      { emoji: '😁', keywords: 'grin teeth happy' },
      { emoji: '😅', keywords: 'sweat laugh nervous' },
      { emoji: '😂', keywords: 'laugh cry tears joy lol' },
      { emoji: '🤣', keywords: 'rofl laugh floor' },
      { emoji: '😊', keywords: 'blush smile warm' },
      { emoji: '😇', keywords: 'angel halo innocent' },
      { emoji: '🙂', keywords: 'slight smile ok' },
      { emoji: '😉', keywords: 'wink' },
      { emoji: '😍', keywords: 'love heart eyes' },
      { emoji: '🥰', keywords: 'love hearts adore' },
      { emoji: '😘', keywords: 'kiss love' },
      { emoji: '😋', keywords: 'yum delicious' },
      { emoji: '😎', keywords: 'cool sunglasses' },
      { emoji: '🤩', keywords: 'star struck excited' },
      { emoji: '🥳', keywords: 'party celebrate' },
      { emoji: '🤔', keywords: 'think hmm' },
      { emoji: '🤨', keywords: 'skeptical eyebrow' },
      { emoji: '😐', keywords: 'neutral meh' },
      { emoji: '🙄', keywords: 'eyeroll whatever' },
      { emoji: '😮', keywords: 'wow surprised open' },
      { emoji: '😲', keywords: 'shocked amazed' },
      { emoji: '😢', keywords: 'sad cry tear' },
      { emoji: '😭', keywords: 'sob cry sad' },
      { emoji: '😤', keywords: 'frustrated hmph' },
      { emoji: '😡', keywords: 'angry mad' },
      { emoji: '🤯', keywords: 'mind blown' },
      { emoji: '😴', keywords: 'sleep tired' },
      { emoji: '😷', keywords: 'mask sick' },
      { emoji: '🤒', keywords: 'sick fever' },
    ],
  },
  {
    id: 'gestures',
    label: 'Gestures',
    icon: <Hand className="w-3.5 h-3.5" />,
    items: [
      { emoji: '👍', keywords: 'thumbs up ok like yes approve' },
      { emoji: '👎', keywords: 'thumbs down dislike no' },
      { emoji: '👏', keywords: 'clap applause bravo' },
      { emoji: '🙌', keywords: 'hands praise celebrate' },
      { emoji: '🙏', keywords: 'pray thanks please namaste' },
      { emoji: '🤝', keywords: 'handshake deal agree' },
      { emoji: '👌', keywords: 'ok perfect' },
      { emoji: '✌️', keywords: 'peace victory' },
      { emoji: '🤞', keywords: 'fingers crossed luck' },
      { emoji: '💪', keywords: 'strong muscle power' },
      { emoji: '👋', keywords: 'wave hello bye' },
      { emoji: '☝️', keywords: 'point up' },
      { emoji: '👀', keywords: 'eyes look watching' },
      { emoji: '🫡', keywords: 'salute sir' },
    ],
  },
  {
    id: 'hearts',
    label: 'Hearts',
    icon: <Heart className="w-3.5 h-3.5" />,
    items: [
      { emoji: '❤️', keywords: 'red heart love' },
      { emoji: '🧡', keywords: 'orange heart' },
      { emoji: '💛', keywords: 'yellow heart' },
      { emoji: '💚', keywords: 'green heart' },
      { emoji: '💙', keywords: 'blue heart' },
      { emoji: '💜', keywords: 'purple heart' },
      { emoji: '🤍', keywords: 'white heart' },
      { emoji: '💔', keywords: 'broken heart' },
      { emoji: '💖', keywords: 'sparkling heart' },
      { emoji: '💯', keywords: '100 hundred perfect' },
      { emoji: '🔥', keywords: 'fire hot lit' },
      { emoji: '✨', keywords: 'sparkles shine' },
      { emoji: '🎉', keywords: 'party tada celebrate' },
      { emoji: '🏆', keywords: 'trophy win award' },
    ],
  },
  {
    id: 'work',
    label: 'Work',
    icon: <Briefcase className="w-3.5 h-3.5" />,
    items: [
      { emoji: '✅', keywords: 'check done complete approved' },
      { emoji: '❌', keywords: 'cross x cancel wrong' },
      { emoji: '⚠️', keywords: 'warning alert' },
      { emoji: '📌', keywords: 'pin important' },
      { emoji: '📎', keywords: 'paperclip attach' },
      { emoji: '📝', keywords: 'memo note write' },
      { emoji: '📋', keywords: 'clipboard checklist task' },
      { emoji: '📅', keywords: 'calendar date schedule' },
      { emoji: '⏰', keywords: 'alarm clock time deadline' },
      { emoji: '🚀', keywords: 'rocket launch fast' },
      { emoji: '💡', keywords: 'idea bulb' },
      { emoji: '🔒', keywords: 'lock secure' },
      { emoji: '📞', keywords: 'phone call' },
      { emoji: '💻', keywords: 'laptop computer' },
      { emoji: '📊', keywords: 'chart report' },
      { emoji: '💰', keywords: 'money bag finance' },
    ],
  },
  {
    id: 'symbols',
    label: 'Symbols',
    icon: <Sparkles className="w-3.5 h-3.5" />,
    items: [
      { emoji: '⭐', keywords: 'star' },
      { emoji: '🌟', keywords: 'glowing star' },
      { emoji: '⚡', keywords: 'lightning fast' },
      { emoji: '🔔', keywords: 'bell notification' },
      { emoji: '💬', keywords: 'speech chat' },
      { emoji: '➡️', keywords: 'arrow right' },
      { emoji: '⬆️', keywords: 'arrow up' },
      { emoji: '🔄', keywords: 'refresh sync' },
      { emoji: '❓', keywords: 'question' },
      { emoji: '❗', keywords: 'exclamation' },
    ],
  },
];

function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return DEFAULT_RECENT;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_RECENT;
  } catch {
    return DEFAULT_RECENT;
  }
}

function saveRecentEmoji(emoji: string) {
  try {
    const current = loadRecentEmojis().filter((e) => e !== emoji);
    const updated = [emoji, ...current].slice(0, 16);
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
}

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  className?: string;
}

export const EmojiPicker: React.FC<EmojiPickerProps> = ({ onSelect, className = '' }) => {
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<string>('recent');
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());

  const handlePick = (emoji: string, e: React.MouseEvent) => {
    e.stopPropagation();
    saveRecentEmoji(emoji);
    setRecentEmojis(loadRecentEmojis());
    onSelect(emoji);
  };

  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const results: string[] = [];
    const seen = new Set<string>();
    for (const cat of EMOJI_CATEGORIES) {
      for (const item of cat.items) {
        if ((item.keywords.includes(q) || item.emoji.includes(q)) && !seen.has(item.emoji)) {
          seen.add(item.emoji);
          results.push(item.emoji);
        }
      }
    }
    return results;
  }, [search]);

  const activeCategory = EMOJI_CATEGORIES.find((c) => c.id === activeTab);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`w-72 bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden select-none ${className}`}
    >
      {/* Search bar */}
      <div className="p-2 border-b border-slate-100 dark:border-slate-800">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search emoji..."
            className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </div>
      </div>

      {/* Category tabs */}
      {!searchResults && (
        <div className="flex items-center justify-around px-1.5 py-1 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <button
            type="button"
            onClick={() => setActiveTab('recent')}
            className={`p-1.5 rounded-lg transition-colors ${
              activeTab === 'recent'
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
                : 'text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700/60'
            }`}
            title="Recent"
          >
            <Clock className="w-3.5 h-3.5" />
          </button>
          {EMOJI_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveTab(cat.id)}
              className={`p-1.5 rounded-lg transition-colors ${
                activeTab === cat.id
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
                  : 'text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700/60'
              }`}
              title={cat.label}
            >
              {cat.icon}
            </button>
          ))}
        </div>
      )}

      {/* Emoji grid */}
      <div className="p-2 h-48 overflow-y-auto">
        {searchResults ? (
          searchResults.length > 0 ? (
            <div className="grid grid-cols-7 gap-1">
              {searchResults.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={(e) => handlePick(emoji, e)}
                  className="emoji-glyph w-8 h-8 flex items-center justify-center text-xl rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-transform hover:scale-110"
                >
                  {emoji}
                </button>
              ))}
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              No emojis found
            </div>
          )
        ) : activeTab === 'recent' ? (
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1 mb-1">
              Recently Used
            </div>
            <div className="grid grid-cols-7 gap-1">
              {recentEmojis.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={(e) => handlePick(emoji, e)}
                  className="emoji-glyph w-8 h-8 flex items-center justify-center text-xl rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-transform hover:scale-110"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1 mb-1">
              {activeCategory?.label}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {(activeCategory?.items || []).map((item) => (
                <button
                  key={item.emoji}
                  type="button"
                  onClick={(e) => handlePick(item.emoji, e)}
                  className="emoji-glyph w-8 h-8 flex items-center justify-center text-xl rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-transform hover:scale-110"
                >
                  {item.emoji}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
