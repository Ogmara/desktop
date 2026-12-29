/**
 * WebSocket real-time manager — wraps SDK subscribe() with reactive state.
 *
 * Manages a single WebSocket connection to the L2 node with auto-reconnect.
 * Components register event handlers that are called when events arrive.
 */

import { createSignal } from 'solid-js';
import { subscribe, type WsSubscription, type WsEvent, type WalletSigner, NetworkMismatchError, NodeMismatchError } from '@ogmara/sdk';
import { expectedNetwork } from './clientNetwork';
import { getCurrentNodeUrl, leaveRefusedNode } from './api';

type EventHandler = (event: WsEvent) => void;

const [wsConnected, setWsConnected] = createSignal(false);
const handlers = new Set<EventHandler>();

let subscription: WsSubscription | null = null;

export { wsConnected };

/** Initialize the WebSocket connection. */
export function initWs(signer?: WalletSigner): void {
  closeWs();

  const nodeUrl = getCurrentNodeUrl();
  if (!nodeUrl) return;

  subscription = subscribe({
    nodeUrl,
    signer,
    // Pinned configured network (desktop 1.88.0): a node on another one is
    // refused before anything is signed, and the subscription closes.
    expectedNetwork: expectedNetwork(),
    onError: (e: Error) => {
      if (e instanceof NetworkMismatchError) console.warn('[ws] node is on another network — not connected');
      if (e instanceof NodeMismatchError) {
        console.warn('[ws] not connected:', e.message);
        void leaveRefusedNode(nodeUrl);
      }
    },
    subscribeDm: !!signer,
    autoReconnect: true,
    reconnectDelay: 1000,
    maxReconnectDelay: 30000,
    onEvent: (event: WsEvent) => {
      for (const handler of handlers) {
        try {
          handler(event);
        } catch {
          // Don't let one handler crash others
        }
      }
    },
    onStateChange: (connected: boolean) => {
      setWsConnected(connected);
    },
  });
}

/**
 * True if a WebSocket subscription currently exists (connected or
 * mid-reconnect). Used by `switchNodeSilent` to decide whether to
 * follow a node switch: at cold boot the connection is owned solely
 * by App.tsx's `startWebSocket()` (which attaches the vault signer
 * after `initAuth()`), so a concurrent `bootstrapNodeSelection()`
 * switch must NOT open its own — possibly anonymous — socket and race
 * to be the last writer. Once the app is running, a live subscription
 * exists and a switch correctly reconnects to the new node.
 */
export function wsIsActive(): boolean {
  return subscription !== null;
}

/** Close the WebSocket connection. */
export function closeWs(): void {
  if (subscription) {
    subscription.close();
    subscription = null;
  }
  setWsConnected(false);
}

/** Subscribe to specific channels for real-time updates. */
export function wsSubscribeChannels(channelIds: string[]): void {
  if (subscription && channelIds.length > 0) {
    subscription.subscribe(channelIds);
  }
}

/** Unsubscribe from channels. */
export function wsUnsubscribeChannels(channelIds: string[]): void {
  if (subscription && channelIds.length > 0) {
    subscription.unsubscribe(channelIds);
  }
}

/**
 * Register an event handler. Returns an unsubscribe function.
 * Call the returned function in Solid.js onCleanup() for automatic cleanup.
 */
export function onWsEvent(handler: EventHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}
