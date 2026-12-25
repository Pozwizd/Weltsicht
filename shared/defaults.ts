/**
 * The built-in default model. Shared code never reads `process.env`:
 * the server resolves `WELTSICHT_DEFAULT_PROVIDER` / `WELTSICHT_DEFAULT_MODEL`
 * and calls {@link configureDefaultModel}; the UI takes it from `/api/health`.
 */
export const DEFAULT_MODEL = { provider: 'openai', model: 'gpt-6-sol' } as const;

export type DefaultModel = { provider: string; model: string };

let configured: DefaultModel | undefined;

export function configureDefaultModel(model: DefaultModel | undefined): void {
  configured = model ? { provider: model.provider, model: model.model } : undefined;
}

export function getDefaultModel(): DefaultModel {
  const source = configured ?? DEFAULT_MODEL;
  return { provider: source.provider, model: source.model };
}
