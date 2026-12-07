import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ParkingPlateDto } from '../../../common/dto/parking-plate.dto.js';
import { VehicleType } from '../../../common/enums/vehicle-type.enum.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const toInteger = (value: unknown) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value);
export const maxInfractionPhotos = 5;

export class CreateInfractionTicketDto extends ParkingPlateDto {
  @ApiProperty({ enum: VehicleType })
  @IsEnum(VehicleType)
  vehicleType: VehicleType;

  @ApiProperty({ example: 'Av. Central y Calle 1', maxLength: 250 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  location: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observations?: string;

  @ApiProperty({
    type: 'array',
    items: { type: 'integer', minimum: 1 },
    minItems: 1,
    uniqueItems: true,
    example: [1, 3],
    description: 'Tipos activos. Repite el campo o separa los IDs con comas.',
  })
  @Transform(({ value }: { value: unknown }) => {
    const ids = typeof value === 'string' ? value.split(',') : value;
    return Array.isArray(ids) ? ids.map(toInteger) : ids;
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  infractionTypeIds: number[];

  @ApiPropertyOptional({ default: false })
  @Transform(({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsOptional()
  @IsBoolean()
  requestImmobilization?: boolean;
}

export class CreateInfractionTicketFormDto extends CreateInfractionTicketDto {
  @ApiProperty({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    minItems: 1,
    maxItems: maxInfractionPhotos,
    description: 'JPEG, PNG o WebP. Hasta 5 MiB por foto.',
  })
  photos: Buffer[];
}

export class InfractionPhotoUrlsDto {
  @ApiProperty({ type: 'array', items: { type: 'string', format: 'uri' } })
  photoUrls: string[];
}

export class InfractionLookupQueryDto extends PartialType(ParkingPlateDto) {
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 2_147_483_647,
    example: 351,
    description: 'Número de boleta.',
  })
  @Transform(({ value }: { value: unknown }) => toInteger(value))
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  ticketId?: number;
}

export class CancelInfractionDto {
  @ApiProperty({ example: 'La placa se consignó en la boleta por error.', maxLength: 2000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason: string;
}

export class OperationalImmobilizationDto {
  @ApiProperty({ type: 'integer' })
  id: number;

  @ApiProperty({ type: 'integer', description: 'Número de boleta.' })
  ticketId: number;

  @ApiProperty({ enum: ['pending', 'immobilized'] })
  status: 'pending' | 'immobilized';

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  immobilizedAt: Date | null;

  @ApiProperty({ example: '1234ABC' })
  plate: string;

  @ApiProperty({ enum: VehicleType })
  vehicleType: VehicleType;

  @ApiProperty({ example: 'Av. Central y Calle 1' })
  location: string;

  @ApiProperty({ type: 'string', nullable: true })
  observations: string | null;
}
