import { io, Socket } from 'socket.io-client';
import { ChatMessage } from '../types';
import { getDmsBaseUrl } from './dmsApi';

export type SocketEventHandler = (...args: any[]) => void;

class ChatSocketService {
  private socket: Socket | null = null;
  private currentUserId: string | null = null;
  private currentChatId: string | null = null;
  private listeners: Map<string, Set<SocketEventHandler>> = new Map();
  private isConnecting: boolean = false;
  private isExplicitlyDisconnected: boolean = false;
  private markReadTimers = new Map<string, NodeJS.Timeout>();
  private markDeliveredTimers = new Map<string, NodeJS.Timeout>();
  private appVisibility: 'foreground' | 'background' = 'foreground';

  private getSocketUrl(): string {
    const baseUrl = getDmsBaseUrl();
    if (baseUrl.startsWith('/')) {
      if (typeof window !== 'undefined' && window.location) {
        const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
        return `${protocol}//${window.location.hostname}:3000`;
      }
      return 'http://localhost:3000';
    }
    return baseUrl;
  }

  public connect(token?: string, userId?: string): void {
    if (typeof window === 'undefined') return;

    const authToken = token || localStorage.getItem('dms_token') || '';
    const uid = userId || localStorage.getItem('dmstask_persisted_user_id') || '';
    this.currentUserId = uid;
    this.isExplicitlyDisconnected = false;

    if (this.socket?.connected) {
      // If already connected and userId changes/refreshes, ensure user's personal room is joined
      if (uid) {
        this.socket.emit('join_user', { userId: uid });
      }
      return;
    }

    if (this.socket && !this.socket.connected) {
      this.socket.auth = { token: authToken, userId: uid };
      this.socket.connect();
      return;
    }

    if (this.isConnecting) return;
    this.isConnecting = true;

    try {
      const baseUrl = this.getSocketUrl().replace(/\/$/, '');
      this.socket = io(`${baseUrl}/ws_chat`, {
        transports: ['websocket', 'polling'],
        auth: {
          token: authToken,
          userId: uid,
        },
        withCredentials: true,
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: 10000,
      });

      this.socket.on('connect', () => {
        this.isConnecting = false;
        // Re-read real visibility — backgrounded tabs can reconnect while frozen
        // and must not stay marked "foreground" (that skips push + fakes ticks).
        if (typeof document !== 'undefined') {
          this.appVisibility =
            document.visibilityState === 'visible' ? 'foreground' : 'background';
        }
        // Ensure user joins their private room upon connection/reconnection
        if (this.currentUserId) {
          this.socket?.emit('join_user', { userId: this.currentUserId });
        }
        // Re-join active conversation room if one is currently open
        if (this.currentChatId) {
          this.socket?.emit('join_conversation', { conversationId: this.currentChatId });
        }
        this.socket?.emit('app_visibility', {
          userId: this.currentUserId,
          state: this.appVisibility,
        });
        this.triggerLocalEvent('connection_status', { connected: true });
      });

      this.socket.on('disconnect', (reason) => {
        this.isConnecting = false;
        this.triggerLocalEvent('connection_status', { connected: false, reason });
      });

      this.socket.on('connect_error', (err) => {
        this.isConnecting = false;
        this.triggerLocalEvent('connection_status', { connected: false, error: err?.message });
      });

      // Server-emitted real-time events
      this.socket.on('new_message', (msg: any) => {
        this.triggerLocalEvent('new_message', msg);
      });

      this.socket.on('message_reaction_updated', (msg: ChatMessage) => {
        this.triggerLocalEvent('message_reaction_updated', msg);
      });

      this.socket.on('receipt_update', (payload: any) => {
        this.triggerLocalEvent('receipt_update', payload);
      });

      this.socket.on('conversation_updated', (payload: any) => {
        this.triggerLocalEvent('conversation_updated', payload);
      });

      // Real-time unread count updates emitted from backend ChatGateway
      this.socket.on('unread_count_updated', (payload: any) => {
        this.triggerLocalEvent('unread_count_updated', payload);
      });

      this.socket.on('conversation_saved', (conv: any) => {
        this.triggerLocalEvent('conversation_saved', conv);
      });

      this.socket.on('conversation_deleted', (payload: any) => {
        this.triggerLocalEvent('conversation_deleted', payload);
      });

      // ADDED: Forward real-time message deletion & group membership updates from Socket.IO
      this.socket.on('message_deleted', (payload: any) => {
        this.triggerLocalEvent('message_deleted', payload);
      });

      this.socket.on('group_members_updated', (payload: any) => {
        this.triggerLocalEvent('group_members_updated', payload);
      });

      // ADDED: Forward real-time message edits & profile picture updates
      this.socket.on('message_edited', (payload: any) => {
        this.triggerLocalEvent('message_edited', payload);
      });

      this.socket.on('user_avatar_updated', (payload: any) => {
        this.triggerLocalEvent('user_avatar_updated', payload);
      });

      this.socket.on('typing_indicator', (payload: any) => {
        this.triggerLocalEvent('typing_indicator', payload);
      });

      this.socket.on('user_presence', (payload: any) => {
        this.triggerLocalEvent('user_presence', payload);
      });

      this.socket.on('presence_sync', (payload: any) => {
        this.triggerLocalEvent('presence_sync', payload);
      });

      this.socket.on('connected', (payload: any) => {
        if (payload?.onlineUsers || payload?.lastSeen) {
          this.triggerLocalEvent('presence_sync', payload);
        }
      });
    } catch (err) {
      this.isConnecting = false;
      console.warn('Socket connection initialization error:', err);
    }
  }

