// Which numbers may become the org's active sender, by Meta's code_verification_status.
import { describe, expect, test } from 'bun:test';
import { isNumberVerified } from '../src/services/meta-api.service';

describe('isNumberVerified', () => {
  test('VERIFIED and unknown status are allowed', () => {
    expect(isNumberVerified('VERIFIED', 'CONNECTED')).toBe(true);
    expect(isNumberVerified(undefined, undefined)).toBe(true);
  });

  test('EXPIRED OTP on a connected (registered) number is allowed', () => {
    expect(isNumberVerified('EXPIRED', 'CONNECTED')).toBe(true);
    expect(isNumberVerified('EXPIRED', null)).toBe(true);
  });

  test('EXPIRED on a number that is not connected needs OTP again', () => {
    expect(isNumberVerified('EXPIRED', 'PENDING')).toBe(false);
  });

  test('numbers that never finished OTP are blocked', () => {
    expect(isNumberVerified('NOT_VERIFIED', 'PENDING')).toBe(false);
    expect(isNumberVerified('UNVERIFIED', 'CONNECTED')).toBe(false);
  });
});
