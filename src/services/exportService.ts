import { Share as RNShare } from 'react-native';
import { buildA4PdfFromJpegBase64, buildPdfFromJpegBase64 } from '../utils/pdf';
import { todayISO } from '../utils/dates';
import { shareFileBase64 } from './nativeBridge';

export type ExportFormat = 'image' | 'pdf' | 'text';
export type ExportTarget = 'any' | 'owner';

function errText(e: unknown): string {
  try {
    if (typeof e === 'string') return e;
    const any = e as { message?: unknown; error?: unknown };
    if (any?.message) return String(any.message);
    if (any?.error) return typeof any.error === 'string' ? any.error : String((any.error as { message?: unknown })?.message ?? '');
    return JSON.stringify(e) ?? '';
  } catch {
    return '';
  }
}

/** يلتقط بطاقة التقرير كصورة base64 (بدون بادئة data:). المكتبة تُحمَّل عند الحاجة فقط. */
export async function captureReport(ref: unknown, kind: 'png' | 'jpg'): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { captureRef } = require('react-native-view-shot');
  const base64 = await captureRef(ref, {
    format: kind,
    quality: kind === 'jpg' ? 0.92 : 1,
    result: 'base64',
    pixelRatio: 3,
  });
  const out = String(base64 ?? '');
  // صورة فارغة/ناقصة (عرض غير مرسوم بعد مثلاً) أصغر بكثير من أي تقرير حقيقي.
  if (out.length < (kind === 'png' ? 8000 : 4000)) throw new Error('EMPTY_CAPTURE');
  return out;
}

/** PDF بصفحات A4؛ يقطع عند الفراغات بين الصفوف إن توفرت قياسات التخطيط، وإلا صفحة واحدة طويلة. */
export async function makeReportPdf(ref: unknown, layout?: { height: number; cuts: number[] } | null): Promise<string> {
  const jpg = await captureReport(ref, 'jpg');
  if (layout && layout.height > 0) {
    const cuts = layout.cuts.map((y) => y / layout.height).filter((f) => f > 0.02 && f < 0.98);
    return buildA4PdfFromJpegBase64(jpg, { cuts });
  }
  return buildPdfFromJpegBase64(jpg);
}

export { errText };
export type ShareResult = { ok: boolean; message?: string; sizeKB?: number };

export type ShareOpts = { toOwner: boolean; ownerNumber: string; shopName: string };

async function shareNative(base64: string, filename: string, mime: string, opts: { number?: string; message?: string }): Promise<ShareResult> {
  if (!base64 || base64.length < 2000) return { ok: false, message: 'الملف الناتج فارغ أو صغير جداً. أعد المحاولة بعد ثوانٍ.' };
  try {
    const bytes = await shareFileBase64({ base64, filename, mime, number: opts.number, message: opts.message });
    return { ok: true, sizeKB: Math.max(1, Math.round(bytes / 1024)) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'تعذّرت المشاركة' };
  }
}

/** مشاركة صورة/PDF. للمالك: يفتح محادثته في واتساب مع الملف مرفقاً، وإلا قائمة المشاركة. */
export async function shareReportFile(kind: 'image' | 'pdf', base64: string, opts: ShareOpts): Promise<ShareResult> {
  const mime = kind === 'pdf' ? 'application/pdf' : 'image/png';
  const filename = `report-${todayISO()}.${kind === 'pdf' ? 'pdf' : 'png'}`;
  return shareNative(base64, filename, mime, {
    number: opts.toOwner ? opts.ownerNumber : undefined,
    message: `تقرير ${opts.shopName || 'رقيب'} — ${todayISO()}`,
  });
}

export async function shareReportText(message: string): Promise<void> {
  await RNShare.share({ message });
}

/** مشاركة ملف zip (النسخة الاحتياطية) لحفظه في الملفات/درايف/واتساب. */
export async function shareZip(base64: string, filename: string): Promise<ShareResult> {
  return shareNative(base64, `${filename}.zip`, 'application/zip', { message: 'نسخة احتياطية - رقيب' });
}
