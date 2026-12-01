import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChatMessage } from '../../types';
import { useAppStore } from '../../store/useAppStore';
import { ArrowRight, Check, Search, X } from 'lucide-react';

interface ForwardMessageModalProps {
  message: ChatMessage;
  senderName: string;
  onClose: () => void;
}

export const ForwardMessageModal: React.FC<ForwardMessageModalProps> = ({
  message,
  senderName,
  onClose,
}) => {
  const { chats, currentUser, sendMessage } = useAppStore();
  const [query, setQuery] = useState('');
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);

  const availableChats = useMemo(
    () =>
      chats.filter(
        (chat) =>
          chat.id !== message.chatId &&
          !chat.isDraft &&
          (chat.participantIds?.map(String).includes(String(currentUser.id)) ||
            chat.adminIds?.map(String).includes(String(currentUser.id)) ||
            (chat.type === 'channel' && (!chat.participantIds || chat.participantIds.length === 0)))
      ),
    [chats, currentUser.id, message.chatId]
  );

  const filteredChats = availableChats.filter((chat) => chat.name.toLowerCase().includes(query.toLowerCase()));

  const handleForward = () => {
    if (!selectedChatId) return;
    sendMessage(selectedChatId, message.text, {
      attachment: message.attachment,
      voiceDuration: message.voiceDuration,
      forwardedFrom: senderName,
    });
    onClose();
  };

  const modal = (
    <div
      className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="forward-message-title"
    >
      <div className="w-full max-w-md max-h-[80vh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-slate-800">
          <h2 id="forward-message-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Forward message
          </h2>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 border-b border-slate-100 dark:border-slate-800">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">Message from {senderName}</p>
          <p className="text-xs text-slate-800 dark:text-slate-200 line-clamp-2">
            {message.text || (message.voiceDuration ? 'Voice message' : message.attachment?.name || 'Attachment')}
          </p>
        </div>

        <div className="p-4 pb-2">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search conversations"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 py-2 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-emerald-500"
              autoFocus
            />
          </div>
        </div>

        <div className="min-h-24 flex-1 overflow-y-auto px-4 pb-3">
          {filteredChats.length === 0 ? (
            <p className="p-4 text-center text-xs text-slate-500">No other conversations available.</p>
          ) : (
            filteredChats.map((chat) => {
              const isSelected = selectedChatId === chat.id;
              return (
                <button
                  type="button"
                  key={chat.id}
                  onClick={() => setSelectedChatId(chat.id)}
                  className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    isSelected
                      ? 'bg-emerald-50 dark:bg-emerald-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold text-slate-900 dark:text-slate-100">{chat.name}</span>
                    <span className="block text-[10px] text-slate-500 capitalize">{chat.type}</span>
                  </span>
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center border ${isSelected ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}>
                    {isSelected && <Check className="w-3.5 h-3.5" />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex justify-end gap-2 p-4 border-t border-slate-200 dark:border-slate-800">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleForward}
            disabled={!selectedChatId}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            Forward <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? null : createPortal(modal, document.body);
};
