import { Controller, Get, Header, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ParkingOptionsQueryDto,
  ParkingPurchaseOptionDto,
  SearchParkingSegmentsDto,
} from '../dto/parking-purchase.dto.js';
import { ParkingPurchaseService } from '../services/parking-purchase.service.js';
import { ParkingSegmentsService } from '../services/parking-segments.service.js';

@ApiTags('Parking purchases')
@Controller('parking/segments')
export class ParkingPurchaseController {
  constructor(
    private readonly parkingSegmentsService: ParkingSegmentsService,
    private readonly parkingPurchaseService: ParkingPurchaseService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Listar o buscar tramos activos' })
  search(@Query() { search }: SearchParkingSegmentsDto) {
    return this.parkingSegmentsService.searchActive(search);
  }

  @Get('by-code/:code')
  @ApiOperation({ summary: 'Buscar tramo activo por código' })
  findByCode(@Param('code') code: string) {
    return this.parkingSegmentsService.findActiveByCode(code);
  }

  @Get(':id/options')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Consultar duraciones', description: 'Con `plate`, calcula los bloques para ampliar.' })
  @ApiOkResponse({ type: [ParkingPurchaseOptionDto] })
  getOptions(@Param('id', ParseIntPipe) id: number, @Query() { plate }: ParkingOptionsQueryDto) {
    return this.parkingPurchaseService.getOptions(id, plate);
  }
}
