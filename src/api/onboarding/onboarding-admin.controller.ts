import { Body, Controller, Delete, Get, HttpCode, Param, ParseArrayPipe, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { UsersEntity } from '../../entities/users.entity';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { OnboardingAdminGuard, SuperAdminOnly } from './auth/onboarding-admin.guard';
import { OnboardingEnabledGuard } from './auth/onboarding-enabled.guard';
import {
  AdminListApplicationsDto,
  AndroidAddedDto, ApproveApplicationDto,
  AuditQueryDto,
  RejectApplicationDto,
  RequestChangesDto,
  RevealFieldDto,
  TrainingConfigItemDto,
} from './dto/admin.dto';
import { OnboardingAdminService } from './onboarding-admin.service';
import { requestMeta } from './onboarding-audit.service';
import { OnboardingRetentionService } from './onboarding-retention.service';
import { TrainingService } from './training/training.service';

/**
 * Administración del onboarding. Rol 1: todo. Rol 9 (Admin Papel): lecturas;
 * sus POST/PUT quedan en aprobación (ApprovalInterceptor global); no puede
 * revelar datos ni ver archivos de SSN/banco.
 */
@ApiTags('admin-onboarding')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), OnboardingAdminGuard, OnboardingEnabledGuard)
@Controller('admin/onboarding')
export class OnboardingAdminController {
  constructor(
    private readonly admin: OnboardingAdminService,
    private readonly training: TrainingService,
    private readonly retention: OnboardingRetentionService,
  ) { }

  @Get('applications')
  list(@Query() query: AdminListApplicationsDto) {
    return this.admin.list(query);
  }

  @Get('applications/:id')
  detail(@Param('id') id: string, @GetUser() user: UsersEntity) {
    return this.admin.detail(id, user);
  }

  @Post('applications/:id/reveal')
  @SuperAdminOnly()
  @HttpCode(200)
  reveal(@Param('id') id: string, @Body() dto: RevealFieldDto, @GetUser() user: UsersEntity, @Req() req: any) {
    return this.admin.reveal(id, dto.field, dto.reason, user, requestMeta(req));
  }

  @Get('files/:fileId')
  async file(@Param('fileId') fileId: string, @GetUser() user: UsersEntity, @Req() req: any, @Res() res: Response) {
    await this.admin.downloadFile(fileId, user, requestMeta(req), res);
  }

  @Post('applications/:id/start-review')
  @HttpCode(200)
  startReview(@Param('id') id: string, @GetUser() user: UsersEntity, @Req() req: any) {
    return this.admin.startReview(id, user, requestMeta(req));
  }

  @Post('applications/:id/approve')
  @HttpCode(200)
  approve(@Param('id') id: string, @Body() dto: ApproveApplicationDto, @GetUser() user: UsersEntity, @Req() req: any) {
    return this.admin.approve(id, dto, user, requestMeta(req));
  }

  /** La aprobada usa Android y aún no está en Google Play (no envía SMS). */
  @Post('applications/:id/android-pending')
  @HttpCode(200)
  androidPending(@Param('id') id: string, @GetUser() user: UsersEntity, @Req() req: any) {
    return this.admin.androidPending(id, user, requestMeta(req));
  }

  /** "Usuaria agregada" en Google Play: le manda el link por SMS. */
  @Post('applications/:id/android-added')
  @HttpCode(200)
  androidAdded(@Param('id') id: string, @Body() dto: AndroidAddedDto, @GetUser() user: UsersEntity, @Req() req: any) {
    return this.admin.androidAdded(id, dto.downloadUrl, user, requestMeta(req));
  }

  /** Elimina el registro (y el usuario, si nunca trabajó). Solo super admin. */
  @Delete('applications/:id')
  @SuperAdminOnly()
  deleteApplication(@Param('id') id: string, @GetUser() user: UsersEntity, @Req() req: any) {
    return this.retention.deleteByAdmin(id, user, requestMeta(req));
  }

  @Post('applications/:id/reject')
  @HttpCode(200)
  reject(@Param('id') id: string, @Body() dto: RejectApplicationDto, @GetUser() user: UsersEntity, @Req() req: any) {
    return this.admin.reject(id, dto.reason, user, requestMeta(req));
  }

  @Post('applications/:id/request-changes')
  @HttpCode(200)
  requestChanges(@Param('id') id: string, @Body() dto: RequestChangesDto, @GetUser() user: UsersEntity, @Req() req: any) {
    return this.admin.requestChanges(id, dto.changeRequests, user, requestMeta(req));
  }

  @Get('audit')
  audit(@Query() query: AuditQueryDto) {
    return this.admin.auditLog(query.applicationId);
  }

  @Get('training')
  getTraining() {
    return this.training.getConfig();
  }

  @Put('training')
  putTraining(@Body(new ParseArrayPipe({ items: TrainingConfigItemDto, whitelist: true, forbidNonWhitelisted: true })) items: TrainingConfigItemDto[]) {
    return this.training.putConfig(items);
  }
}
