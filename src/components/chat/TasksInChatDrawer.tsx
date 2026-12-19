import React, { useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { TaskCard } from '../tasks/TaskCard';
import { Task, TaskStatus } from '../../types';
import { X, PlusCircle, ListTodo, Filter, ChevronDown } from 'lucide-react';

type TaskStatusFilter = 'all' | TaskStatus;

const TASK_STATUS_FILTERS: { id: TaskStatusFilter; label: string }[] = [
  { id: 'all', label: 'All tasks' },
  { id: 'todo', label: 'To Do' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'under_review', label: 'Pending Approval' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'completed', label: 'Completed' },
  { id: 'closed', label: 'Closed' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'cancelled', label: 'Cancelled' },
];

function matchesStatusFilter(task: Task, filter: TaskStatusFilter): boolean {
  return filter === 'all' || task.status === filter;
}

export const TasksInChatDrawer: React.FC = () => {
  const {
    activeChat,
    isTasksInChatOpen,
    setIsTasksInChatOpen,
    getTasksForChat,
    openCreateTaskModal,
    currentUser,
  } = useAppStore();

  const [statusFilter, setStatusFilter] = useState<TaskStatusFilter>('all');

  if (!isTasksInChatOpen || !activeChat) return null;

  // Find all tasks associated with this conversation (using unified store resolver)
  const chatTasks = activeChat ? getTasksForChat(activeChat.id) : [];

  const filteredTasks = chatTasks.filter((task) => matchesStatusFilter(task, statusFilter));
  const statusFilters = TASK_STATUS_FILTERS.map((filter) => ({
    ...filter,
    count: chatTasks.filter((task) => matchesStatusFilter(task, filter.id)).length,
  }));

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/40 backdrop-blur-xs flex justify-end animate-in fade-in duration-150">
      <div className="w-full max-w-md h-full bg-white dark:bg-slate-900 shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col animate-in slide-in-from-right duration-200">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ListTodo className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Tasks in this Chat
            </h3>
            <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/80 text-[11px] font-mono tabular-nums text-emerald-800 dark:text-emerald-300">
              {chatTasks.length}
            </span>
          </div>
          <button
            onClick={() => setIsTasksInChatOpen(false)}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Status filter */}
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
          <label htmlFor="tasks-in-chat-status-filter" className="sr-only">
            Filter tasks by status
          </label>
          <div className="relative">
            <Filter className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <select
              id="tasks-in-chat-status-filter"
              value={statusFilter}
              onChange={(event) => {
                const selectedFilter = TASK_STATUS_FILTERS.find(
                  (filter) => filter.id === event.target.value,
                );
                if (selectedFilter) setStatusFilter(selectedFilter.id);
              }}
              className="w-full appearance-none rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-10 text-sm font-medium text-slate-700 outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {statusFilters.map((filter) => (
                <option key={filter.id} value={filter.id}>
                  {filter.label} ({filter.count})
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            Showing {filteredTasks.length} of {chatTasks.length} tasks
          </p>
        </div>

        {/* Task List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {filteredTasks.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center p-6 text-slate-400 text-xs">
              <ListTodo className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-2" />
              <p>No tasks associated with this chat or filter.</p>
            </div>
          ) : (
            filteredTasks.map((task) => (
              <TaskCard key={task.id} task={task} variant="list" />
            ))
          )}
        </div>

        {/* Bottom CTA to add task directly to this chat */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
          <button
            onClick={() => {
              setIsTasksInChatOpen(false);
              openCreateTaskModal({
                sourceChatId: activeChat.id,
                department: activeChat.department || currentUser.department,
                assigneeIds: activeChat.participantIds.filter((id) => id !== currentUser.id),
              });
            }}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Create New Task in this Chat</span>
          </button>
        </div>
      </div>
    </div>
  );
};
