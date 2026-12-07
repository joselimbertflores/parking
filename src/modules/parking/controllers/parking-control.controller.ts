import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ParkingPlateDto } from '../../../common/dto/parking-plate.dto.js';
import { ParkingVerificationDto } from '../dto/parking-control.dto.js';
import { ParkingControlService } from '../services/parking-control.service.js';

@ApiTags('Parking control')
@Controller('parking')
export class ParkingControlController {
  constructor(private readonly parkingControlService: ParkingControlService) {}

  @Get('verification')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Verificar la vigencia por placa' })
  @ApiOkResponse({ type: ParkingVerificationDto })
  verify(@Query() { plate }: ParkingPlateDto) {
    return this.parkingControlService.verify(plate);
  }
}
