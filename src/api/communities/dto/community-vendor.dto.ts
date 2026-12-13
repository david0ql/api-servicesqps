import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CommunityVendorDto {
  @ApiProperty({ description: 'ID del usuario vendedor', example: '249' })
  @IsString()
  vendorUserId: string;

  @ApiProperty({ description: 'Porcentaje sobre lo facturado (0.20 = 20%)', example: 0.2 })
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  @Max(1)
  rate: number;

  @ApiProperty({ description: 'Desde qué fecha rige (YYYY-MM-DD). Vacío: lunes de esta semana', example: '2026-12-07', required: false })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: 'La fecha del vendedor debe ser YYYY-MM-DD.' })
  from?: string | null;
}
