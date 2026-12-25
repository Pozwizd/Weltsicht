import { DEFAULT_MODEL, configureDefaultModel, type DefaultModel } from '../shared/defaults.js';
import { isValidProviderId } from '../shared/workflow.js';
import { MODEL_ID_CHARS } from '../shared/limits.js';

/** Resolves the server default model, honouring WELTSICHT_DEFAULT_PROVIDER / WELTSICHT_DEFAULT_MODEL. */
export function resolveDefaultModel(env: Record<string, string | undefined> = process.env): DefaultModel {
  const provider = env['WELTSICHT_DEFAULT_PROVIDER']?.trim() ?? '';
  const model = env['WELTSICHT_DEFAULT_MODEL']?.trim() ?? '';
  return {
    provider: provider && isValidProviderId(provider) ? provider : DEFAULT_MODEL.provider,
    model: model && model.length <= MODEL_ID_CHARS ? model : DEFAULT_MODEL.model,
  };
}

/** Applies the environment override to shared defaults and returns the active default model. */
export function applyDefaultModelFromEnv(
  env: Record<string, string | undefined> = process.env,
): DefaultModel {
  const resolved = resolveDefaultModel(env);
  configureDefaultModel(
    resolved.provider === DEFAULT_MODEL.provider && resolved.model === DEFAULT_MODEL.model
      ? undefined
      : resolved,
  );
  return resolved;
}
