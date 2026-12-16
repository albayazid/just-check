'use client';

import { useAuth } from '@clerk/nextjs';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { ShareConversationView, RefreshShareInput, PublicShareView, SharedLinksPage } from '@/lib/sharing/types';

const SHARED_LINKS_API = '/api/settings/shared-links';
type RevokeTarget = 'all' | { conversationId: string; shareId: string };

// ============================================================================
// FETCH HELPERS
// ============================================================================

async function fetchShare(conversationId: string): Promise<ShareConversationView | null> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/share`);
  if (!res.ok) {
    const data = await res.json();
    throw new Error(data.error || 'Failed to fetch share');
  }
  const data = await res.json();
  return data.share;
}

async function createShare(
  conversationId: string,
  input: RefreshShareInput,
): Promise<{ id: string; token: string; url: string }> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const data = await res.json();
    throw new Error(data.error || 'Failed to create share');
  }
  return res.json();
}

async function resyncShare(
  conversationId: string,
  input: RefreshShareInput,
): Promise<{ id: string; token: string; url: string }> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/share`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const data = await res.json();
    throw new Error(data.error || 'Failed to update link');
  }
  return res.json();
}

async function fetchSharedLinks(
  search: string,
  cursor: string | null,
  signal: AbortSignal,
): Promise<SharedLinksPage> {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (cursor) params.set('cursor', cursor);
  const res = await fetch(`${SHARED_LINKS_API}?${params}`, { signal });
  if (!res.ok) {
    const data = await res.json();
    throw new Error(data.error || 'Failed to load shared links');
  }
  return res.json();
}

async function revokeShare(target: RevokeTarget): Promise<void> {
  const url = target === 'all'
    ? `${SHARED_LINKS_API}?scope=all`
    : `/api/conversations/${encodeURIComponent(target.conversationId)}/share?shareId=${encodeURIComponent(target.shareId)}`;
  const res = await fetch(url, { method: 'DELETE' });
  if (!res.ok) {
    const data = await res.json();
    throw new Error(data.error || 'Failed to revoke share');
  }
}

async function fetchPublicShare(token: string): Promise<PublicShareView> {
  const res = await fetch(`/api/share/${token}`);
  if (!res.ok) {
    const data = await res.json();
    throw new Error(data.error || 'Shared conversation not found');
  }
  return res.json();
}

async function forkShare(token: string): Promise<{ conversationId: string }> {
  const res = await fetch(`/api/share/${token}/fork`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    const data = await res.json();
    throw new Error(data.error || 'Failed to fork conversation');
  }
  return res.json();
}

// ============================================================================
// HOOKS
// ============================================================================

/** Fetch the single active share for a conversation, or null (auth required) */
export function useShare(conversationId: string) {
  return useQuery({
    queryKey: ['share', conversationId],
    queryFn: () => fetchShare(conversationId),
    enabled: !!conversationId,
  });
}

export function useSharedLinks(search: string) {
  const { userId } = useAuth();
  return useInfiniteQuery({
    queryKey: ['shared-links', userId, search],
    queryFn: ({ pageParam, signal }) => fetchSharedLinks(search, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: !!userId,
    gcTime: 0,
    retry: false,
  });
}

/** Create a new share, or reuse the existing one if present (auth required) */
export function useCreateShare() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ conversationId, ...input }: { conversationId: string } & RefreshShareInput) =>
      createShare(conversationId, input),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['share', variables.conversationId] });
      queryClient.invalidateQueries({ queryKey: ['shared-links'] });
    },
  });
}

/** Re-freeze the share with new settings, same token (auth required) */
export function useResyncShare() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ conversationId, ...input }: { conversationId: string } & RefreshShareInput) =>
      resyncShare(conversationId, input),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['share', variables.conversationId] });
      queryClient.invalidateQueries({ queryKey: ['shared-links'] });
    },
  });
}

/** Revoke a specific link or explicitly revoke every link owned by this user. */
export function useRevokeShare() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: revokeShare,
    onSuccess: (_data, target) => {
      const queryKey = target === 'all' ? ['share'] : ['share', target.conversationId];
      queryClient.resetQueries({ queryKey });
      queryClient.removeQueries({ queryKey: ['public-share'], type: 'inactive' });
      return queryClient.invalidateQueries({ queryKey: ['shared-links'] });
    },
  });
}

/** Fetch a public share by token (no auth required) */
export function usePublicShare(token: string) {
  return useQuery({
    queryKey: ['public-share', token],
    queryFn: () => fetchPublicShare(token),
    enabled: !!token,
    retry: 1,
  });
}

/** Fork a shared conversation into the user's account (auth required) */
export function useForkShare() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: forkShare,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}
