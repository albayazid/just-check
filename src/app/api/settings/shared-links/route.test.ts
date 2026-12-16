import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { auth } from "@clerk/nextjs/server";
import { shareGetRatelimit, shareRevokeRatelimit } from "@/lib/ratelimit";
import { getSupabaseAdminClient } from "@/lib/supabase-client.server";
import { setAuthenticated, setUnauthenticated } from "@/test/mocks/clerk";
import { rateLimitAllowed, rateLimitBlocked } from "@/test/mocks/ratelimit";
import { DELETE as revokeOne } from "@/app/api/conversations/[conversationId]/share/route";
import { DELETE, GET } from "./route";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/ratelimit", async () => (await import("@/test/mocks/ratelimit")).rateLimitModuleMock());
vi.mock("@/lib/supabase-client.server", () => ({ getSupabaseAdminClient: vi.fn() }));

const url = "https://app.test/api/settings/shared-links";
const conversationId = "64408759-0856-4238-8832-f5c710da76c3";
const shareId = "dcfd7257-f15a-4678-9d6e-2d43b9d9448e";
const createdAt = "2026-10-18T09:35:21.423657+00:00";
const dbFetch = vi.fn<typeof fetch>();

// Exercise the real Supabase query builder, stopping at the HTTP boundary.
function databaseRequest(index = 0) {
  const [input, init] = dbFetch.mock.calls[index];
  const request = new URL(input instanceof Request ? input.url : input.toString());
  expect(request.pathname).toBe("/rest/v1/shared_conversations");
  expect(request.searchParams.get("owner_clerk_user_id")).toBe("eq.user_1");
  expect(request.searchParams.get("is_active")).toBe("eq.true");
  return { params: request.searchParams, init };
}

beforeEach(() => {
  setAuthenticated(auth as never, "user_1");
  vi.mocked(shareGetRatelimit.limit).mockResolvedValue(rateLimitAllowed());
  vi.mocked(shareRevokeRatelimit.limit).mockResolvedValue(rateLimitAllowed());
  vi.mocked(getSupabaseAdminClient).mockReturnValue(createClient("https://db.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: dbFetch },
  }));
});

describe("Shared link management", () => {
  it("keeps signed-out and rate-limited requests away from the admin client", async () => {
    setUnauthenticated(auth as never);
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect((await DELETE(new NextRequest(`${url}?scope=all`))).status).toBe(401);
    setAuthenticated(auth as never);
    vi.mocked(shareGetRatelimit.limit).mockResolvedValue(rateLimitBlocked());
    vi.mocked(shareRevokeRatelimit.limit).mockResolvedValue(rateLimitBlocked());
    expect((await GET(new NextRequest(url))).status).toBe(429);
    expect((await DELETE(new NextRequest(`${url}?scope=all`))).status).toBe(429);
    expect(getSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it("preserves ownership, expiry and title filters across a tie in the creation time", async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({
      id: `633ed25e-ae67-4c99-867a-${String(100 - i).padStart(12, "0")}`,
      token: `token-${i}`,
      source_conversation_id: crypto.randomUUID(),
      title: `50%_off ${i}`,
      share_mode: "entire",
      created_at: createdAt,
    }));
    dbFetch.mockResolvedValueOnce(Response.json(rows)).mockResolvedValueOnce(Response.json(rows.slice(20)));
    const params = new URLSearchParams({ search: "50%_off", owner: "another_user" });
    const response = await GET(new NextRequest(`${url}?${params}`));
    expect(response.headers.get("cache-control")).toContain("no-store");
    const page = await response.json();
    expect(page.links).toHaveLength(20);
    expect(page.links[0]).toMatchObject({ conversationId: rows[0].source_conversation_id, token: "token-0" });
    params.set("cursor", page.nextCursor);
    const next = await GET(new NextRequest(`${url}?${params}`));
    expect(await next.json()).toMatchObject({ links: [{ id: rows[20].id }], nextCursor: null });
    for (const index of [0, 1]) {
      const { params } = databaseRequest(index);
      expect(params.get("title")).toBe("ilike.%50\\%\\_off%");
      expect(params.getAll("or")).toContainEqual(expect.stringContaining("expires_at.is.null,expires_at.gt."));
    }
    expect(databaseRequest(1).params.getAll("or")).toContainEqual(
      expect.stringContaining(`and(created_at.eq.${createdAt},id.lt.${rows[19].id})`),
    );
  });

  it("rejects malformed cursors and ambiguous revoke requests before querying", async () => {
    expect((await GET(new NextRequest(`${url}?cursor=${createdAt},bad-id`))).status).toBe(400);
    expect((await DELETE(new NextRequest(url))).status).toBe(400);
    const response = await revokeOne(new NextRequest(`${url}?shareId=`), { params: Promise.resolve({ conversationId }) });
    expect(response.status).toBe(400);
    expect(dbFetch).not.toHaveBeenCalled();
  });

  it("cannot revoke a replacement link from a stale listing", async () => {
    dbFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const response = await revokeOne(new NextRequest(`${url}?shareId=${shareId}`), {
      params: Promise.resolve({ conversationId }),
    });
    expect(response.status).toBe(200);
    const { params } = databaseRequest();
    expect(params.get("source_conversation_id")).toBe(`eq.${conversationId}`);
    expect(params.get("id")).toBe(`eq.${shareId}`);
  });

  it("revokes all of the signed-in user's active links in one update", async () => {
    dbFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const response = await DELETE(new NextRequest(`${url}?scope=all&owner=another_user`));
    expect(response.status).toBe(200);
    expect(dbFetch).toHaveBeenCalledTimes(1);
    const { params, init } = databaseRequest();
    expect(init?.method).toBe("PATCH");
    expect(params.has("source_conversation_id")).toBe(false);
    expect(JSON.parse(String(init?.body))).toMatchObject({ is_active: false, revoked_at: expect.any(String) });
  });
});
