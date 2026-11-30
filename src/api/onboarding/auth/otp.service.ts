import { BadRequestException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { IsNull, MoreThan, Repository } from 'typeorm';

import envVars from '../../../config/env';
import { deriveOnboardingSubkey } from '../../../common/crypto/field-crypto';
import { OnboardingOtpsEntity } from '../../../entities/onboarding_otps.entity';

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_PER_PHONE_PER_HOUR = 5;
export const OTP_MAX_PER_IP_PER_HOUR = 20;
const HOUR_MS = 60 * 60 * 1000;

export class TooManyRequestsException extends HttpException {
  constructor(message: string) {
    super({ statusCode: 429, message, code: 'RATE_LIMITED' }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

export const hashOtp = (phone: string, code: string): string =>
  createHmac('sha256', deriveOnboardingSubkey('otp')).update(`${phone}:${code}`).digest('hex');

/** Códigos OTP de 6 dígitos (solo se guarda su HMAC), con límites por teléfono, IP e intentos. */
@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    @InjectRepository(OnboardingOtpsEntity)
    private readonly otps: Repository<OnboardingOtpsEntity>,
  ) { }

  /** Crea el código (invalidando los anteriores del teléfono) y lo devuelve EN CLARO para enviarlo por SMS. */
  async issue(params: { phone: string; purpose: 'start' | 'resume'; payload?: Record<string, any> | null; ip?: string | null }, now = new Date()): Promise<string> {
    const since = new Date(now.getTime() - HOUR_MS);
    const byPhone = await this.otps.count({ where: { phone: params.phone, createdAt: MoreThan(since) } });
    if (byPhone >= OTP_MAX_PER_PHONE_PER_HOUR) throw new TooManyRequestsException('Too many codes requested for this phone. Try again later.');
    if (params.ip) {
      const byIp = await this.otps.count({ where: { ip: params.ip, createdAt: MoreThan(since) } });
      if (byIp >= OTP_MAX_PER_IP_PER_HOUR) throw new TooManyRequestsException('Too many codes requested. Try again later.');
    }

    await this.otps.update({ phone: params.phone, consumedAt: IsNull(), invalidatedAt: IsNull() }, { invalidatedAt: now });

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.otps.save(
      this.otps.create({
        phone: params.phone,
        codeHash: hashOtp(params.phone, code),
        purpose: params.purpose,
        payload: params.payload ?? null,
        attempts: 0,
        ip: params.ip ?? null,
        expiresAt: new Date(now.getTime() + OTP_TTL_MS),
        consumedAt: null,
        invalidatedAt: null,
      }),
    );
    if (!envVars.ONBOARDING_SMS_ENABLED && envVars.ONBOARDING_OTP_DEBUG) {
      this.logger.warn(`[OTP DEBUG] código para ***${params.phone.slice(-4)}: ${code}`);
    }
    return code;
  }

  /** Verifica y consume. Tras OTP_MAX_ATTEMPTS fallos el código queda invalidado. */
  async verify(phone: string, code: string, now = new Date()): Promise<OnboardingOtpsEntity> {
    const otp = await this.otps.findOne({
      where: { phone, consumedAt: IsNull(), invalidatedAt: IsNull(), expiresAt: MoreThan(now) },
      order: { id: 'DESC' },
    });
    const invalid = (attemptsLeft?: number) =>
      new BadRequestException({ statusCode: 400, code: 'INVALID_CODE', message: 'Invalid or expired code', ...(attemptsLeft !== undefined ? { attemptsLeft } : {}) });

    if (!otp) throw invalid();
    if (otp.attempts >= OTP_MAX_ATTEMPTS) {
      await this.otps.update({ id: otp.id }, { invalidatedAt: now });
      throw invalid(0);
    }

    const expected = Buffer.from(otp.codeHash, 'hex');
    const given = Buffer.from(hashOtp(phone, String(code ?? '').trim()), 'hex');
    const ok = /^\d{6}$/.test(String(code ?? '').trim()) && expected.length === given.length && timingSafeEqual(expected, given);

    if (!ok) {
      const attempts = otp.attempts + 1;
      await this.otps.update({ id: otp.id }, attempts >= OTP_MAX_ATTEMPTS ? { attempts, invalidatedAt: now } : { attempts });
      throw invalid(Math.max(0, OTP_MAX_ATTEMPTS - attempts));
    }

    await this.otps.update({ id: otp.id }, { consumedAt: now });
    return otp;
  }
}
