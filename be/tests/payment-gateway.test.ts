// Midtrans settings: the Server Key must never leave the server, and saves must be valid.
import { describe, expect, test } from 'bun:test';
import {
  adminPaymentGateway,
  keyMatchesEnvironment,
  mergePaymentGatewayUpdate,
  publicPaymentGateway,
} from '../src/services/payment-gateway';

const stored = {
  isEnabled: true,
  environment: 'production',
  serverKey: 'Mid-server-SECRET1234',
  clientKey: 'Mid-client-abc',
  merchantId: 'G123',
};

describe('views of the stored settings', () => {
  test('tenants get no server key', () => {
    const v = publicPaymentGateway(stored);
    expect(JSON.stringify(v)).not.toContain('SECRET');
    expect(v).toEqual({ isEnabled: true, environment: 'production', clientKey: 'Mid-client-abc' });
  });

  test('platform admins get only "set" and the last 4 characters', () => {
    const v = adminPaymentGateway(stored);
    expect(JSON.stringify(v)).not.toContain('SECRET');
    expect(v.serverKey).toBe('');
    expect(v.serverKeySet).toBe(true);
    expect(v.serverKeyHint).toBe('…1234');
  });

  test('nothing stored yet', () => {
    expect(adminPaymentGateway(null).serverKeySet).toBe(false);
    expect(publicPaymentGateway(undefined).isEnabled).toBe(false);
  });
});

describe('mergePaymentGatewayUpdate', () => {
  test('empty server key keeps the stored one', () => {
    const { value, error } = mergePaymentGatewayUpdate(stored, {
      isEnabled: true, environment: 'production', serverKey: '', clientKey: 'Mid-client-abc',
    });
    expect(error).toBeNull();
    expect(value.serverKey).toBe('Mid-server-SECRET1234');
  });

  test('a new server key replaces it', () => {
    const { value } = mergePaymentGatewayUpdate(stored, {
      isEnabled: true, environment: 'production', serverKey: ' Mid-server-NEW ', clientKey: 'Mid-client-abc',
    });
    expect(value.serverKey).toBe('Mid-server-NEW');
  });

  test('sandbox key in production mode is refused', () => {
    const { error } = mergePaymentGatewayUpdate(null, {
      isEnabled: true, environment: 'production', serverKey: 'SB-Mid-server-x', clientKey: 'Mid-client-x',
    });
    expect(error).toContain('Server Key');
  });

  test('enabling without keys is refused, disabled without keys is fine', () => {
    expect(mergePaymentGatewayUpdate(null, { isEnabled: true, environment: 'sandbox', clientKey: '' }).error).not.toBeNull();
    expect(mergePaymentGatewayUpdate(null, { isEnabled: false, environment: 'sandbox', clientKey: '' }).error).toBeNull();
  });
});

test('keyMatchesEnvironment', () => {
  expect(keyMatchesEnvironment('SB-Mid-server-x', 'sandbox')).toBe(true);
  expect(keyMatchesEnvironment('SB-Mid-server-x', 'production')).toBe(false);
  expect(keyMatchesEnvironment('Mid-server-x', 'production')).toBe(true);
  expect(keyMatchesEnvironment('', 'production')).toBe(true);
});
