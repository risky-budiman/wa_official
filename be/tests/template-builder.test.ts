// Unit tests for building / checking Meta templates (pure, no network).
import { describe, expect, test } from 'bun:test';
import { TemplateError, assertEditableHere, buildMetaComponents, isLocalDraft, mapMetaStatus } from '../src/services/template-builder';
import { isMetaMediaUrl } from '../src/services/template-media';

const body = (text: string, extra = {}) => [{ type: 'BODY', text, ...extra }];
const buttons = (...list: any[]) => [...body('Halo'), { type: 'BUTTONS', buttons: list }];
const fails = (comps: any[], msg: RegExp) => expect(() => buildMetaComponents('UTILITY', comps)).toThrow(msg);

describe('buildMetaComponents', () => {
  test('keeps typed samples and fills missing ones', () => {
    const [b] = buildMetaComponents('UTILITY', body('Hai {{1}}, total {{2}} ya', { example: { body_text: [['Rina']] } }));
    expect(b.example).toEqual({ body_text: [['Rina', 'Contoh 2']] });
    expect(buildMetaComponents('UTILITY', body('Tanpa variabel'))).toEqual([{ type: 'BODY', text: 'Tanpa variabel' }]);
  });
  test('refuses what Meta would refuse', () => {
    fails([], /wajib/);
    fails(body('x'.repeat(1025)), /1024/);
    fails(body('Hai {{1}} dan {{3}} ya'), /berurutan/);
    fails(body('Hai {{nama}} ya'), /angka/);
    fails([...body('Halo'), { type: 'FOOTER', text: 'oleh {{1}}' }], /Footer/);
    fails([{ type: 'HEADER', format: 'TEXT', text: '{{1}} {{2}}' }, ...body('Halo')], /satu variabel/);
    fails([...body('Halo'), { type: 'CAROUSEL' }], /CAROUSEL/);
  });
  test('buttons', () => {
    const [, b] = buildMetaComponents(
      'MARKETING',
      buttons(
        { type: 'URL', text: 'Lihat', url: 'https://toko.id/{{1}}' },
        { type: 'PHONE_NUMBER', text: 'Telepon', phone_number: '+62 812-3456-789' },
        { type: 'COPY_CODE', text: 'x', example: ['HEMAT10'] }
      )
    );
    expect(b.buttons).toEqual([
      { type: 'URL', text: 'Lihat', url: 'https://toko.id/{{1}}', example: ['INV-001'] },
      { type: 'PHONE_NUMBER', text: 'Telepon', phone_number: '+628123456789' },
      { type: 'COPY_CODE', example: 'HEMAT10' },
    ]);
    const qr = { type: 'QUICK_REPLY', text: 'Ya' };
    const url = { type: 'URL', text: 'Web', url: 'https://toko.id' };
    fails(buttons(qr, url, qr), /berurutan/);
    expect(() => buildMetaComponents('UTILITY', buttons(qr, qr, url))).not.toThrow();
    fails(buttons({ type: 'URL', text: 'Web', url: 'https://' }), /URL/);
    fails(buttons({ type: 'URL', text: 'Web', url: 'https://toko.id/{{1}}/x' }), /akhir/);
    fails(buttons({ type: 'PHONE_NUMBER', text: 'Telp', phone_number: '' }), /Nomor/);
  });
  test('OTP uses Meta’s fixed format, whatever text was typed', () => {
    expect(
      buildMetaComponents('AUTHENTICATION', [...body('Kode {{1}}'), { type: 'FOOTER', code_expiration_minutes: 5 }])
    ).toEqual([
      { type: 'BODY', add_security_recommendation: true },
      { type: 'FOOTER', code_expiration_minutes: 5 },
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Salin kode' }] },
    ]);
    expect(() => buildMetaComponents('AUTHENTICATION', [{ type: 'FOOTER', code_expiration_minutes: 120 }])).toThrow(/90/);
  });
  test('media header keeps its format and the uploaded file', () => {
    const [h] = buildMetaComponents('UTILITY', [{ type: 'HEADER', format: 'IMAGE', mediaUrl: '/api/v1/media/a.png' }, ...body('Halo')]);
    expect(h).toEqual({ type: 'HEADER', format: 'IMAGE', mediaUrl: '/api/v1/media/a.png' });
  });
});

test('templates with parts we cannot rebuild are not editable', () => {
  expect(() => assertEditableHere('MARKETING', [{ type: 'BODY' }, { type: 'LIMITED_TIME_OFFER' }])).toThrow(TemplateError);
  expect(() => assertEditableHere('AUTHENTICATION', [{ type: 'BUTTONS', buttons: [{ url: 'https://x?otp_type=ONE_TAP' }] }])).toThrow(TemplateError);
});

test('unknown Meta status is never sendable; drafts are recognised', () => {
  expect(mapMetaStatus('APPROVED')).toBe('APPROVED');
  expect(mapMetaStatus('DISABLED')).toBe('REJECTED');
  expect(mapMetaStatus('SOMETHING_NEW')).toBe('PENDING');
  expect(mapMetaStatus(undefined)).toBe('PENDING');
  expect(isLocalDraft('meta_sample_ab12')).toBe(true);
  expect(isLocalDraft('1234567890')).toBe(false);
});

test('only Meta file hosts are fetched', () => {
  expect(isMetaMediaUrl('https://scontent.whatsapp.net/v/a.jpg')).toBe(true);
  expect(isMetaMediaUrl('http://scontent.whatsapp.net/a.jpg')).toBe(false);
  expect(isMetaMediaUrl('https://whatsapp.net.evil.com/a.jpg')).toBe(false);
  expect(isMetaMediaUrl('http://127.0.0.1/a')).toBe(false);
});
