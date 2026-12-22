import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getSupabaseAdminClient } from '@/lib/supabase-client.server';
import { DELETE, GET, POST } from './route';

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'owner' }) }));
vi.mock('@/lib/ratelimit', async () => (await import('@/test/mocks/ratelimit')).rateLimitModuleMock());
vi.mock('@/lib/supabase-client.server', () => ({ getSupabaseAdminClient: vi.fn() }));

const messageId = '6123df2c-aa34-4675-a1ea-526e05b82213';
const url = `https://app.test/api/message-feedback/${messageId}`;
const params = Promise.resolve({ messageId });
const dbFetch = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.mocked(getSupabaseAdminClient).mockReturnValue(createClient('https://db.test', 'test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: dbFetch },
  }));
});

function submitRating() {
  return POST(new NextRequest(url, {
    method: 'POST',
    body: JSON.stringify({ type: 'like', clerk_user_id: 'other' }),
  }), { params });
}

function dbRequest(index: number) {
  const [input, init] = dbFetch.mock.calls[index];
  const requestUrl = new URL(input instanceof Request ? input.url : input.toString());
  return { path: requestUrl.pathname, params: Object.fromEntries(requestUrl.searchParams), init };
}

it.each(['GET', 'POST', 'DELETE'])('%s requires a live assistant reply in the signed-in user’s saved chat', async method => {
  dbFetch.mockResolvedValueOnce(Response.json([]));
  const response = method === 'POST'
    ? await submitRating()
    : await (method === 'GET' ? GET : DELETE)(new NextRequest(url, { method }), { params });
  expect(response.status).toBe(404);
  expect(dbFetch).toHaveBeenCalledTimes(1);
  expect(dbRequest(0)).toMatchObject({
    path: '/rest/v1/messages',
    params: {
      select: 'id,conversations!messages_conversation_id_fkey!inner(id)',
      id: `eq.${messageId}`,
      sender_type: 'eq.assistant',
      deleted_at: 'is.null',
      'conversations.clerk_user_id': 'eq.owner',
      'conversations.is_temporary': 'eq.false',
      'conversations.deleted_at': 'is.null',
    },
  });
});

it('upserts by user and message and returns the saved rating for the cache', async () => {
  const row = { message_id: messageId, clerk_user_id: 'owner', feedback: { type: 'like', presets: [], comment: null } };
  dbFetch.mockResolvedValueOnce(Response.json([{ id: messageId }]))
    .mockResolvedValueOnce(Response.json(row));
  const response = await submitRating();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(row);
  const write = dbRequest(1);
  expect(write.path).toBe('/rest/v1/message_feedback');
  expect(write.params.on_conflict).toBe('message_id,clerk_user_id');
  expect(new Headers(write.init?.headers).get('prefer')).toContain('resolution=merge-duplicates');
  expect(JSON.parse(String(write.init?.body))).toEqual(row);
  expect(dbFetch).toHaveBeenCalledTimes(2);
});

it('undo removes only the current user’s feedback for this reply', async () => {
  dbFetch.mockResolvedValueOnce(Response.json([{ id: messageId }]))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const response = await DELETE(new NextRequest(url, { method: 'DELETE' }), { params });
  expect(response.status).toBe(200);
  expect(dbRequest(1)).toMatchObject({
    path: '/rest/v1/message_feedback',
    params: { message_id: `eq.${messageId}`, clerk_user_id: 'eq.owner' },
    init: { method: 'DELETE' },
  });
});
