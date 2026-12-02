// Unit tests for Gemini model ranking / memory (pure, no network).
import { describe, expect, test } from 'bun:test';
import {
  rankGeminiModels,
  isRetiredModelError,
  isTransientGeminiError,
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
  'gemini-3.8-flash-lite',
  'gemini-3.8-pro-preview',
  'text-embedding-004',
  'gemini-2.0-flash-exp-image-generation',
];

describe('rankGeminiModels', () => {
  test('newest stable flash first, aliases last, non-chat models dropped', () => {
    expect(rankGeminiModels(LIST)).toEqual([
      'gemini-3.8-flash',
      'gemini-3.8-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-3.8-pro-preview',
      'gemini-flash-latest',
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
    geminiMemory.retire(key, 'gemini-3.8-flash');
    geminiMemory.remember(key, 'gemini-flash-lite-latest');
    expect(geminiMemory.plan(key, LIST)).toEqual([
      'gemini-flash-lite-latest',
      'gemini-3.8-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.5-pro',
    ]);
  });
  test('an explicitly chosen model is tried first', () => {
    expect(geminiMemory.plan('other-key-123456789012', LIST, 'gemini-2.5-pro')[0]).toBe('gemini-2.5-pro');
  });
  test('recently overloaded models move behind the others', () => {
    const key = 'busy-key-zyxwvutsrqpo';
    geminiMemory.markBusy(key, 'gemini-2.5-pro');
    geminiMemory.markBusy(key, 'gemini-3.8-flash');
    const plan = geminiMemory.plan(key, LIST, 'gemini-2.5-pro');
    expect(plan.slice(0, 2)).toEqual(['gemini-3.8-flash-lite', 'gemini-2.5-flash']);
    expect(plan).toHaveLength(4);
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
