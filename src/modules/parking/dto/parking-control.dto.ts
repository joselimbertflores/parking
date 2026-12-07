import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import { VehicleType } from '../../../common/enums/vehicle-type.enum.js';

export class ParkingVerificationSessionDto {
  @ApiProperty({ type: 'integer', example: 42 })
  id: number;

  @ApiProperty({ example: '1234ABC' })
  plate: string;

  @ApiProperty({ enum: VehicleType, example: VehicleType.Car })
  vehicleType: VehicleType;

  @ApiProperty()
  startsAt: Date;

  @ApiProperty()
  expiresAt: Date;

  @ApiProperty({ type: 'integer', minimum: 1, example: 600 })
  remainingSeconds: number;
}

@ApiExtraModels(ParkingVerificationSessionDto)
export class ParkingVerificationDto {
  @ApiProperty({ example: '1234ABC' })
  plate: string;

  @ApiProperty({
    oneOf: [{ $ref: getSchemaPath(ParkingVerificationSessionDto) }, { type: 'object', nullable: true, enum: [null] }],
  })
  session: ParkingVerificationSessionDto | null;
}
