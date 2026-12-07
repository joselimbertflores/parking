import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ParkingPlateDto } from '../../../common/dto/parking-plate.dto.js';

export class SearchParkingSegmentsDto {
  @ApiPropertyOptional({
    example: 'TR-001',
    maxLength: 100,
    description: 'Código o calle. Hasta 20 resultados al buscar.',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class ParkingOptionsQueryDto extends PartialType(ParkingPlateDto) {}

export class ParkingPurchaseOptionDto {
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    example: 30,
    description: 'Minutos cobrados en múltiplos del bloque configurado.',
  })
  durationMinutes: number;

  @ApiProperty({
    example: '1.00',
    description: 'Importe en bolivianos con dos decimales.',
  })
  amount: string;
}
