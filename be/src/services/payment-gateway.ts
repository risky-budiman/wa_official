// Midtrans settings as stored in platform_settings ('midtrans_payment'), and the views of it
// that may leave the server. The Server Key is a secret: whoever holds it can sign Midtrans
// webhooks (and so mark orders PAID) and call the Midtrans API as us. It is never sent to a
// browser — tenants get only what Snap checkout needs, platform staff get "set / ends with".

export interface StoredPaymentGateway {
  isEnabled: boolean;
  environment: 'sandbox' | 'production';
  serverKey: string;
  clientKey: string;
  merchantId: string;
}

export function normalizePaymentGateway(raw: unknown): StoredPaymentGateway {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  return {
    isEnabled: Boolean(v.isEnabled),
    environment: v.environment === 'production' ? 'production' : 'sandbox',
    serverKey: typeof v.serverKey === 'string' ? v.serverKey.trim() : '',
    clientKey: typeof v.clientKey === 'string' ? v.clientKey.trim() : '',
    merchantId: typeof v.merchantId === 'string' ? v.merchantId.trim() : '',
  };
}

/** For tenants (subscription checkout): no secret. */
export function publicPaymentGateway(raw: unknown) {
  const g = normalizePaymentGateway(raw);
  return { isEnabled: g.isEnabled, environment: g.environment, clientKey: g.clientKey };
}

/** For the platform admin screen: everything except the Server Key itself. */
export function adminPaymentGateway(raw: unknown) {
  const g = normalizePaymentGateway(raw);
  return {
    isEnabled: g.isEnabled,
    environment: g.environment,
    serverKey: '',
    serverKeySet: g.serverKey.length > 0,
    serverKeyHint: g.serverKey ? `…${g.serverKey.slice(-4)}` : '',
    clientKey: g.clientKey,
    merchantId: g.merchantId,
  };
}

/** Sandbox keys start with "SB-"; mixing them up makes every Snap request fail. */
export function keyMatchesEnvironment(key: string, environment: 'sandbox' | 'production'): boolean {
  if (!key) return true;
  const isSandboxKey = key.startsWith('SB-');
  return environment === 'sandbox' ? isSandboxKey : !isSandboxKey;
}

/**
 * Apply an admin's save: an empty Server Key means "keep the stored one". Returns an error text
 * when the result can't work (enabled without keys, or keys of the other environment).
 */
export function mergePaymentGatewayUpdate(
  existingRaw: unknown,
  update: { isEnabled: boolean; environment: 'sandbox' | 'production'; serverKey?: string; clientKey: string; merchantId?: string }
): { value: StoredPaymentGateway; error: string | null } {
  const existing = normalizePaymentGateway(existingRaw);
  const value: StoredPaymentGateway = {
    isEnabled: update.isEnabled,
    environment: update.environment,
    serverKey: update.serverKey?.trim() || existing.serverKey,
    clientKey: update.clientKey.trim(),
    merchantId: (update.merchantId || '').trim(),
  };

  const envName = value.environment === 'sandbox' ? 'Sandbox' : 'Production';
  if (!keyMatchesEnvironment(value.serverKey, value.environment)) {
    return { value, error: `Server Key bukan kunci ${envName}. Kunci Sandbox diawali "SB-", kunci Production tidak.` };
  }
  if (!keyMatchesEnvironment(value.clientKey, value.environment)) {
    return { value, error: `Client Key bukan kunci ${envName}. Kunci Sandbox diawali "SB-", kunci Production tidak.` };
  }
  if (value.isEnabled && (!value.serverKey || !value.clientKey)) {
    return { value, error: 'Server Key dan Client Key wajib diisi sebelum channel Midtrans diaktifkan.' };
  }
  return { value, error: null };
}

/**
 * Check a Server Key against Midtrans without creating a transaction: asking the status of an
 * order that doesn't exist returns 404 for a valid key and 401 for a wrong one.
 */
export async function testMidtransServerKey(serverKey: string, environment: 'sandbox' | 'production') {
  if (!serverKey) return { ok: false, message: 'Server Key belum diisi.' };
  const base = environment === 'production' ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  try {
    const res = await fetch(`${base}/v2/connection-test-${Date.now()}/status`, {
      headers: {
        Accept: 'application/json',
        Authorization: 'Basic ' + Buffer.from(serverKey + ':').toString('base64'),
      },
      signal: AbortSignal.timeout(10_000),
    });
    const data: any = await res.json().catch(() => ({}));
    const code = String(data?.status_code || res.status);
    if (code === '404') {
      return { ok: true, message: `Server Key valid dan terhubung ke Midtrans ${environment === 'production' ? 'Production' : 'Sandbox'}.` };
    }
    if (code === '401') {
      return { ok: false, message: 'Server Key ditolak Midtrans (401). Periksa kunci dan mode Sandbox/Production.' };
    }
    return { ok: false, message: `Jawaban Midtrans tidak terduga (${code}): ${data?.status_message || res.statusText}` };
  } catch (err: any) {
    return { ok: false, message: `Midtrans tidak bisa dihubungi: ${err?.message || err}` };
  }
}
