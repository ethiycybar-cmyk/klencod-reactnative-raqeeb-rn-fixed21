import { generate } from './aiService';
import { buildShelfPrompt, parseShelfJson, type ShelfItem } from '../utils/shelfParse';

export type { ShelfItem };

/** يحلل صورة رف (JPEG base64) ويعيد الأصناف التقريبية وأعدادها. */
export async function analyzeShelfPhoto(imageBase64: string): Promise<{ items: ShelfItem[]; provider: string; model: string }> {
  const r = await generate({ prompt: buildShelfPrompt(), imageBase64, mime: 'image/jpeg', json: true });
  return { items: parseShelfJson(r.text), provider: r.provider, model: r.model };
}
