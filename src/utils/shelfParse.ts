import { CATEGORIES } from '../types/models';
import { toLatinDigits } from './flexDate';

export type ShelfItem = { name: string; count: number; category: string };

function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const attempts: string[] = [t];
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) attempts.push(t.slice(a, b + 1));
  const c = t.indexOf('[');
  const d = t.lastIndexOf(']');
  if (c >= 0 && d > c) attempts.push(t.slice(c, d + 1));
  for (const s of attempts) {
    try {
      return JSON.parse(s);
    } catch {
      // نجرّب الصيغة التالية
    }
  }
  return null;
}

/** يحوّل رد النموذج إلى قائمة أصناف نظيفة: دمج المكرر، عدد صحيح ≥ 1، فئة صالحة، حد أقصى 60. */
export function parseShelfJson(text: string): ShelfItem[] {
  const data = extractJson(text) as { items?: unknown; products?: unknown } | unknown[] | null;
  const list: unknown[] = Array.isArray(data) ? data : Array.isArray(data?.items) ? (data?.items as unknown[]) : Array.isArray(data?.products) ? (data?.products as unknown[]) : [];
  const merged = new Map<string, ShelfItem>();
  for (const raw of list) {
    const x = raw as Record<string, unknown>;
    const name = String(x?.name ?? x?.product ?? '').replace(/\s+/g, ' ').trim();
    if (!name || name.length > 80) continue;
    const n = parseInt(toLatinDigits(String(x?.count ?? x?.quantity ?? 1)).replace(/[^\d]/g, ''), 10);
    const count = Number.isFinite(n) && n >= 1 ? Math.min(n, 9999) : 1;
    const cat = String(x?.category ?? '').trim();
    const category = (CATEGORIES as readonly string[]).includes(cat) ? cat : 'أخرى';
    const key = name.toLowerCase();
    const prev = merged.get(key);
    if (prev) prev.count = Math.min(prev.count + count, 9999);
    else merged.set(key, { name, count, category });
  }
  return Array.from(merged.values()).slice(0, 60);
}

export function buildShelfPrompt(): string {
  return [
    'أنت تحلل صورة رف في متجر تجزئة. استخرج أصناف المنتجات الظاهرة بوضوح فقط.',
    'لكل صنف أعد: name (اسم المنتج كما يظهر على العبوة مع الحجم أو الوزن إن ظهر)، count (عدد العبوات الظاهرة تقريباً، عدد صحيح لا يقل عن 1)، category (واحدة فقط من القائمة التالية).',
    `القائمة: ${CATEGORIES.join('، ')}`,
    'لا تخترع أصنافاً غير مقروءة، ولا تكرر الصنف الواحد (اجمع عدده). إن لم تتأكد من الاسم فاكتب وصفاً قصيراً مثل «علبة عصير برتقال».',
    'أعد JSON فقط وبدون أي نص آخر بهذا الشكل: {"items":[{"name":"...","count":3,"category":"..."}]}',
  ].join('\n');
}
