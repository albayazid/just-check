import { usePathname } from 'next/navigation';
import { validate } from 'uuid';

export const TEMPORARY_PATH = '/chats/temporary';
export const NEW_CHAT_EVENT = 'lumy:new-chat';

/**
 * Returns the UUID from `/chats/[uuid]`, or null for other routes.
 * The session keeps the temporary conversation ID out of the URL.
 *
 * Shared so the sidebar, header, and any other consumer stay in sync about
 * which conversation is active without each re-implementing the URL parse.
 */
export function getActiveChatId(pathname: string): string | null {
  return pathname.match(/^\/chats\/([a-f0-9-]{36})$/i)?.[1] ?? null;
}

export function getActiveFolderId(pathname: string): string | null {
  const id = pathname.match(/^\/folders\/([^/]+)$/)?.[1];
  return id && validate(id) ? id.toLowerCase() : null;
}

export function isChatWorkspacePath(pathname: string) {
  return pathname === '/' || pathname === TEMPORARY_PATH || !!getActiveChatId(pathname) || !!getActiveFolderId(pathname);
}

export function useActiveChatId(): string | null {
  return getActiveChatId(usePathname());
}
