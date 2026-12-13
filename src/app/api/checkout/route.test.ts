import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { checkoutRatelimit } from "@/lib/ratelimit";
import { PRODUCT_IDS } from "@/lib/subscription-utils";
import { getSupabaseAdminClient } from "@/lib/supabase-client.server";
import { setAuthenticated } from "@/test/mocks/clerk";
import { DODO_TEST_API_KEY, DODO_TEST_API_URL, DODO_TEST_RETURN_URL } from "@/test/mocks/dodo";
import { stubDodoProductEnvs } from "@/test/mocks/env";
import { rateLimitAllowed } from "@/test/mocks/ratelimit";
import { createMockSupabaseClient } from "@/test/mocks/supabase";
import { GET, POST } from "./route";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/clerk/clerk-client", () => ({ clerkClient: { users: { getUser: vi.fn() } } }));
vi.mock("@/lib/ratelimit", () => ({ checkoutRatelimit: { limit: vi.fn() } }));
vi.mock("@/lib/supabase-client.server", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("@/lib/dodo-utils.server", async () => {
  const { dodoModuleMock } = await import("@/test/mocks/dodo");
  return dodoModuleMock();
});

describe("checkout with an existing Dodo customer", () => {
  const checkoutUrl = "https://test.checkout.dodopayments.com/session/cks_test";
  const dodoCheckout = { checkout_url: checkoutUrl, session_id: "cks_test" };
  const requestUrl = "https://app.test/api/checkout";

  beforeEach(() => {
    setAuthenticated(vi.mocked(auth));
    vi.mocked(checkoutRatelimit.limit).mockResolvedValue(rateLimitAllowed());
    vi.mocked(getSupabaseAdminClient).mockReturnValue(
      createMockSupabaseClient({
        rpc: { get_user_subscription: { data: [], error: null } },
        tables: { dodo_customer_mapping: { data: { dodo_customer_id: "cus_test" }, error: null } },
      }) as never,
    );
  });

  it.each([
    ["GET", () => GET(new NextRequest(`${requestUrl}?productId=${PRODUCT_IDS.PLUS_MONTHLY}`))],
    ["POST", () => POST(new NextRequest(requestUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: PRODUCT_IDS.PLUS_MONTHLY }),
    }))],
  ] as const)("%s creates a hosted checkout for the configured product and customer", async (_method, checkout) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(dodoCheckout));
    vi.stubGlobal("fetch", fetchMock);
    const products = stubDodoProductEnvs(vi);

    const response = await checkout();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(dodoCheckout);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${DODO_TEST_API_URL}/checkouts`, expect.objectContaining({
      method: "POST",
      headers: {
        Authorization: `Bearer ${DODO_TEST_API_KEY}`,
        "Content-Type": "application/json",
      },
    }));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      product_cart: [{ product_id: products[PRODUCT_IDS.PLUS_MONTHLY], quantity: 1 }],
      return_url: DODO_TEST_RETURN_URL,
      customer: { customer_id: "cus_test" },
    });
  });

  it("rejects a POST without a product before calling Dodo", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(new NextRequest(requestUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }));

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
