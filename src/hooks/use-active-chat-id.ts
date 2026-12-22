import { usePathname } from 'next/navigation';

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

export function useActiveChatId(): string | null {
  return getActiveChatId(usePathname());
}
