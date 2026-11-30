import { OnboardingModule } from '../onboarding/onboarding.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../auth/auth.module';
import { LegalDocumentsEntity } from '../../entities/legal_documents.entity';
import { LegalSignaturesEntity } from '../../entities/legal_signatures.entity';
import { UsersEntity } from '../../entities/users.entity';
import { CleanerApplicationsDataProvider } from './application-data.provider';
import {
  APPLICATION_DATA_PROVIDER,
  PENDING_LEGAL_PROVIDER,
} from './legal.constants';
import {
  AdminLegalController,
  LegalFilesController,
  MeLegalController,
  OnboardingLegalController,
} from './legal.controllers';
import { LegalSeed } from './legal.seed';
import { LegalService } from './legal.service';
import { LegalPublicRateLimitGuard } from './simple-rate-limit.guard';

/**
 * Documentos legales (QPS-LEGAL-001), firmas electrónicas, PDF firmado y W-9.
 * Exporta LegalService (linkApplicationToUser, hasSigned...) y PENDING_LEGAL_PROVIDER
 * para el core de onboarding. APPLICATION_DATA_PROVIDER tiene una implementación de
 * respaldo que lee `cleaner_applications`; el core puede sustituirla al integrar.
 */
@Module({
  imports: [
    AuthModule,
    OnboardingModule,
    TypeOrmModule.forFeature([
      LegalDocumentsEntity,
      LegalSignaturesEntity,
      UsersEntity,
    ]),
  ],
  controllers: [
    OnboardingLegalController,
    MeLegalController,
    AdminLegalController,
    LegalFilesController,
  ],
  providers: [
    LegalService,
    LegalSeed,
    LegalPublicRateLimitGuard,
    {
      provide: APPLICATION_DATA_PROVIDER,
      useClass: CleanerApplicationsDataProvider,
    },
    { provide: PENDING_LEGAL_PROVIDER, useExisting: LegalService },
  ],
  exports: [LegalService, PENDING_LEGAL_PROVIDER],
})
export class LegalModule {}
