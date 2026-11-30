import { CanActivate, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

import envVars from '../../../config/env';
import { isOnboardingCryptoReady } from '../../../common/crypto/field-crypto';

/** 404 si el feature flag está apagado; 503 si falta la clave de cifrado. */
@Injectable()
export class OnboardingEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!envVars.ONBOARDING_ENABLED) throw new NotFoundException('Onboarding is not enabled');
    if (!isOnboardingCryptoReady()) {
      throw new ServiceUnavailableException('Onboarding is temporarily unavailable (encryption key not configured)');
    }
    return true;
  }
}
