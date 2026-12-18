import React, { useState, useRef, useEffect } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { useNavigation } from '../../navigation/NavigationContext';
import { MessageBubble } from './MessageBubble';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import { EmojiPicker } from './EmojiPicker';
import { formatLastSeen } from '../../services/dmsApi';
import { Task, TaskAttachment } from '../../types';
import {
  ArrowLeft,
  Info,
  Paperclip,
  Mic,
  Send,
  PlusSquare,
  ListTodo,
  Smile,
  X,
  FileText,
  Image as ImageIcon,
  CheckCircle,
  Trash2,
  Pause,
} from 'lucide-react';

export const ChatWindow: React.FC = () => {
  const { goBack } = useNavigation();
  const {
    activeChat,
    setActiveChatId,
    markChatReadIfViewing,
    chatMessages,
    currentUser,
    getUserById,
    sendMessage,
    replyMessage,
    setReplyMessage,
    taskQuoteForComposer,
    setTaskQuoteForComposer,
    openCreateTaskModal,
    setIsGroupInfoOpen,
    setIsTasksInChatOpen,
    openTaskDrawer,
    tasks,
    getTasksForChat,
    typingStatus,
    deviceView,
    hasMoreOlderMessages,
    isLoadingOlderMessages,
    loadOlderMessages,
    sendTypingIndicator,
    addToast,
  } = useAppStore();

  const [inputText, setInputText] = useState('');
  const [showMentionMenu, setShowMentionMenu] = useState(false);
  const [mentionFilter, setMentionFilter] = useState('');
  const [showAttachmentMenu, setShowAttachmentMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<TaskAttachment[]>([]);
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const isRecordingVoice = recordingState !== 'idle';
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [waveformLevels, setWaveformLevels] = useState<number[]>(() => Array(24).fill(20));
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const attachmentMenuRef = useRef<HTMLDivElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastTypingTimestampRef = useRef<number>(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<BlobPart[]>([]);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingStartedAtRef = useRef<number | null>(null);
  const accumulatedMsRef = useRef<number>(0);
  const recordingMimeTypeRef = useRef<string>('audio/webm');
  const recordingChatIdRef = useRef<string | null>(null);
  const recordingCancelledRef = useRef(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const waveformRafRef = useRef<number | null>(null);
  const lastWaveformUpdateRef = useRef<number>(0);

  // Linked task and tasks associated with this chat (direct links, task cards, department channel, or participants)
  const linkedTask = activeChat?.linkedTaskId ? tasks.find((t) => t.id === activeChat.linkedTaskId) : null;
  const chatTasks = activeChat ? getTasksForChat(activeChat.id) : [];

  // Auto scroll to bottom
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [chatMessages, typingStatus]);

  // Mark read only after the chat is actually on-screen and focused.
  // Clearing a system notification must NOT wipe unread badges.
  useEffect(() => {
    if (!activeChat?.id) return;

    const tryMarkRead = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (typeof document !== 'undefined' && typeof document.hasFocus === 'function' && !document.hasFocus()) {
        return;
      }
      markChatReadIfViewing(activeChat.id, currentUser.id);
    };

    // Delay past notification-shade / transient focus flicker
    const timer = window.setTimeout(tryMarkRead, 450);
    const onFocus = () => {
      window.setTimeout(tryMarkRead, 200);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [activeChat?.id, currentUser.id, markChatReadIfViewing]);

  // Handle voice recording timer (only advances while actively recording, pauses when paused)
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (recordingState === 'recording') {
      interval = setInterval(() => {
        const activeSegmentMs = recordingStartedAtRef.current
          ? Date.now() - recordingStartedAtRef.current
          : 0;
        const totalSecs = Math.floor((accumulatedMsRef.current + activeSegmentMs) / 1000);
        setRecordingSeconds(totalSecs);
      }, 250);
    } else if (recordingState === 'idle') {
      setRecordingSeconds(0);
    }
    return () => clearInterval(interval);
  }, [recordingState]);

  // Click outside attachment menu
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (attachmentMenuRef.current && !attachmentMenuRef.current.contains(e.target as Node)) {
        setShowAttachmentMenu(false);
      }
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node)) {
        setShowEmojiPicker(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    return () => {
      recordingCancelledRef.current = true;
      if (waveformRafRef.current) cancelAnimationFrame(waveformRafRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      audioContextRef.current?.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewAudioUrl) URL.revokeObjectURL(previewAudioUrl);
    };
  }, [previewAudioUrl]);

  if (!activeChat) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-slate-50 dark:bg-slate-950">
        <div className="w-16 h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400 mb-4">
          <ListTodo className="w-8 h-8" />
        </div>
        <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 mb-1">
          Select a Conversation
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
          Pick a team member or group channel from the list to collaborate, share deliverables, and manage tasks.
        </p>
      </div>
    );
  }

  // Check read-only permission for announcements
  const isReadOnly = activeChat.isReadOnly && !activeChat.adminIds.includes(currentUser.id);

  // Other party in 1:1 chat
  let otherUser = null;
  if (activeChat.type === 'direct') {
    const otherId = activeChat.participantIds.find((id) => id !== currentUser.id) || activeChat.participantIds[0];
    otherUser = getUserById(otherId);
  }
  const participantNames = activeChat.participantIds
    .map((id) => getUserById(id)?.name)
    .filter((name): name is string => Boolean(name));
  const visibleParticipantNames = participantNames.slice(0, 5);
  const hiddenParticipantCount = Math.max(0, participantNames.length - visibleParticipantNames.length);
  const participantSummary = participantNames.length > 0
    ? `${visibleParticipantNames.join(', ')}${hiddenParticipantCount > 0 ? ` +${hiddenParticipantCount}` : ''}`
    : `${activeChat.participantIds.length} members`;

  // Handle input change & mention trigger
  const resizeComposerInput = (element: HTMLTextAreaElement | null) => {
    if (!element) return;
    element.style.height = 'auto';
    const nextHeight = Math.min(element.scrollHeight, 128);
    element.style.height = `${nextHeight}px`;
    element.style.overflowY = element.scrollHeight > 128 ? 'auto' : 'hidden';
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    setInputText(value);
    resizeComposerInput(e.currentTarget);

    // Throttle / debounce real-time typing indicator over WebSocket
    if (activeChat) {
      const isNotEmpty = value.trim().length > 0;
      const now = Date.now();
      if (isNotEmpty) {
        if (now - lastTypingTimestampRef.current > 2000) {
          lastTypingTimestampRef.current = now;
          sendTypingIndicator(activeChat.id, true, 'typing', activeChat.participantIds);
        }
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => {
          if (activeChat) sendTypingIndicator(activeChat.id, false, 'idle', activeChat.participantIds);
          lastTypingTimestampRef.current = 0;
        }, 2500);
      } else {
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        sendTypingIndicator(activeChat.id, false, 'idle', activeChat.participantIds);
        lastTypingTimestampRef.current = 0;
      }
    }

    // Check if cursor is right after an '@'
    const lastAtPos = value.lastIndexOf('@');
    if (lastAtPos !== -1 && lastAtPos === value.length - 1) {
      setShowMentionMenu(true);
      setMentionFilter('');
    } else if (lastAtPos !== -1 && !value.slice(lastAtPos).includes(' ')) {
      setShowMentionMenu(true);
      setMentionFilter(value.slice(lastAtPos + 1).toLowerCase());
    } else {
      setShowMentionMenu(false);
    }
  };

  const handleCreateTaskInChat = () => {
    setShowAttachmentMenu(false);
    openCreateTaskModal({
      sourceChatId: activeChat.id,
      department: activeChat.department || currentUser.department,
      assigneeIds: activeChat.participantIds.filter((id) => id !== currentUser.id),
    });
  };

  const handleSelectMention = (userName: string) => {
    const lastAtPos = inputText.lastIndexOf('@');
    const newText = inputText.substring(0, lastAtPos) + `@${userName} `;
    setInputText(newText);
    setShowMentionMenu(false);
    inputRef.current?.focus();
    requestAnimationFrame(() => resizeComposerInput(inputRef.current));
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
  };

  const handleFileSelect = async (
    e: React.ChangeEvent<HTMLInputElement>,
    category: 'image' | 'doc'
  ) => {
    const files = Array.from(e.target.files || []);

    // Reset input so the same files can be selected again.
    e.target.value = '';
    if (files.length === 0 || !activeChat) return;

    const attachments = await Promise.all(
      files.map(
        (file) =>
          new Promise<TaskAttachment | null>((resolve) => {
            if (file.size > 18 * 1024 * 1024) {
              addToast(`${file.name} is too large. Maximum attachment size is 18 MB.`, 'warning');
              resolve(null);
              return;
            }

            const extension = file.name.toLowerCase().split('.').pop();
            let attType: TaskAttachment['type'] = category === 'image' ? 'image' : 'doc';
            if (file.type.startsWith('image/')) {
              attType = 'image';
            } else if (file.type === 'application/pdf' || extension === 'pdf') {
              attType = 'pdf';
            } else if (['xls', 'xlsx', 'csv'].includes(extension || '')) {
              attType = 'spreadsheet';
            }

            const reader = new FileReader();
            reader.onload = () => {
              resolve({
                id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                name: file.name,
                type: attType,
                url: reader.result as string,
                size: formatFileSize(file.size),
              });
            };
            reader.onerror = () => {
              addToast(`Could not read ${file.name}. Please try again.`, 'error');
              resolve(null);
            };
            reader.readAsDataURL(file);
          })
      )
    );

    const loadedAttachments = attachments.filter(
      (attachment): attachment is TaskAttachment => attachment !== null
    );
    if (loadedAttachments.length > 0) {
      setPendingAttachments((current) => [...current, ...loadedAttachments]);
      setShowAttachmentMenu(false);
      inputRef.current?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.indexOf('image') !== -1) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          const reader = new FileReader();
          reader.onload = () => {
            setPendingAttachments((current) => [...current, {
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
              name: file.name || `Pasted_Image_${new Date().toISOString().slice(0, 10)}.png`,
              type: 'image',
              url: reader.result as string,
              size: formatFileSize(file.size),
            }]);
          };
          reader.readAsDataURL(file);
          break;
        }
      }
    }
  };

  const handleSendMessage = () => {
    if ((!inputText.trim() && pendingAttachments.length === 0) || !activeChat) return;

    if (activeChat) {
      sendTypingIndicator(activeChat.id, false, 'idle', activeChat.participantIds);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      lastTypingTimestampRef.current = 0;
    }

    let fullText = inputText.trim();
    if (taskQuoteForComposer) {
      fullText = `[Ref: ${taskQuoteForComposer.code} - ${taskQuoteForComposer.title}]\n${fullText}`;
    }

    if (pendingAttachments.length > 0) {
      pendingAttachments.forEach((attachment, index) => {
        sendMessage(activeChat.id, index === 0 ? fullText : '', {
          replyTo: index === 0 ? replyMessage || undefined : undefined,
          attachment,
        });
      });
    } else {
      sendMessage(activeChat.id, fullText, {
        replyTo: replyMessage || undefined,
      });
    }

    setInputText('');
    if (inputRef.current) {
      inputRef.current.style.height = '38px';
      inputRef.current.style.overflowY = 'hidden';
    }
    setPendingAttachments([]);
    setReplyMessage(null);
    setTaskQuoteForComposer(null);
    setShowMentionMenu(false);
  };

  const formatRecordingTimer = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
  };

  const stopWaveformMonitor = () => {
    if (waveformRafRef.current) {
      cancelAnimationFrame(waveformRafRef.current);
      waveformRafRef.current = null;
    }
  };

  const startWaveformMonitor = (stream: MediaStream) => {
    try {
      stopWaveformMonitor();
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
        audioContextRef.current = new AudioCtx();
      }
      const ctx = audioContextRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      if (!analyserRef.current) {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.7;
        source.connect(analyser);
        analyserRef.current = analyser;
      }

      const analyser = analyserRef.current;
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        const now = performance.now();
        if (now - lastWaveformUpdateRef.current >= 75) {
          lastWaveformUpdateRef.current = now;
          analyser.getByteFrequencyData(dataArray);
          // Compute average mic energy and shift into a rolling WhatsApp-style waveform
          let sum = 0;
          const bins = Math.min(16, dataArray.length);
          for (let i = 0; i < bins; i += 1) sum += dataArray[i];
          const avg = bins > 0 ? sum / bins : 0;
          const level = Math.min(100, Math.max(16, Math.round((avg / 180) * 100)));
          setWaveformLevels((prev) => [...prev.slice(1), level]);
        }
        waveformRafRef.current = requestAnimationFrame(tick);
      };

      waveformRafRef.current = requestAnimationFrame(tick);
    } catch {
      // Waveform visualization is optional; recording still works without AudioContext
    }
  };

  const stopVoiceRecording = (discard: boolean) => {
    if (discard) recordingCancelledRef.current = true;
    stopWaveformMonitor();
    setRecordingState('idle');
    setPreviewAudioUrl(null);

    const chatId = recordingChatIdRef.current;
    if (chatId) sendTypingIndicator(chatId, false, 'idle');

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      audioContextRef.current?.close().catch(() => {});
      audioContextRef.current = null;
      analyserRef.current = null;
    }
  };

  const pauseVoiceRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== 'recording') return;

    try {
      if (typeof recorder.requestData === 'function') {
        recorder.requestData();
      }
      recorder.pause();
    } catch {
      // Some browsers might not support pause(); ignore gracefully
      return;
    }

    if (recordingStartedAtRef.current) {
      accumulatedMsRef.current += Date.now() - recordingStartedAtRef.current;
      recordingStartedAtRef.current = null;
    }

    stopWaveformMonitor();
    setRecordingSeconds(Math.max(1, Math.floor(accumulatedMsRef.current / 1000)));
    setRecordingState('paused');

    const chatId = recordingChatIdRef.current;
    if (chatId) sendTypingIndicator(chatId, false, 'idle');

    // Give MediaRecorder a moment to flush the requested chunk before building preview URL
    setTimeout(() => {
      if (recordingChunksRef.current.length > 0) {
        const blob = new Blob(recordingChunksRef.current, {
          type: recordingMimeTypeRef.current || 'audio/webm',
        });
        if (blob.size > 0) {
          setPreviewAudioUrl(URL.createObjectURL(blob));
        }
      }
    }, 80);
  };

  const resumeVoiceRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== 'paused') return;

    setPreviewAudioUrl(null);
    try {
      recorder.resume();
    } catch {
      return;
    }

    recordingStartedAtRef.current = Date.now();
    setRecordingState('recording');
    if (recordingStreamRef.current) {
      startWaveformMonitor(recordingStreamRef.current);
    }

    const chatId = recordingChatIdRef.current;
    if (chatId && activeChat) {
      sendTypingIndicator(chatId, true, 'recording', activeChat.participantIds);
    }
  };

  const startRecordingVoice = async () => {
    if (!activeChat) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      addToast('Voice recording is not supported in this browser. Use a secure connection and try again.', 'error');
      return;
    }

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const supportedMimeType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ].find((mimeType) => MediaRecorder.isTypeSupported(mimeType));
      const recorder = supportedMimeType
        ? new MediaRecorder(stream, { mimeType: supportedMimeType })
        : new MediaRecorder(stream);

      recordingMimeTypeRef.current = recorder.mimeType || supportedMimeType || 'audio/webm';
      recordingStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recordingChunksRef.current = [];
      accumulatedMsRef.current = 0;
      recordingStartedAtRef.current = Date.now();
      recordingChatIdRef.current = activeChat.id;
      recordingCancelledRef.current = false;
      setWaveformLevels(Array(24).fill(20));
      setPreviewAudioUrl(null);

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };

      recorder.onerror = () => {
        recordingCancelledRef.current = true;
        stopWaveformMonitor();
        addToast('Recording failed. Please check microphone permissions and try again.', 'error');
        setRecordingState('idle');
        setPreviewAudioUrl(null);
        const chatId = recordingChatIdRef.current;
        if (chatId) sendTypingIndicator(chatId, false, 'idle');
      };

      recorder.onstop = () => {
        const chunks = recordingChunksRef.current;
        recordingChunksRef.current = [];
        const mimeType = recorder.mimeType || recordingMimeTypeRef.current || 'audio/webm';
        const activeSegmentMs = recordingStartedAtRef.current
          ? Date.now() - recordingStartedAtRef.current
          : 0;
        const totalMs = accumulatedMsRef.current + activeSegmentMs;
        const duration = Math.max(1, Math.round(totalMs / 1000));
        const chatId = recordingChatIdRef.current;

        stopWaveformMonitor();
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        mediaRecorderRef.current = null;
        recordingStartedAtRef.current = null;
        accumulatedMsRef.current = 0;
        recordingChatIdRef.current = null;
        audioContextRef.current?.close().catch(() => {});
        audioContextRef.current = null;
        analyserRef.current = null;

        if (recordingCancelledRef.current) return;
        if (!chatId || chunks.length === 0) {
          addToast('No audio was captured. Please try recording again.', 'error');
          return;
        }

        const audioBlob = new Blob(chunks, { type: mimeType });
        if (audioBlob.size === 0) {
          addToast('No audio was captured. Please try recording again.', 'error');
          return;
        }

        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result !== 'string') {
            addToast('Could not prepare the voice note for sending.', 'error');
            return;
          }
          const extension = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm';
          sendMessage(chatId, '', {
            attachment: {
              id: `voice_${Date.now()}`,
              name: `Voice note.${extension}`,
              type: 'doc',
              url: reader.result,
              size: formatFileSize(audioBlob.size),
            },
            voiceDuration: duration,
          });
        };
        reader.onerror = () => addToast('Could not prepare the voice note for sending.', 'error');
        reader.readAsDataURL(audioBlob);
      };

      // Use 200ms timeslice so chunks are continuously flushed for pause-preview and reliable stop
      recorder.start(200);
      setRecordingSeconds(0);
      setRecordingState('recording');
      startWaveformMonitor(stream);
      sendTypingIndicator(activeChat.id, true, 'recording', activeChat.participantIds);
    } catch (error) {
      stopWaveformMonitor();
      stream?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      mediaRecorderRef.current = null;
      recordingChatIdRef.current = null;
      recordingStartedAtRef.current = null;
      accumulatedMsRef.current = 0;
      audioContextRef.current?.close().catch(() => {});
      audioContextRef.current = null;
      analyserRef.current = null;
      const chatId = activeChat.id;
      sendTypingIndicator(chatId, false, 'idle');
      setRecordingState('idle');
      setPreviewAudioUrl(null);
      console.error('Could not start voice recording:', error);
      addToast('Could not access the microphone. Check microphone permissions and try again.', 'error');
    }
  };

  const cancelRecordingVoice = () => stopVoiceRecording(true);

  const handleSendVoiceNote = () => stopVoiceRecording(false);

  const typingInfo = activeChat ? typingStatus[activeChat.id] : undefined;
  const isCurrentChatTyping = Boolean(typingInfo);
  const currentTypingName = typeof typingInfo === 'object' && typingInfo ? typingInfo.name : (typeof typingInfo === 'string' ? typingInfo : '');
  const isCurrentChatRecording = typeof typingInfo === 'object' && typingInfo ? typingInfo.status === 'recording' : false;

  // Group messages by date for date dividers
  const renderMessagesWithDates = () => {
    let lastDateStr = '';
    return chatMessages.map((msg) => {
      const msgDate = new Date(msg.timestamp);
      const today = new Date();
      const yesterday = new Date();
      yesterday.setDate(today.getDate() - 1);

      let dateLabel = msgDate.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
      if (msgDate.toDateString() === today.toDateString()) {
        dateLabel = 'Today';
      } else if (msgDate.toDateString() === yesterday.toDateString()) {
        dateLabel = 'Yesterday';
      }

      const showDateDivider = dateLabel !== lastDateStr;
      lastDateStr = dateLabel;

      return (
        <React.Fragment key={msg.id}>
          {showDateDivider && (
            <div className="flex items-center justify-center my-3 select-none">
              <span className="px-3 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-800/80 text-[10px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                {dateLabel}
              </span>
            </div>
          )}
          <MessageBubble message={msg} />
        </React.Fragment>
      );
    });
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[#efeae2]/85 dark:bg-[#0b141a] relative min-w-0 overflow-hidden">
      {/* Top Chat Header */}
      <div className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0 z-10 select-none">
        <div className="flex items-center gap-0 min-w-0">
          {/* Back button for mobile & mobile simulator */}
          <button
            onClick={() => {
              if (!goBack()) {
                setActiveChatId(null);
              }
            }}
            className={`${
              deviceView === 'desktop' ? 'hidden' : 'flex lg:hidden'
            } items-center gap-1 py-1.5 pl-1.5 -ml-1 text-slate-700 hover:text-slate-900 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors`}
            aria-label="Back to chat list"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          {/* Avatar with live online badge */}
          <div className="relative shrink-0">
            <div
              onClick={() => setIsGroupInfoOpen(true)}
              className={`w-9 h-9 rounded-full overflow-hidden flex items-center justify-center font-bold text-white text-xs cursor-pointer ${
                activeChat.avatarBg || 'bg-slate-600'
              }`}
            >
              {activeChat.type === 'direct' && otherUser ? (
                otherUser.avatarUrl ? (
                  <img src={otherUser.avatarUrl} alt={otherUser.name} className="w-full h-full object-cover" />
                ) : (
                  otherUser.avatar
                )
              ) : (
                activeChat.name[0]
              )}
            </div>
            {activeChat.type === 'direct' && otherUser?.status === 'online' && (
              <span
                className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white dark:border-slate-900"
                title="Online"
              />
            )}
          </div>

          {/* Title & subtitle */}
          <div
            onClick={() => setIsGroupInfoOpen(true)}
            className="min-w-0 cursor-pointer ml-1"
          >
            <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
              <span>{activeChat.type === 'direct' && otherUser ? otherUser.name : activeChat.name}</span>
            </h3>
            <p
              className="min-w-0 text-[11px] text-slate-500 dark:text-slate-400"
              title={participantNames.join(', ') || participantSummary}
            >
              {isCurrentChatTyping ? (
                <span className={isCurrentChatRecording ? "text-rose-600 dark:text-rose-400 font-medium italic animate-pulse flex items-center gap-1" : "text-indigo-600 dark:text-indigo-400 font-medium italic animate-pulse"}>
                  {isCurrentChatRecording && <Mic className="w-3 h-3 inline shrink-0" />}
                  {isCurrentChatRecording ? `${currentTypingName} is recording audio...` : `${currentTypingName} is typing...`}
                </span>
              ) : activeChat.type === 'direct' && otherUser ? (
                <span className="flex items-center gap-1.5 truncate">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      otherUser.status === 'online'
                        ? 'bg-emerald-500 animate-pulse'
                        : 'bg-slate-400 dark:bg-slate-500'
                    }`}
                  />
                  <span
                    className={
                      otherUser.status === 'online'
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                  >
                    {otherUser.status === 'online' ? 'online' : formatLastSeen(otherUser.lastSeen)}
                  </span>
                </span>
              ) : (
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate">
                    {participantNames.length > 0
                      ? visibleParticipantNames.join(', ')
                      : `${activeChat.participantIds.length} members`}
                  </span>
                  {hiddenParticipantCount > 0 && (
                    <span className="shrink-0 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-indigo-600 dark:bg-indigo-950/70 dark:text-indigo-300">
                      +{hiddenParticipantCount}
                    </span>
                  )}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Right Action Buttons */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* "Tasks in this chat" Button (Requirement #6) */}
          <button
            onClick={() => setIsTasksInChatOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/70 hover:bg-indigo-100/80 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-xs font-semibold transition-all shadow-2xs"
            title="View tasks created in this chat"
          >
            <ListTodo className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            <span className="hidden sm:inline">Tasks</span>
            <span className="px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[10px] font-bold tabular-nums">
              {chatTasks.length}
            </span>
          </button>

          {/* Group Info Trigger */}
          <button
            onClick={() => setIsGroupInfoOpen(true)}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Chat info & members"
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </div>

            {/* Linked Task Banner if chat is dedicated to a DMS task */}
      {linkedTask && (
        <div className="px-4 py-2 bg-indigo-50/90 dark:bg-indigo-950/40 border-b border-indigo-200/70 dark:border-indigo-900/50 flex items-center justify-between text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-100 dark:bg-indigo-900/80 px-2 py-0.5 rounded text-[11px] shrink-0">
              {linkedTask.code}
            </span>
            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
              {linkedTask.title}
            </span>
            <span className="text-[10px] text-slate-500 uppercase font-bold px-1.5 py-0.5 rounded bg-slate-200/60 dark:bg-slate-800 shrink-0">
              {linkedTask.status.replace('_', ' ')}
            </span>
          </div>
          <button
            onClick={() => openTaskDrawer(linkedTask.id)}
            className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline text-[11px] shrink-0 ml-2 cursor-pointer"
          >
            View Task Details &rarr;
          </button>
        </div>
      )}
      {/* Messages Scroll Area */}
      <div
        data-chat-message-area
        className="chat-message-scroll-area flex-1 overflow-y-auto p-3 sm:p-4 space-y-1"
      >
        {/* Pagination: Load older message history */}
        {activeChat && hasMoreOlderMessages[activeChat.id] !== false && chatMessages.length >= 20 && (
          <div className="flex justify-center my-2">
            <button
              onClick={() => loadOlderMessages(activeChat.id)}
              disabled={isLoadingOlderMessages}
              className="text-xs px-3.5 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 font-medium transition-colors flex items-center gap-1.5 shadow-2xs cursor-pointer"
            >
              {isLoadingOlderMessages ? (
                <>
                  <span className="w-3 h-3 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                  <span>Loading older messages...</span>
                </>
              ) : (
                <span>Load older messages</span>
              )}
            </button>
          </div>
        )}
        {chatMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-400 text-xs">
            <p>No messages yet in this conversation.</p>
            <p className="mt-1">Say hello or create a task using the buttons below!</p>
          </div>
        ) : (
          renderMessagesWithDates()
        )}

        {/* Live typing / recording indicator bubble */}
        {isCurrentChatTyping && (
          <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 text-xs py-1 px-2 animate-in fade-in">
            {isCurrentChatRecording ? (
              <>
                <Mic className="w-3.5 h-3.5 text-rose-500 animate-pulse shrink-0" />
                <span className="text-[11px] italic font-medium text-rose-600 dark:text-rose-400">
                  {currentTypingName} is recording audio...
                </span>
              </>
            ) : (
              <>
                <div className="flex gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce" />
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce [animation-delay:0.2s]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce [animation-delay:0.4s]" />
                </div>
                <span className="text-[11px] italic">{currentTypingName} is typing...</span>
              </>
            )}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Composer Area */}
      <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 sm:p-3 relative">
        {/* Reply Preview Bar */}
        {replyMessage && (
          <div className="mb-2 p-2 rounded-xl bg-slate-100 dark:bg-slate-800 border-l-3 border-indigo-600 flex items-center justify-between text-xs animate-in slide-in-from-bottom-2 duration-150">
            <div className="min-w-0 pr-2">
              <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                Replying to {replyMessage.senderName}
              </span>
              <p className="text-slate-600 dark:text-slate-300 truncate text-[11px]">
                {replyMessage.text}
              </p>
            </div>
            <button
              onClick={() => setReplyMessage(null)}
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Task Quote Bar (From "Discuss in chat") */}
        {taskQuoteForComposer && (
          <div className="mb-2 p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-between text-xs animate-in slide-in-from-bottom-2 duration-150">
            <div className="flex items-center gap-2 min-w-0 pr-2">
              <ListTodo className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <div className="min-w-0">
                <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                  {taskQuoteForComposer.code}:
                </span>{' '}
                <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                  {taskQuoteForComposer.title}
                </span>
              </div>
            </div>
            <button
              onClick={() => setTaskQuoteForComposer(null)}
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Pending Attachment Preview Bar */}
        {pendingAttachments.length > 0 && (
          <div className="mb-2 max-h-28 overflow-y-auto rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-2 space-y-1 animate-in slide-in-from-bottom-2 duration-150">
            {pendingAttachments.map((attachment) => (
              <div key={attachment.id} className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  {attachment.type === 'image' ? (
                    <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-200 dark:bg-slate-900">
                      <img src={attachment.url} alt={attachment.name} className="w-full h-full object-cover" />
                    </div>
                  ) : (
                    <div className="w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                      <FileText className="w-4 h-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">{attachment.name}</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">{attachment.size} • Ready to send</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700"
                  title="Remove attachment"
                  aria-label={`Remove ${attachment.name}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* @Mentions Autocomplete Popup */}
        {showMentionMenu && (
          <div className="absolute bottom-full left-4 mb-2 w-64 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 p-1.5 z-50 animate-in fade-in zoom-in-95 duration-100 max-h-48 overflow-y-auto">
            <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500 uppercase">
              Mention Team Member
            </div>
            {activeChat.participantIds
              .map((id) => getUserById(id))
              .filter((u): u is NonNullable<typeof u> => Boolean(u))
              .filter((u) => u.name.toLowerCase().includes(mentionFilter))
              .map((u) => (
                <button
                  key={u.id}
                  onClick={() => handleSelectMention(u.name.split(' ')[0])}
                  className="w-full flex items-center gap-2 px-2 py-1.5 text-xs text-left rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <div
                    className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0 ${u.avatarBg}`}
                  >
                    {u.avatar}
                  </div>
                  <span className="font-medium truncate">{u.name}</span>
                  <span className="text-[10px] text-slate-400 ml-auto truncate max-w-[120px]" title={u.designation}>
                    {u.designation}
                  </span>
                </button>
              ))}
          </div>
        )}

        {/* Read-only announcement banner or active input */}
        {isReadOnly ? (
          <div className="p-3 text-center text-xs text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 rounded-xl">
            Only channel administrators can post announcements.
          </div>
        ) : isRecordingVoice ? (
          <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-2xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700">
            {/* Discard / Trash */}
            <button
              type="button"
              onClick={cancelRecordingVoice}
              className="p-2 rounded-full text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-400 dark:hover:text-rose-400 dark:hover:bg-rose-950/50 transition-colors shrink-0"
              title="Discard voice note"
              aria-label="Discard voice note"
            >
              <Trash2 className="w-4 h-4" />
            </button>

            {/* Center: Live waveform + timer when recording, OR preview player when paused */}
            {recordingState === 'recording' ? (
              <div className="flex-1 flex items-center gap-3 min-w-0 px-1">
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse" />
                  <span className="text-xs font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                    {formatRecordingTimer(recordingSeconds)}
                  </span>
                </div>
                <div className="flex-1 flex items-center gap-[2.5px] h-7 overflow-hidden" aria-hidden="true">
                  {waveformLevels.map((lvl, idx) => (
                    <div
                      key={idx}
                      style={{ height: `${lvl}%` }}
                      className="flex-1 min-w-[2.5px] max-w-[4px] rounded-full bg-rose-500/80 dark:bg-rose-400/80 transition-all duration-75"
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex-1 flex items-center gap-2 min-w-0">
                {previewAudioUrl ? (
                  <VoiceNotePlayer src={previewAudioUrl} duration={recordingSeconds} />
                ) : (
                  <span className="text-xs font-mono font-semibold tabular-nums text-slate-600 dark:text-slate-300 px-2">
                    Paused · {formatRecordingTimer(recordingSeconds)}
                  </span>
                )}
              </div>
            )}

            {/* Right controls: Pause/Resume + Send */}
            <div className="flex items-center gap-1.5 shrink-0">
              {recordingState === 'recording' ? (
                <button
                  type="button"
                  onClick={pauseVoiceRecording}
                  className="p-2 rounded-full border border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
                  title="Pause recording"
                  aria-label="Pause recording"
                >
                  <Pause className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={resumeVoiceRecording}
                  className="p-2 rounded-full border border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
                  title="Resume recording"
                  aria-label="Resume recording"
                >
                  <Mic className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={handleSendVoiceNote}
                className="p-2.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-transform active:scale-95 flex items-center justify-center"
                title="Send voice note"
                aria-label="Send voice note"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-0 sm:gap-1">
            {/* Core Feature #2: Task button right in composer */}
            <button
              onClick={handleCreateTaskInChat}
              className="hidden sm:flex items-center gap-1 px-2.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900 text-indigo-600 dark:text-indigo-400 text-xs font-semibold transition-colors shrink-0"
              title="Create task in this chat"
            >
              <PlusSquare className="w-4 h-4" />
              <span>Task</span>
            </button>

            {/* Attachment Button */}
            <div className="relative" ref={attachmentMenuRef}>
              <button
                onClick={() => setShowAttachmentMenu(!showAttachmentMenu)}
                className="chat-composer-icon-button flex h-11 w-8 min-w-0 shrink-0 items-center justify-center rounded-xl p-0 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title="Attach file or photo"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              {/* Hidden file inputs for real device file selection */}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => handleFileSelect(e, 'image')}
              />
              <input
                ref={docInputRef}
                type="file"
                accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                multiple
                className="hidden"
                onChange={(e) => handleFileSelect(e, 'doc')}
              />

              {/* Attachment popover */}
              {showAttachmentMenu && (
                <div className="absolute bottom-full left-0 mb-2 w-52 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 p-1.5 z-50 animate-in fade-in zoom-in-95 duration-100 text-xs">
                  <button
                    onClick={() => {
                      setShowAttachmentMenu(false);
                      photoInputRef.current?.click();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <ImageIcon className="w-4 h-4 text-emerald-500" />
                    <span className="font-medium">Attach Photo</span>
                  </button>
                  <button
                    onClick={handleCreateTaskInChat}
                    className="sm:hidden w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <PlusSquare className="w-4 h-4 text-indigo-500" />
                    <span className="font-medium">Create task in this chat</span>
                  </button>
                  <button
                    onClick={() => {
                      setShowAttachmentMenu(false);
                      docInputRef.current?.click();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <FileText className="w-4 h-4 text-indigo-500" />
                    <span className="font-medium">Attach Document</span>
                  </button>
                </div>
              )}
            </div>

            {/* Emoji Picker Button (WhatsApp-style) */}
            <div className="relative" ref={emojiPickerRef}>
              <button
                type="button"
                onClick={() => setShowEmojiPicker((prev) => !prev)}
                className={`chat-composer-icon-button flex h-11 w-8 min-w-0 shrink-0 items-center justify-center rounded-xl p-0 transition-colors ${
                  showEmojiPicker
                    ? 'text-emerald-600 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-950/60'
                    : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                title="Insert emoji"
                aria-label="Insert emoji"
              >
                <Smile className="w-4 h-4" />
              </button>
              {showEmojiPicker && (
                <div className="absolute bottom-full left-0 mb-2 z-50 animate-in fade-in zoom-in-95 duration-100">
                  <EmojiPicker
                    className="w-72"
                    onSelect={(emoji) => {
                      const el = inputRef.current;
                      if (el && typeof el.selectionStart === 'number') {
                        const start = el.selectionStart;
                        const end = el.selectionEnd ?? start;
                        setInputText((prev) => prev.slice(0, start) + emoji + prev.slice(end));
                        setTimeout(() => {
                          el.focus();
                          const pos = start + emoji.length;
                          el.setSelectionRange(pos, pos);
                        }, 0);
                      } else {
                        setInputText((prev) => prev + emoji);
                        inputRef.current?.focus();
                      }
                    }}
                  />
                </div>
              )}
            </div>

            {/* Input Box */}
            <div className="flex-1 min-w-0 relative">
              <textarea
                ref={inputRef}
                rows={1}
                placeholder={pendingAttachments.length > 0 ? "Add a caption..." : "Type a message..."}
                value={inputText}
                onChange={handleInputChange}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendMessage();
                  }
                }}
                className="block w-full min-w-0 min-h-[38px] max-h-32 resize-none overflow-y-hidden px-3.5 py-2 text-xs sm:text-sm leading-5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-transparent focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 [&::placeholder]:whitespace-nowrap [&::placeholder]:overflow-hidden [&::placeholder]:text-ellipsis focus:outline-none transition-colors"
              />
            </div>

            {/* Voice note recording trigger */}
            {!inputText.trim() && pendingAttachments.length === 0 && (
              <button
                onClick={startRecordingVoice}
                className="p-2 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors shrink-0"
                title="Record a voice note"
              >
                <Mic className="w-4 h-4" />
              </button>
            )}

            {/* Send Button */}
            <button
              onClick={handleSendMessage}
              disabled={!inputText.trim() && pendingAttachments.length === 0}
              className="chat-composer-send-button p-2 sm:px-3.5 sm:py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:hover:bg-indigo-600 text-white font-semibold text-xs transition-colors flex items-center gap-1.5 shrink-0 shadow-xs"
              title="Send message"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
