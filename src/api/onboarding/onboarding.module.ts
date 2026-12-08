import { AppDownloadCodesEntity } from '../../entities/app_download_codes.entity';
import { AppDownloadCodesService } from './app-download-codes.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../auth/auth.module';
import { TextBeeModule } from '../../textbee/textbee.module';
import { CleanerApplicationsEntity } from '../../entities/cleaner_applications.entity';
import { OnboardingAuditEntity } from '../../entities/onboarding_audit.entity';
import { OnboardingFilesEntity } from '../../entities/onboarding_files.entity';
import { OnboardingOtpsEntity } from '../../entities/onboarding_otps.entity';
import { OnboardingTrainingEntity } from '../../entities/onboarding_training.entity';
import { UserTrainingProgressEntity } from '../../entities/user_training_progress.entity';
import { UsersEntity } from '../../entities/users.entity';

import { LEGAL_SIGNATURE_LOOKUP } from './onboarding.constants';
import { ApplicantAuthGuard } from './auth/applicant-auth.guard';
import { ApplicantTokenService } from './auth/applicant-token.service';
import { OnboardingAdminGuard } from './auth/onboarding-admin.guard';
import { OnboardingEnabledGuard } from './auth/onboarding-enabled.guard';
import { OtpService } from './auth/otp.service';
import { SqlLegalSignatureLookup } from './legal/legal-lookup';
import { MeOnboardingController } from './me-onboarding.controller';
import { OnboardingAdminController } from './onboarding-admin.controller';
import { OnboardingAdminService } from './onboarding-admin.service';
import { OnboardingApplicantController } from './onboarding-applicant.controller';
import { OnboardingAuditService } from './onboarding-audit.service';
import { OnboardingNotifyService } from './onboarding-notify.service';
import { OnboardingPublicController } from './onboarding-public.controller';
import { OnboardingRetentionService } from './onboarding-retention.service';
import { OnboardingService } from './onboarding.service';
import { SecureFileStorageService } from './storage/secure-file-storage.service';
import { TrainingService } from './training/training.service';

@Module({
  imports: [
    AuthModule,
    TextBeeModule,
    TypeOrmModule.forFeature([
      AppDownloadCodesEntity,
      CleanerApplicationsEntity,
      OnboardingFilesEntity,
      OnboardingOtpsEntity,
      OnboardingAuditEntity,
      OnboardingTrainingEntity,
      UserTrainingProgressEntity,
      UsersEntity,
    ]),
  ],
  controllers: [OnboardingPublicController, OnboardingApplicantController, OnboardingAdminController, MeOnboardingController],
  providers: [
    AppDownloadCodesService,
    OnboardingService,
    OnboardingAdminService,
    OnboardingAuditService,
    OnboardingNotifyService,
    OnboardingRetentionService,
    OtpService,
    ApplicantTokenService,
    ApplicantAuthGuard,
    OnboardingEnabledGuard,
    OnboardingAdminGuard,
    SecureFileStorageService,
    TrainingService,
    { provide: LEGAL_SIGNATURE_LOOKUP, useClass: SqlLegalSignatureLookup },
  ],
  // Para el módulo legal: guard/decorador del aspirante, almacenamiento cifrado,
  // auditoría, datos de la solicitud (getSensitive/getW9Data) y notificaciones.
  exports: [
    OnboardingService,
    OnboardingAuditService,
    OnboardingNotifyService,
    ApplicantTokenService,
    ApplicantAuthGuard,
    OnboardingEnabledGuard,
    SecureFileStorageService,
    TrainingService,
    LEGAL_SIGNATURE_LOOKUP,
    TypeOrmModule,
  ],
})
export class OnboardingModule { }
