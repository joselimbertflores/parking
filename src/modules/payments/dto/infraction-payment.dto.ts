import { ApiProperty } from '@nestjs/swagger';
import { ArrayNotEmpty, ArrayUnique, IsArray, IsInt, Min } from 'class-validator';

export class CreateInfractionPaymentDto {
  @ApiProperty({
    type: 'array',
    items: { type: 'integer', minimum: 1 },
    minItems: 1,
    uniqueItems: true,
    example: [2, 5],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  infractionIds: number[];
}

export class InfractionPaymentStatusDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: '75.00' })
  amount: string;

  @ApiProperty({ enum: ['cash', 'qr'] })
  method: 'cash' | 'qr';

  @ApiProperty({ enum: ['pending', 'confirmed', 'failed'] })
  status: 'pending' | 'confirmed' | 'failed';

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  paidAt: Date | null;

  @ApiProperty({ type: 'array', items: { type: 'integer' } })
  infractionIds: number[];
}
