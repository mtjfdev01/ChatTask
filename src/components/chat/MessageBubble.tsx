import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChatMessage, Task } from '../../types';
import { useAppStore } from '../../store/useAppStore';
import { TaskCard } from '../tasks/TaskCard';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import { AttachmentPreview } from './AttachmentPreview';
import {
  Check,
  CheckCheck,
  Reply,
  PlusSquare,
  Copy,
  Forward,
  Trash2,
  Ban,
  Plus,
  Pencil,
  MoreVertical,
  Calendar,
  Sparkles,
  ExternalLink,
  X,
} from 'lucide-react';
import { ForwardMessageModal } from './ForwardMessageModal';
import { EmojiPicker } from './EmojiPicker';

const MESSAGE_MENU_WIDTH = 220;
const MESSAGE_MENU_EST_HEIGHT = 320;

interface MessageBubbleProps {
  message: ChatMessage;
  isFirstInGroup?: boolean;
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
}) => {
  const {
    currentUser,
    getUserById,
    reactToMessage,
    editMessage,
    deleteMessage,
    openCreateTaskModal,
    openTaskDrawer,
    setReplyMessage,
    highlightedMessageId,
    getTaskById,
    addToast,
    activeChat,
  } = useAppStore();

  const [showMenu, setShowMenu] = useState(false);
  const [showForwardModal, setShowForwardModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showFullEmojiPicker, setShowFullEmojiPicker] = useState(false);
  const [showReactionDetails, setShowReactionDetails] = useState(false);
  const [selectedReactionEmoji, setSelectedReactionEmoji] = useState<string | null>(null);
  // ADDED: Inline message edit state
  const [isEditingMessage, setIsEditingMessage] = useState(false);
  const [editDraftText, setEditDraftText] = useState(message.text || '');
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [menuPlacement, setMenuPlacement] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
    openUp: boolean;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const dotsBtnRef = useRef<HTMLButtonElement>(null);

  const updateMenuPlacement = useCallback(() => {
    const btn = dotsBtnRef.current;
    if (!btn || typeof window === 'undefined') return;

    const rect = btn.getBoundingClientRect();
    const sideMargin = 8;
    const viewportRight = window.innerWidth - sideMargin;
    const viewportBottom = window.innerHeight - sideMargin;
    const chatAreaRect = document
      .querySelector<HTMLElement>('[data-chat-message-area]')
      ?.getBoundingClientRect();
    const leftBoundary = Math.max(sideMargin, (chatAreaRect?.left ?? 0) + sideMargin);
    const rightBoundary = Math.min(viewportRight, (chatAreaRect?.right ?? window.innerWidth) - sideMargin);
    const width = Math.min(MESSAGE_MENU_WIDTH, Math.max(0, rightBoundary - leftBoundary));
    const topBoundary = Math.max(sideMargin, (chatAreaRect?.top ?? 0) + sideMargin);
    const bottomBoundary = Math.max(
      topBoundary,
      Math.min(viewportBottom, (chatAreaRect?.bottom ?? window.innerHeight) - sideMargin),
    );
    const anchorTop = Math.min(Math.max(rect.top, topBoundary), bottomBoundary);
    const anchorBottom = Math.min(Math.max(rect.bottom, topBoundary), bottomBoundary);
    const spaceBelow = Math.max(0, bottomBoundary - anchorBottom - 6);
    const spaceAbove = Math.max(0, anchorTop - topBoundary - 6);
    const availableHeight = Math.max(0, bottomBoundary - topBoundary);
    const contentHeight = menuRef.current?.scrollHeight || MESSAGE_MENU_EST_HEIGHT;
    const maxHeight = Math.min(contentHeight, availableHeight);
    const openUp = spaceBelow < maxHeight + 12 && spaceAbove > spaceBelow;
    const top = openUp
      ? Math.max(topBoundary, anchorTop - maxHeight - 6)
      : Math.min(anchorBottom + 6, bottomBoundary - maxHeight);

    // Keep extra clearance from the viewport's right edge.
    const maxLeft = Math.max(leftBoundary, rightBoundary - width);
    const left = Math.max(leftBoundary, Math.min(rect.right - width, maxLeft));

    setMenuPlacement({ openUp, left, width, maxHeight, top });
  }, []);

  // Long press refs for mobile touch interaction
  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isLongPressActiveRef = useRef<boolean>(false);

  const isOwn = message.senderId === currentUser.id;
  const isGeneratedAttachmentCaption = Boolean(
    message.attachment &&
      (message.text === `Attached photo: ${message.attachment.name}` ||
        message.text === `Attached document: ${message.attachment.name}`)
  );
  const isSystem = message.senderId === 'system' && message.type === 'system';
  const isTaskCard = message.type === 'task_card';
  const isDeletedForEveryone = Boolean(message.deletedForEveryone || message.isDeleted);
  const isUnavailableLegacyMessage =
    message.text.startsWith('e2ee:v1:') ||
    message.text.includes('🔒 [End-to-End Encrypted Message');
  const DELETE_FOR_EVERYONE_WINDOW_MS = 48 * 60 * 60 * 1000;
  const sentAtMs = new Date(message.timestamp).getTime();
  const canDeleteForEveryone =
    isOwn &&
    !isDeletedForEveryone &&
    Number.isFinite(sentAtMs) &&
    Date.now() - sentAtMs <= DELETE_FOR_EVERYONE_WINDOW_MS;
  const isHighlighted = highlightedMessageId === message.id;

  const sender = getUserById(message.senderId);
  const reactionGroups = message.reactions || [];
  const hasReactedToMessage = reactionGroups.some((reaction) =>
    (reaction.userIds || []).map(String).includes(String(currentUser.id))
  );
  const reactionSummary = reactionGroups
    .map((reaction) => `${reaction.emoji} ${(reaction.userIds || []).length}`)
    .join(', ');
  const reactionDetails = selectedReactionEmoji
    ? reactionGroups.filter((reaction) => reaction.emoji === selectedReactionEmoji)
    : reactionGroups;
  const linkedTask: Task | undefined = message.linkedTaskId
    ? getTaskById(message.linkedTaskId)
    : undefined;
  const cardTask: Task | undefined = message.taskId
    ? getTaskById(message.taskId)
    : undefined;

  // Auto scroll and flash when highlighted
  useEffect(() => {
    if (isHighlighted && bubbleRef.current) {
      bubbleRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [isHighlighted]);

  // Position menu in the viewport (avoids overflow:hidden clipping + low stacking contexts)
  useLayoutEffect(() => {
    if (!showMenu) {
      setMenuPlacement(null);
      return;
    }
    updateMenuPlacement();
    const frame = window.requestAnimationFrame(updateMenuPlacement);
    const onReposition = () => updateMenuPlacement();
    window.addEventListener('resize', onReposition);
    // Capture scroll from the chat scroller
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [showMenu, showFullEmojiPicker, updateMenuPlacement]);

  useEffect(() => {
    if (!showReactionDetails) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowReactionDetails(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showReactionDetails]);

  // Click outside listener to dismiss options menu
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (dotsBtnRef.current?.contains(target)) return;
      setShowMenu(false);
      setShowFullEmojiPicker(false);
    };
    if (showMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [showMenu]);

  // Cleanup long press timer on unmount
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  // Long-press handling for mobile devices (450ms threshold)
  const handleTouchStart = () => {
    isLongPressActiveRef.current = false;
    longPressTimerRef.current = setTimeout(() => {
      isLongPressActiveRef.current = true;
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try {
          navigator.vibrate(40);
        } catch {
          // ignore if vibration not permitted
        }
      }
      setShowMenu(true);
    }, 450);
  };

  const handleTouchEnd = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchMove = () => {
    // If user is scrolling, cancel long-press immediately
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  // Right-click context menu handling on desktop
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setShowMenu(true);
  };

  // Click handler for message bubble
  const handleBubbleClick = (e: React.MouseEvent) => {
    // If long press just fired, don't double toggle
    if (isLongPressActiveRef.current) {
      isLongPressActiveRef.current = false;
      return;
    }
    // Toggle options menu
    setShowMenu((prev) => !prev);
  };

  const handleCopyText = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (message.text) {
      navigator.clipboard.writeText(message.text);
      addToast('Message copied to clipboard', 'info');
    }
    setShowMenu(false);
  };

  const handleReply = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setReplyMessage({
      id: message.id,
      senderName: sender ? sender.name : 'System',
      text: message.text || (message.type === 'voice' ? 'Voice note' : 'Attachment'),
      type: message.type,
    });
    setShowMenu(false);
  };

  const handleOpenDeleteModal = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setShowMenu(false);
    setShowFullEmojiPicker(false);
    setShowDeleteModal(true);
  };

  const handleOpenForward = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setShowMenu(false);
    setShowForwardModal(true);
  };

  const handleCreateTaskFromMessage = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setShowMenu(false);

    // Clean a short title from message text
    const cleanTitle = message.text
      ? message.text.length > 55
        ? message.text.substring(0, 52) + '...'
        : message.text
      : 'Task from chat';

    openCreateTaskModal({
      title: cleanTitle,
      description: message.text || '',
      department: activeChat?.department || currentUser.department,
      sourceChatId: message.chatId,
      sourceMessageId: message.id,
      assigneeIds: activeChat
        ? activeChat.participantIds.filter((id) => String(id) !== String(currentUser.id)).slice(0, 2)
        : [],
      attachments: message.attachment ? [message.attachment] : [],
      requiresApproval: false,
      workflowType: 'standard',
      proofRequired: false,
    });
  };

  const quickEmojis = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

  const formatTime = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  // Render URLs and email addresses as links while preserving mention styling.
  const renderMessageText = (text: string) => {
    const mentionRegex = /(@[a-zA-Z0-9_\s]+?)(?=[.,!?:;]|\s|$)/g;
    const linkRegex =
      /(\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b)/gi;
    const parts = text.split(linkRegex);

    const renderPlainText = (part: string, keyPrefix: number) =>
      part.split(mentionRegex).map((textPart, mentionIndex) => {
        if (!textPart.startsWith('@')) {
          return <React.Fragment key={`${keyPrefix}-${mentionIndex}`}>{textPart}</React.Fragment>;
        }
        return (
          <span
            key={`${keyPrefix}-${mentionIndex}`}
            className={`font-semibold px-1 py-0.5 rounded ${
              isOwn
                ? 'bg-emerald-700 text-emerald-100'
                : 'bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300'
            }`}
          >
            {textPart}
          </span>
        );
      });

    return parts.map((part, index) => {
      const isEmailAddress = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(part);
      if (!isEmailAddress && !/^(https?:\/\/|www\.)/i.test(part)) {
        return (
          <React.Fragment key={index}>
            {renderPlainText(part, index)}
          </React.Fragment>
        );
      }

      const trailingPunctuation = part.match(/[.,!?;:]+$/)?.[0] || '';
      const linkText = trailingPunctuation
        ? part.slice(0, -trailingPunctuation.length)
        : part;
      const href = isEmailAddress
        ? `mailto:${linkText}`
        : linkText.toLowerCase().startsWith('www.')
        ? `https://${linkText}`
        : linkText;

      if (!isEmailAddress) {
        try {
          const parsedUrl = new URL(href);
          if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
            return <React.Fragment key={index}>{part}</React.Fragment>;
          }
        } catch {
          return <React.Fragment key={index}>{part}</React.Fragment>;
        }
      }

      return (
        <React.Fragment key={index}>
          <a
            href={href}
            target={isEmailAddress ? undefined : '_blank'}
            rel={isEmailAddress ? undefined : 'noopener noreferrer'}
            onClick={(event) => event.stopPropagation()}
            className="break-all text-emerald-800 underline decoration-emerald-700/70 underline-offset-2 hover:decoration-2 dark:text-emerald-300 dark:decoration-emerald-300/70"
          >
            {linkText}
          </a>
          {trailingPunctuation}
        </React.Fragment>
      );
    });
  };

  const timestampTicks = isOwn
    ? (() => {
        const isGroupChat = activeChat?.type === 'group';
        const otherParticipants = (activeChat?.participantIds || [])
          .map(String)
          .filter((uid) => uid !== String(message.senderId));

        let isRead: boolean;
        let isDelivered: boolean;
        let tickTitle: string;

        if (isGroupChat && otherParticipants.length > 0) {
          const readCount = otherParticipants.filter((uid) => Boolean(message.readBy?.[uid])).length;
          const deliveredCount = otherParticipants.filter(
            (uid) => Boolean(message.deliveredTo?.[uid]) || Boolean(message.readBy?.[uid])
          ).length;
          isRead = message.status === 'read' || readCount === otherParticipants.length;
          isDelivered = isRead || message.status === 'delivered' || deliveredCount === otherParticipants.length;
          tickTitle = isRead
            ? `Read by all (${readCount}/${otherParticipants.length})`
            : isDelivered
            ? `Delivered to all (${readCount}/${otherParticipants.length} read)`
            : `Sent (${deliveredCount}/${otherParticipants.length} delivered)`;
        } else {
          isRead =
            message.status === 'read' ||
            Boolean(
              message.readBy &&
              Object.keys(message.readBy).some((uid) => String(uid) !== String(message.senderId))
            );
          isDelivered =
            isRead ||
            message.status === 'delivered' ||
            Boolean(
              message.deliveredTo &&
              Object.keys(message.deliveredTo).some((uid) => String(uid) !== String(message.senderId))
            );
          tickTitle = isRead ? 'Read' : isDelivered ? 'Delivered' : 'Sent';
        }

        return (
          <span className="inline-flex" title={tickTitle}>
            {isRead ? (
              <CheckCheck className="w-3 h-3 text-[#53bdeb]" />
            ) : isDelivered ? (
              <CheckCheck className="w-3 h-3 opacity-70" />
            ) : (
              <Check className="w-3 h-3 opacity-70" />
            )}
          </span>
        );
      })()
    : null;
  const timestampColor = isOwn
    ? 'text-emerald-800/80 dark:text-emerald-200/80'
    : 'text-slate-400 dark:text-slate-500';

  // System Message
  if (isSystem) {
    return (
      <div
        ref={bubbleRef}
        className="flex items-center justify-center my-3 text-center px-4"
      >
        <div className="bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 rounded-full px-3.5 py-1 text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-1.5 shadow-xs">
          <Sparkles className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>{message.text}</span>
          <span className="text-[10px] opacity-60 font-mono tabular-nums ml-1">
            {formatTime(message.timestamp)}
          </span>
        </div>
      </div>
    );
  }

  // Task Card Message
  if (isTaskCard) {
    if (!cardTask) return null;
    return (
      <div
        ref={bubbleRef}
        className={`flex my-2 justify-center px-2 animate-in fade-in duration-200 ${
          isHighlighted ? 'ring-2 ring-emerald-500 rounded-2xl p-1 bg-emerald-50/20' : ''
        }`}
      >
        <div className="max-w-md w-full">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1 flex items-center justify-between px-1">
            <span className="flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>Task</span>
            </span>
            <span className="text-[10px] font-mono tabular-nums">{formatTime(message.timestamp)}</span>
          </div>
          <TaskCard task={cardTask} variant="chat" />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={bubbleRef}
      className={`group relative flex flex-col my-1 transition-all duration-300 ${
        isOwn ? 'items-end' : 'items-start'
      } ${
        isHighlighted
          ? 'bg-emerald-100/40 dark:bg-emerald-950/40 p-1.5 rounded-2xl ring-2 ring-emerald-500'
          : ''
      }`}
    >
      <div className={`flex items-end gap-1 max-w-[88%] sm:max-w-[78%] ${isOwn ? 'flex-row-reverse' : 'flex-row'}`}>
        {/* Counterpart Avatar */}
        {!isOwn && (
          <div
            title={sender?.name}
            className={`w-7 h-7 rounded-full overflow-hidden flex items-center justify-center text-[10px] font-bold text-white shrink-0 self-start mt-1 ${
              sender ? sender.avatarBg : 'bg-slate-500'
            }`}
          >
            {sender?.avatarUrl ? (
              <img
                src={sender.avatarUrl}
                alt={sender.name}
                className="h-full w-full object-cover object-center"
              />
            ) : (
              sender ? sender.avatar : '??'
            )}
          </div>
        )}

        {/* Message Container */}
        <div className="relative group/bubble min-w-[120px]">
          {/* Main Bubble Box with Click, Context Menu (Right-Click) and Touch (Long-Press) Handlers */}
          <div
            onClick={handleBubbleClick}
            onContextMenu={handleContextMenu}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            onTouchMove={handleTouchMove}
            role="button"
            tabIndex={0}
            aria-label="Chat message options"
            className={`relative rounded-2xl pl-3.5 pr-8 ${
              message.type === 'voice' ? 'py-1' : 'pt-2 pb-2'
            } shadow-xs transition-all cursor-pointer select-none active:scale-[0.99] ${
              isOwn
                ? 'bg-[#d9fdd3] dark:bg-[#005c4b] text-slate-900 dark:text-slate-100 rounded-br-xs border border-emerald-300/50 dark:border-emerald-700/40 hover:shadow-sm'
                : 'bg-white dark:bg-[#202c33] text-slate-900 dark:text-slate-100 rounded-bl-xs border border-slate-200/80 dark:border-slate-700/60 hover:shadow-sm'
            }`}
          >
            {/* Three-dot trigger — always pinned to the top-right of the bubble */}
            <div className="pointer-events-none absolute top-0 -right-4 z-10">
              <button
                ref={dotsBtnRef}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowMenu((prev) => !prev);
                  setShowFullEmojiPicker(false);
                }}
                className={`pointer-events-auto p-0.5 rounded-full transition-all ${
                  showMenu
                    ? 'text-slate-800 dark:text-white opacity-100'
                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 opacity-0 group-hover/bubble:opacity-100 focus-visible:opacity-100'
                }`}
                title="Options: Create Task, Reply, Copy"
                aria-label="Message options"
                aria-expanded={showMenu}
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Quoted / Reply Preview */}
            {isDeletedForEveryone ? (
              <p className="flex items-center gap-1.5 text-xs sm:text-sm italic text-slate-500 dark:text-slate-400 pr-4 select-none">
                <Ban className="w-3.5 h-3.5 shrink-0 opacity-75" />
                <span>This message was deleted</span>
              </p>
            ) : (
              <>
                {message.forwardedFrom && (
                  <p className="mb-1 pr-5 text-[10px] italic text-slate-500 dark:text-slate-400">
                    Forwarded from {message.forwardedFrom}
                  </p>
                )}
                {message.replyTo && (
                  <div
                    className={`mb-2 p-2 rounded-lg text-xs border-l-3 ${
                      isOwn
                        ? 'bg-emerald-200/50 dark:bg-emerald-900/40 border-emerald-600 text-emerald-950 dark:text-emerald-100'
                        : 'bg-slate-100 dark:bg-slate-700/60 border-indigo-600 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <p className="font-bold text-[11px] mb-0.5">{message.replyTo.senderName}</p>
                    <p className="line-clamp-1 italic text-[11px]">{message.replyTo.text}</p>
                  </div>
                )}

                {/* Attachment preview if present */}
                {!isUnavailableLegacyMessage && message.attachment && message.type !== 'voice' && (
                  <div onClick={(e) => e.stopPropagation()}>
                    <AttachmentPreview attachment={message.attachment} isOwn={isOwn} />
                  </div>
                )}

                {/* Voice Note if present */}
                {!isUnavailableLegacyMessage && message.type === 'voice' && (
                  <div onClick={(e) => e.stopPropagation()}>
                    <VoiceNotePlayer src={message.attachment?.url} duration={message.voiceDuration} isOwn={isOwn} />
                  </div>
                )}

                {/* Text content (with inline edit mode or normal view) */}
                {isEditingMessage ? (
                  <div className="space-y-1.5 my-1 pr-2" onClick={(e) => e.stopPropagation()}>
                    <textarea
                      value={editDraftText}
                      onChange={(e) => setEditDraftText(e.target.value)}
                      onKeyDown={async (e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          const trimmed = editDraftText.trim();
                          if (!trimmed || isSavingEdit) return;
                          setIsSavingEdit(true);
                          const ok = await editMessage(message.chatId, message.id, trimmed);
                          setIsSavingEdit(false);
                          if (ok) setIsEditingMessage(false);
                        } else if (e.key === 'Escape') {
                          setIsEditingMessage(false);
                          setEditDraftText(message.text || '');
                        }
                      }}
                      rows={2}
                      autoFocus
                      className="w-full min-w-[180px] rounded-lg border border-emerald-400 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingMessage(false);
                          setEditDraftText(message.text || '');
                        }}
                        className="px-2 py-0.5 rounded text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!editDraftText.trim() || isSavingEdit}
                        onClick={async () => {
                          const trimmed = editDraftText.trim();
                          if (!trimmed || isSavingEdit) return;
                          setIsSavingEdit(true);
                          const ok = await editMessage(message.chatId, message.id, trimmed);
                          setIsSavingEdit(false);
                          if (ok) setIsEditingMessage(false);
                        }}
                        className="px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                      >
                        {isSavingEdit ? 'Saving...' : 'Save'}
                      </button>
                    </div>
                  </div>
                ) : (
                  message.text && !isGeneratedAttachmentCaption && (
                    isUnavailableLegacyMessage ? (
                      <div className="p-2.5 my-1 rounded-lg bg-amber-50 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs">
                        This message was encrypted before encryption was disabled and cannot be displayed.
                      </div>
                    ) : (
                      <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words pr-4">
                        {renderMessageText(message.text)}
                      </p>
                    )
                  )
                )}

                {/* Linked Task Chip (When this message spawned a task) */}
                {linkedTask && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openTaskDrawer(linkedTask.id);
                    }}
                    className={`mt-2 flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${
                      isOwn
                        ? 'bg-emerald-100/90 hover:bg-emerald-200/90 dark:bg-emerald-900/60 dark:hover:bg-emerald-900/80 text-emerald-900 dark:text-emerald-100 border border-emerald-300/70 dark:border-emerald-700/60'
                        : 'bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:hover:bg-indigo-900/80 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                    }`}
                  >
                    <PlusSquare className="w-3.5 h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                    <span className="font-mono font-bold">{linkedTask.code}:</span>
                    <span className="truncate max-w-[160px] sm:max-w-[210px]">{linkedTask.title}</span>
                    <span className="ml-1 text-[10px] opacity-75 font-semibold">({linkedTask.status.replace('_', ' ')})</span>
                  </button>
                )}
              </>
            )}

            {/* Time & Read Status ticks */}
            <div
              className={`-mr-6 mt-0.5 flex items-center justify-end gap-0.5 text-[9px] leading-none tabular-nums select-none ${timestampColor}`}
            >
              {message.isEdited && !isDeletedForEveryone && (
                <span className="italic opacity-75 mr-0.5">Edited</span>
              )}
              <span>{formatTime(message.timestamp)}</span>
              {timestampTicks}
            </div>
          </div>

          {/* Emoji Reactions List below bubble */}
          {!isDeletedForEveryone && message.reactions && message.reactions.length > 0 && (
            <div className={`flex flex-wrap gap-1 mt-1 ${isOwn ? 'justify-end' : 'justify-start'}`}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedReactionEmoji(null);
                  setShowReactionDetails(true);
                }}
                title="View reactions"
                aria-label={`View reactions: ${reactionSummary}`}
                className={`message-reaction-pill inline-flex items-center gap-0.5 rounded-full border px-1 py-0.5 text-xs transition-colors ${
                  hasReactedToMessage
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {reactionGroups.map((reaction) => (
                  <span key={reaction.emoji} className="inline-flex items-center gap-0.5">
                    <span className="emoji-glyph text-[10px]">{reaction.emoji}</span>
                    <span className="text-[10px] font-semibold tabular-nums">
                      {(reaction.userIds || []).length}
                    </span>
                  </span>
                ))}
              </button>
            </div>
          )}

        </div>
      </div>

      {/* Portaled menu: high z-index, right-aligned, flips upward near the bottom */}
      {showMenu &&
        menuPlacement &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              left: menuPlacement.left,
              width: menuPlacement.width,
              maxHeight: menuPlacement.maxHeight,
              overflowX: 'hidden',
              overflowY: 'auto',
              top: menuPlacement.top,
              zIndex: 1000,
            }}
            className="message-action-menu no-scrollbar bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200/90 dark:border-slate-800 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 animate-in fade-in zoom-in-95 duration-150"
          >
            {isDeletedForEveryone ? (
              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  void deleteMessage(message.chatId, message.id, 'for_me');
                }}
                className="message-menu-action w-full flex items-center gap-2.5 px-3.5 py-2 text-left hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors text-rose-600 dark:text-rose-400 font-semibold"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete for me</span>
              </button>
            ) : (
              <>
                <div className="grid grid-cols-7 place-items-center gap-0.5 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-800/40 rounded-t-xl">
                  {quickEmojis.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        reactToMessage(message.id, emoji);
                        setShowMenu(false);
                        setShowFullEmojiPicker(false);
                      }}
                      className="message-menu-reaction emoji-glyph flex h-7 w-7 shrink-0 items-center justify-center hover:scale-110 transition-transform text-base rounded-full hover:bg-slate-200/60 dark:hover:bg-slate-700/60"
                    >
                      {emoji}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowFullEmojiPicker((prev) => !prev);
                    }}
                    className={`message-menu-reaction flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors focus:outline-none ${
                      showFullEmojiPicker
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                    }`}
                    title="More emojis"
                    aria-label="More emojis"
                  >
                    <Plus className={`w-3 h-3 transition-transform ${showFullEmojiPicker ? 'rotate-45' : ''}`} />
                  </button>
                </div>

                {showFullEmojiPicker ? (
                  <div className="w-full">
                    <EmojiPicker
                      className="w-full border-0 shadow-none rounded-t-none"
                      onSelect={(emoji) => {
                        reactToMessage(message.id, emoji);
                        setShowFullEmojiPicker(false);
                        setShowMenu(false);
                      }}
                    />
                  </div>
                ) : (
                  <>

                {!isUnavailableLegacyMessage && (
                  <>
                    <button
                      type="button"
                      onClick={handleCreateTaskFromMessage}
                      className="message-menu-action w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition-colors font-bold group/btn"
                    >
                      <div className="w-6 h-6 rounded-lg bg-emerald-100 dark:bg-emerald-950/80 flex items-center justify-center shrink-0 text-emerald-700 dark:text-emerald-400 group-hover/btn:scale-110 transition-transform">
                        <PlusSquare className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="block text-xs font-bold leading-tight">Create Task</span>
                        <span className="block text-[10px] text-slate-400 dark:text-slate-500 font-normal leading-tight truncate">
                          Convert message into deliverable
                        </span>
                      </div>
                    </button>

                    <div className="h-px bg-slate-100 dark:bg-slate-800/80 my-1" />

                    <button
                      type="button"
                      onClick={handleReply}
                      className="message-menu-action w-full flex items-center gap-2.5 px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-slate-700 dark:text-slate-300"
                    >
                      <Reply className="w-4 h-4 text-slate-400" />
                      <span>Reply</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleOpenForward}
                      className="message-menu-action w-full flex items-center gap-2.5 px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-slate-700 dark:text-slate-300"
                    >
                      <Forward className="w-4 h-4 text-slate-400" />
                      <span>Forward</span>
                    </button>

                    {/* ADDED: Edit option for sender's own text messages */}
                    {isOwn && message.type === 'text' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowMenu(false);
                          setEditDraftText(message.text || '');
                          setIsEditingMessage(true);
                        }}
                        className="message-menu-action w-full flex items-center gap-2.5 px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-slate-700 dark:text-slate-300"
                      >
                        <Pencil className="w-4 h-4 text-slate-400" />
                        <span>Edit</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleCopyText}
                      className="message-menu-action w-full flex items-center gap-2.5 px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-slate-700 dark:text-slate-300"
                    >
                      <Copy className="w-4 h-4 text-slate-400" />
                      <span>Copy Message</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={handleOpenDeleteModal}
                  className="message-menu-action w-full flex items-center gap-2.5 px-3.5 py-2 text-left hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors text-rose-600 dark:text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete</span>
                </button>

                {linkedTask && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowMenu(false);
                      openTaskDrawer(linkedTask.id);
                    }}
                    className="message-menu-action w-full flex items-center gap-2.5 px-3.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-slate-700 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800"
                  >
                    <ExternalLink className="w-4 h-4 text-emerald-600" />
                    <span className="truncate">View Task {linkedTask.code}</span>
                  </button>
                )}
                  </>
                )}
              </>
            )}
          </div>,
          document.body
        )}
      {showReactionDetails && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]"
          onClick={() => setShowReactionDetails(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Message reactions"
            onClick={(event) => event.stopPropagation()}
            className="flex max-h-[min(70vh,28rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Reactions</h2>
              <button
                type="button"
                onClick={() => setShowReactionDetails(false)}
                className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                aria-label="Close reactions"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="flex gap-1 overflow-x-auto border-b border-slate-100 px-3 py-2 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedReactionEmoji(null)}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
                  selectedReactionEmoji === null
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                All {reactionGroups.reduce((count, reaction) => count + (reaction.userIds || []).length, 0)}
              </button>
              {reactionGroups.map((reaction) => (
                <button
                  key={reaction.emoji}
                  type="button"
                  onClick={() => setSelectedReactionEmoji(reaction.emoji)}
                  aria-label={`Filter by ${reaction.emoji}`}
                  className={`shrink-0 rounded-full px-2.5 py-1.5 text-xs ${
                    selectedReactionEmoji === reaction.emoji
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="emoji-glyph">{reaction.emoji}</span>{' '}
                  <span className="font-semibold">{(reaction.userIds || []).length}</span>
                </button>
              ))}
            </div>

            <div className="overflow-y-auto p-2">
              {reactionDetails.flatMap((reaction) =>
                (reaction.userIds || []).map((reactorId) => {
                  const user = getUserById(String(reactorId));
                  return (
                    <div
                      key={`${reaction.emoji}-${reactorId}`}
                      className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                    >
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-semibold text-white ${user?.avatarBg || 'bg-slate-500'}`}>
                        {user?.avatarUrl ? (
                          <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          user?.avatar || '??'
                        )}
                      </div>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800 dark:text-slate-100">
                        {String(reactorId) === String(currentUser.id) ? 'You' : user?.name || 'Unknown user'}
                      </span>
                      <span className="emoji-glyph text-lg" aria-label={reaction.emoji}>{reaction.emoji}</span>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>,
        document.body
      )}
      {showForwardModal && (
        <ForwardMessageModal
          message={message}
          senderName={sender?.name || 'Unknown'}
          onClose={() => setShowForwardModal(false)}
        />
      )}

      {/* WhatsApp-Style Delete Message Confirmation Modal */}
      {showDeleteModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setShowDeleteModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mb-1">
              Delete message?
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              {canDeleteForEveryone
                ? 'Choose whether to remove this message for yourself or for everyone in this chat.'
                : 'This message will be hidden from your view.'}
            </p>
            <div className="flex flex-col gap-2">
              {canDeleteForEveryone && (
                <button
                  type="button"
                  onClick={() => {
                    setShowDeleteModal(false);
                    void deleteMessage(message.chatId, message.id, 'for_everyone');
                  }}
                  className="w-full py-2 px-3 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 transition-colors text-center"
                >
                  Delete for everyone
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowDeleteModal(false);
                  void deleteMessage(message.chatId, message.id, 'for_me');
                }}
                className="w-full py-2 px-3 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-950/70 transition-colors text-center"
              >
                Delete for me
              </button>
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                className="w-full py-2 px-3 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-center"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
