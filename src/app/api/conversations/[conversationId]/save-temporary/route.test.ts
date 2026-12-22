import { auth } from '@clerk/nextjs/server';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { conversationsRatelimit } from '@/lib/ratelimit';
import { getSupabaseAdminClient } from '@/lib/supabase-client.server';
import { rateLimitBlocked } from '@/test/mocks/ratelimit';
import { POST as createConversation } from '../../create/route';
import { POST as endTemporary } from '../end-temporary/route';
import { GET as getConversation } from '../route';
import { POST } from './route';

vi.mock('@clerk/nextjs/server', () => ({ auth: vi.fn() }));
vi.mock('@/lib/allowance', () => ({ getRemainingAllowance: async () => 100 }));
vi.mock('@/lib/ratelimit', async () => (await import('@/test/mocks/ratelimit')).rateLimitModuleMock());
vi.mock('@/lib/supabase-client.server', () => ({ getSupabaseAdminClient: vi.fn() }));

const id = '6123df2c-aa34-4675-a1ea-526e05b82213';
const saved = { title: 'Project notes', pinned_at: null, archived_at: null, is_temporary: false };
const withMessage = {
  id, title: 'Rejected private prompt',
  messages: [{ content: [{ type: 'text', text: '  Project notes  ' }, { type: 'file', filename: 'private.txt' }] }],
};
const dbFetch = vi.fn<typeof fetch>();

function save(conversationId = id) {
  return POST(new NextRequest(`https://app.test/api/conversations/${conversationId}/save-temporary`, {
    method: 'POST',
  }), { params: Promise.resolve({ conversationId }) });
}

function dbRequest(index: number) {
  const [input, init] = dbFetch.mock.calls[index];
  const url = new URL(input instanceof Request ? input.url : input.toString());
  expect(url.pathname).toBe('/rest/v1/conversations');
  expect(url.searchParams.get('id')).toBe(`eq.${id}`);
  expect(url.searchParams.get('clerk_user_id')).toBe('eq.user_1');
  return { params: url.searchParams, init };
}

beforeEach(() => {
  vi.mocked(auth).mockResolvedValue({ userId: 'user_1' } as never);
  vi.mocked(getSupabaseAdminClient).mockReturnValue(createClient('https://db.test', 'test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: dbFetch },
  }));
});

