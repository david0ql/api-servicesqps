import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { SkipApproval } from '../../decorators/skip-approval.decorator';
import { OnboardingEnabledGuard } from './auth/onboarding-enabled.guard';
import { ResumeApplicationDto, SignedFileQueryDto, StartApplicationDto, VerifyOtpDto } from './dto/applicant.dto';
import { requestMeta } from './onboarding-audit.service';
import { OnboardingService } from './onboarding.service';

/** Rutas públicas del aspirante (sin cuenta): OTP y archivos con URL firmada. */
@ApiTags('onboarding')
@SkipApproval()
@UseGuards(OnboardingEnabledGuard)
@Controller('onboarding')
export class OnboardingPublicController {
  constructor(private readonly onboarding: OnboardingService) { }

  @Post('start')
  @HttpCode(200)
  start(@Body() dto: StartApplicationDto, @Req() req: any) {
    return this.onboarding.start(dto, requestMeta(req));
  }

  @Post('verify')
  @HttpCode(200)
  verify(@Body() dto: VerifyOtpDto, @Req() req: any) {
    return this.onboarding.verify(dto, requestMeta(req));
  }

  @Post('resume')
  @HttpCode(200)
  resume(@Body() dto: ResumeApplicationDto, @Req() req: any) {
    return this.onboarding.resume(dto, requestMeta(req));
  }

  /** Vista previa con URL firmada de 5 minutos (para <img src>). */
  @Get('files/:fileId')
  async file(@Param('fileId') fileId: string, @Query() q: SignedFileQueryDto, @Res() res: Response) {
    await this.onboarding.serveSignedFile(fileId, q.exp, q.sig, res);
  }
}
