// Labels for the WhatsApp number status Meta reports. Every helper shows only what Meta sent:
// a missing value reads "Tidak tersedia dari Meta", never a good-looking default.

export type Tone = 'good' | 'warn' | 'bad' | 'neutral' | 'muted';

export interface MetaLabel {
  text: string;
  hint?: string;
  tone: Tone;
}

export const NOT_FROM_META = 'Tidak tersedia dari Meta';

const missing = (hint?: string): MetaLabel => ({ text: NOT_FROM_META, hint, tone: 'muted' });

/** A plain value (name, number…) as Meta sent it. */
export const plainLabel = (v?: string | null): MetaLabel => (v ? { text: String(v), tone: 'neutral' } : missing());

/** Tailwind text colour per tone (light + dark). */
export function toneText(tone: Tone): string {
  return {
    good: 'text-emerald-700 dark:text-emerald-400',
    warn: 'text-amber-700 dark:text-amber-400',
    bad: 'text-rose-700 dark:text-rose-400',
    neutral: 'text-slate-900 dark:text-white',
    muted: 'text-slate-500 dark:text-slate-400',
  }[tone];
}

/** Dot colour per tone. */
export function toneDot(tone: Tone): string {
  return {
    good: 'bg-emerald-500',
    warn: 'bg-amber-500',
    bad: 'bg-rose-500',
    neutral: 'bg-slate-400',
    muted: 'bg-slate-300 dark:bg-slate-600',
  }[tone];
}

const LIMITS: Record<string, number | 'unlimited'> = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1000,
  TIER_2K: 2000,
  TIER_10K: 10000,
  TIER_100K: 100000,
  TIER_UNLIMITED: 'unlimited',
};

/**
 * Meta messaging limit: unique customers you may message outside a customer-service window
 * per moving 24 hours, shared by every number in the business portfolio.
 */
export function messagingLimitLabel(tier?: string | null, source?: string | null): MetaLabel {
  if (!tier) return missing('Meta tidak mengirim batas pesan untuk nomor ini.');
  const key = String(tier).toUpperCase().trim();
  const value = LIMITS[key];
  const scope = source === 'legacy' ? 'field lama messaging_limit_tier' : 'batas Business Portfolio';
  if (value === 'unlimited') return { text: 'Tanpa batas', hint: `${key} · ${scope}`, tone: 'good' };
  if (typeof value === 'number') {
    return {
      text: `${value.toLocaleString('id-ID')} pelanggan unik / 24 jam`,
      hint: `${key} · ${scope}`,
      tone: value <= 250 ? 'warn' : 'good',
    };
  }
  return { text: key, hint: scope, tone: 'neutral' };
}

export function qualityLabel(rating?: string | null): MetaLabel {
  if (!rating) return missing();
  const r = String(rating).toUpperCase();
  if (r === 'GREEN') return { text: 'GREEN · Tinggi', tone: 'good' };
  if (r === 'YELLOW') return { text: 'YELLOW · Sedang', hint: 'Kualitas turun, kurangi pesan yang diblokir/dilaporkan pelanggan.', tone: 'warn' };
  if (r === 'RED') return { text: 'RED · Rendah', hint: 'Risiko batas pesan diturunkan oleh Meta.', tone: 'bad' };
  return { text: r, tone: 'neutral' };
}

/** code_verification_status: whether the number finished OTP verification. */
export function codeVerificationLabel(code?: string | null, phoneStatus?: string | null): MetaLabel {
  if (!code) return missing();
  const c = String(code).toUpperCase();
  if (c === 'VERIFIED') return { text: 'VERIFIED · OTP selesai', tone: 'good' };
  if (c === 'EXPIRED') {
    const connected = String(phoneStatus || '').toUpperCase() === 'CONNECTED';
    return connected || !phoneStatus
      ? { text: 'EXPIRED · OTP kedaluwarsa', hint: 'Normal untuk nomor yang sudah terdaftar; nomor tetap bisa kirim pesan.', tone: 'good' }
      : { text: 'EXPIRED · OTP kedaluwarsa', hint: 'Nomor belum terhubung: verifikasi OTP ulang.', tone: 'warn' };
  }
  return { text: `${c} · Belum verifikasi OTP`, tone: 'bad' };
}

