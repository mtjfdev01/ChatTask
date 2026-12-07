import { dmsApi } from './dmsApi';

export interface PushNotificationStatus {
  enabled: boolean;
  publicKey: string | null;
  subscribed: boolean;
  /** Server-side reason when enabled is false (e.g. missing VAPID_PUBLIC_KEY). */
  error?: string | null;
}

const decodeVapidPublicKey = (publicKey: string): Uint8Array<ArrayBuffer> => {
  const padding = '='.repeat((4 - (publicKey.length % 4)) % 4);
  const base64 = (publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const key = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let index = 0; index < rawData.length; index += 1) {
    key[index] = rawData.charCodeAt(index);
  }
  return key;
};

export const supportsPushNotifications = (): boolean =>
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  'Notification' in window &&
  'serviceWorker' in navigator &&
  'PushManager' in window;

export async function getPushNotificationStatus(): Promise<PushNotificationStatus> {
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  const endpoint = subscription ? `?endpoint=${encodeURIComponent(subscription.endpoint)}` : '';
  const response = await dmsApi.request<{ success: boolean; data: PushNotificationStatus }>(
    `/chat/push/status${endpoint}`,
  );
  return response.data;
}

export async function syncPushNotificationSubscription(): Promise<PushNotificationStatus> {
  if (!supportsPushNotifications()) {
    throw new Error('Push notifications are not supported in this browser or connection.');
  }
  if (Notification.permission !== 'granted') {
    throw new Error('Allow notifications in your browser before enabling message alerts.');
  }

  const status = await getPushNotificationStatus();
  if (!status.enabled || !status.publicKey) {
    throw new Error('Push notifications are not configured on the server yet.');
  }

  const registration = await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ||
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeVapidPublicKey(status.publicKey),
    }));

  await dmsApi.request('/chat/push/subscriptions', {
    method: 'POST',
    body: JSON.stringify(subscription.toJSON()),
  });

  return { ...status, subscribed: true };
}

export async function enablePushNotifications(): Promise<PushNotificationStatus> {
  if (!supportsPushNotifications()) {
    throw new Error('Push notifications require a supported browser and a secure HTTPS connection.');
  }

  const permission =
    Notification.permission === 'default'
      ? await Notification.requestPermission()
      : Notification.permission;

  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notifications are blocked. Allow them in your browser or device settings.'
        : 'Notification permission was not granted.',
    );
  }

  return syncPushNotificationSubscription();
}

export async function disablePushNotifications(): Promise<PushNotificationStatus> {
  if (!supportsPushNotifications()) {
    throw new Error('Push notifications are not supported in this browser.');
  }

  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();

  if (subscription) {
    await dmsApi.request('/chat/push/subscriptions', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
    const unsubscribed = await subscription.unsubscribe();
    if (!unsubscribed) {
      throw new Error('The browser could not disable this push subscription.');
    }
  }

  return getPushNotificationStatus();
}
