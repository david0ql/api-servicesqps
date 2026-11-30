jest.mock('src/config/env', () => ({ __esModule: true, default: { ONBOARDING_SMS_ENABLED: true, ONBOARDING_OTP_DEBUG: false } }));

import { randomBytes } from 'crypto';
import { BadRequestException } from '@nestjs/common';

import { OTP_MAX_ATTEMPTS, OtpService, TooManyRequestsException } from '../auth/otp.service';
import { createFakeRepo } from './fake-repo.helper-spec';

describe('OtpService', () => {
  let repo: ReturnType<typeof createFakeRepo>;
  let service: OtpService;
  const phone = '+17865551234';

  beforeAll(() => {
    process.env.ONBOARDING_ENC_KEY = randomBytes(32).toString('base64');
  });

  beforeEach(() => {
    repo = createFakeRepo([]);
    service = new OtpService(repo as any);
  });

  it('código de 6 dígitos; en BD solo el hash', async () => {
    const code = await service.issue({ phone, purpose: 'start', ip: '1.1.1.1' });
    expect(code).toMatch(/^\d{6}$/);
    expect(repo.rows[0].codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(repo.rows)).not.toContain(`"${code}"`);
  });

  it('máximo 5 envíos por hora por teléfono', async () => {
    for (let i = 0; i < 5; i++) await service.issue({ phone, purpose: 'start', ip: `10.0.0.${i}` });
    await expect(service.issue({ phone, purpose: 'start', ip: '10.0.0.99' })).rejects.toBeInstanceOf(TooManyRequestsException);
    // pasada la hora vuelve a permitir
    const later = new Date(Date.now() + 61 * 60 * 1000);
    await expect(service.issue({ phone, purpose: 'start', ip: '10.0.0.99' }, later)).resolves.toMatch(/^\d{6}$/);
  });

  it('máximo 20 envíos por hora por IP', async () => {
    for (let i = 0; i < 20; i++) await service.issue({ phone: `+1786555${String(1000 + i)}`, purpose: 'start', ip: '9.9.9.9' });
    const error = await service.issue({ phone: '+13055550000', purpose: 'start', ip: '9.9.9.9' }).catch((e) => e);
    expect(error).toBeInstanceOf(TooManyRequestsException);
    expect(error.getStatus()).toBe(429);
  });

  it('código correcto se consume y no se puede reutilizar', async () => {
    const code = await service.issue({ phone, purpose: 'start', payload: { firstName: 'Ana' } });
    const otp = await service.verify(phone, code);
    expect(otp.payload).toEqual({ firstName: 'Ana' });
    await expect(service.verify(phone, code)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('un código nuevo invalida el anterior', async () => {
    const first = await service.issue({ phone, purpose: 'start' });
    const second = await service.issue({ phone, purpose: 'resume' });
    if (first !== second) await expect(service.verify(phone, first)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.verify(phone, second)).resolves.toBeTruthy();
  });

  it('tras 5 intentos fallidos el código queda invalidado', async () => {
    const code = await service.issue({ phone, purpose: 'start' });
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) {
      const err = await service.verify(phone, wrong).catch((e) => e);
      expect(err.getResponse()).toMatchObject({ code: 'INVALID_CODE', attemptsLeft: OTP_MAX_ATTEMPTS - i - 1 });
    }
    expect(repo.rows[0].invalidatedAt).toBeInstanceOf(Date);
    await expect(service.verify(phone, code)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('código vencido (10 min) no sirve', async () => {
    const code = await service.issue({ phone, purpose: 'start' });
    await expect(service.verify(phone, code, new Date(Date.now() + 11 * 60 * 1000))).rejects.toBeInstanceOf(BadRequestException);
  });
});
