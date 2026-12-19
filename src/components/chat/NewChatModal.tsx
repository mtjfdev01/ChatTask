import React, { useState, useMemo, useEffect } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { formatDepartmentName, formatLastSeen } from '../../services/dmsApi';
import { X, Search, Check, Users, MessageSquare } from 'lucide-react';

export const NewChatModal: React.FC = () => {
  const {
    isNewChatModalOpen,
    setIsNewChatModalOpen,
    users,
    getUserAvatarUrlById,
    currentUser,
    departments: storeDepartments,
    createChat,
    chats,
    setActiveChatId,
  } = useAppStore();

  const [search, setSearch] = useState('');
  const [selectedDepartment, setSelectedDepartment] = useState('all');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');

  useEffect(() => {
    if (isNewChatModalOpen) setSelectedDepartment('all');
  }, [isNewChatModalOpen]);

  // Other users (excluding currentUser)
  const availableUsers = users.filter((u) => u.id !== currentUser.id);

  // Combine backend departments with any departments present on users.
  const departmentOptions = useMemo(() => {
    const depts = new Map<string, string>();
    storeDepartments.forEach((department) => {
      const id = String(department.id).trim().toLowerCase();
      if (id) depts.set(id, department.label || formatDepartmentName(id));
    });
    availableUsers.forEach((u) => {
      const id = u.department?.trim().toLowerCase();
      if (id && !depts.has(id)) depts.set(id, formatDepartmentName(id));
    });
    return Array.from(depts, ([id, label]) => ({ id, label })).sort((a, b) =>
      a.label.localeCompare(b.label)
    );
  }, [availableUsers, storeDepartments]);

  const visibleDepartments = departmentOptions.filter(
    (department) => selectedDepartment === 'all' || department.id === selectedDepartment
  );
  const normalizedSearch = search.trim().toLowerCase();
  const visibleDepartmentGroups = visibleDepartments
    .map(({ id }) => ({
      id,
      users: availableUsers
        .filter((user) => user.department?.trim().toLowerCase() === id)
        .filter(
          (user) =>
            user.name.toLowerCase().includes(normalizedSearch) ||
            user.designation.toLowerCase().includes(normalizedSearch) ||
            user.email.toLowerCase().includes(normalizedSearch)
        ),
    }))
    .filter((department) => department.users.length > 0);

  if (!isNewChatModalOpen) return null;

  const toggleSelectUser = (userId: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const handleStartConversation = () => {
    if (selectedUserIds.length === 0) return;
    if (selectedUserIds.length > 1 && !groupName.trim()) return;

    if (selectedUserIds.length === 1) {
      // Direct 1:1 chat
      const targetUser = users.find((u) => u.id === selectedUserIds[0]);
      if (!targetUser) return;

      // 1. Check if active direct chat with messages already exists
      const existing = chats.find(
        (c) =>
          c.type === 'direct' &&
          !c.isDraft &&
          Boolean(c.lastMessage) &&
          c.participantIds?.map(String).includes(String(currentUser.id)) &&
          c.participantIds?.map(String).includes(String(targetUser.id))
      );

      if (existing) {
        setActiveChatId(existing.id);
        setIsNewChatModalOpen(false);
        return;
      }

      // 2. Check if an existing draft chat is already open for this colleague
      const existingDraft = chats.find(
        (c) =>
          c.type === 'direct' &&
          c.isDraft &&
          c.participantIds?.map(String).includes(String(currentUser.id)) &&
          c.participantIds?.map(String).includes(String(targetUser.id))
      );

      if (existingDraft) {
        setActiveChatId(existingDraft.id);
        setIsNewChatModalOpen(false);
        return;
      }

      const newChatId = createChat({
        name: targetUser.name,
        type: 'direct',
        participantIds: [targetUser.id],
        department: targetUser.department,
      });
      setActiveChatId(newChatId);
    } else {
      // Group chat
      const newChatId = createChat({
        name: groupName.trim(),
        type: 'group',
        participantIds: selectedUserIds,
        department: currentUser.department,
      });
      setActiveChatId(newChatId);
    }

    setIsNewChatModalOpen(false);
  };

  const canStartConversation =
    selectedUserIds.length > 0 && (selectedUserIds.length === 1 || Boolean(groupName.trim()));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col max-h-[85vh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              New Conversation
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select one colleague for direct chat, or multiple for department group discussion.
            </p>
          </div>
          <button
            onClick={() => setIsNewChatModalOpen(false)}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search & required group name input if multiple colleagues are selected */}
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search users by name, designation, or email..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <label className="sr-only" htmlFor="new-chat-department-filter">
              Filter by department
            </label>
            <select
              id="new-chat-department-filter"
              value={selectedDepartment}
              onChange={(event) => setSelectedDepartment(event.target.value)}
              className="w-full sm:w-48 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            >
              <option value="all">All Departments</option>
              {departmentOptions.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.label}
                </option>
              ))}
            </select>
          </div>

          {selectedUserIds.length > 1 && (
            <div className="animate-in fade-in duration-150">
              <label
                htmlFor="new-chat-group-name"
                className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Group name <span className="text-rose-600 dark:text-rose-400">(required)</span>
              </label>
              <input
                id="new-chat-group-name"
                type="text"
                placeholder="Enter a name for this group"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                required
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
              <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                Choose a name so members can identify this group in their chat list.
              </p>
            </div>
          )}
        </div>

        {/* User Directory Grouped by Real DMS Department */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {visibleDepartmentGroups.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No colleagues match the selected department and search.
            </div>
          ) : visibleDepartmentGroups.map(({ id: dept, users: deptUsers }) => {
            return (
              <div key={dept} className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 overflow-hidden">
                <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider p-2.5 bg-slate-100/70 dark:bg-slate-800/60 flex items-center justify-between">
                  <span>{formatDepartmentName(dept)} Department</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 font-semibold">
                    {deptUsers.length}
                  </span>
                </div>
                <div className="p-1 space-y-1">
                  {deptUsers.map((user) => {
                    const isSelected = selectedUserIds.includes(user.id);
                    const avatarUrl = getUserAvatarUrlById(user.id);

                    return (
                      <div key={user.id} className="relative group">
                        <button
                          onClick={() => toggleSelectUser(user.id)}
                          className={`w-full flex items-center justify-between p-2 rounded-lg text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700'
                              : 'hover:bg-white dark:hover:bg-slate-800 border border-transparent'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="relative shrink-0">
                              <div
                                className={`w-8 h-8 overflow-hidden rounded-full flex items-center justify-center font-bold text-white text-xs ${user.avatarBg}`}
                              >
                                {avatarUrl ? (
                                  <img
                                    src={avatarUrl}
                                    alt={user.name}
                                    className="h-full w-full object-cover"
                                  />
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
                              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {user.name}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {user.designation} ·{' '}
                                <span className={user.status === 'online' ? 'text-emerald-600 dark:text-emerald-400 font-medium' : ''}>
                                  {user.status === 'online' ? 'online' : formatLastSeen(user.lastSeen)}
                                </span>
                              </p>
                            </div>
                          </div>

                          {/* Checkbox */}
                          <div
                            className={`w-5 h-5 rounded-full border flex items-center justify-center transition-colors shrink-0 ${
                              isSelected
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800'
                            }`}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5" />}
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex items-center justify-between">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {selectedUserIds.length === 0
              ? 'No colleagues selected'
              : `${selectedUserIds.length} ${selectedUserIds.length === 1 ? 'colleague' : 'colleagues'} selected`}
          </span>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsNewChatModalOpen(false)}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleStartConversation}
              disabled={!canStartConversation}
              className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors disabled:opacity-40 cursor-pointer flex items-center gap-1.5"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>{selectedUserIds.length > 1 ? 'Start Group Discussion' : 'Start Chat'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
