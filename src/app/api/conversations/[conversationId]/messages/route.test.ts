import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getSupabaseAdminClient } from '@/lib/supabase-client.server';
import { GET } from './route';

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'owner' }) }));
vi.mock('@/lib/supabase-client.server', () => ({ getSupabaseAdminClient: vi.fn() }));

const conversationId = '6123df2c-aa34-4675-a1ea-526e05b82213';
const dbFetch = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.mocked(getSupabaseAdminClient).mockReturnValue(createClient('https://db.test', 'test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: dbFetch },
  }));
});

function loadHistory() {
  return GET(new NextRequest(`https://app.test/api/conversations/${conversationId}/messages`), {
    params: Promise.resolve({ conversationId }),
  });
}

it('returns 404 when no saved, accessible conversation matches', async () => {
  dbFetch.mockResolvedValueOnce(Response.json([]));
  expect((await loadHistory()).status).toBe(404);
  expect(dbFetch).toHaveBeenCalledTimes(1);
  const [input] = dbFetch.mock.calls[0];
  const url = new URL(input instanceof Request ? input.url : input.toString());
  expect(url.searchParams.get('id')).toBe(`eq.${conversationId}`);
  expect(url.searchParams.get('clerk_user_id')).toBe('eq.owner');
  expect(url.searchParams.get('is_temporary')).toBe('eq.false');
  expect(url.searchParams.get('deleted_at')).toBe('is.null');
});

it('distinguishes a database lookup failure from a missing conversation', async () => {
  dbFetch.mockResolvedValueOnce(Response.json({ message: 'Query timed out' }, { status: 500 }));
  expect((await loadHistory()).status).toBe(500);
  expect(dbFetch).toHaveBeenCalledTimes(1);
});

it('returns the saved conversation with stable attachment references', async () => {
  const content = [{ type: 'file', url: 'attachment://file', mediaType: 'text/plain' }];
  dbFetch.mockResolvedValueOnce(Response.json([{ id: conversationId }]))
    .mockResolvedValueOnce(Response.json([
      { id: 'turn', sender_type: 'user', previous_message_id: null, content },
    ]));
  const response = await loadHistory();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    messages: [{ id: 'turn', role: 'user', metadata: { previous_message_id: null }, parts: content }],
  });
});
