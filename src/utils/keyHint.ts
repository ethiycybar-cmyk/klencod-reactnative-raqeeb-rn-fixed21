/** يُبقي أحرف ASCII المرئية فقط (الأحرف الخفية/العربية/المسافات من اللصق تكسر ترويسة HTTP). */
export function sanitizeKey(raw: string): string {
  let k = raw.replace(/[^\x21-\x7E]/g, '');
  k = k.replace(/^(?:bearer|api[_-]?key=|key=)/i, '');
  k = k.replace(/^["'`]+|["'`]+$/g, '');
  return k;
}

/** تلميح تشخيصي عن المفتاح المحفوظ دون كشفه كاملاً. */
export function keyHint(provider: 'gemini' | 'deepseek', key: string): string {
  const len = key.length;
  const mask = len > 10 ? `${key.slice(0, 4)}…${key.slice(-4)}` : '(قصير جداً)';
  const lines = [`المفتاح المحفوظ: ${mask} (${len} حرفاً)`];
  if (provider === 'gemini') {
    if (/^sk-/i.test(key)) {
      lines.push('يبدو مفتاح DeepSeek/OpenAI وليس Gemini. ضعه في خانة DeepSeek.');
    } else if (key.startsWith('AQ.')) {
      lines.push('هذه الصيغة الجديدة لمفاتيح Gemini (AQ.) وهي صحيحة. تأكد أنه نُسخ كاملاً بما فيه النقطة بعد AQ.');
      lines.push('إن استمر الرفض: أنشئ مفتاحاً بالصيغة القديمة (AIza) من Google Cloud ← APIs & Services ← Credentials، وقيّده بـ Generative Language API.');
    } else if (key.startsWith('AIza')) {
      lines.push(len === 39 ? 'الشكل سليم، فالمفتاح غالباً محذوف أو مقيَّد أو من حساب آخر. أنشئ مفتاحاً جديداً وجرّب.' : `الطول المعتاد 39 حرفاً وطول مفتاحك ${len}؛ ربما نُسخ ناقصاً أو زائداً.`);
    } else {
      lines.push('مفاتيح Gemini تبدأ بـ AQ. (الصيغة الجديدة) أو AIza (القديمة). انسخه من aistudio.google.com ← Get API key.');
    }
  } else if (!/^sk-/i.test(key)) {
    lines.push('مفاتيح DeepSeek تبدأ عادة بـ sk-.');
  } else {
    lines.push('تحقق من المفتاح في platform.deepseek.com ومن أن رصيد الحساب كافٍ.');
  }
  return lines.join('\n');
}
