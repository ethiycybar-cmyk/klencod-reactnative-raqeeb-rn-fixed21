export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * يعيد تنفيذ العملية عند أخطاء مؤقتة (خادم مشغول…) مع انتظار متزايد.
 * attempts = عدد المحاولات الكلي (الأولى + الإعادات).
 */
export async function retrying<T>(
  fn: () => Promise<T>,
  shouldRetry: (e: unknown) => boolean,
  opts: { attempts?: number; delayMs?: number; sleepFn?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const attempts = opts.attempts ?? 2;
  const delay = opts.delayMs ?? 2500;
  const wait = opts.sleepFn ?? sleep;
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
      if (i === attempts - 1 || !shouldRetry(e)) throw e;
      await wait(delay * (i + 1));
    }
  }
  throw lastError;
}
