import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChatMessage } from '../../types';
import { useAppStore } from '../../store/useAppStore';
import { ArrowRight, Check, Search, Users, X } from 'lucide-react';

interface ForwardMessageModalProps {
  message: ChatMessage;
  senderName: string;
  onClose: () => void;
}

interface ForwardTarget {
  id: string;
  name: string;
  subtitle: string;
  avatarText: string;
  avatarBg: string;
  kind: 'chat' | 'user';
}

export const ForwardMessageModal: React.FC<ForwardMessageModalProps> = ({
  message,
  senderName,
  onClose,
}) => {
  const { chats, users, currentUser, sendMessage, addToast } = useAppStore();
  const [query, setQuery] = useState('');
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);

  const forwardTargets = useMemo<ForwardTarget[]>(() => {
    const myId = String(currentUser.id);
    const targets: ForwardTarget[] = [];
    const coveredDmUserIds = new Set<string>();

    // 1. Existing active conversations (excluding current chat and local drafts)
    const activeChats = chats.filter(
      (chat) =>
        chat.id !== message.chatId &&
        !chat.isDraft &&
        (chat.participantIds?.map(String).includes(myId) ||
          chat.adminIds?.map(String).includes(myId) ||
          (chat.type === 'channel' && (!chat.participantIds || chat.participantIds.length === 0)))
    );

    for (const chat of activeChats) {
      let displayName = chat.name;
      let subtitle: string = chat.type;
      let avatarBg = chat.avatarBg || 'bg-emerald-600';

      if (chat.type === 'direct') {
        const otherId = (chat.participantIds || []).map(String).find((id) => id !== myId);
        if (otherId) {
          coveredDmUserIds.add(otherId);
          const otherUser = users.find((u) => String(u.id) === otherId);
          if (otherUser) {
            displayName = otherUser.name;
            subtitle = otherUser.designation || otherUser.department || 'Direct';
            avatarBg = otherUser.avatarBg || avatarBg;
          }
        }
      } else if (chat.type === 'group') {
        subtitle = `Group · ${(chat.participantIds || []).length} members`;
      } else if (chat.type === 'channel') {
        subtitle = chat.department ? `${chat.department} Channel` : 'Channel';
      }

      targets.push({
        id: chat.id,
        name: displayName,
        subtitle,
        avatarText: (displayName || 'C').slice(0, 2).toUpperCase(),
        avatarBg,
        kind: 'chat',
      });
    }

    // 2. All other team members who don't yet have an active direct conversation
    for (const u of users) {
      const uid = String(u.id);
      if (uid === myId) continue;
      if (coveredDmUserIds.has(uid)) continue;

      const sortedPair = [myId, uid].sort();
      const dmChatId = `dm_${sortedPair[0]}_${sortedPair[1]}`;
      if (dmChatId === message.chatId) continue;

      targets.push({
        id: dmChatId,
        name: u.name,
        subtitle: [u.designation, u.department].filter(Boolean).join(' · ') || 'Team Member',
        avatarText: u.avatar || u.name.slice(0, 2).toUpperCase(),
        avatarBg: u.avatarBg || 'bg-indigo-600',
        kind: 'user',
      });
    }

    return targets;
  }, [chats, users, currentUser.id, message.chatId]);

  const filteredTargets = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return forwardTargets;
    return forwardTargets.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.subtitle.toLowerCase().includes(q)
    );
  }, [forwardTargets, query]);

  const toggleTarget = (id: string) => {
    setSelectedTargetIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleForward = () => {
    if (selectedTargetIds.length === 0) return;
    for (const targetChatId of selectedTargetIds) {
      sendMessage(targetChatId, message.text, {
        attachment: message.attachment,
        voiceDuration: message.voiceDuration,
        forwardedFrom: senderName,
      });
    }
    addToast(
      selectedTargetIds.length === 1
        ? 'Message forwarded.'
        : `Message forwarded to ${selectedTargetIds.length} chats.`,
      'success'
    );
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
              placeholder="Search users, groups, or channels..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 py-2 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-emerald-500"
              autoFocus
            />
          </div>
        </div>

        <div className="min-h-24 flex-1 overflow-y-auto px-4 pb-3 space-y-0.5">
          {filteredTargets.length === 0 ? (
            <p className="p-4 text-center text-xs text-slate-500">No matching users or conversations found.</p>
          ) : (
            filteredTargets.map((target) => {
              const isSelected = selectedTargetIds.includes(target.id);
              return (
                <button
                  type="button"
                  key={target.id}
                  onClick={() => toggleTarget(target.id)}
                  className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    isSelected
                      ? 'bg-emerald-50 dark:bg-emerald-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold text-white shrink-0 ${target.avatarBg}`}
                    >
                      {target.kind === 'chat' && target.subtitle.startsWith('Group') ? (
                        <Users className="w-4 h-4" />
                      ) : (
                        target.avatarText
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {target.name}
                      </span>
                      <span className="block truncate text-[10px] text-slate-500 capitalize">
                        {target.subtitle}
                      </span>
                    </span>
                  </span>
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center border shrink-0 ${
                      isSelected
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {isSelected && <Check className="w-3.5 h-3.5" />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between gap-2 p-4 border-t border-slate-200 dark:border-slate-800">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {selectedTargetIds.length > 0 ? `${selectedTargetIds.length} selected` : 'Select recipients'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleForward}
              disabled={selectedTargetIds.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              Forward <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? null : createPortal(modal, document.body);
};