describe('Conversation creation', () => {
  it.each([true, false])('only reuses the owner’s live conversation with the requested privacy (temporary: %s)', async isTemporary => {
    dbFetch.mockResolvedValueOnce(Response.json({ code: '23505' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json([{ id, title: 'Original title' }]));
    const response = await createConversation(new NextRequest('https://app.test/api/conversations/create', {
      method: 'POST',
      headers: { 'Idempotency-Key': id },
      body: JSON.stringify({ title: 'Project notes', isTemporary }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id, title: 'Original title' });
    expect(JSON.parse(String(dbFetch.mock.calls[0][1]?.body))).toMatchObject({ id, title: 'Project notes', is_temporary: isTemporary });
    const { params, init } = dbRequest(1);
    expect(init?.method).toBe('GET');
    expect(params.get('select')).toBe('id,title');
    expect(params.get('is_temporary')).toBe(`eq.${isTemporary}`);
    expect(params.get('deleted_at')).toBe('is.null');
  });

  it('does not return a conflicting conversation when the scoped lookup fails', async () => {
    dbFetch.mockResolvedValueOnce(Response.json({ code: '23505' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json([]));
    const response = await createConversation(new NextRequest('https://app.test/api/conversations/create', {
      method: 'POST',
      headers: { 'Idempotency-Key': id },
      body: JSON.stringify({ isTemporary: true }),
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).not.toHaveProperty('id');
  });

  it.each([true, false])('stores the normalized first submission at creation (temporary: %s)', async isTemporary => {
    const title = 'a'.repeat(255) + '🌍';
    dbFetch.mockResolvedValueOnce(Response.json({ id, title }));
    const response = await createConversation(new NextRequest('https://app.test/api/conversations/create', {
      method: 'POST',
      body: JSON.stringify({ title: `  ${title} extra  `, isTemporary }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id, title });
    expect(JSON.parse(String(dbFetch.mock.calls[0][1]?.body))).toMatchObject({ title, is_temporary: isTemporary });
    expect(dbFetch).toHaveBeenCalledTimes(1);
  });
});

describe('Saving a temporary chat', () => {
  it('rejects unauthenticated, rate-limited and invalid requests before database access', async () => {
    vi.mocked(auth).mockResolvedValueOnce({ userId: null } as never);
    expect((await save()).status).toBe(401);
    vi.mocked(conversationsRatelimit.limit).mockResolvedValueOnce(rateLimitBlocked());
    expect((await save()).status).toBe(429);
    expect((await save('invalid')).status).toBe(400);
    expect(getSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it.each([true, false])('returns the current privacy flag for the owner (temporary: %s)', async isTemporary => {
    dbFetch.mockResolvedValueOnce(Response.json({ ...saved, is_temporary: isTemporary }));
    const response = await getConversation(new NextRequest('https://app.test'), {
      params: Promise.resolve({ conversationId: id }),
    });
    expect(await response.json()).toMatchObject({ is_temporary: isTemporary });
    expect(dbRequest(0).params.get('select')).toContain('is_temporary');
  });

  it('refuses to promote a chat without a persisted user message', async () => {
    dbFetch.mockResolvedValueOnce(Response.json([{ id, messages: [] }]));
    expect((await save()).status).toBe(409);
    const { init, params } = dbRequest(0);
    expect(init?.method).toBe('GET');
    expect(params.get('messages.sender_type')).toBe('eq.user');
    expect(params.get('messages.deleted_at')).toBe('is.null');
    expect(dbFetch).toHaveBeenCalledTimes(1);
  });

  it('promotes only the owner’s live temporary row and preserves the entire message tree', async () => {
    dbFetch.mockResolvedValueOnce(Response.json([withMessage])).mockResolvedValueOnce(Response.json([saved]));
    const response = await save();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(saved);
    expect(dbFetch).toHaveBeenCalledTimes(2);
    const { params, init } = dbRequest(1);
    expect(init?.method).toBe('PATCH');
    expect(params.get('is_temporary')).toBe('eq.true');
    expect(params.get('deleted_at')).toBe('is.null');
    expect(JSON.parse(String(init?.body))).toEqual({ is_temporary: false, title: 'Project notes' });
    const read = dbRequest(0).params;
    expect(read.get('select')).toContain('messages!messages_conversation_id_fkey(content)');
    expect(read.get('messages.order')).toMatch(/^created_at\.asc/);
    expect(read.get('messages.limit')).toBe('1');
  });

  it.each([
    { name: 'file only', content: [{ type: 'file', filename: 'secret.txt' }], title: null },
    { name: 'long text', content: [{ type: 'text', text: 'a'.repeat(255) + '🌍 more' }], title: 'a'.repeat(255) + '🌍' },
  ])('derives a safe title from the persisted message ($name)', async ({ content, title }) => {
    dbFetch.mockResolvedValueOnce(Response.json([{ ...withMessage, messages: [{ content }] }]))
      .mockResolvedValueOnce(Response.json([{ ...saved, title }]));
    expect((await save()).status).toBe(200);
    expect(JSON.parse(String(dbRequest(1).init?.body))).toEqual({ is_temporary: false, title });
  });

  it.each([
    { existing: [saved], status: 200 },
    { existing: [], status: 404 },
  ])('distinguishes a retried save from a missing or inaccessible chat ($status)', async ({ existing, status }) => {
    dbFetch.mockResolvedValueOnce(Response.json([withMessage]))
      .mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json(existing));
    expect((await save()).status).toBe(status);
    const { params, init } = dbRequest(2);
    expect(init?.method).toBe('GET');
    expect(params.get('is_temporary')).toBe('eq.false');
    expect(params.get('deleted_at')).toBe('is.null');
  });

  it('guards the actual delete if a save commits after cleanup has read the temporary flag', async () => {
    dbFetch.mockResolvedValueOnce(Response.json([{ id, is_temporary: true }]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const response = await endTemporary(new NextRequest('https://app.test'), {
      params: Promise.resolve({ conversationId: id }),
    });
    expect(response.status).toBe(200);
    const { init, params } = dbRequest(1);
    expect(init?.method).toBe('DELETE');
    expect(params.get('is_temporary')).toBe('eq.true');
  });
});
