import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsNumber, IsOptional, Max, Min } from 'class-validator';

export class TrainingProgressDto {
  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(86400)
  positionSec: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(86400)
  durationSec?: number;
}

export class MeOnboardingQueryDto {
  @ApiPropertyOptional({ enum: ['en', 'es'] })
  @IsOptional()
  @IsIn(['en', 'es'])
  lang?: 'en' | 'es';
}
