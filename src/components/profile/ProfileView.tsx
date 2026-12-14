import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { dmsApi, formatDepartmentName } from '../../services/dmsApi';
import type { User as AppUser } from '../../types';
import {
  disablePushNotifications,
  enablePushNotifications,
  getPushNotificationStatus,
  PushNotificationStatus,
  supportsPushNotifications,
} from '../../services/pushNotifications';
import {
  Shield,
  Bell,
  Briefcase,
  Mail,
  Phone,
  Sun,
  Moon,
  CheckCircle2,
  Clock,
  AlertCircle,
  Users,
  IdCard,
  LogOut,
  RefreshCw,
  Building2,
  Key,
  ShieldAlert,
  Camera,
  Trash2,
  X,
} from 'lucide-react';

const AVATAR_CROP_SIZE = 256;

interface AvatarCrop {
  x: number;
  y: number;
  zoom: number;
}

interface AvatarCropDrag {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  overflowX: number;
  overflowY: number;
}

function cropAvatarToDataUrl(image: HTMLImageElement, crop: AvatarCrop): string {
  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_CROP_SIZE;
  canvas.height = AVATAR_CROP_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process profile picture.');

  const scale = AVATAR_CROP_SIZE / Math.min(image.naturalWidth, image.naturalHeight) * crop.zoom;
  const sourceSize = AVATAR_CROP_SIZE / scale;
  const sx = (image.naturalWidth - sourceSize) * crop.x / 100;
  const sy = (image.naturalHeight - sourceSize) * crop.y / 100;
  ctx.drawImage(image, sx, sy, sourceSize, sourceSize, 0, 0, AVATAR_CROP_SIZE, AVATAR_CROP_SIZE);
  return canvas.toDataURL('image/jpeg', 0.85);
}

