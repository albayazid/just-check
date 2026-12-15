import { Model } from '../types';

export const OpenrouterModels: Model[] = [
    {
        name: 'DeepSeek V4.1 Flash',
        id: 'deepseek/deepseek-v4.1-flash',
        provider: 'openrouter',
        pricing: {
            input: 0.3,
            output: 0.6,
        },
    },
    {
        name: 'GLM 5.3 Flash',
        id: 'z-ai/glm-5.3-flash',
        provider: 'openrouter',
        pricing: {
            input: 0.3,
            output: 0.6,
        },
    },
];
