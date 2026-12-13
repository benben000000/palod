'use client';

import { useEffect } from 'react';

const AUTH_BROADCAST_CHANNEL = 'palod_auth_channel';
const LOGOUT_STORAGE_KEY = 'palod_logout_broadcast';
const TAB_INSTANCE_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;
let intentionalSignOutInProgress = false;

export function broadcastSignOutClient(): void {
  if (typeof window === 'undefined') return;
  intentionalSignOutInProgress = true;
  try {
    window.sessionStorage.clear();
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  try {
    window.localStorage.setItem(LOGOUT_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      ch.postMessage({ type: 'SIGNED_OUT', senderId: TAB_INSTANCE_ID, ts: Date.now() });
      ch.close();
    }
  } catch {
    // Ignore unsupported BroadcastChannel contexts
  }
}

export function SessionGuard({
  requireAuth = true,
  onUnauthenticated,
}: {
  requireAuth?: boolean;
  onUnauthenticated?: () => void;
}) {
  useEffect(() => {
    let active = true;

    function handleMissingSession(forceRedirectOnFail: boolean) {
      if (!active || intentionalSignOutInProgress) return;
      onUnauthenticated?.();
      if (requireAuth && forceRedirectOnFail) {
        const nextPath = `${window.location.pathname}${window.location.search}`;
        window.location.replace(`/login?next=${encodeURIComponent(nextPath)}`);
      }
    }

    async function verifyActiveSession(forceRedirectOnFail: boolean) {
      if (intentionalSignOutInProgress) return;
      try {
        const res = await fetch('/api/auth/session', {
          method: 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
        });
        if (!res.ok) {
          handleMissingSession(forceRedirectOnFail);
        }
      } catch {
        // Leave current screen untouched on transient offline error unless explicitly signed out
      }
    }

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void verifyActiveSession(true);
      }
    };

    const onPopState = () => {
      void verifyActiveSession(true);
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === LOGOUT_STORAGE_KEY) {
        handleMissingSession(true);
      }
    };

    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('popstate', onPopState);
    window.addEventListener('storage', onStorage);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
        channel.onmessage = (msg: MessageEvent<{ type?: string; senderId?: string }>) => {
          if (msg.data?.type === 'SIGNED_OUT' && msg.data?.senderId !== TAB_INSTANCE_ID) {
            handleMissingSession(true);
          }
        };
      }
    } catch {
      channel = null;
    }

    return () => {
      active = false;
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('storage', onStorage);
      if (channel) {
        channel.close();
      }
    };
  }, [requireAuth, onUnauthenticated]);

  return null;
}
