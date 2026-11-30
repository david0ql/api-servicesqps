import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';

import { SkipApproval } from '../../decorators/skip-approval.decorator';
import { CleanerApplicationsEntity } from '../../entities/cleaner_applications.entity';
import { ApplicantAuthGuard, CurrentApplicant } from './auth/applicant-auth.guard';
import { OnboardingEnabledGuard } from './auth/onboarding-enabled.guard';
import { PatchStepDto, UploadFileDto } from './dto/applicant.dto';
import { requestMeta } from './onboarding-audit.service';
import { OnboardingService } from './onboarding.service';
import { MAX_UPLOAD_BYTES } from './storage/file-processing';

/** API del aspirante: Authorization: Bearer <applicantToken> (aud=applicant). */
@ApiTags('onboarding')
@ApiBearerAuth()
@SkipApproval()
@UseGuards(OnboardingEnabledGuard, ApplicantAuthGuard)
@Controller('onboarding/me')
export class OnboardingApplicantController {
  constructor(private readonly onboarding: OnboardingService) { }

  @Get()
  me(@CurrentApplicant() app: CleanerApplicationsEntity) {
    return this.onboarding.getMe(app);
  }

  @Patch('steps/:stepKey')
  patchStep(@CurrentApplicant() app: CleanerApplicationsEntity, @Param('stepKey') stepKey: string, @Body() dto: PatchStepDto, @Req() req: any) {
    return this.onboarding.patchStep(app, stepKey, dto, requestMeta(req));
  }

  @Post('files')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } }))
  upload(@CurrentApplicant() app: CleanerApplicationsEntity, @UploadedFile() file: Express.Multer.File, @Body() dto: UploadFileDto, @Req() req: any) {
    return this.onboarding.uploadFile(app, dto.kind, file, requestMeta(req));
  }

  @Delete('files/:fileId')
  deleteFile(@CurrentApplicant() app: CleanerApplicationsEntity, @Param('fileId') fileId: string, @Req() req: any) {
    return this.onboarding.deleteFile(app, fileId, requestMeta(req));
  }

  @Post('submit')
  @HttpCode(200)
  submit(@CurrentApplicant() app: CleanerApplicationsEntity, @Req() req: any) {
    return this.onboarding.submit(app, requestMeta(req));
  }

  @Post('withdraw')
  @HttpCode(200)
  withdraw(@CurrentApplicant() app: CleanerApplicationsEntity, @Req() req: any) {
    return this.onboarding.withdraw(app, requestMeta(req));
  }
}
