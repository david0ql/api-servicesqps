import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { PageOptionsDto } from '../../../dto/page-options.dto';
import { APPLICATION_STATUSES, REVEALABLE_FIELDS, STEP_KEYS } from '../onboarding.constants';

export class AdminListApplicationsDto extends PageOptionsDto {
  @ApiPropertyOptional({ enum: APPLICATION_STATUSES })
  @IsOptional()
  @IsIn(APPLICATION_STATUSES as unknown as string[])
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class RevealFieldDto {
  @ApiProperty({ enum: REVEALABLE_FIELDS })
  @IsIn(REVEALABLE_FIELDS as unknown as string[])
  field: (typeof REVEALABLE_FIELDS)[number];

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason: string;
}

export class ApproveApplicationDto {
  @ApiPropertyOptional({ description: 'Usuario (login). Por defecto el email de la solicitud.' })
  @IsOptional()
  @IsString()
  @MaxLength(75)
  username?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiPropertyOptional({ description: 'Mensaje de bienvenida al inicio del SMS. Ausente = el automático; vacío = sin mensaje.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  welcome?: string;

  @ApiPropertyOptional({ enum: ['ios', 'android'], description: 'Android: no gasta código de Apple y queda pendiente de Google Play' })
  @IsOptional()
  @IsIn(['ios', 'android'])
  platform?: 'ios' | 'android';
}

export class AndroidAddedDto {
  @ApiProperty({ description: 'Link de Google Play que se le manda a la cleaner' })
  @IsString()
  @MaxLength(300)
  @Matches(/^https:\/\/play\.google\.com\/[^\s<>"']+$/, { message: 'downloadUrl must be a https://play.google.com/ link' })
  downloadUrl: string;
}

export class RejectApplicationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class ChangeRequestItemDto {
  @ApiProperty({ enum: STEP_KEYS })
  @IsIn(STEP_KEYS as unknown as string[])
  step: string;

  @ApiProperty()
  @IsString()
  @MaxLength(500)
  note: string;
}

export class RequestChangesDto {
  @ApiProperty({ type: [ChangeRequestItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ChangeRequestItemDto)
  changeRequests: ChangeRequestItemDto[];
}

export class AuditQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d+$/)
  applicationId?: string;
}

const URL_OR_EMPTY = /^(https?:\/\/[^\s<>"']{3,490})?$/;

export class TrainingConfigItemDto {
  @ApiProperty({ example: 'app_usage' })
  @Matches(/^[a-z][a-z0-9_]{1,39}$/)
  key: string;

  @ApiProperty()
  @IsString()
  @MaxLength(150)
  title_es: string;

  @ApiProperty()
  @IsString()
  @MaxLength(150)
  title_en: string;

  @ApiProperty()
  @IsString()
  @Matches(URL_OR_EMPTY, { message: 'videoUrl_es must be an http(s) URL or empty' })
  videoUrl_es: string;

  @ApiProperty()
  @IsString()
  @Matches(URL_OR_EMPTY, { message: 'videoUrl_en must be an http(s) URL or empty' })
  videoUrl_en: string;

  @ApiProperty()
  @IsBoolean()
  required: boolean;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(1000)
  order: number;

  @ApiPropertyOptional({ description: 'Duración del video en segundos (opcional; mejora el anti-salto)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(86400)
  durationSec?: number | null;
}
