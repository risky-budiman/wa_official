// Choosing which Gemini model to call (pure ranking + small in-memory memory per API key).
//
// Google retires models regularly ("no longer available to new users") and "-latest"
// aliases can be overloaded. Without memory every customer message re-tried the same
// failing models first, adding seconds of latency and wasted calls.

const SKIP = /(tts|image|embedding|aqa|live|audio|vision|learnlm|imagen|veo|gemma|robotics|computer-use|native)/i;

/** Used when no Flash-Lite model has been chosen in the AI settings. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

/** Tried when Google's model list cannot be read. */
export const FALLBACK_GEMINI_MODELS = [DEFAULT_GEMINI_MODEL, 'gemini-3.1-flash-lite'];

/**
 * Only Flash-Lite text models are ever called: on the free tier they allow ~500 requests a day,
 * the other Flash models ~20, so falling back to those just burns their quota.
 */
export function isFlashLiteModel(name: string): boolean {
  return /^gemini-.*flash-lite/.test(name) && !SKIP.test(name);
}

/** Version number in a model name: gemini-2.5-flash → 2.5, gemini-flash-latest → 0 (alias). */
function versionOf(name: string): number {
  const m = name.match(/gemini-(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}

/**
 * Flash-Lite chat models, best first: stable before preview/experimental; newest version;
 * aliases last. Every other model is dropped.
 */
export function rankGeminiModels(available: string[]): string[] {
  const usable = available
    .map((n) => n.replace(/^models\//, ''))
    .filter(isFlashLiteModel);
  const unstable = (n: string) => (/(preview|exp|experimental)/.test(n) ? 1 : 0);
  return Array.from(new Set(usable)).sort((a, b) => {
    const va = versionOf(a);
    const vb = versionOf(b);
    if ((va === 0) !== (vb === 0)) return va === 0 ? 1 : -1; // aliases after explicit versions
    return unstable(a) - unstable(b) || vb - va || a.localeCompare(b);
  });
}

/** Errors that mean "this model will not work for this key", not a temporary overload. */
export function isRetiredModelError(message: string): boolean {
  return /(no longer available|not found|is not supported|deprecated|has been discontinued|does not exist)/i.test(message || '');
}

/**
 * Errors that pass on their own within seconds (Google overloaded / hiccup): worth a short
 * retry of the same model. Quota/rate limits (429) are not included: retrying a few seconds
 * later almost never helps, so those move straight on to the next model.
 */
export function isTransientGeminiError(status: number, message: string): boolean {
  if (status === 500 || status === 502 || status === 503 || status === 504) return true;
  return /(high demand|overloaded|unavailable|try again later|internal error|deadline exceeded|timed? ?out|fetch failed|ECONNRESET|socket hang up)/i.test(
    message || ''
  );
}

export function isQuotaError(status: number, message: string): boolean {
  return status === 429 || /(exceeded your current quota|quota exceeded|resource.?exhausted|rate limit)/i.test(message || '');
}

/** "Please retry in 15h21m7.01s" / "retry in 55s" → ms, or null. */
export function parseRetryDelayMs(message: string): number | null {
  const m = (message || '').match(/retry in\s+(?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?/i);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Math.round(((+(m[1] || 0) * 60 + +(m[2] || 0)) * 60 + +(m[3] || 0)) * 1000);
}

/**
 * How long to leave a model alone after a quota error. "limit: 0" means this key's plan has no
 * access to the model at all (e.g. free tier) → a day. Otherwise wait as long as Google says
 * (capped at a day), or a minute when it doesn't say.
 */
export function quotaCooldownMs(message: string): number {
  if (/limit:\s*0\b/.test(message || '')) return 24 * HOUR;
  const delay = parseRetryDelayMs(message);
  return Math.min(Math.max(delay ?? 60_000, 30_000), 24 * HOUR);
}

/** One short Indonesian line instead of Google's multi-paragraph error. */
export function summarizeGeminiError(status: number, message: string): string {
  if (isQuotaError(status, message)) {
    if (/limit:\s*0\b/.test(message)) {
      return /free.?tier/i.test(message)
        ? 'tidak tersedia di paket gratis (Free Tier) API key ini'
        : 'kuota model ini 0 untuk API key ini';
    }
    const delay = parseRetryDelayMs(message);
    const wait = delay ? ` — coba lagi dalam ${formatWait(delay)}` : '';
    const scope = /per day/i.test(message) ? 'harian ' : '';
    return `kuota ${scope}habis${wait}`;
  }
  if (/high demand|overloaded/i.test(message)) return 'server Google sedang sibuk (high demand)';
  return message.length > 200 ? `${message.slice(0, 200)}…` : message;
}

function formatWait(ms: number): string {
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return `${min} menit`;
  const h = Math.floor(min / 60);
  return `${h} jam${min % 60 ? ` ${min % 60} menit` : ''}`;
}

/** Delay before retry n (1-based): ~0.8s, ~1.6s … with jitter so parallel chats don't retry in lockstep. */
export function geminiBackoffMs(attempt: number): number {
  return Math.round(800 * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5));
}

const HOUR = 60 * 60 * 1000;
const BUSY_COOLDOWN = 2 * 60 * 1000;
const listCache = new Map<string, { at: number; models: string[] }>();
const lastGood = new Map<string, string>();
const retired = new Map<string, number>(); // `${key}:${model}` → until
const busyUntil = new Map<string, number>(); // `${key}:${model}` → until (overloaded recently)

const keyId = (apiKey: string) => apiKey.slice(-12);

export const geminiMemory = {
  cachedList(apiKey: string): string[] | null {
    const hit = listCache.get(keyId(apiKey));
    return hit && Date.now() - hit.at < HOUR ? hit.models : null;
  },
  storeList(apiKey: string, models: string[]) {
    listCache.set(keyId(apiKey), { at: Date.now(), models });
  },
  remember(apiKey: string, model: string) {
    lastGood.set(keyId(apiKey), model);
  },
  /** Skip this model for this key for `forMs` (default a day: retired / no access). */
  retire(apiKey: string, model: string, forMs = 24 * HOUR) {
    retired.set(`${keyId(apiKey)}:${model}`, Date.now() + forMs);
    if (lastGood.get(keyId(apiKey)) === model) lastGood.delete(keyId(apiKey));
  },
  /** Model answered "high demand"/5xx: try other models first for the next couple of minutes. */
  markBusy(apiKey: string, model: string) {
    busyUntil.set(`${keyId(apiKey)}:${model}`, Date.now() + BUSY_COOLDOWN);
  },
  /**
   * Flash-Lite only. Order to try: preferred (if usable) → last model that worked → ranked list; retired skipped;
   * models that were overloaded in the last minutes go after the others; max 4.
   */
  plan(apiKey: string, available: string[], preferred?: string): string[] {
    const k = keyId(apiKey);
    const now = Date.now();
    const isRetired = (m: string) => (retired.get(`${k}:${m}`) || 0) > now;
    const isBusy = (m: string) => (busyUntil.get(`${k}:${m}`) || 0) > now;
    const ranked = rankGeminiModels(available);
    const candidates = Array.from(
      new Set([preferred, lastGood.get(k), ...ranked].filter((m): m is string => !!m && isFlashLiteModel(m) && available.includes(m)))
    );
    let order = candidates.filter((m) => !isRetired(m));
    // Everything is on cooldown (e.g. quota used up): still try, in case billing/quota changed meanwhile
    if (order.length === 0) order = candidates;
    return [...order.filter((m) => !isBusy(m)), ...order.filter(isBusy)].slice(0, 4);
  },
};
