import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsDateString, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';

export class CreateServiceDto {
    @ApiProperty({
        description: 'The date of the service',
        example: '2025-12-31',
    })
    @IsDateString()
    date: string;

    @ApiProperty({
        description: 'The schedule of the service',
        example: '08:00:00',
    })
    @IsOptional()
    @IsString()
    schedule?: string | null;

    @ApiProperty({
        description: 'The comment of the service',
        example: 'This is a comment',
    })
    @IsOptional()
    @IsString()
    comment?: string | null;

    @ApiProperty({
        description: 'The cleaner comment of the service',
        example: 'This is a comment',
    })
    @IsOptional()
    @IsString()
    userComment?: string | null;

    @ApiProperty({
        description: 'The size of the unity',
        example: '1 Bedroom',
    })
    @IsString()
    unitySize: string;

    @ApiProperty({
        description: 'The number of the unity',
        example: '265',
    })
    @IsString()
    unitNumber: string;

    @ApiProperty({
        description: 'The id of the community',
        example: '5',
    })
    @IsString()
    communityId: string;

    @ApiProperty({
        description: 'The id of the type',
        example: '1',
    })
    @IsString()
    typeId: string;

    @ApiProperty({
        description: 'The id of the status',
        example: '1',
    })
    @IsString()
    statusId: string;

    @ApiProperty({
        description: 'The id of the user',
        example: '1',
    })
    @IsOptional()
    @IsString()
    userId?: string | null;

    @ApiProperty({
        description: 'The ids of the extras',
        example: ['1', '2'],
    })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    extraId?: string[] | null;

    /** Clave del edificio para este apartamento (si es distinta a la del complex). */
    @ApiProperty({ description: 'Clave del edificio', example: '5678', required: false, nullable: true })
    @IsOptional()
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
    @ValidateIf((_, value) => value !== null)
    @IsString()
    @MaxLength(120)
    buildingCode?: string | null;

    /** Clave para entrar al apartamento (puerta / lockbox). */
    @ApiProperty({ description: 'Clave del apartamento', example: '2580', required: false, nullable: true })
    @IsOptional()
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
    @ValidateIf((_, value) => value !== null)
    @IsString()
    @MaxLength(120)
    apartmentCode?: string | null;
}
