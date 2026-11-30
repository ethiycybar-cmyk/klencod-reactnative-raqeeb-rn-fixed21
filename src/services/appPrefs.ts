import { sanitizeKey } from '../utils/keyHint';
import {
  AI_PROVIDER_KEY,
  DEEPSEEK_KEY,
  DEEPSEEK_MODEL_KEY,
  EMPLOYEE_MODE_KEY,
  GEMINI_KEY,
  GEMINI_MODEL_KEY,
  SHOP_NAME_KEY,
  storage,
} from '../data/storage';

// «latest» اسم مستعار يتبع أحدث نموذج Flash تلقائياً فلا يتقادم الاسم.
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

export type AiProvider = 'gemini' | 'deepseek';

/** يُبقي الأحرف المسموحة فقط في المفاتيح (الأحرف الخفية من اللصق تكسر ترويسة HTTP وتظهر كـ«لا يوجد اتصال»). */
export { sanitizeKey };
export function sanitizeModel(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, '');
}

export function isEmployeeMode(): boolean {
  return storage.getBoolean(EMPLOYEE_MODE_KEY) === true;
}
export function setEmployeeMode(on: boolean): void {
  storage.set(EMPLOYEE_MODE_KEY, on);
}

export function getShopName(): string {
  return storage.getString(SHOP_NAME_KEY) ?? '';
}
export function saveShopName(name: string): void {
  const v = name.trim();
  if (v) storage.set(SHOP_NAME_KEY, v);
  else storage.remove(SHOP_NAME_KEY);
}

export function getAiProvider(): AiProvider {
  return storage.getString(AI_PROVIDER_KEY) === 'deepseek' ? 'deepseek' : 'gemini';
}
export function setAiProvider(p: AiProvider): void {
  storage.set(AI_PROVIDER_KEY, p);
}

export function getGeminiKey(): string {
  return storage.getString(GEMINI_KEY) ?? '';
}
export function getGeminiModel(): string {
  return storage.getString(GEMINI_MODEL_KEY) || DEFAULT_GEMINI_MODEL;
}
export function getDeepseekKey(): string {
  return storage.getString(DEEPSEEK_KEY) ?? '';
}
export function getDeepseekModel(): string {
  return storage.getString(DEEPSEEK_MODEL_KEY) || DEFAULT_DEEPSEEK_MODEL;
}

export type SaveKeyResult = { saved: boolean; length: number; cleaned: boolean };

function saveKeyAndModel(keyName: string, modelName: string, rawKey: string, rawModel: string): SaveKeyResult {
  const key = sanitizeKey(rawKey);
  const model = sanitizeModel(rawModel.trim());
  if (key) storage.set(keyName, key);
  else storage.remove(keyName);
  if (model) storage.set(modelName, model);
  else storage.remove(modelName);
  return { saved: key.length > 0, length: key.length, cleaned: key.length !== rawKey.trim().length };
}

export function saveGemini(key: string, model: string): SaveKeyResult {
  return saveKeyAndModel(GEMINI_KEY, GEMINI_MODEL_KEY, key, model);
}
export function saveDeepseek(key: string, model: string): SaveKeyResult {
  return saveKeyAndModel(DEEPSEEK_KEY, DEEPSEEK_MODEL_KEY, key, model);
}
