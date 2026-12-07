import { Body, Controller, Get, Header, Headers, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CreateInfractionPaymentDto, InfractionPaymentStatusDto } from '../dto/infraction-payment.dto.js';
import { InfractionPaymentsService } from '../services/infraction-payments.service.js';
import { idempotencyHeader, parseIdempotencyKey } from './idempotency-header.js';

@ApiTags('Infraction payments')
@Controller('payments/infractions')
export class InfractionPaymentsController {
  constructor(private readonly paymentsService: InfractionPaymentsService) {}

  @Post('cash')
  @ApiOperation({ summary: 'Pagar infracciones en efectivo' })
  @ApiHeader(idempotencyHeader)
  @ApiCreatedResponse({ type: InfractionPaymentStatusDto })
  createCash(
    @Headers('idempotency-key') key: string | undefined,
    @Body() { infractionIds }: CreateInfractionPaymentDto,
  ) {
    return this.paymentsService.create(parseIdempotencyKey(key), infractionIds, 'cash');
  }

  @Post('qr')
  @ApiOperation({ summary: 'Crear pago QR simulado' })
  @ApiHeader(idempotencyHeader)
  @ApiCreatedResponse({ type: InfractionPaymentStatusDto })
  createQr(@Headers('idempotency-key') key: string | undefined, @Body() { infractionIds }: CreateInfractionPaymentDto) {
    return this.paymentsService.create(parseIdempotencyKey(key), infractionIds, 'qr');
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Consultar pago de infracciones' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOkResponse({ type: InfractionPaymentStatusDto })
  getStatus(@Param('id', ParseUUIDPipe) id: string) {
    return this.paymentsService.getStatus(id);
  }
}
