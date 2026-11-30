import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDefined,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class SignatureDto {
  @ApiProperty({ enum: ['drawn', 'typed'] })
  @IsIn(['drawn', 'typed'])
  method: 'drawn' | 'typed';

  @ApiPropertyOptional({
    description: 'PNG data URL (method=drawn), máx ~500KB',
  })
  @IsOptional()
  @IsString()
  @MaxLength(700_000)
  imageDataUrl?: string;

  @ApiPropertyOptional({
    description: 'Nombre completo escrito (method=typed)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  typedName?: string;
}

export class ConsentsDto {
  @ApiProperty() @IsOptional() @IsBoolean() read?: boolean;
  @ApiProperty() @IsOptional() @IsBoolean() authorize?: boolean;
  @ApiProperty() @IsOptional() @IsBoolean() esign?: boolean;
}

class SignBodyBase {
  @ApiProperty({ type: ConsentsDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => ConsentsDto)
  consents: ConsentsDto;

  @ApiProperty({ type: SignatureDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => SignatureDto)
  signature: SignatureDto;

  @ApiProperty()
  @IsString()
  @MaxLength(150)
  fullName: string;

  /** Idioma en que la persona LEYÓ el documento (se firma siempre en inglés). */
  @ApiPropertyOptional({ enum: ['en', 'es'] })
  @IsOptional()
  @IsIn(['en', 'es'])
  readingLanguage?: 'en' | 'es';
}

/** Cuerpo de POST /me/legal/:documentId/sign (legalDocumentId opcional: manda el de la ruta). */
export class SignLegalDocumentDto extends SignBodyBase {
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumberString()
  legalDocumentId?: string;
}

/** Cuerpo de POST /onboarding/me/consent. */
export class ApplicantConsentDto extends SignBodyBase {
  @ApiProperty()
  @IsNumberString()
  legalDocumentId: string;
}

export class W9SignDto {
  @ApiProperty({ type: SignatureDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => SignatureDto)
  signature: SignatureDto;
}

export class CreateLegalDocumentDto {
  @ApiProperty({ example: 'QPS-LEGAL-001' })
  @Matches(/^[A-Z0-9][A-Z0-9-]{1,39}$/)
  code: string;

  @ApiProperty({ example: '1.1' })
  @Matches(/^\d{1,3}(\.\d{1,3}){0,2}$/)
  version: string;

  @ApiProperty({ enum: ['en', 'es'] })
  @IsIn(['en', 'es'])
  language: 'en' | 'es';

  @ApiPropertyOptional({
    description: 'Si se omite se toma el primer <h1> del HTML',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @ApiProperty({
    description: 'HTML del documento (se sanea: sin scripts/estilos/atributos)',
  })
  @IsString()
  @MaxLength(2_000_000)
  html: string;

  @ApiProperty({ example: '2027-01-01' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveDate: string;

  @ApiPropertyOptional({ example: '2026-12-15' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  issuedDate?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  requiresReacceptance?: boolean;
}

export class ActivateLegalDocumentDto {
  @ApiPropertyOptional({
    description: 'Cambia si los usuarios existentes deben volver a firmar',
  })
  @IsOptional()
  @IsBoolean()
  requiresReacceptance?: boolean;
}

export class AdminSignaturesQueryDto {
  @IsOptional() @IsNumberString() userId?: string;
  @IsOptional() @IsNumberString() applicationId?: string;
  @IsOptional() @IsString() @MaxLength(40) code?: string;
}

export class AdminDocumentsQueryDto {
  @IsOptional() @IsString() @MaxLength(40) code?: string;
  @IsOptional() @IsIn(['en', 'es']) language?: string;
}

export class ActiveDocumentQueryDto {
  @IsOptional() @IsString() @MaxLength(5) lang?: string;
}

export class LegalFileQueryDto {
  @IsOptional() @IsNumberString() exp?: string;
  @IsOptional() @IsString() @MaxLength(128) sig?: string;
}

export class PendingQueryDto {
  @IsOptional() @IsString() @MaxLength(5) lang?: string;
}
