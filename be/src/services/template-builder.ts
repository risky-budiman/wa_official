// Turns the template form into the "components" Meta accepts, and checks Meta's rules first so
// the user gets a clear message instead of a generic API error. Pure functions (unit-tested).

import type { TemplateCategory, TemplateStatus } from '../db/schema/message-templates';

/** A problem the user can fix; the message is shown as is. */
export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateError';
  }
}

export const MEDIA_HEADER_FORMATS = ['IMAGE', 'VIDEO', 'DOCUMENT'];

/** Saved only in this app (never accepted by Meta): the id is a local "meta_…" placeholder. */
export const isLocalDraft = (metaTemplateId?: string | null) => !metaTemplateId || !/^\d+$/.test(metaTemplateId);

/** Meta has more states than we store. Anything unknown must never count as sendable. */
export function mapMetaStatus(status: unknown): TemplateStatus {
  const s = String(status || '').toUpperCase();
  if (s === 'APPROVED' || s === 'PAUSED') return s;
  if (['REJECTED', 'DISABLED', 'ARCHIVED', 'DELETED', 'PENDING_DELETION', 'LIMIT_EXCEEDED'].includes(s)) return 'REJECTED';
  return 'PENDING';
}

const upper = (v: unknown) => String(v || '').toUpperCase();
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const first = (v: unknown) => str(Array.isArray(v) ? v[0] : v);

/** Number of variables; they must be {{1}}, {{2}}, … without gaps. */
function countVars(text: string, where: string): number {
  const names = Array.from(text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)).map((m) => m[1]);
  if (names.some((n) => !/^\d+$/.test(n))) {
    throw new TemplateError(`Variabel di ${where} harus berupa angka, misalnya {{1}} dan {{2}}.`);
  }
  const nums = Array.from(new Set(names.map(Number))).sort((a, b) => a - b);
  if (nums.some((n, i) => n !== i + 1)) {
    throw new TemplateError(`Variabel di ${where} harus berurutan mulai dari {{1}} tanpa ada nomor yang terlewat.`);
  }
  return nums.length;
}

function maxLength(text: string, max: number, where: string) {
  if (text.length > max) throw new TemplateError(`${where} maksimal ${max} karakter (sekarang ${text.length}).`);
}

const samples = (given: unknown, count: number) =>
  Array.from({ length: count }, (_, i) => str(Array.isArray(given) ? given[i] : '') || `Contoh ${i + 1}`);

function buildHeader(c: any) {
  const format = upper(c.format) || 'TEXT';
  if (format === 'LOCATION') return { type: 'HEADER', format };
  if (MEDIA_HEADER_FORMATS.includes(format)) {
    // The sample file is uploaded to Meta later (see TemplateService.withHeaderHandle)
    return { type: 'HEADER', format, ...(str(c.mediaUrl) ? { mediaUrl: str(c.mediaUrl) } : {}) };
  }
  if (format !== 'TEXT') throw new TemplateError(`Header jenis ${format} belum didukung aplikasi ini.`);
  const text = str(c.text);
  if (!text) return null;
  maxLength(text, 60, 'Header');
  const vars = countVars(text, 'header');
  if (vars > 1) throw new TemplateError('Header hanya boleh memakai satu variabel, yaitu {{1}}.');
  return { type: 'HEADER', format, text, ...(vars ? { example: { header_text: samples(c.example?.header_text, 1) } } : {}) };
}

function buildButton(b: any) {
  const type = upper(b?.type);
  if (type === 'COPY_CODE') {
    const example = first(b.example);
    if (!example) throw new TemplateError('Isi contoh kode untuk tombol Salin Kode.');
    maxLength(example, 20, 'Contoh kode');
    return { type, example };
  }
  if (type === 'OTP') throw new TemplateError('Tombol OTP hanya untuk kategori AUTHENTICATION.');
  if (!['URL', 'PHONE_NUMBER', 'QUICK_REPLY'].includes(type)) return b;

  const text = str(b.text);
  if (!text) throw new TemplateError('Teks tombol tidak boleh kosong.');
  maxLength(text, 40, `Teks tombol "${text.slice(0, 20)}"`);
  if (type === 'QUICK_REPLY') return { type, text };
  if (type === 'PHONE_NUMBER') {
    const phone = str(b.phone_number).replace(/[\s()-]/g, '');
    if (!/^\+?\d{8,15}$/.test(phone)) throw new TemplateError(`Nomor telepon tombol "${text}" tidak valid. Contoh: +628123456789`);
    return { type, text, phone_number: phone };
  }
  const url = str(b.url);
  if (!/^https?:\/\/[^\s/]+\.[^\s]+/i.test(url)) throw new TemplateError(`URL tombol "${text}" tidak valid. Contoh: https://toko.com/promo`);
  if (!countVars(url, `URL tombol "${text}"`)) return { type, text, url };
  if (!/^[^{}]*\{\{1\}\}$/.test(url)) throw new TemplateError(`Variabel {{1}} harus berada di akhir URL tombol "${text}".`);
  return { type, text, url, example: [first(b.example) || 'INV-001'] };
}