export const ProfileView: React.FC = () => {
  const {
    currentUser,
    logout,
    refreshDmsData,
    updateProfileAvatar,
    isLoadingDms,
    isDark,
    toggleTheme,
    tasks,
    addToast,
    isDmsConnected,
    deviceView,
  } = useAppStore();

  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushNotificationStatus | null>(null);
  const [isPushLoading, setIsPushLoading] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [isDirectReportsOpen, setIsDirectReportsOpen] = useState(false);
  const [directReports, setDirectReports] = useState<AppUser[]>([]);
  const [isLoadingDirectReports, setIsLoadingDirectReports] = useState(false);
  const [directReportsError, setDirectReportsError] = useState<string | null>(null);
  const [isUpdatingAvatar, setIsUpdatingAvatar] = useState(false);
  const [avatarCropSource, setAvatarCropSource] = useState<string | null>(null);
  const [avatarCropImageSize, setAvatarCropImageSize] = useState<{ width: number; height: number } | null>(null);
  const [avatarCrop, setAvatarCrop] = useState<AvatarCrop>({ x: 50, y: 50, zoom: 1 });
  const [isDraggingCrop, setIsDraggingCrop] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const avatarCropImageRef = useRef<HTMLImageElement>(null);
  const avatarCropDragRef = useRef<AvatarCropDrag | null>(null);
  const pushSupported = supportsPushNotifications();
  const cropScale = avatarCropImageSize
    ? AVATAR_CROP_SIZE / Math.min(avatarCropImageSize.width, avatarCropImageSize.height) * avatarCrop.zoom
    : 1;
  const cropImageWidth = avatarCropImageSize ? avatarCropImageSize.width * cropScale : AVATAR_CROP_SIZE;
  const cropImageHeight = avatarCropImageSize ? avatarCropImageSize.height * cropScale : AVATAR_CROP_SIZE;

  useEffect(() => {
    if (!avatarCropSource) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isUpdatingAvatar) {
        setAvatarCropSource(null);
        setAvatarCropImageSize(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [avatarCropSource, isUpdatingAvatar]);

  useEffect(() => {
    if (!isDirectReportsOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsDirectReportsOpen(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDirectReportsOpen]);

  useEffect(() => {
    if (!pushSupported) return;
    let isMounted = true;
    getPushNotificationStatus()
      .then((status) => {
        if (isMounted) setPushStatus(status);
      })
      .catch((error: unknown) => {
        if (isMounted) {
          setPushError(error instanceof Error ? error.message : 'Could not load notification settings.');
        }
      });
    return () => {
      isMounted = false;
    };
  }, [pushSupported]);

  const myTasks = tasks.filter((t) => t.assigneeIds.includes(currentUser.id));
  const completedTasks = myTasks.filter((t) => t.status === 'completed');
  const inProgressTasks = myTasks.filter((t) => t.status === 'in_progress');
  const reviewTasks = tasks.filter((t) => t.creatorId === currentUser.id && t.status === 'under_review');

  const handleLogout = async () => {
    try {
      setIsLoggingOut(true);
      await logout();
    } finally {
      setIsLoggingOut(false);
    }
  };

  const handleAvatarFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      addToast('Please select a valid image file.', 'warning');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        addToast('Could not read image file.', 'error');
        return;
      }
      setAvatarCropSource(reader.result);
      setAvatarCropImageSize(null);
      setAvatarCrop({ x: 50, y: 50, zoom: 1 });
    };
    reader.onerror = () => addToast('Could not read image file.', 'error');
    reader.readAsDataURL(file);
  };

  const handleSaveAvatarCrop = async () => {
    const image = avatarCropImageRef.current;
    if (!image || !avatarCropImageSize || isUpdatingAvatar) return;

    try {
      setIsUpdatingAvatar(true);
      const saved = await updateProfileAvatar(cropAvatarToDataUrl(image, avatarCrop));
      if (saved) {
        setAvatarCropSource(null);
        setAvatarCropImageSize(null);
      }
    } catch (error) {
      addToast(error instanceof Error ? error.message : 'Could not process profile picture.', 'error');
    } finally {
      setIsUpdatingAvatar(false);
    }
  };

  const handleCropPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!avatarCropImageSize || event.button !== 0) return;
    const frameSize = event.currentTarget.clientWidth;
    const scale = frameSize / Math.min(avatarCropImageSize.width, avatarCropImageSize.height) * avatarCrop.zoom;
    avatarCropDragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: avatarCrop.x,
      startY: avatarCrop.y,
      overflowX: Math.max(0, avatarCropImageSize.width * scale - frameSize),
      overflowY: Math.max(0, avatarCropImageSize.height * scale - frameSize),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDraggingCrop(true);
  };

  const handleCropPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = avatarCropDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const x = drag.overflowX > 0
      ? Math.min(100, Math.max(0, drag.startX - (event.clientX - drag.startClientX) / drag.overflowX * 100))
      : drag.startX;
    const y = drag.overflowY > 0
      ? Math.min(100, Math.max(0, drag.startY - (event.clientY - drag.startClientY) / drag.overflowY * 100))
      : drag.startY;
    setAvatarCrop((crop) => ({ ...crop, x, y }));
  };

  const handleCropPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (avatarCropDragRef.current?.pointerId !== event.pointerId) return;
    avatarCropDragRef.current = null;
    setIsDraggingCrop(false);
  };

  const handleOpenDirectReports = async () => {
    setIsDirectReportsOpen(true);
    setIsLoadingDirectReports(true);
    setDirectReportsError(null);
    setDirectReports([]);

    try {
      const reportIds = new Set((currentUser.directReportIds || []).map(String));
      const users = await dmsApi.fetchUsers();
      const matchedUsers = users
        .filter((user) => reportIds.has(String(user.id)))
        .sort((a, b) => a.name.localeCompare(b.name));

      setDirectReports(matchedUsers);
      if (matchedUsers.length < reportIds.size) {
        setDirectReportsError('Some direct reports could not be loaded. Please try again.');
      }
    } catch (error) {
      console.error('Could not load direct reports:', error);
      setDirectReportsError('Could not load direct reports. Please try again.');
    } finally {
      setIsLoadingDirectReports(false);
    }
  };

  const handlePushNotificationToggle = async () => {
    setIsPushLoading(true);
    setPushError(null);
    try {
      const status = pushStatus?.subscribed
        ? await disablePushNotifications()
        : await enablePushNotifications();
      setPushStatus(status);
      addToast(
        status.subscribed
          ? 'Message notifications are enabled on this device.'
          : 'Message notifications are disabled on this device.',
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not update notification settings.';
      setPushError(message);
      addToast(message, 'warning');
    } finally {
      setIsPushLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50/60 dark:bg-slate-950 overflow-y-auto">
      {/* Top Banner & Profile Info */}
      <div className="p-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center gap-4">
            {/* ADDED: Profile picture with upload & remove controls */}
            <div className="flex shrink-0 flex-col items-center gap-1.5">
              <div
                className={`w-16 h-16 rounded-full overflow-hidden flex items-center justify-center text-white text-2xl font-bold shadow-md ${currentUser.avatarBg}`}
              >
                {currentUser.avatarUrl ? (
                  <img
                    src={currentUser.avatarUrl}
                    alt={currentUser.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  currentUser.avatar
                )}
              </div>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleAvatarFileSelect}
              />
              <div className="flex items-center justify-center gap-1">
                <button
                  type="button"
                  disabled={isUpdatingAvatar}
                  onClick={() => avatarInputRef.current?.click()}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-emerald-700 transition-colors hover:bg-emerald-50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                  title="Change profile picture"
                  aria-label="Change profile picture"
                >
                  <Camera className="h-3 w-3" />
                </button>
                {currentUser.avatarUrl && (
                  <button
                    type="button"
                    disabled={isUpdatingAvatar}
                    onClick={() => void updateProfileAvatar(null)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-rose-600 transition-colors hover:bg-rose-50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 dark:text-rose-300 dark:hover:bg-rose-950/40"
                    title="Remove profile picture"
                    aria-label="Remove profile picture"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
                  {currentUser.name}
                </h2>
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" title="Active Online" />
              </div>

              <p className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300">
                {currentUser.designation}
              </p>

              <div className="flex flex-wrap items-center gap-3 mt-1.5 text-xs text-slate-400 dark:text-slate-500">
                <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                  <Briefcase className="w-3.5 h-3.5" />
                  {formatDepartmentName(currentUser.department)} Department
                </span>
                <span>·</span>
                <span className="flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5" />
                  {currentUser.email}
                </span>
                {currentUser.phone && (
                  <>
                    <span>·</span>
                    <span className="flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5" />
                      {currentUser.phone}
                    </span>
                  </>
                )}
                {currentUser.managerName && (
                  <>
                    <span>·</span>
                    <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                      Reports to: {currentUser.managerName}
                    </span>
                  </>
                )}
                {currentUser.directReportIds && (
                  <>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={handleOpenDirectReports}
                      aria-haspopup="dialog"
                      className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 font-semibold underline decoration-dotted underline-offset-2 hover:text-indigo-700 dark:hover:text-indigo-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 rounded-sm"
                    >
                      <Users className="w-3.5 h-3.5" />
                      {currentUser.directReportIds.length} Direct Reports
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Quick User Stats from DMS Tasks */}
          <div className="grid grid-cols-3 gap-3 mt-6">
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 text-center">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Assigned Tasks</span>
              <p className="text-lg font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums mt-0.5">
                {myTasks.length}
              </p>
            </div>
            <div className="p-3.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 text-center">
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">Completed</span>
              <p className="text-lg font-bold text-emerald-900 dark:text-emerald-300 font-mono tabular-nums mt-0.5">
                {completedTasks.length}
              </p>
            </div>
            <div className="p-3.5 rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 text-center">
              <span className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">Pending Review</span>
              <p className="text-lg font-bold text-amber-900 dark:text-amber-300 font-mono tabular-nums mt-0.5">
                {reviewTasks.length}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Account Details & Session Management */}
      <div className="max-w-2xl mx-auto w-full p-6 space-y-6">
        {/* Account Information Card */}
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <IdCard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">
                Authenticated Account Information
              </h3>
            </div>
            <button
              onClick={() => refreshDmsData()}
              disabled={isLoadingDms}
              className="text-xs text-slate-400 hover:text-emerald-600 flex items-center gap-1 cursor-pointer font-medium"
              title="Refresh profile from ERP API"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDms ? 'animate-spin text-emerald-600' : ''}`} />
              <span>{isLoadingDms ? 'Refreshing...' : 'Refresh Profile'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 block font-medium">Full Name</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 text-sm">{currentUser.name}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 block font-medium">Official Email</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">{currentUser.email || 'None'}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 block font-medium">Designation / Role</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">{currentUser.designation}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 block font-medium">Department</span>
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">{formatDepartmentName(currentUser.department)}</span>
            </div>
          </div>
        </div>

        {/* Theme Preference */}
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs">
          <button
            type="button"
            onClick={toggleTheme}
            className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 dark:bg-slate-800">
                {isDark ? (
                  <Sun className="w-4 h-4 text-amber-500" />
                ) : (
                  <Moon className="w-4 h-4 text-slate-500" />
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Theme Preference
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Switch between light and dark appearance.
                </p>
              </div>
            </div>
            <span className="shrink-0 text-[11px] font-semibold text-slate-400 capitalize">
              {isDark ? 'Dark' : 'Light'}
            </span>
          </button>
        </div>

        {/* Push Notifications */}
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs space-y-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 dark:bg-indigo-950/50">
              <Bell className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Message Notifications
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Get notified about new messages when ChatTask is in the background or closed.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {!pushSupported
                ? 'Push notifications require HTTPS and a supported browser.'
                : pushStatus?.subscribed
                  ? 'Enabled on this device'
                  : pushStatus?.enabled
                    ? 'Not enabled on this device'
                    : pushStatus
                      ? pushStatus.error ||
                        'Push notifications are not configured on the DDR server. Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT, then redeploy.'
                      : 'Checking notification settings...'}
            </p>
            {pushSupported && (
              <button
                type="button"
                onClick={handlePushNotificationToggle}
                disabled={isPushLoading || !pushStatus?.enabled}
                className={`w-full sm:w-auto min-h-11 px-4 py-2 rounded-xl text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  pushStatus?.subscribed
                    ? 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                }`}
              >
                {isPushLoading
                  ? 'Updating...'
                  : pushStatus?.subscribed
                    ? 'Turn off on this device'
                    : 'Enable notifications'}
              </button>
            )}
          </div>

          {typeof Notification !== 'undefined' && Notification.permission === 'denied' && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Notifications are blocked by your browser. Allow them in browser or device settings first.
            </p>
          )}
          {pushError && (
            <p role="status" className="text-xs text-rose-600 dark:text-rose-400">
              {pushError}
            </p>
          )}
        </div>

        {/* DMS Core Integration Card */}
        {/* <div className={`${deviceView === 'mobile' ? 'hidden' : 'hidden sm:block'} p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs space-y-4`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">
                ERP-Task Core Integration Status
              </h3>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                isLoadingDms
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                  : isDmsConnected
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                    : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isLoadingDms
                    ? 'bg-amber-500 animate-pulse'
                    : isDmsConnected
                      ? 'bg-emerald-500'
                      : 'bg-rose-500'
                }`}
              />
              {isLoadingDms ? 'Checking connection...' : isDmsConnected ? 'Connected' : 'Disconnected'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 block">Single Source of Truth</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">ERP-Task REST APIs</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 block">Database Storage</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 font-mono">task_db (PostgreSQL)</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 block">Active Tasks In Scope</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 font-mono">{tasks.length} tasks</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 block">Authentication Mode</span>
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">JWT Bearer Session</span>
            </div>
          </div>
        </div> */}

        {/* Clear & Visible Logout Section */}
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-rose-200/80 dark:border-rose-900/50 shadow-2xs space-y-4">
          <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
            <LogOut className="w-4 h-4" />
            <h3 className="text-xs font-bold uppercase tracking-wider">
              Account Session Management
            </h3>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400">
            Sign out to securely close your active session on this device. You will be redirected to the sign-in screen.
          </p>

          <button
            type="button"
            onClick={handleLogout}
            disabled={isLoggingOut}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 active:bg-rose-800 dark:bg-rose-600 dark:hover:bg-rose-500 text-white font-bold text-xs shadow-md shadow-rose-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <LogOut className="w-4 h-4" />
            <span>{isLoggingOut ? 'Signing Out...' : 'Sign Out of Account'}</span>
          </button>
        </div>
      </div>

      {avatarCropSource && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="avatar-crop-title"
            className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h2 id="avatar-crop-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Adjust profile photo
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Drag the photo to reposition it, then adjust zoom.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAvatarCropSource(null);
                  setAvatarCropImageSize(null);
                }}
                disabled={isUpdatingAvatar}
                aria-label="Cancel profile photo crop"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </header>

            <div className="space-y-5 p-3">
              <div
                role="img"
                aria-label="Profile photo crop preview. Drag to reposition."
                className={`mx-auto h-64 w-64 max-w-full touch-none select-none overflow-hidden rounded-full bg-slate-100 ring-4 ring-white shadow-md dark:bg-slate-800 dark:ring-slate-700 ${
                  isDraggingCrop ? 'cursor-grabbing' : 'cursor-grab'
                }`}
                onPointerDown={handleCropPointerDown}
                onPointerMove={handleCropPointerMove}
                onPointerUp={handleCropPointerEnd}
                onPointerCancel={handleCropPointerEnd}
                onLostPointerCapture={handleCropPointerEnd}
              >
                <div className="relative h-full w-full">
                  <img
                    ref={avatarCropImageRef}
                    src={avatarCropSource}
                    alt="Profile photo crop preview"
                    draggable={false}
                    onLoad={(event) => {
                      const { naturalWidth, naturalHeight } = event.currentTarget;
                      setAvatarCropImageSize({ width: naturalWidth, height: naturalHeight });
                    }}
                    onError={() => {
                      setAvatarCropSource(null);
                      addToast('Could not load image file.', 'error');
                    }}
                    className={avatarCropImageSize
                      ? 'pointer-events-none absolute max-w-none select-none'
                      : 'h-full w-full object-cover object-center'}
                    style={avatarCropImageSize ? {
                        width: `${cropImageWidth}px`,
                        height: `${cropImageHeight}px`,
                        left: `${(AVATAR_CROP_SIZE - cropImageWidth) * avatarCrop.x / 100}px`,
                        top: `${(AVATAR_CROP_SIZE - cropImageHeight) * avatarCrop.y / 100}px`,
                      } : undefined}
                  />
                </div>
              </div>

              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Zoom
                <input
                  type="range"
                  min="1"
                  max="3"
                  step="0.01"
                  value={avatarCrop.zoom}
                  onChange={(event) => setAvatarCrop((crop) => ({ ...crop, zoom: Number(event.target.value) }))}
                  className="mt-2 block w-full accent-indigo-600"
                />
              </label>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAvatarCropSource(null);
                    setAvatarCropImageSize(null);
                  }}
                  disabled={isUpdatingAvatar}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveAvatarCrop}
                  disabled={!avatarCropImageSize || isUpdatingAvatar}
                  className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {isUpdatingAvatar ? 'Saving...' : 'Save photo'}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {isDirectReportsOpen && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm"
          onClick={() => setIsDirectReportsOpen(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="direct-reports-title"
            className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h2
                  id="direct-reports-title"
                  className="text-base font-bold text-slate-900 dark:text-slate-100"
                >
                  Direct Reports
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  People who report to {currentUser.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsDirectReportsOpen(false)}
                aria-label="Close direct reports"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                ×
              </button>
            </header>

            <div className="min-h-24 overflow-y-auto p-3">
              {isLoadingDirectReports ? (
                <div className="flex min-h-24 items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  Loading direct reports...
                </div>
              ) : (
                <>
                  {directReportsError && (
                    <p
                      role="status"
                      className="mb-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                    >
                      {directReportsError}
                    </p>
                  )}
                  {directReports.length > 0 ? (
                    <ul className="space-y-1">
                      {directReports.map((report) => (
                        <li
                          key={report.id}
                          className="flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                        >
                          <span
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${report.avatarBg}`}
                          >
                            {report.avatar}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
                              {report.name}
                            </span>
                            <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                              {report.designation} · {formatDepartmentName(report.department)}
                            </span>
                            {report.email && (
                              <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">
                                {report.email}
                              </span>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    !directReportsError && (
                      <p className="px-3 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                        No direct reports found.
                      </p>
                    )
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
