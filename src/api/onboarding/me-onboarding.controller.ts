import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { SkipApproval } from '../../decorators/skip-approval.decorator';
import { UsersEntity } from '../../entities/users.entity';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { MeOnboardingQueryDto, TrainingProgressDto } from './dto/training.dto';
import { TrainingService } from './training/training.service';

/**
 * Gate de la app tras login (JWT de usuario). No depende de ONBOARDING_ENABLED
 * ni de la clave de cifrado: los usuarios antiguos reciben training vacío.
 * Están en la allowlist del cambio de clave (password-change.util.ts).
 */
@ApiTags('me-onboarding')
@ApiBearerAuth()
@SkipApproval()
@UseGuards(AuthGuard('jwt'))
@Controller('me')
export class MeOnboardingController {
  constructor(private readonly training: TrainingService) { }

  @Get('onboarding')
  onboarding(@GetUser() user: UsersEntity, @Query() q: MeOnboardingQueryDto) {
    return this.training.getMeOnboarding(user, q.lang);
  }

  @Get('training/library')
  library(@GetUser() user: UsersEntity, @Query() q: MeOnboardingQueryDto) {
    return this.training.getLibrary(user, q.lang);
  }

  @Post('training/:key/progress')
  @HttpCode(200)
  progress(@GetUser() user: UsersEntity, @Param('key') key: string, @Body() dto: TrainingProgressDto) {
    return this.training.reportProgress(user, key, dto);
  }

  @Post('training/:key/complete')
  @HttpCode(200)
  complete(@GetUser() user: UsersEntity, @Param('key') key: string) {
    return this.training.complete(user, key);
  }
}
