import {
  getAiProvider,
  getDeepseekKey,
  getDeepseekModel,
  getGeminiKey,
  getGeminiModel,
  sanitizeKey,
  sanitizeModel,
  type AiProvider,
} from './appPrefs';

import { keyHint } from '../utils/keyHint';
import { retrying } from '../utils/retry';

export type AiErrorKind = 'NO_KEY' | 'NETWORK' | 'TIMEOUT' | 'HTTP' | 'EMPTY';

export class AiError extends Error {
  constructor(
    public kind: AiErrorKind,
    message: string,
    public status?: number,
    public detail?: string,
  ) {
    super(message);
  }
}

export type AiResult = { text: string; sources: string[]; grounded: boolean; provider: AiProvider; model: string };
export type ProductReport = AiResult;

export type GenerateRequest = {
  prompt: string;
  provider?: AiProvider;
  imageBase64?: string;
  mime?: string;
  /** استخدم بحث الويب إن توفّر (Gemini فقط). */
  search?: boolean;
  /** اطلب ناتج JSON. */
  json?: boolean;
};

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';
const PROVIDER_NAME: Record<AiProvider, string> = { gemini: 'Gemini', deepseek: 'DeepSeek' };

type Http = { status: number; text: string };

async function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs = 45000): Promise<Http> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return { status: response.status, text: await response.text() };
  } catch (e) {
    const err = e as { name?: string; message?: string };
    if (err?.name === 'AbortError') throw new AiError('TIMEOUT', 'انتهت مهلة الاتصال بخادم الذكاء الاصطناعي.', undefined, 'timeout');
    throw new AiError('NETWORK', 'تعذّر الوصول إلى خادم الذكاء الاصطناعي.', undefined, `${err?.name ?? 'Error'}: ${err?.message ?? ''}`.slice(0, 120));
  } finally {
    clearTimeout(timer);
  }
}

function bodyMessage(text: string): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: unknown }; message?: unknown };
    const m = j?.error?.message ?? j?.message;
    if (typeof m === 'string') return m.replace(/\s+/g, ' ').slice(0, 180);
  } catch {
    // ليس JSON
  }
  return text.replace(/\s+/g, ' ').slice(0, 120);
}

function httpError(provider: AiProvider, res: Http): AiError {
  const msg = bodyMessage(res.text);
  const detail = `HTTP ${res.status}: ${msg}`;
  const name = PROVIDER_NAME[provider];
  if (/location is not supported|not available in your (country|region)|unsupported (location|country)/i.test(msg))
    return new AiError('HTTP', `خدمة ${name} غير متاحة في موقعك الحالي. جرّب المزود الآخر أو شغّل VPN.`, res.status, detail);
  if (res.status === 400 && /image/i.test(msg) && /(not support|unsupported|cannot|invalid)/i.test(msg))
    return new AiError('HTTP', `نموذج ${name} المستخدم لا يدعم تحليل الصور. جرّب Gemini لهذه الميزة.`, res.status, detail);
  if (res.status === 402) return new AiError('HTTP', `رصيد حساب ${name} غير كافٍ.`, res.status, detail);
  if (res.status === 404 || (res.status === 400 && /model/i.test(msg) && !/api key|location/i.test(msg)))
    return new AiError('HTTP', 'اسم النموذج غير صحيح أو غير متاح لحسابك.', res.status, detail);
  if (res.status === 401 || res.status === 403 || (res.status === 400 && /api[ _-]?key|authenticat|unauthori|permission/i.test(msg)))
    return new AiError('HTTP', `مفتاح ${name} غير صالح أو غير مصرّح له.`, res.status, detail);
  if (res.status === 429) return new AiError('HTTP', `تجاوزت حد الاستخدام في ${name}. انتظر قليلاً ثم حاول.`, res.status, detail);
  if (res.status >= 500) return new AiError('HTTP', `خادم ${name} مشغول حالياً. حاول بعد قليل.`, res.status, detail);
  return new AiError('HTTP', `رفض خادم ${name} الطلب.`, res.status, detail);
}

const isModelError = (e: unknown): boolean =>
  e instanceof AiError &&
  e.kind === 'HTTP' &&
  (e.status === 404 || (e.status === 400 && /model/i.test(e.detail ?? '') && !/api key|location/i.test(e.detail ?? '')));

const unique = (items: string[]) => items.filter((v, i) => v && items.indexOf(v) === i);

