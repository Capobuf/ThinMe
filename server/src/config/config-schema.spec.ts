import {
  type ConfigValues,
  DEFAULT_CONFIG,
  validateConfig,
  validateValues,
} from './config-schema.js';

const PEM = `-----BEGIN CERTIFICATE-----
MIIBszCCAVmgAwIBAgIUQ2VydGlmaWNhdG8gZGkgcHJvdmE=
-----END CERTIFICATE-----
`;

const errors = (changes: ConfigValues) => {
  const config = { ...DEFAULT_CONFIG, ...changes };
  return { ...validateValues(config, true), ...validateConfig(config) };
};

describe('configuration schema', () => {
  it('accepts the defaults: no RDP server', () => {
    expect(errors({})).toEqual({});
    expect(DEFAULT_CONFIG['rdp.host']).toBe('');
  });

  it('accepts an RDP server with its options', () => {
    expect(
      errors({
        'rdp.host': 'rds-1.ad.example.test',
        'rdp.port': '3390',
        'rdp.domain': 'AD',
        'rdp.security': 'nla',
        'rdp.certificate': 'pinned',
        'rdp.certificatePem': PEM,
      }),
    ).toEqual({});
    expect(errors({ 'rdp.host': '10.0.0.5' })).toEqual({});
  });

  it('refuses values that are not the field’s', () => {
    expect(Object.keys(errors({ 'rdp.host': 'rds-1:3389' }))).toEqual([
      'rdp.host',
    ]);
    expect(Object.keys(errors({ 'rdp.port': '70000' }))).toEqual(['rdp.port']);
    // The agent refuses it too: the error must show in the editor, not after the apply.
    expect(Object.keys(errors({ 'rdp.port': '03389' }))).toEqual(['rdp.port']);
    expect(Object.keys(errors({ 'rdp.domain': 'AD\nusername=x' }))).toEqual([
      'rdp.domain',
    ]);
    expect(Object.keys(errors({ 'rdp.security': 'none' }))).toEqual([
      'rdp.security',
    ]);
    expect(Object.keys(errors({ 'rdp.certificatePem': PEM + PEM }))).toEqual([
      'rdp.certificatePem',
    ]);
  });

  it('wants the certificate when only that one is trusted', () => {
    expect(
      errors({ 'rdp.host': 'rds-1', 'rdp.certificate': 'pinned' }),
    ).toEqual({ 'rdp.certificatePem': 'Carica il certificato del server.' });
    // Without a server the policy does nothing.
    expect(errors({ 'rdp.certificate': 'pinned' })).toEqual({});
  });
});