/** status: registration state of the number on the Cloud API. */
export function phoneStatusLabel(status?: string | null): MetaLabel {
  if (!status) return missing();
  const s = String(status).toUpperCase();
  if (s === 'CONNECTED') return { text: 'CONNECTED · Terhubung', tone: 'good' };
  if (s === 'PENDING') return { text: 'PENDING · Menunggu registrasi', tone: 'warn' };
  if (s === 'FLAGGED' || s === 'RESTRICTED' || s === 'RATE_LIMITED') return { text: s, tone: 'warn' };
  if (s === 'BANNED' || s === 'DISCONNECTED' || s === 'DELETED' || s === 'UNAVAILABLE') return { text: s, tone: 'bad' };
  return { text: s, tone: 'neutral' };
}

/** name_status: review of the display name. */
export function nameStatusLabel(status?: string | null): MetaLabel {
  if (!status) return missing();
  const s = String(status).toUpperCase();
  if (s === 'APPROVED' || s === 'AVAILABLE_WITHOUT_REVIEW') return { text: s, tone: 'good' };
  if (s === 'PENDING_REVIEW' || s === 'NONE') return { text: s, tone: 'warn' };
  return { text: s, tone: 'bad' };
}

/** Throughput level. Meta sends only the level; the rate per level is Meta's published value. */
export function throughputLabel(level?: string | null): MetaLabel {
  if (!level) return missing();
  const l = String(level).toUpperCase();
  if (l === 'STANDARD') return { text: 'STANDARD · hingga 80 pesan/detik', tone: 'good' };
  if (l === 'HIGH') return { text: 'HIGH · hingga 1.000 pesan/detik', tone: 'good' };
  return { text: l, tone: 'neutral' };
}

/** Generic review/verification status of the WABA or business. */
export function reviewLabel(status?: string | null): MetaLabel {
  if (!status) return missing();
  const s = String(status).toUpperCase();
  if (s === 'APPROVED' || s === 'VERIFIED') return { text: s, tone: 'good' };
  if (['PENDING', 'NOT_VERIFIED', 'UNVERIFIED', 'PENDING_SUBMISSION', 'PENDING_NEED_MORE_INFO'].includes(s)) return { text: s, tone: 'warn' };
  return { text: s, tone: 'bad' };
}

/**
 * Same rule as the backend's isNumberVerified: OTP done (VERIFIED), or an expired OTP on a number
 * that is still CONNECTED (normal once a number has been registered for a while).
 */
export function isNumberVerified(code?: string | null, phoneStatus?: string | null): boolean {
  const c = String(code || '').toUpperCase();
  if (!c || c === 'VERIFIED') return true;
  if (c === 'EXPIRED') return !phoneStatus || String(phoneStatus).toUpperCase() === 'CONNECTED';
  return false;
}

// Meta timezone ids (Marketing API "timezone ids" list, which the WABA reference points to)
const TIMEZONES: Record<string, string> = {
  '66': 'Asia/Jakarta (WIB)',
  '67': 'Asia/Makassar (WITA)',
  '68': 'Asia/Jayapura (WIT)',
  '95': 'Asia/Kuala_Lumpur',
  '128': 'Asia/Singapore',
  '132': 'Asia/Bangkok',
  '474': 'UTC',
};

/** WABA timezone_id → readable name; unknown ids are shown as the raw id. */
export function timezoneName(id?: string | number | null): string | null {
  if (id === null || id === undefined || id === '') return null;
  const key = String(id);
  return TIMEZONES[key] || `timezone_id ${key}`;
}
