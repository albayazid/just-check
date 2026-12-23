import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { buildFolder } from '@/test/factories';
import { useCreateFolder } from './use-folders';

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ userId: 'user-1' }) }));

const listKey = ['folders', 'user-1'];
const limitKey = ['folderLimit', 'user-1'];
const list = { folders: [buildFolder({ id: crypto.randomUUID() })] };
const limit = { count: 1, limit: 2, canCreate: true };

function setup() {
  const client = new QueryClient();
  client.setQueryData(listKey, list);
  client.setQueryData(limitKey, limit);
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  const { result } = renderHook(useCreateFolder, {
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { client, request, create: result.current.mutateAsync };
}

it.each([
  ['lost response', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['server error', () => Response.json({ error: 'Internal server error' }, { status: 500 })],
  ['invalid JSON', () => new Response('{', { status: 201 })],
  ['invalid ID', () => Response.json({ folder: buildFolder({ id: 'bad' }) }, { status: 201 })],
  ['wrong owner', () => Response.json({
    folder: buildFolder({ id: crypto.randomUUID(), clerk_user_id: 'user-2' }),
  }, { status: 201 })],
] as const)('preserves the last good data if both refreshes fail after a %s', async (_, post) => {
  const { client, request, create } = setup();
  request.mockImplementation(async (url, init) => {
    if (init?.method === 'POST') return post();
    if (url === '/api/folders') return Response.json({ folders: [null] });
    return new Response(null, { status: 503 });
  });
  await act(async () => {
    await expect(create({ name: 'Mathematics' })).rejects.toThrow(/check your folders/i);
  });
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(client.getQueryData(listKey)).toEqual(list);
  expect(client.getQueryData(limitKey)).toEqual(limit);
  expect(client.getQueryState(listKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(limitKey)?.isInvalidated).toBe(true);
});

it('keeps a definitive duplicate-name rejection and skips recovery requests', async () => {
  const { request, create } = setup();
  const error = 'A folder with this name already exists';
  request.mockResolvedValueOnce(Response.json({ error }, { status: 409 }));
  await act(async () => {
    await expect(create({ name: 'Work' })).rejects.toThrow(error);
  });
  expect(request).toHaveBeenCalledTimes(1);
});
