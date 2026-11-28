// Unit tests for presence (pure part).
import { describe, expect, test } from 'bun:test';
import { isPresent, PRESENCE_STALE_MS } from '../src/services/presence';

describe('isPresent', () => {
  const now = new Date('2026-11-29T10:00:00Z').getTime();
  test('recent heartbeat counts as present', () => {
    expect(isPresent(new Date(now - 60_000), now)).toBe(true);
    expect(isPresent(new Date(now - 60_000).toISOString(), now)).toBe(true);
  });
  test('no or old heartbeat is not present (browser closed)', () => {
    expect(isPresent(null, now)).toBe(false);
    expect(isPresent(undefined, now)).toBe(false);
    expect(isPresent(new Date(now - PRESENCE_STALE_MS), now)).toBe(false);
    expect(isPresent('garbage', now)).toBe(false);
  });
});
