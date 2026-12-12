import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import { FILE_KINDS } from '../onboarding.constants';

export class StartApplicationDto {
  @ApiProperty({ example: '+17865551234' })
  @IsString()
  @MaxLength(30)
  phone: string;

  @ApiProperty()
  @IsEmail()
  @MaxLength(75)
  email: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  firstName: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  lastName: string;

  @ApiProperty({ enum: ['en', 'es'] })
  @IsIn(['en', 'es'])
  language: 'en' | 'es';

  @ApiPropertyOptional({ enum: ['ios', 'android'], description: 'Celular donde usará la app' })
  @IsOptional()
  @IsIn(['ios', 'android'])
  devicePlatform?: 'ios' | 'android';
}

export class VerifyOtpDto {
  @ApiProperty()
  @IsString()
  @MaxLength(30)
  phone: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/)
  code: string;
}

export class ResumeApplicationDto {
  @ApiProperty()
  @IsString()
  @MaxLength(30)
  phone: string;
}

export class PatchStepDto {
  @ApiPropertyOptional({ type: Object, description: 'Campos del paso (parcial)' })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  complete?: boolean;
}

export class UploadFileDto {
  @ApiProperty({ enum: FILE_KINDS })
  @IsIn(FILE_KINDS as unknown as string[])
  kind: string;
}

export class SignedFileQueryDto {
  @IsString()
  @Matches(/^\d{9,12}$/)
  exp: string;

  @IsString()
  @MaxLength(100)
  sig: string;
}
