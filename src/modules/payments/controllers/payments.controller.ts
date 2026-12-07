import { Body, Controller, Get, Header, Headers, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CashPaymentDto, CreateParkingPaymentDto, PaymentStatusDto, QrPaymentDto } from '../dto/payment.dto.js';
import { PaymentsService } from '../services/payments.service.js';
import { idempotencyHeader, parseIdempotencyKey } from './idempotency-header.js';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('qr')
  @ApiOperation({ summary: 'Crear pago QR' })
  @ApiHeader(idempotencyHeader)
  @ApiCreatedResponse({ type: QrPaymentDto })
  createQr(@Headers('idempotency-key') key: string | undefined, @Body() dto: CreateParkingPaymentDto) {
    return this.paymentsService.createQr(dto, parseIdempotencyKey(key));
  }

  @Post('cash')
  @ApiOperation({ summary: 'Registrar efectivo', description: 'Disponible en desarrollo.' })
  @ApiHeader(idempotencyHeader)
  @ApiCreatedResponse({ type: CashPaymentDto })
  createCash(@Headers('idempotency-key') key: string | undefined, @Body() dto: CreateParkingPaymentDto) {
    return this.paymentsService.createCash(dto, null, parseIdempotencyKey(key));
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Consultar pago y vigencia' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOkResponse({ type: PaymentStatusDto })
  getStatus(@Param('id', ParseUUIDPipe) id: string) {
    return this.paymentsService.getStatus(id);
  }
}