function buildButtons(list: any[]) {
  const buttons = list.map(buildButton);
  const count = (type: string) => buttons.filter((b) => b.type === type).length;
  if (buttons.length > 10) throw new TemplateError('Maksimal 10 tombol.');
  if (count('URL') > 2) throw new TemplateError('Maksimal 2 tombol URL.');
  if (count('PHONE_NUMBER') > 1) throw new TemplateError('Maksimal 1 tombol telepon.');
  if (count('COPY_CODE') > 1) throw new TemplateError('Maksimal 1 tombol Salin Kode.');
  const groups = buttons.filter((b, i) => i === 0 || (b.type === 'QUICK_REPLY') !== (buttons[i - 1].type === 'QUICK_REPLY')).length;
  if (groups > 2) throw new TemplateError('Tombol Balasan Cepat harus berurutan, tidak boleh diselingi tombol jenis lain.');
  return { type: 'BUTTONS', buttons };
}

/** Meta writes the OTP text itself; only these options can be chosen. */
function buildAuthentication(find: (type: string) => any) {
  const out: any[] = [{ type: 'BODY', add_security_recommendation: find('BODY')?.add_security_recommendation !== false }];
  const minutes = find('FOOTER')?.code_expiration_minutes;
  if (minutes !== undefined && minutes !== null && minutes !== '') {
    const n = Number(minutes);
    if (!Number.isInteger(n) || n < 1 || n > 90) throw new TemplateError('Masa berlaku kode OTP harus 1 sampai 90 menit.');
    out.push({ type: 'FOOTER', code_expiration_minutes: n });
  }
  const text = str(find('BUTTONS')?.buttons?.[0]?.text) || 'Salin kode';
  maxLength(text, 40, 'Teks tombol');
  out.push({ type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text }] });
  return out;
}

export function buildMetaComponents(category: TemplateCategory, components: any[]): any[] {
  const comps = Array.isArray(components) ? components : [];
  const find = (type: string) => comps.find((c) => upper(c?.type) === type);
  assertEditableHere(category, comps);
  if (category === 'AUTHENTICATION') return buildAuthentication(find);

  const out: any[] = [];
  const header = find('HEADER') && buildHeader(find('HEADER'));
  if (header) out.push(header);

  const body = find('BODY');
  const text = str(body?.text);
  if (!text) throw new TemplateError('Isi pesan wajib diisi.');
  maxLength(text, 1024, 'Isi pesan');
  const vars = countVars(text, 'isi pesan');
  out.push({ type: 'BODY', text, ...(vars ? { example: { body_text: [samples(body.example?.body_text?.[0], vars)] } } : {}) });

  const footer = str(find('FOOTER')?.text);
  if (footer) {
    maxLength(footer, 60, 'Footer');
    if (footer.includes('{{')) throw new TemplateError('Footer tidak boleh memakai variabel.');
    out.push({ type: 'FOOTER', text: footer });
  }
  const buttons = find('BUTTONS')?.buttons;
  if (Array.isArray(buttons) && buttons.length) out.push(buildButtons(buttons));
  return out;
}

/** Saving replaces ALL components at Meta, so refuse templates holding parts this app cannot rebuild. */
export function assertEditableHere(category: TemplateCategory, components: any[]) {
  const comps = Array.isArray(components) ? components : [];
  const other = comps.find((c) => !['HEADER', 'BODY', 'FOOTER', 'BUTTONS'].includes(upper(c?.type)));
  if (other) throw new TemplateError(`Template dengan komponen ${upper(other?.type) || '?'} belum bisa dibuat atau diubah dari aplikasi ini.`);
  if (category === 'AUTHENTICATION' && /ONE_TAP|ZERO_TAP/i.test(JSON.stringify(comps))) {
    throw new TemplateError('Template OTP jenis one-tap/zero-tap belum bisa diubah dari aplikasi ini.');
  }
}
