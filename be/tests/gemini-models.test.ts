// Unit tests for Gemini model ranking / memory (pure, no network).
import { describe, expect, test } from 'bun:test';
import {
  rankGeminiModels,
  isRetiredModelError,
  isTransientGeminiError,
  isQuotaError,
  parseRetryDelayMs,
  quotaCooldownMs,
  summarizeGeminiError,
  geminiBackoffMs,
  geminiMemory,
} from '../src/services/gemini-models';

const LIST = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash-preview-tts',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-image',
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-pro-preview',
  'text-embedding-004',
  'gemini-2.0-flash-exp-image-generation',
];

describe('rankGeminiModels', () => {
  test('only Flash-Lite chat models, newest first, aliases last', () => {
    expect(rankGeminiModels(LIST)).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-flash-lite-latest',
    ]);
  });
});

describe('isRetiredModelError', () => {
  test('retired vs temporary overload', () => {
    expect(isRetiredModelError('This model models/gemini-2.5-flash is no longer available to new users.')).toBe(true);
    expect(isRetiredModelError('This model is currently experiencing high demand.')).toBe(false);
  });
});

describe('geminiMemory.plan', () => {
  test('retired models are skipped and the last good model goes first', () => {
    const key = 'test-key-abcdefghijkl';
    geminiMemory.retire(key, 'gemini-3.5-flash-lite');
    geminiMemory.remember(key, 'gemini-flash-lite-latest');
    expect(geminiMemory.plan(key, LIST)).toEqual([
      'gemini-flash-lite-latest',
      'gemini-3.1-flash-lite',
    ]);
  });
  test('an explicitly chosen model is tried first', () => {
    expect(geminiMemory.plan('other-key-123456789012', LIST, 'gemini-3.1-flash-lite')[0]).toBe('gemini-3.1-flash-lite');
  });
  test('a saved model that is not Flash-Lite is never called', () => {
    const key = 'lite-key-123456789012';
    geminiMemory.remember(key, 'gemini-3.8-flash');
    expect(geminiMemory.plan(key, LIST, 'gemini-2.5-pro')).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-flash-lite-latest',
    ]);
    expect(geminiMemory.plan(key, ['gemini-3.8-flash'], 'gemini-3.8-flash')).toEqual([]);
  });
  test('recently overloaded models move behind the others', () => {
    const key = 'busy-key-zyxwvutsrqpo';
    geminiMemory.markBusy(key, 'gemini-3.5-flash-lite');
    expect(geminiMemory.plan(key, LIST, 'gemini-3.5-flash-lite')).toEqual([
      'gemini-3.1-flash-lite',
      'gemini-flash-lite-latest',
      'gemini-3.5-flash-lite',
    ]);
  });
});

describe('isTransientGeminiError', () => {
  test('overload / 5xx are transient; quota, bad key and retired models are not', () => {
    expect(isTransientGeminiError(503, 'This model is currently experiencing high demand.')).toBe(true);
    expect(isTransientGeminiError(0, 'This model is currently experiencing high demand. Please try again later.')).toBe(true);
    expect(isTransientGeminiError(500, 'Internal error encountered.')).toBe(true);
    expect(isTransientGeminiError(0, 'fetch failed')).toBe(true);
    expect(isTransientGeminiError(429, 'You exceeded your current quota')).toBe(false);
    expect(isTransientGeminiError(400, 'API key not valid. Please pass a valid API key.')).toBe(false);
    expect(isTransientGeminiError(404, 'This model models/gemini-2.5-flash is no longer available to new users.')).toBe(false);
  });
  test('quota errors: cooldown and short summary', () => {
    const noAccess =
      'You exceeded your current quota. * Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-4-carbon, description: Generate content requests per day limit exceeded on Free Tier. Please retry in 15h21m7.019200858s.';
    const daily = 'You exceeded your current quota. limit: 250, per day limit exceeded. Please retry in 2h5m3.1s.';
    const minute = 'You exceeded your current quota. limit: 10. Please retry in 41.2s.';
    expect(isQuotaError(429, 'x')).toBe(true);
    expect(isQuotaError(0, noAccess)).toBe(true);
    expect(isQuotaError(503, 'This model is currently experiencing high demand.')).toBe(false);
    expect(parseRetryDelayMs(noAccess)).toBe(55_267_019);
    expect(parseRetryDelayMs(minute)).toBe(41200);
    expect(parseRetryDelayMs('no hint')).toBeNull();
    expect(quotaCooldownMs(noAccess)).toBe(24 * 60 * 60 * 1000);
    expect(quotaCooldownMs(daily)).toBe(((2 * 60 + 5) * 60 + 3.1) * 1000);
    expect(quotaCooldownMs(minute)).toBe(41200);
    expect(quotaCooldownMs('You exceeded your current quota')).toBe(60_000);
    expect(summarizeGeminiError(429, noAccess)).toBe('tidak tersedia di paket gratis (Free Tier) API key ini');
    expect(summarizeGeminiError(429, daily)).toBe('kuota harian habis — coba lagi dalam 2 jam 6 menit');
    expect(summarizeGeminiError(429, minute)).toBe('kuota habis — coba lagi dalam 1 menit');
    expect(summarizeGeminiError(503, 'This model is currently experiencing high demand.')).toBe(
      'server Google sedang sibuk (high demand)'
    );
  });
  test('everything on cooldown → still tried rather than giving up', () => {
    const key = 'cool-key-mnbvcxzlkjhg';
    for (const m of LIST) geminiMemory.retire(key, m, 60_000);
    expect(geminiMemory.plan(key, LIST)[0]).toBe('gemini-3.5-flash-lite');
  });
  test('backoff grows and has jitter bounds', () => {
    for (let i = 0; i < 20; i++) {
      const a = geminiBackoffMs(1);
      const b = geminiBackoffMs(2);
      expect(a).toBeGreaterThanOrEqual(600);
      expect(a).toBeLessThanOrEqual(1000);
      expect(b).toBeGreaterThanOrEqual(1200);
      expect(b).toBeLessThanOrEqual(2000);
    }
  });
});
