// Sample file for IMAGE / VIDEO / DOCUMENT template headers. Meta wants an upload "handle"
// (Resumable Upload API), not a link.

import { basename, join } from 'path';
import { env } from '../config/env';
import { TemplateError } from './template-builder';

const GRAPH = `https://graph.facebook.com/${env.META_API_VERSION}`;
const TIMEOUT = 60_000;
const MAX_BYTES = 50 * 1024 * 1024;

const MIME: Record<string, Record<string, string>> = {
  IMAGE: { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' },
  VIDEO: { mp4: 'video/mp4' },
  DOCUMENT: { pdf: 'application/pdf' },
};

/** Only Meta's own file hosts: the server must not fetch arbitrary addresses. */
export function isMetaMediaUrl(raw: unknown): boolean {
  try {
    const u = new URL(String(raw));
    return u.protocol === 'https:' && /(^|\.)(whatsapp\.net|fbcdn\.net|fbsbx\.com)$/.test(u.hostname);
  } catch {
    return false;
  }
}

/** File uploaded earlier through POST /media/upload. */
export async function readUploadedSample(mediaUrl: string, format: string) {
  const name = mediaUrl.match(/^\/api\/v1\/media\/([A-Za-z0-9_-]+\.[A-Za-z0-9]+)$/)?.[1];
  const type = name && MIME[format]?.[name.split('.').pop()!.toLowerCase()];
  if (!name || !type) {
    throw new TemplateError(`File contoh header harus ${Object.keys(MIME[format] || {}).join('/').toUpperCase()}.`);
  }
  const file = Bun.file(join(process.cwd(), 'uploads', 'media', basename(name)));
  if (!(await file.exists())) throw new TemplateError('File contoh header tidak ditemukan. Unggah ulang filenya.');
  return { bytes: await file.arrayBuffer(), type, name };
}

/** The sample already attached to a template at Meta (needed again whenever it is edited). */
export async function downloadMetaSample(url: string, format: string) {
  const fail = () => new TemplateError('File header lama tidak bisa diambil dari Meta. Unggah ulang file header lalu simpan lagi.');
  if (!isMetaMediaUrl(url)) throw fail();
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null);
  if (!res?.ok || Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw fail();
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  const ext = Object.entries(MIME[format] || {}).find(([, mime]) => mime === type)?.[0];
  if (!ext) throw fail();
  return { bytes: await res.arrayBuffer(), type, name: `header.${ext}` };
}

export async function uploadSampleToMeta(file: { bytes: ArrayBuffer; type: string; name: string }, token: string): Promise<string> {
  const headers = { Authorization: `OAuth ${token}` };
  const call = async (url: string, init: RequestInit = {}) => {
    const res = await fetch(url, { ...init, headers: { ...headers, ...(init.headers as any) }, signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null);
    const data: any = await res?.json().catch(() => null);
    return { ok: !!res?.ok && !data?.error, data };
  };
  // The upload belongs to the app that issued the token (a tenant may use its own app)
  const app = await call(`${GRAPH}/app?fields=id`);
  const appId = app.data?.id || env.META_APP_ID;
  if (!appId) throw new TemplateError('META_APP_ID belum diatur di server, file header tidak bisa diunggah ke Meta.');

  const query = new URLSearchParams({ file_name: file.name, file_length: String(file.bytes.byteLength), file_type: file.type });
  const session = await call(`${GRAPH}/${appId}/uploads?${query}`, { method: 'POST' });
  const upload = session.data?.id
    ? await call(`${GRAPH}/${session.data.id}`, { method: 'POST', headers: { file_offset: '0' }, body: file.bytes })
    : session;
  if (!upload.data?.h) {
    throw new TemplateError(`File header gagal diunggah ke Meta: ${upload.data?.error?.message || 'Meta tidak merespons'}`);
  }
  return upload.data.h;
}
