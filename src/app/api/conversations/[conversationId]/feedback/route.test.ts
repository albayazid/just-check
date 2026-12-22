import { auth } from '@clerk/nextjs/server';
import { createClient } from '@supabase/supabase-js';
import { beforeEach, expect, it, vi } from 'vitest';
import { messageFeedbackGetRatelimit } from '@/lib/ratelimit';
import { getSupabaseAdminClient } from '@/lib/supabase-client.server';
import { rateLimitBlocked } from '@/test/mocks/ratelimit';
import { GET } from './route';

vi.mock('@clerk/nextjs/server', () => ({ auth: vi.fn() }));
vi.mock('@/lib/ratelimit', async () => (await import('@/test/mocks/ratelimit')).rateLimitModuleMock());
vi.mock('@/lib/supabase-client.server', () => ({ getSupabaseAdminClient: vi.fn() }));

const id = '6123df2c-aa34-4675-a1ea-526e05b82213';
const dbFetch = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.mocked(auth).mockResolvedValue({ userId: 'owner' } as never);
  vi.mocked(getSupabaseAdminClient).mockReturnValue(createClient('https://db.test', 'test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: dbFetch },
  }));
});

function loadFeedback(conversationId = id) {
  return GET(new Request(`https://app.test/api/conversations/${conversationId}/feedback`), {
    params: Promise.resolve({ conversationId }),
  });
}

it('rejects unauthenticated, malformed and rate-limited requests before database access', async () => {
  vi.mocked(auth).mockResolvedValueOnce({ userId: null } as never);
  expect((await loadFeedback()).status).toBe(401);
  expect((await loadFeedback('invalid')).status).toBe(400);
  vi.mocked(messageFeedbackGetRatelimit.limit).mockResolvedValueOnce(rateLimitBlocked());
  expect((await loadFeedback()).status).toBe(429);
  expect(dbFetch).not.toHaveBeenCalled();
});

it('reads only the owner’s rated, live assistant messages across branches in one query', async () => {
  const first = { type: 'like', presets: ['accurate'], comment: 'Helpful' };
  const second = { type: 'dislike', presets: [], comment: null };
  dbFetch.mockResolvedValueOnce(Response.json([{ messages: [
    { message_feedback: [{ message_id: 'first', feedback: first }] },
    { message_feedback: [{ message_id: 'alternate', feedback: second }] },
  ] }]));
  const response = await loadFeedback();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({ feedback: { first, alternate: second } });
  expect(messageFeedbackGetRatelimit.limit).toHaveBeenCalledExactlyOnceWith('owner');
  expect(dbFetch).toHaveBeenCalledTimes(1);
  const [input] = dbFetch.mock.calls[0];
  const url = new URL(input instanceof Request ? input.url : input.toString());
  expect(url.pathname).toBe('/rest/v1/conversations');
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    select: 'messages!messages_conversation_id_fkey(message_feedback!inner(message_id,feedback))',
    id: `eq.${id}`,
    clerk_user_id: 'eq.owner',
    is_temporary: 'eq.false',
    deleted_at: 'is.null',
    'messages.sender_type': 'eq.assistant',
    'messages.deleted_at': 'is.null',
    'messages.message_feedback.clerk_user_id': 'eq.owner',
  });
});

it('distinguishes an unrated chat from an inaccessible chat and a database outage', async () => {
  dbFetch.mockResolvedValueOnce(Response.json([{ messages: [] }]))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ message: 'Database failure' }, { status: 500 }));
  expect(await (await loadFeedback()).json()).toEqual({ feedback: {} });
  expect((await loadFeedback()).status).toBe(404);
  expect((await loadFeedback()).status).toBe(500);
});