  public reconnect(): void {
    if (this.socket) {
      if (!this.socket.connected) {
        this.socket.connect();
      }
    } else {
      this.connect();
    }
  }

  /** Tell the server whether this device can process realtime JS right now. */
  public setAppVisibility(state: 'foreground' | 'background'): void {
    this.appVisibility = state;
    if (this.socket?.connected) {
      this.socket.emit('app_visibility', {
        userId: this.currentUserId,
        state,
      });
    }
  }

  public disconnect(): void {
    this.isExplicitlyDisconnected = true;
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.isConnecting = false;
  }

  public isConnected(): boolean {
    return Boolean(this.socket?.connected);
  }

  public requestPresenceSync(): void {
    if (this.socket?.connected) {
      this.socket.emit('get_presence');
    }
  }

  // ADDED: Send chat messages directly over Socket.IO with acknowledgement
  public sendMessage(payload: any): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.socket?.connected) {
        reject(new Error('Socket not connected'));
        return;
      }
      const timeout = setTimeout(() => {
        reject(new Error('Socket send_message timed out'));
      }, 8000);

      this.socket.emit('send_message', payload, (ack: any) => {
        clearTimeout(timeout);
        if (ack?.success && ack?.data) {
          resolve(ack.data);
        } else if (ack?.success === false) {
          reject(new Error(ack?.message || 'Failed to send message via socket'));
        } else {
          resolve(ack);
        }
      });
    });
  }

  // ADDED: Edit chat messages over Socket.IO with acknowledgement
  public editMessage(messageId: string, text: string, userId?: string): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.socket?.connected) {
        reject(new Error('Socket not connected'));
        return;
      }
      const timeout = setTimeout(() => {
        reject(new Error('Socket edit_message timed out'));
      }, 8000);

      this.socket.emit(
        'edit_message',
        { messageId, text, userId: userId || this.currentUserId },
        (ack: any) => {
          clearTimeout(timeout);
          if (ack?.success && ack?.data) {
            resolve(ack.data);
          } else if (ack?.success === false) {
            reject(new Error(ack?.message || 'Failed to edit message via socket'));
          } else {
            resolve(ack);
          }
        }
      );
    });
  }

  // ADDED: Delete chat messages over Socket.IO with acknowledgement
  public deleteMessage(
    messageId: string,
    mode: 'for_me' | 'for_everyone',
    userId?: string
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.socket?.connected) {
        reject(new Error('Socket not connected'));
        return;
      }
      const timeout = setTimeout(() => {
        reject(new Error('Socket delete_message timed out'));
      }, 8000);

      this.socket.emit(
        'delete_message',
        { messageId, mode, userId: userId || this.currentUserId },
        (ack: any) => {
          clearTimeout(timeout);
          if (ack?.success && ack?.data) {
            resolve(ack.data);
          } else if (ack?.success === false) {
            reject(new Error(ack?.message || 'Failed to delete message via socket'));
          } else {
            resolve(ack);
          }
        }
      );
    });
  }

  public joinConversation(conversationId: string): void {
    this.currentChatId = conversationId;
    if (this.socket?.connected) {
      this.socket.emit('join_conversation', { conversationId });
    }
  }

  public leaveConversation(conversationId: string): void {
    if (this.currentChatId === conversationId) {
      this.currentChatId = null;
    }
    if (this.socket?.connected) {
      this.socket.emit('leave_conversation', { conversationId });
    }
  }

  public sendTyping(
    conversationId: string,
    isTyping: boolean,
    userId?: string,
    status: 'typing' | 'recording' | 'idle' = isTyping ? 'typing' : 'idle',
    participantIds?: string[]
  ): void {
    if (this.socket?.connected) {
      this.socket.emit('typing', {
        conversationId,
        isTyping,
        userId: userId || this.currentUserId,
        status,
        participantIds,
      });
    }
  }

  public markConversationRead(conversationId: string, userId?: string): void {
    if (!this.socket?.connected || !conversationId) return;
    const uid = userId || this.currentUserId;
    if (!uid) return;

    if (this.markReadTimers.has(conversationId)) {
      clearTimeout(this.markReadTimers.get(conversationId)!);
    }

    const timer = setTimeout(() => {
      this.markReadTimers.delete(conversationId);
      if (this.socket?.connected) {
        this.socket.emit('mark_read', {
          conversationId,
          userId: uid,
        });
      }
    }, 250);

    this.markReadTimers.set(conversationId, timer);
  }

  public markConversationDelivered(conversationId: string, userId?: string): void {
    if (!this.socket?.connected || !conversationId) return;
    const uid = userId || this.currentUserId;
    if (!uid) return;

    if (this.markDeliveredTimers.has(conversationId)) {
      clearTimeout(this.markDeliveredTimers.get(conversationId)!);
    }

    const timer = setTimeout(() => {
      this.markDeliveredTimers.delete(conversationId);
      if (this.socket?.connected) {
        this.socket.emit('mark_delivered', {
          conversationId,
          userId: uid,
        });
      }
    }, 250);

    this.markDeliveredTimers.set(conversationId, timer);
  }

  // --- Pub/Sub listener registry ---

  public on(event: string, handler: SocketEventHandler): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(handler);
    return () => {
      this.listeners.get(event)?.delete(handler);
    };
  }

  private triggerLocalEvent(event: string, data: any): void {
    const set = this.listeners.get(event);
    if (set) {
      for (const fn of set) {
        try {
          fn(data);
        } catch (e) {
          console.error(`Error in socket listener for ${event}:`, e);
        }
      }
    }
  }
}

export const chatSocket = new ChatSocketService();
