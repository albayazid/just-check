import { describe, expect, it } from "vitest";
import { getModelPricing } from "@/lib/allowance/pricing";
import { resolveModelRoute } from "./router";

const DEEPSEEK = "deepseek/deepseek-v4-flash-0731";
const QWEN = "qwen/qwen3.8-flash";
const GLM = "z-ai/glm-5.3-flash";

describe("resolveModelRoute", () => {
  it.each([
    ["fast", false, DEEPSEEK, { enabled: false }],
    ["fast", true, QWEN, { enabled: false }],
    ["thinker", false, DEEPSEEK, { enabled: true }],
    ["thinker", true, GLM, { effort: "low" }],
    ["pro-thinker", false, GLM, { effort: "max" }],
    ["pro-thinker", true, GLM, { effort: "max" }],
    ["lumy-flash-1", false, DEEPSEEK, { enabled: false }],
    ["lumy-flash-1", true, QWEN, { enabled: false }],
    ["lumy-itor-1", false, GLM, { effort: "max" }],
    ["lumy-itor-1", true, GLM, { effort: "max" }],
  ] as const)("%s routes correctly with hasImages=%s", (uiModelId, hasImages, id, reasoning) => {
    const route = resolveModelRoute(uiModelId, { hasImages });
    expect(route).toEqual({
      provider: "openrouter",
      id,
      providerOptions: { openrouter: { reasoning } },
    });
    expect(getModelPricing(route.provider, route.id)).not.toBeNull();
  });

  it.each(["unknown-id", ""])("uses the priced default for an unrecognized model (%s)", (uiModelId) => {
    const route = resolveModelRoute(uiModelId);
    expect(route).toEqual({ provider: "openrouter", id: GLM });
    expect(resolveModelRoute(uiModelId, { hasImages: true, hasFiles: true })).toEqual(route);
    expect(getModelPricing(route.provider, route.id)).not.toBeNull();
  });
});
