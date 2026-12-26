import type { Models } from '@earendil-works/pi-ai/models';
import { getDefaultModel } from '../../shared/defaults.js';
import {
  isValidProviderId,
  type ProviderAuthMethod,
  type ProviderModelInfo,
  type ProviderSummary,
  type RuntimeHealth,
} from '../../shared/workflow.js';
import type { FileCredentialStore } from '../credentials.js';
import { ApiError } from '../errors.js';
import type { OpenAIAuth } from '../openai-auth.js';
import { PI_DURABLE_VERSION } from '../pi-version.js';

const POPULAR_PROVIDERS = [
  'openai',
  'anthropic',
  'google',
  'github-copilot',
  'openrouter',
  'deepseek',
  'groq',
  'mistral',
  'xai',
  'openai-codex',
  'google-vertex',
  'amazon-bedrock',
  'azure',
];

export function createProviderService(models: Models, credentials: FileCredentialStore, auth: OpenAIAuth) {
  const providers = async (): Promise<ProviderSummary[]> => {
    const stored = new Map((await credentials.list()).map((item) => [item.providerId, item.type]));
    const items = await Promise.all(
      models.getProviders().map(async (provider): Promise<ProviderSummary> => {
        const storedCredential = stored.get(provider.id) ?? null;
        if (provider.id === 'openai') {
          const openai = await auth.status();
          return {
            id: provider.id,
            name: provider.name,
            configured: openai.connected,
            method: openai.method,
            storedCredential: openai.storedCredential ?? storedCredential,
            supportsOAuth: Boolean(provider.auth.oauth),
            ...(provider.auth.oauth?.name ? { oauthName: provider.auth.oauth.name } : {}),
            supportsApiKey: Boolean(provider.auth.apiKey),
            modelCount: provider.getModels().length,
          };
        }
        const check = await models.checkAuth(provider.id).catch(() => undefined);
        const method: ProviderAuthMethod =
          check?.type === 'oauth' ? 'oauth' : check?.type === 'api_key' ? 'api_key' : 'none';
        return {
          id: provider.id,
          name: provider.name,
          configured: method !== 'none',
          method,
          storedCredential,
          supportsOAuth: Boolean(provider.auth.oauth),
          ...(provider.auth.oauth?.name ? { oauthName: provider.auth.oauth.name } : {}),
          supportsApiKey: Boolean(provider.auth.apiKey),
          modelCount: provider.getModels().length,
        };
      }),
    );
    return items.sort((a, b) => {
      if (a.configured !== b.configured) return Number(b.configured) - Number(a.configured);
      const aRank = POPULAR_PROVIDERS.indexOf(a.id);
      const bRank = POPULAR_PROVIDERS.indexOf(b.id);
      if (aRank !== -1 || bRank !== -1) {
        if (aRank === -1) return 1;
        if (bRank === -1) return -1;
        return aRank - bRank;
      }
      return a.name.localeCompare(b.name);
    });
  };
  const providerModels = async (providerId: string): Promise<ProviderModelInfo[]> => {
    if (!isValidProviderId(providerId) || !models.getProvider(providerId))
      throw new ApiError(404, 'Неизвестный провайдер.');
    const catalog = models.getModels(providerId);
    const availableIds = new Set((await models.getAvailable(providerId).catch(() => [])).map((m) => m.id));
    return catalog
      .map((model) => ({
        id: model.id,
        name: model.name,
        provider: model.provider,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        reasoning: model.reasoning,
        available: availableIds.has(model.id),
      }))
      .sort((a, b) => Number(b.available) - Number(a.available));
  };
  const health = async (): Promise<RuntimeHealth> => {
    const all = await providers();
    const byId = new Map(all.map((item) => [item.id, item]));
    const summary: RuntimeHealth['providers'] = [];
    for (const requiredId of ['openai', 'anthropic']) {
      const item = byId.get(requiredId);
      summary.push(
        item
          ? { id: item.id, configured: item.configured, method: item.method }
          : { id: requiredId, configured: false, method: 'none' },
      );
    }
    for (const item of all) {
      if (item.id !== 'openai' && item.id !== 'anthropic' && item.configured)
        summary.push({ id: item.id, configured: true, method: item.method });
    }
    return {
      runtime: 'pi-durable',
      version: PI_DURABLE_VERSION,
      storage: 'sqlite',
      providers: summary,
      defaultModel: getDefaultModel(),
    };
  };
  return { providers, providerModels, health };
}
