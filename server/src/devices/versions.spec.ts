import { compareVersions } from './devices.types.js';

describe('compareVersions', () => {
  it('orders agent versions by number, not as text', () => {
    expect(compareVersions('0.9.0', '0.10.0')).toBe(-1);
    expect(compareVersions('0.13.0', '0.13')).toBe(0);
    expect(compareVersions('1.0.0', '0.99.9')).toBe(1);
    expect(compareVersions('dev', '0.13.0')).toBeNull();
    expect(compareVersions(null, '0.13.0')).toBeNull();
  });
});
