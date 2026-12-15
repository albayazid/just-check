import { ModelProvider, ProviderOptions } from './types';

export interface ModelRoute {
    provider: ModelProvider;
    id: string;
    providerOptions?: ProviderOptions;
}

/**
 * Smart Router
 * 
 * Resolves a UI or display model ID to a technical model route.
 * Returns the provider, model ID, and optional metadata (like thinking mode).
 */
export function resolveModelRoute(uiModelId: string): ModelRoute {
    switch (uiModelId) {
        case 'fast':
        case 'lumy-flash-1':
            return {
                provider: 'openrouter',
                id: 'deepseek/deepseek-v4.1-flash',
                providerOptions: { openrouter: { reasoning: { enabled: false } } }
            };

        case 'thinker':
            // OpenRouter enables GLM 5.3 Flash reasoning by default.
            return {
                provider: 'openrouter',
                id: 'z-ai/glm-5.3-flash',
            };

        case 'pro-thinker':
        case 'lumy-itor-1':
            return {
                provider: 'openrouter',
                id: 'deepseek/deepseek-v4.1-flash',
                providerOptions: { openrouter: { reasoning: { effort: 'max' } } }
            };

        default:
            // Fallback for any unknown or unspecified model IDs
            return { provider: 'openrouter', id: 'z-ai/glm-5.3-flash' };
    }
}
