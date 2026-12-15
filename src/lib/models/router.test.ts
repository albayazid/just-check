import { describe, expect, it } from "vitest";
import { getModelPricing } from "@/lib/allowance/pricing";
import { resolveModelRoute } from "./router";

const DEEPSEEK = "deepseek/deepseek-v4.1-flash";
const GLM = "z-ai/glm-5.3-flash";

describe("resolveModelRoute", () => {
  it.each([
    ["fast", DEEPSEEK, { enabled: false }],
    ["lumy-flash-1", DEEPSEEK, { enabled: false }],
    ["thinker", GLM, undefined],
    ["pro-thinker", DEEPSEEK, { effort: "max" }],
    ["lumy-itor-1", DEEPSEEK, { effort: "max" }],
  ] as const)("%s resolves to the expected provider model", (uiModelId, id, reasoning) => {
    const route = resolveModelRoute(uiModelId);
    const expected = {
      provider: "openrouter",
      id,
      ...(reasoning ? { providerOptions: { openrouter: { reasoning } } } : {}),
    };
    expect(route).toEqual({
      ...expected,
    });
    expect(getModelPricing(route.provider, route.id)).not.toBeNull();
  });

  it.each(["unknown-id", ""])("uses the priced default for an unrecognized model (%s)", (uiModelId) => {
    const route = resolveModelRoute(uiModelId);
    expect(route).toEqual({ provider: "openrouter", id: GLM });
    expect(getModelPricing(route.provider, route.id)).not.toBeNull();
  });
});
