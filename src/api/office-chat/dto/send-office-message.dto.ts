import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export const MAX_OFFICE_MESSAGE = 2000;

export class SendOfficeMessageDto {
  @ApiProperty({ description: 'Texto del mensaje', maxLength: MAX_OFFICE_MESSAGE })
  @IsString()
  @MaxLength(MAX_OFFICE_MESSAGE)
  message: string;

  @ApiProperty({ description: 'Título de la noticia que responde', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  topic?: string;
}
