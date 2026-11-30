import { NativeModules } from 'react-native';

type RaqeebNative = {
  scanBarcode(): Promise<string | null>;
  takePhoto(): Promise<string>;
  pickImage(): Promise<string>;
  pickFile(): Promise<string>;
  shareFile(base64: string, filename: string, mime: string, number: string, message: string): Promise<number>;
};

function mod(): RaqeebNative | null {
  return (NativeModules as { RaqeebNative?: RaqeebNative }).RaqeebNative ?? null;
}

const codeOf = (e: unknown) => (e as { code?: string })?.code;

/** نص تقني قصير يساعد في التشخيص (مثل اسم الاستثناء في أندرويد). */
function detailOf(e: unknown): string {
  const msg = (e as { message?: string })?.message;
  return msg ? `\n(${String(msg).slice(0, 110)})` : '';
}

function cameraError(e: unknown): Error {
  switch (codeOf(e)) {
    case 'PERMISSION_DENIED':
      return new Error('لم تُمنح صلاحية الكاميرا. فعّلها من إعدادات الهاتف ← التطبيقات ← رقيب ← الأذونات.');
    case 'CAMERA_FAILED':
      return new Error(`تعذّر تشغيل الكاميرا. أغلق التطبيقات التي تستخدمها وحاول مجدداً.${detailOf(e)}`);
    case 'BUSY':
      return new Error('الكاميرا مفتوحة بالفعل.');
    default:
      return new Error(`تعذّر استخدام الكاميرا.${detailOf(e)}`);
  }
}

/** يفتح كاميرا التطبيق لقراءة الباركود. يعيد النص، أو null عند الإلغاء. */
export async function scanBarcode(): Promise<string | null> {
  const m = mod();
  if (!m) throw new Error('ميزة المسح غير متاحة في هذه النسخة.');
  try {
    const value = await m.scanBarcode();
    return value ? String(value).trim() : null;
  } catch (e) {
    if (codeOf(e) === 'CANCELED') return null;
    throw cameraError(e);
  }
}

/** يفتح الكاميرا لالتقاط صورة (رف منتجات مثلاً) ويعيدها JPEG بصيغة base64، أو null عند الإلغاء. */
export async function takePhotoBase64(): Promise<string | null> {
  const m = mod();
  if (!m) throw new Error('الكاميرا غير متاحة في هذه النسخة.');
  try {
    return await m.takePhoto();
  } catch (e) {
    if (codeOf(e) === 'CANCELED') return null;
    throw cameraError(e);
  }
}

/** يفتح منتقي الملفات ويعيد محتوى الملف base64، أو null عند الإلغاء. */
export async function pickFileBase64(): Promise<string | null> {
  const m = mod();
  if (!m) throw new Error('اختيار الملفات غير متاح في هذه النسخة.');
  try {
    return await m.pickFile();
  } catch (e) {
    if (codeOf(e) === 'CANCELED') return null;
    if (codeOf(e) === 'TOO_LARGE') throw new Error('الملف كبير جداً.');
    throw new Error('تعذّر قراءة الملف.');
  }
}

/** يفتح معرض الصور ويعيد الصورة المختارة JPEG مصغّراً base64، أو null عند الإلغاء. */
export async function pickImageBase64(): Promise<string | null> {
  const m = mod();
  if (!m) throw new Error('اختيار الصور غير متاح في هذه النسخة.');
  try {
    return await m.pickImage();
  } catch (e) {
    if (codeOf(e) === 'CANCELED') return null;
    throw new Error('تعذّر قراءة الصورة.');
  }
}

export type ShareArgs = { base64: string; filename: string; mime: string; number?: string; message?: string };

/** يحفظ الملف في الكاش ويشاركه عبر FileProvider؛ مع رقم يفتح محادثة واتساب مباشرة. يعيد حجم الملف بالبايت. */
export async function shareFileBase64(a: ShareArgs): Promise<number> {
  const m = mod();
  if (!m) throw new Error('المشاركة غير متاحة في هذه النسخة.');
  try {
    return await m.shareFile(a.base64, a.filename, a.mime, a.number ?? '', a.message ?? '');
  } catch (e) {
    const code = codeOf(e);
    if (code === 'EMPTY_FILE') throw new Error('الملف المُنشأ فارغ. أعد المحاولة.');
    if (code === 'NO_APP') throw new Error('لا يوجد تطبيق على الهاتف يستقبل هذا الملف.');
    throw new Error(`تعذّرت المشاركة${detailOf(e)}`);
  }
}
