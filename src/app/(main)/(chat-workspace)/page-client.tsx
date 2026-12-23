'use client';

import { usePathname } from 'next/navigation';
import { useAuth } from '@clerk/nextjs';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import ChatSession from '@/components/chat/chat-session';
import { isChatWorkspacePath, NEW_CHAT_EVENT, TEMPORARY_PATH } from '@/hooks/use-active-chat-id';

function subscribeToHistoryNavigation(notify: () => void) {
  window.addEventListener('popstate', notify);
  return () => window.removeEventListener('popstate', notify);
}

export default function ChatWorkspace() {
  const { userId } = useAuth();
  // Next schedules pathname updates in a transition. Back/Forward can also move
  // between two distinct temporary entries with exactly the same pathname.
  const routerPathname = usePathname();
  const pathname = useSyncExternalStore(subscribeToHistoryNavigation, () => window.location.pathname, () => routerPathname);
  const historyEntryId = useSyncExternalStore(
    subscribeToHistoryNavigation,
    () => window.history.state?.lumyChatHistoryEntryId ?? null,
    () => null,
  );
  const [route, setRoute] = useState({ pathname, historyEntryId, sessionKey: 0 });

  // Only changes initiated by this session keep its identity. A restored URL
  // always opens a new session, even if the old live cache still exists.
  if (route.pathname !== pathname || route.historyEntryId !== historyEntryId) {
    setRoute({ pathname, historyEntryId, sessionKey: route.sessionKey + 1 });
  }

  const replaceRoute = useCallback((path: string, nextHistoryEntryId: string | null = null) => {
    window.history.replaceState(nextHistoryEntryId ? { lumyChatHistoryEntryId: nextHistoryEntryId } : null, '', path);
    setRoute(current => ({ ...current, pathname: path, historyEntryId: nextHistoryEntryId }));
  }, []);

  const pushRoute = useCallback((path: string) => {
    window.history.pushState(null, '', path);
    setRoute(current => ({ ...current, pathname: path, historyEntryId: null }));
  }, []);

  useEffect(() => {
    const resetChatSession = () => setRoute(current => ({ ...current, sessionKey: current.sessionKey + 1 }));
    const onPageHide = () => {
      if (window.location.pathname === TEMPORARY_PATH) resetChatSession();
    };
    window.addEventListener(NEW_CHAT_EVENT, resetChatSession);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener(NEW_CHAT_EVENT, resetChatSession);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  if (!userId || !isChatWorkspacePath(pathname)) return null;
  return (
    <ChatSession
      key={`${userId}:${route.sessionKey}`}
      userId={userId}
      pathname={pathname}
      replaceRoute={replaceRoute}
      pushRoute={pushRoute}
    />
  );
}
