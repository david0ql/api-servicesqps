import { randomBytes } from 'crypto';
import { decryptBuffer, decryptField, encryptBuffer, encryptField, isOnboardingCryptoReady } from '../../../common/crypto/field-crypto';

describe('field-crypto (AES-256-GCM)', () => {
  const original = process.env.ONBOARDING_ENC_KEY;
  beforeEach(() => {
    process.env.ONBOARDING_ENC_KEY = randomBytes(32).toString('base64');
  });
  afterAll(() => {
    process.env.ONBOARDING_ENC_KEY = original;
  });

  it('roundtrip de campos (IV aleatorio)', () => {
    const a = encryptField('212-45-6789');
    const b = encryptField('212-45-6789');
    expect(a).not.toBe(b);
    expect(a).not.toContain('6789');
    expect(decryptField(a)).toBe('212-45-6789');
  });

  it('roundtrip de buffers', () => {
    const plain = randomBytes(5000);
    const enc = encryptBuffer(plain);
    expect(enc.subarray(0, 4).toString()).toBe('QPE1');
    expect(decryptBuffer(enc).equals(plain)).toBe(true);
  });

  it('detecta manipulación', () => {
    const enc = encryptField('secreto');
    const raw = Buffer.from(enc.slice(3), 'base64');
    raw[raw.length - 1] ^= 0x01;
    expect(() => decryptField(`v1:${raw.toString('base64')}`)).toThrow();
    const buf = encryptBuffer(Buffer.from('archivo'));
    buf[20] ^= 0xff;
    expect(() => decryptBuffer(buf)).toThrow();
  });

  it('otra clave no descifra', () => {
    const enc = encryptField('x');
    process.env.ONBOARDING_ENC_KEY = randomBytes(32).toString('base64');
    expect(() => decryptField(enc)).toThrow();
  });

  it('sin clave (o clave inválida) no está listo y no cifra', () => {
    process.env.ONBOARDING_ENC_KEY = '';
    expect(isOnboardingCryptoReady()).toBe(false);
    expect(() => encryptField('x')).toThrow();
    process.env.ONBOARDING_ENC_KEY = Buffer.alloc(16).toString('base64');
    expect(isOnboardingCryptoReady()).toBe(false);
  });
});
