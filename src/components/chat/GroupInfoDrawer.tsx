import React, { useMemo, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { TaskCard } from '../tasks/TaskCard';
import { formatLastSeen } from '../../services/dmsApi';
import {
  X,
  Shield,
  FileText,
  Trash2,
  UserPlus,
  UserMinus,
  LogOut,
  Search,
  Check,
} from 'lucide-react';

export const GroupInfoDrawer: React.FC = () => {
  const {
    activeChat,
    isGroupInfoOpen,
    setIsGroupInfoOpen,
    currentUser,
    getUserById,
    users,
    chatMessages,
    getTasksForChat,
    deleteChat,
    addGroupMembers,
    removeGroupMember,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<'members' | 'tasks' | 'media'>('members');
  const [isDeleting, setIsDeleting] = useState(false);
  // ADDED: Group member management state
  const [showAddMembers, setShowAddMembers] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [isUpdatingMembers, setIsUpdatingMembers] = useState(false);

  const isGroup = activeChat?.type === 'group';
  const isGroupAdmin = Boolean(
    activeChat &&
      isGroup &&
      (activeChat.adminIds || []).map(String).includes(String(currentUser.id))
  );

  const availableUsersToAdd = useMemo(() => {
    if (!activeChat || !isGroup) return [];
    const existingSet = new Set((activeChat.participantIds || []).map(String));
    const q = memberSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (existingSet.has(String(u.id))) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        (u.designation || '').toLowerCase().includes(q) ||
        (u.department || '').toLowerCase().includes(q)
      );
    });
  }, [activeChat, isGroup, users, memberSearch]);

  if (!isGroupInfoOpen || !activeChat) return null;

  const handleAddSelectedMembers = async () => {
    if (selectedUserIds.length === 0 || isUpdatingMembers) return;
    setIsUpdatingMembers(true);
    try {
      const ok = await addGroupMembers(activeChat.id, selectedUserIds);
      if (ok) {
        setSelectedUserIds([]);
        setMemberSearch('');
        setShowAddMembers(false);
      }
    } finally {
      setIsUpdatingMembers(false);
    }
  };

  const handleRemoveMember = async (memberId: string, memberName: string) => {
    const isSelf = String(memberId) === String(currentUser.id);
    const promptMsg = isSelf
      ? `Leave "${activeChat.name}"?`
      : `Remove ${memberName} from "${activeChat.name}"?`;
    if (!window.confirm(promptMsg)) return;
    setIsUpdatingMembers(true);
    try {
      const ok = await removeGroupMember(activeChat.id, memberId);
      if (ok && isSelf) {
        setIsGroupInfoOpen(false);
      }
    } finally {
      setIsUpdatingMembers(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Are you sure you want to delete "${activeChat.name}"? This will permanently remove it.`)) {
      return;
    }
    try {
      setIsDeleting(true);
      const ok = await deleteChat(activeChat.id);
      if (ok) {
        setIsGroupInfoOpen(false);
      }
    } finally {
      setIsDeleting(false);
    }
  };

  // Tasks created or shared in this chat
  const chatTasks = activeChat ? getTasksForChat(activeChat.id) : [];

  // Shared media from chat messages
  const sharedMedia = chatMessages.filter((m) => m.attachment);

  const isDirect = activeChat.type === 'direct';
  const directContact = isDirect
    ? getUserById(
        activeChat.participantIds.find(
          (id) => String(id) !== String(currentUser.id)
        ) || ''
      )
    : undefined;
  const heroName = isDirect && directContact ? directContact.name : activeChat.name;
  const heroAvatarBg = isDirect
    ? directContact?.avatarBg || activeChat.avatarBg || 'bg-slate-600'
    : activeChat.avatarBg || 'bg-slate-600';

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/40 backdrop-blur-xs flex justify-end animate-in fade-in duration-150">
      <div className="w-full max-w-md h-full bg-white dark:bg-slate-900 shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col animate-in slide-in-from-right duration-200">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            {isDirect ? 'Contact Details' : 'Group Information'}
          </h3>
          <button
            onClick={() => setIsGroupInfoOpen(false)}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Hero Section */}
        <div className="p-6 text-center border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/40">
          <div
            className={`w-16 h-16 rounded-2xl mx-auto flex items-center justify-center overflow-hidden text-white text-xl font-bold shadow-md mb-3 ${
              heroAvatarBg
            }`}
          >
            {isDirect && directContact?.avatarUrl ? (
              <img
                src={directContact.avatarUrl}
                alt={directContact.name}
                className="h-full w-full object-cover object-center"
              />
            ) : (
              isDirect
                ? directContact?.avatar || activeChat.avatar || heroName[0]
                : activeChat.name[0]
            )}
          </div>
          <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {heroName}
          </h4>
        </div>

        {/* Segmented Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 px-4 pt-2 bg-white dark:bg-slate-900">
          <button
            onClick={() => setActiveTab('members')}
            className={`flex-1 pb-2.5 text-xs font-semibold text-center border-b-2 transition-all ${
              activeTab === 'members'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800'
            }`}
          >
            Members ({activeChat.participantIds.length})
          </button>
          <button
            onClick={() => setActiveTab('tasks')}
            className={`flex-1 pb-2.5 text-xs font-semibold text-center border-b-2 transition-all ${
              activeTab === 'tasks'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800'
            }`}
          >
            Tasks ({chatTasks.length})
          </button>
          <button
            onClick={() => setActiveTab('media')}
            className={`flex-1 pb-2.5 text-xs font-semibold text-center border-b-2 transition-all ${
              activeTab === 'media'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800'
            }`}
          >
            Files ({sharedMedia.length})
          </button>
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {/* Members Tab */}
          {activeTab === 'members' && (
            <div className="space-y-2.5">
              {/* ADDED: Admin Add-Member controls for Group Chats */}
              {isGroup && isGroupAdmin && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddMembers((prev) => !prev);
                      setSelectedUserIds([]);
                      setMemberSearch('');
                    }}
                    className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 rounded-xl border border-emerald-200 dark:border-emerald-800/60 transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{showAddMembers ? 'Close Add Members' : 'Add Group Members'}</span>
                  </button>

                  {showAddMembers && (
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={memberSearch}
                          onChange={(e) => setMemberSearch(e.target.value)}
                          placeholder="Search colleagues to add..."
                          className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      <div className="max-h-40 overflow-y-auto space-y-1">
                        {availableUsersToAdd.length === 0 ? (
                          <p className="text-[11px] text-slate-400 text-center py-3">
                            No available colleagues to add.
                          </p>
                        ) : (
                          availableUsersToAdd.map((u) => {
                            const uid = String(u.id);
                            const isSelected = selectedUserIds.includes(uid);
                            return (
                              <button
                                key={uid}
                                type="button"
                                onClick={() =>
                                  setSelectedUserIds((prev) =>
                                    prev.includes(uid)
                                      ? prev.filter((id) => id !== uid)
                                      : [...prev, uid]
                                  )
                                }
                                className={`w-full flex items-center justify-between gap-2 p-2 rounded-lg text-left transition-colors ${
                                  isSelected
                                    ? 'bg-emerald-50 dark:bg-emerald-950/50'
                                    : 'hover:bg-white dark:hover:bg-slate-800'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <div
                                    className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0 ${u.avatarBg}`}
                                  >
                                    {u.avatar}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                                      {u.name}
                                    </p>
                                    <p className="text-[10px] text-slate-400 truncate">
                                      {u.designation || u.department}
                                    </p>
                                  </div>
                                </div>
                                <span
                                  className={`w-4 h-4 rounded-full flex items-center justify-center border shrink-0 ${
                                    isSelected
                                      ? 'bg-emerald-600 border-emerald-600 text-white'
                                      : 'border-slate-300 dark:border-slate-600'
                                  }`}
                                >
                                  {isSelected && <Check className="w-3 h-3" />}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={handleAddSelectedMembers}
                        disabled={selectedUserIds.length === 0 || isUpdatingMembers}
                        className="w-full py-1.5 px-3 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {isUpdatingMembers
                          ? 'Adding...'
                          : `Add Selected (${selectedUserIds.length})`}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activeChat.participantIds.map((userId) => {
                const user = getUserById(userId);
                if (!user) return null;
                const isAdmin = (activeChat.adminIds || []).map(String).includes(String(userId));
                const isSelf = String(userId) === String(currentUser.id);

                return (
                  <div
                    key={userId}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative">
                        <div
                          className={`w-8 h-8 rounded-full overflow-hidden flex items-center justify-center font-bold text-white text-xs ${user.avatarBg}`}
                        >
                          {user.avatarUrl ? (
                            <img src={user.avatarUrl} alt={user.name} className="w-full h-full object-cover" />
                          ) : (
                            user.avatar
                          )}
                        </div>
                        <span
                          className={`absolute bottom-0 right-0 w-2 h-2 rounded-full ring-2 ring-white dark:ring-slate-900 ${
                            user.status === 'online' ? 'bg-emerald-500' : 'bg-slate-400'
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {user.name}
                          </p>
                          {isSelf && (
                            <span className="text-[10px] text-slate-400">(You)</span>
                          )}
                          {isGroup && isAdmin && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-semibold bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                              <Shield className="w-2.5 h-2.5" />
                              Admin
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {user.designation} ·{' '}
                          <span className={user.status === 'online' ? 'text-emerald-600 dark:text-emerald-400 font-medium' : ''}>
                            {user.status === 'online' ? 'online' : formatLastSeen(user.lastSeen)}
                          </span>
                        </p>
                      </div>
                    </div>

                    {isGroup && isGroupAdmin && !isSelf && (
                      <button
                        type="button"
                        onClick={() => handleRemoveMember(String(userId), user.name)}
                        disabled={isUpdatingMembers}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors shrink-0 disabled:opacity-50"
                        title={`Remove ${user.name}`}
                        aria-label={`Remove ${user.name}`}
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}

              {/* ADDED: Leave Group button for group members */}
              {isGroup && (
                <button
                  type="button"
                  onClick={() => handleRemoveMember(String(currentUser.id), currentUser.name)}
                  disabled={isUpdatingMembers}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/80 dark:hover:bg-amber-900/50 rounded-xl border border-amber-200/80 dark:border-amber-900/50 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Leave Group</span>
                </button>
              )}
            </div>
          )}

          {/* Tasks Tab */}
          {activeTab === 'tasks' && (
            <div className="space-y-3">
              {chatTasks.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  No tasks created in this chat yet.
                </div>
              ) : (
                chatTasks.map((task) => (
                  <TaskCard key={task.id} task={task} variant="list" />
                ))
              )}
            </div>
          )}

          {/* Shared Media Tab */}
          {activeTab === 'media' && (
            <div className="space-y-2">
              {sharedMedia.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  No attachments shared yet.
                </div>
              ) : (
                sharedMedia.map((m) => {
                  if (!m.attachment) return null;
                  const isImg = m.attachment.type === 'image';

                  return (
                    <div
                      key={m.id}
                      className="flex items-center gap-3 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <div className="w-10 h-10 rounded-lg bg-indigo-50 dark:bg-indigo-950 flex items-center justify-center text-indigo-600 shrink-0 overflow-hidden">
                        {isImg ? (
                          <img
                            src={m.attachment.url}
                            alt=""
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <FileText className="w-5 h-5" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {m.attachment.name}
                        </p>
                        <p className="text-[10px] text-slate-400 font-mono tabular-nums">
                          {m.attachment.size || 'Attachment'}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Delete Conversation action for non-permanent channels */}
          {activeChat.type !== 'channel' && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
              <button
                onClick={handleDelete}
                disabled={isDeleting}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50/60 dark:bg-rose-950/30 hover:bg-rose-100/80 dark:hover:bg-rose-900/50 rounded-xl border border-rose-200/80 dark:border-rose-900/50 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Deleting...' : 'Delete Conversation'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