// ---------------- Gemini ----------------
async function geminiOnce(model: string, key: string, req: GenerateRequest, withSearch: boolean): Promise<AiResult> {
  const parts: Record<string, unknown>[] = [{ text: req.prompt }];
  if (req.imageBase64) parts.push({ inline_data: { mime_type: req.mime ?? 'image/jpeg', data: req.imageBase64 } });
  const body: Record<string, unknown> = { contents: [{ parts }] };
  if (withSearch) body.tools = [{ google_search: {} }];
  else if (req.json) body.generationConfig = { responseMimeType: 'application/json' };

  const res = await postJson(`${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, body);
  if (res.status !== 200) throw httpError('gemini', res);
  let data: any;
  try {
    data = JSON.parse(res.text);
  } catch {
    throw new AiError('EMPTY', 'رد غير مفهوم من Gemini.', res.status, res.text.slice(0, 80));
  }
  const candidateParts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
  const text = candidateParts.map((p) => p?.text ?? '').join('').trim();
  if (!text) throw new AiError('EMPTY', 'لم يصل رد مفيد من Gemini. جرّب وصفاً أدق.', res.status, JSON.stringify(data?.promptFeedback ?? '').slice(0, 80));
  const chunks: any[] = data?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources = unique(chunks.map((c) => c?.web?.title).filter(Boolean) as string[]).slice(0, 4);
  return { text, sources, grounded: withSearch && sources.length > 0, provider: 'gemini', model };
}

/** أخطاء مؤقتة تستحق إعادة المحاولة: خادم مشغول/حد معدّل مؤقت/انقطاع شبكة لحظي. */
function isRetryable(e: unknown): boolean {
  if (!(e instanceof AiError)) return false;
  if (e.kind === 'NETWORK') return true;
  return e.kind === 'HTTP' && [429, 500, 502, 503, 504].includes(e.status ?? 0);
}

async function geminiForModel(model: string, key: string, req: GenerateRequest): Promise<AiResult> {
  if (req.search && !req.json) {
    try {
      return await geminiOnce(model, key, req, true);
    } catch (e) {
      // البحث المباشر قد لا يتوفر في الطبقة المجانية: نكمل بدونه، إلا لأخطاء الشبكة/المهلة/النموذج/الازدحام.
      if (!(e instanceof AiError) || e.kind === 'NETWORK' || e.kind === 'TIMEOUT' || isModelError(e) || isRetryable(e)) throw e;
    }
  }
  return geminiOnce(model, key, req, false);
}

async function runGemini(req: GenerateRequest): Promise<AiResult> {
  const key = sanitizeKey(getGeminiKey());
  if (!key) throw new AiError('NO_KEY', 'لم يُضبط مفتاح Gemini.');
  const models = unique([sanitizeModel(getGeminiModel()), 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-3.7-flash']);
  let last: AiError | null = null;
  for (const model of models) {
    try {
      return await retrying(() => geminiForModel(model, key, req), isRetryable);
    } catch (e) {
      // نموذج غير متاح أو خادم مشغول بعد إعادة المحاولة: ننتقل للنموذج التالي (الأخف غالباً أقل ازدحاماً).
      if (isModelError(e) || isRetryable(e)) {
        last = e as AiError;
        continue;
      }
      throw e;
    }
  }
  throw last ?? new AiError('HTTP', 'لا يوجد نموذج Gemini متاح.');
}

// ---------------- DeepSeek ----------------
async function deepseekOnce(model: string, key: string, req: GenerateRequest): Promise<AiResult> {
  const userContent = req.imageBase64
    ? [
        { type: 'text', text: req.prompt },
        { type: 'image_url', image_url: { url: `data:${req.mime ?? 'image/jpeg'};base64,${req.imageBase64}` } },
      ]
    : req.prompt;
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: 'أنت مساعد دقيق لصاحب متجر. أجب بالعربية وباختصار، ولا تخترع معلومات.' },
      { role: 'user', content: userContent },
    ],
    stream: false,
  };
  if (req.json) body.response_format = { type: 'json_object' };
  const res = await postJson(DEEPSEEK_URL, { Authorization: `Bearer ${key}` }, body, 60000);
  if (res.status !== 200) throw httpError('deepseek', res);
  let data: any;
  try {
    data = JSON.parse(res.text);
  } catch {
    throw new AiError('EMPTY', 'رد غير مفهوم من DeepSeek.', res.status, res.text.slice(0, 80));
  }
  const text = String(data?.choices?.[0]?.message?.content ?? '').trim();
  if (!text) throw new AiError('EMPTY', 'لم يصل رد مفيد من DeepSeek.', res.status);
  return { text, sources: [], grounded: false, provider: 'deepseek', model };
}

async function runDeepseek(req: GenerateRequest): Promise<AiResult> {
  const key = sanitizeKey(getDeepseekKey());
  if (!key) throw new AiError('NO_KEY', 'لم يُضبط مفتاح DeepSeek.');
  const models = unique([sanitizeModel(getDeepseekModel()), ...(req.imageBase64 ? ['deepseek-v4-flash-vision-exp'] : []), 'deepseek-flash', 'deepseek-v4-flash', 'deepseek-chat']);
  let last: AiError | null = null;
  for (const model of models) {
    try {
      return await retrying(() => deepseekOnce(model, key, req), isRetryable);
    } catch (e) {
      if (isModelError(e) || isRetryable(e)) {
        last = e as AiError;
        continue;
      }
      throw e;
    }
  }
  throw last ?? new AiError('HTTP', 'لا يوجد نموذج DeepSeek متاح.');
}

// ---------------- الواجهة العامة ----------------
export function hasAiKey(provider: AiProvider): boolean {
  return sanitizeKey(provider === 'gemini' ? getGeminiKey() : getDeepseekKey()).length > 0;
}
export function hasAnyAiKey(): boolean {
  return hasAiKey('gemini') || hasAiKey('deepseek');
}

/** يختار المزود المفضّل؛ وإن لم يكن له مفتاح يستخدم الآخر إن وُجد مفتاحه. */
function pickProvider(requested?: AiProvider): AiProvider {
  const preferred = requested ?? getAiProvider();
  if (hasAiKey(preferred)) return preferred;
  const other: AiProvider = preferred === 'gemini' ? 'deepseek' : 'gemini';
  return hasAiKey(other) ? other : preferred;
}

export async function generate(req: GenerateRequest): Promise<AiResult> {
  const provider = pickProvider(req.provider);
  const run = (p: AiProvider) => (p === 'gemini' ? runGemini(req) : runDeepseek(req));
  try {
    return await run(provider);
  } catch (e) {
    if (e instanceof AiError && (isRetryable(e) || e.kind === 'TIMEOUT')) {
      // الخادم مشغول أو بطيء: نجرّب المزود الآخر إن كان له مفتاح قبل إعلان الفشل.
      const other: AiProvider = provider === 'gemini' ? 'deepseek' : 'gemini';
      if (hasAiKey(other)) {
        try {
          return await run(other);
        } catch {
          // نُبقي خطأ المزود الأول لأنه الأوضح.
        }
      }
      e.message += `\nحاولنا تلقائياً عدة مرات وبدّلنا النماذج. انتظر دقيقة ثم أعد المحاولة${hasAiKey(other) ? '.' : '، أو أضف مفتاح المزود الآخر في الإعدادات كاحتياطي.'}`;
    }
    // عند رفض المفتاح نُلحق تشخيصاً عن المفتاح المحفوظ (مقنَّعاً) ليعرف المستخدم السبب.
    if (e instanceof AiError && e.kind === 'HTTP' && /غير صالح أو غير مصرّح/.test(e.message)) {
      const key = sanitizeKey(provider === 'gemini' ? getGeminiKey() : getDeepseekKey());
      e.message = `${e.message}\n${keyHint(provider, key)}`;
    }
    throw e;
  }
}

/** رسالة عربية مع تفصيل تقني مختصر للتشخيص. */
export function aiErrorText(e: unknown): string {
  if (e instanceof AiError) return e.detail ? `${e.message}\n(${e.detail})` : e.message;
  return 'حدث خطأ غير متوقع.';
}

async function probeInternet(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('https://www.gstatic.com/generate_204', { method: 'GET', signal: controller.signal });
    return res.status === 204 || res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** اختبار اتصال يوضّح السبب الحقيقي عند الفشل (مفتاح؟ نموذج؟ منطقة؟ إنترنت؟ حجب؟). */
export async function testConnection(provider: AiProvider): Promise<{ ok: boolean; message: string }> {
  try {
    const r = await generate({ provider, prompt: 'أجب بكلمة واحدة فقط: تم' });
    return { ok: true, message: `تم الاتصال بنجاح ✓ (${PROVIDER_NAME[r.provider]} · ${r.model})` };
  } catch (e) {
    let msg = aiErrorText(e);
    if (e instanceof AiError && (e.kind === 'NETWORK' || e.kind === 'TIMEOUT')) {
      const online = await probeInternet();
      msg += online
        ? `\nالإنترنت يعمل على جهازك، لكن خادم ${PROVIDER_NAME[provider]} لا يُستجاب منه (غالباً حجب من مزوّد الإنترنت). جرّب VPN أو المزود الآخر.`
        : '\nلا يوجد اتصال إنترنت فعلي على الجهاز حالياً.';
    }
    return { ok: false, message: msg };
  }
}

function productPrompt(query: string): string {
  return [
    'أنت مساعد لصاحب متجر تجزئة. اكتب تقريراً موجزاً ومفيداً بالعربية عن هذا المنتج:',
    `"${query}"`,
    '',
    'اذكر بإيجاز، في نقاط قصيرة: (1) ما هو المنتج وعلامته التجارية، (2) بلد الصنع والشركة المصنّعة، (3) أشهر الموردين أو الموزعين المعروفين، (4) مدة الصلاحية المعتادة وطريقة التخزين، (5) منتجات مشابهة أو بدائل، (6) ملاحظات مفيدة للمتجر مثل السلامة أو أي سحب معلن.',
    'إن لم تتأكد من معلومة فقل إنك غير متأكد ولا تخترع. لا تتجاوز 200 كلمة.',
  ].join('\n');
}

export async function fetchProductReport(query: string): Promise<ProductReport> {
  return generate({ prompt: productPrompt(query), search: true });
}
