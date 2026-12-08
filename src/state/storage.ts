/**
 * Namespaced localStorage persistence (auto-save + named Saved Recipes)
 * and URL hash state sharing (#state=...) with strict schema validation.
 */

import {
  DEFAULT_STATE,
  cloneAppState,
  parseAndValidateConfigJson,
  serializeAppState,
  validateAppState,
  type AppState,
} from './schema.ts';

export const AUTO_STATE_STORAGE_KEY = 'laser-trepanning-calculator:state:v1';
export const RECIPES_STORAGE_KEY = 'laser-trepanning-calculator:recipes:v1';
export const URL_STATE_HASH_PREFIX = '#state=';
export const MAX_RECIPES = 100;

export interface SavedRecipe {
  id: string;
  name: string;
  updatedAt: string;
  state: AppState;
}

export type InitialStateSource = 'url' | 'storage' | 'default';

export interface InitialStateResolution {
  state: AppState;
  source: InitialStateSource;
  urlError?: string;
}

function getDefaultStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(encoded: string): Uint8Array {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeStateToUrlHash(state: AppState): string {
  const json = JSON.stringify(cloneAppState(state));
  const bytes = new TextEncoder().encode(json);
  return `${URL_STATE_HASH_PREFIX}${toBase64Url(bytes)}`;
}

export function decodeStateFromUrlHash(
  hash: string,
): { ok: true; state: AppState } | { ok: false; error: string } | null {
  const trimmed = hash.trim();
  if (!trimmed.startsWith(URL_STATE_HASH_PREFIX)) {
    return null;
  }
  const payload = trimmed.slice(URL_STATE_HASH_PREFIX.length);
  if (!payload) {
    return { ok: false, error: 'Shared URL state parameter is empty.' };
  }
  try {
    const bytes = fromBase64Url(payload);
    const json = new TextDecoder().decode(bytes);
    const validated = parseAndValidateConfigJson(json);
    if (!validated.ok) {
      return {
        ok: false,
        error: validated.errors.slice(0, 2).join('; '),
      };
    }
    return { ok: true, state: validated.state };
  } catch {
    return { ok: false, error: 'Shared URL state could not be decoded.' };
  }
}

export function saveAutoState(
  state: AppState,
  storage: Pick<Storage, 'setItem'> | null = getDefaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(AUTO_STATE_STORAGE_KEY, serializeAppState(state));
    return true;
  } catch {
    return false;
  }
}

export function loadAutoState(
  storage: Pick<Storage, 'getItem'> | null = getDefaultStorage(),
): AppState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(AUTO_STATE_STORAGE_KEY);
    if (!raw) return null;
    const validated = parseAndValidateConfigJson(raw);
    return validated.ok ? validated.state : null;
  } catch {
    return null;
  }
}

export function clearAutoState(
  storage: Pick<Storage, 'removeItem'> | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(AUTO_STATE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function resolveInitialAppState(
  hash: string = typeof window !== 'undefined' ? window.location.hash : '',
  storage: Pick<Storage, 'getItem'> | null = getDefaultStorage(),
): InitialStateResolution {
  const fromUrl = decodeStateFromUrlHash(hash);
  if (fromUrl) {
    if (fromUrl.ok) {
      return { state: fromUrl.state, source: 'url' };
    }
    const fallbackSaved = loadAutoState(storage);
    return {
      state: fallbackSaved ?? cloneAppState(DEFAULT_STATE),
      source: fallbackSaved ? 'storage' : 'default',
      urlError: fromUrl.error,
    };
  }

  const saved = loadAutoState(storage);
  if (saved) {
    return { state: saved, source: 'storage' };
  }
  return { state: cloneAppState(DEFAULT_STATE), source: 'default' };
}

function writeRecipes(
  recipes: readonly SavedRecipe[],
  storage: Pick<Storage, 'setItem'> | null,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(RECIPES_STORAGE_KEY, JSON.stringify(recipes));
    return true;
  } catch {
    return false;
  }
}

export function loadRecipes(
  storage: Pick<Storage, 'getItem'> | null = getDefaultStorage(),
): SavedRecipe[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECIPES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const result: SavedRecipe[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<SavedRecipe>;
      if (
        typeof rec.id !== 'string' ||
        typeof rec.name !== 'string' ||
        rec.name.trim().length === 0
      ) {
        continue;
      }
      const validated = validateAppState(rec.state);
      if (!validated.ok) continue;
      result.push({
        id: rec.id,
        name: rec.name.trim(),
        updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : '',
        state: validated.state,
      });
      if (result.length >= MAX_RECIPES) break;
    }
    return result;
  } catch {
    return [];
  }
}

export function saveRecipe(
  name: string,
  state: AppState,
  existingId?: string | null,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getDefaultStorage(),
): SavedRecipe[] {
  const cleanName = name.trim();
  if (!cleanName) return loadRecipes(storage);

  const recipes = loadRecipes(storage);
  const now = new Date().toISOString();
  const cloned = cloneAppState(state);

  const byIdIdx = existingId
    ? recipes.findIndex((r) => r.id === existingId)
    : -1;
  const byNameIdx = recipes.findIndex(
    (r) => r.name.toLowerCase() === cleanName.toLowerCase(),
  );
  const targetIdx = byIdIdx >= 0 ? byIdIdx : byNameIdx;

  if (targetIdx >= 0) {
    recipes[targetIdx] = {
      ...recipes[targetIdx],
      name: cleanName,
      updatedAt: now,
      state: cloned,
    };
  } else {
    const id = `recipe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    recipes.unshift({
      id,
      name: cleanName,
      updatedAt: now,
      state: cloned,
    });
    if (recipes.length > MAX_RECIPES) {
      recipes.length = MAX_RECIPES;
    }
  }

  writeRecipes(recipes, storage);
  return recipes;
}

export function renameRecipe(
  id: string,
  newName: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getDefaultStorage(),
): SavedRecipe[] {
  const cleanName = newName.trim();
  const recipes = loadRecipes(storage);
  if (!cleanName) return recipes;
  const idx = recipes.findIndex((r) => r.id === id);
  if (idx < 0) return recipes;
  recipes[idx] = {
    ...recipes[idx],
    name: cleanName,
    updatedAt: new Date().toISOString(),
  };
  writeRecipes(recipes, storage);
  return recipes;
}

export function deleteRecipe(
  id: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getDefaultStorage(),
): SavedRecipe[] {
  const recipes = loadRecipes(storage).filter((r) => r.id !== id);
  writeRecipes(recipes, storage);
  return recipes;
}
