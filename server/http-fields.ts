import { RUN_INPUT_CHARS } from '../shared/limits.js';
import { ApiError } from './errors.js';

type Fields = Record<string, unknown>;

export function isRecord(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requiredString(data: Fields, key: string, message: string): string {
  const value = data[key];
  if (typeof value !== 'string') throw new ApiError(400, message);
  return value;
}

export function optionalString(data: Fields, key: string, message?: string): string | undefined {
  const value = data[key];
  if (typeof value === 'string') return value;
  if (value !== undefined && message !== undefined) throw new ApiError(400, message);
  return undefined;
}

export function optionalNumber(data: Fields, key: string): number | undefined {
  const value = data[key];
  return typeof value === 'number' ? value : undefined;
}

export function requiredNumber(data: Fields, key: string, message: string): number {
  const value = optionalNumber(data, key);
  if (value === undefined) throw new ApiError(400, message);
  return value;
}

export function requiredInteger(data: Fields, key: string, message: string): number {
  const value = requiredNumber(data, key, message);
  if (!Number.isSafeInteger(value)) throw new ApiError(400, message);
  return value;
}

export function requiredId(data: Fields, key: string, message: string): string {
  const value = requiredString(data, key, message);
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new ApiError(400, message);
  return value;
}

export function requiredRunInput(data: Fields, message: string): string {
  const input = requiredString(data, 'input', message);
  if (!input.trim() || input.length > RUN_INPUT_CHARS) throw new ApiError(400, message);
  return input;
}

type FieldTypes = { string: string; number: number; boolean: boolean };

/** Omit missing or mistyped options rather than passing explicit undefined to the runtime. */
export function optionalFields<T extends keyof FieldTypes, K extends string>(
  data: Fields,
  type: T,
  ...keys: K[]
): Partial<Record<K, FieldTypes[T]>> {
  const result: Partial<Record<K, FieldTypes[T]>> = {};
  for (const key of keys) {
    const value = data[key];
    if (typeof value === type) result[key] = value as FieldTypes[T];
  }
  return result;
}
