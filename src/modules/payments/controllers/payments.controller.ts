import { Body, Controller, Get, Header, Headers, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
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
  @ApiCreatedResponse({
    type: QrPaymentDto,
    description: 'Un pago nuevo empieza en `pending`. Los reintentos devuelven el estado actual.',
  })
  @ApiBadRequestResponse({
    description: 'Cuerpo inválido, `Idempotency-Key` ausente o inválida, o duración que no es múltiplo del bloque.',
  })
  @ApiNotFoundResponse({ description: 'Tramo inexistente o inactivo.' })
  @ApiConflictResponse({
    description:
      'Clave de idempotencia usada para otro pago, infracciones pendientes, horario de cobro no disponible o insuficiente, o solapamiento con otra sesión.',
  })
  @ApiServiceUnavailableResponse({ description: 'Tarifa general de estacionamiento sin configurar.' })
  createQr(@Headers('idempotency-key') key: string | undefined, @Body() dto: CreateParkingPaymentDto) {
    return this.paymentsService.createQr(dto, parseIdempotencyKey(key));
  }

  @Post('cash')
  @ApiOperation({ summary: 'Registrar efectivo', description: 'Disponible en desarrollo.' })
  @ApiHeader(idempotencyHeader)
  @ApiCreatedResponse({ type: CashPaymentDto, description: 'Pago confirmado (`confirmed`).' })
  @ApiBadRequestResponse({
    description: 'Cuerpo inválido, `Idempotency-Key` ausente o inválida, o duración que no es múltiplo del bloque.',
  })
  @ApiForbiddenResponse({ description: 'El pago en efectivo sin autenticación solo está habilitado en desarrollo.' })
  @ApiNotFoundResponse({ description: 'Tramo inexistente o inactivo.' })
  @ApiConflictResponse({
    description:
      'Clave de idempotencia usada para otro pago, infracciones pendientes, horario de cobro no disponible o insuficiente, o solapamiento con otra sesión.',
  })
  @ApiServiceUnavailableResponse({ description: 'Tarifa general de estacionamiento sin configurar.' })
  createCash(@Headers('idempotency-key') key: string | undefined, @Body() dto: CreateParkingPaymentDto) {
    return this.paymentsService.createCash(dto, null, parseIdempotencyKey(key));
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Consultar pago y vigencia' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOkResponse({
    type: PaymentStatusDto,
    description:
      'El campo `status` indica si el pago está pendiente (`pending`), confirmado (`confirmed`) o fallido (`failed`).',
  })
  @ApiBadRequestResponse({ description: 'El `id` del pago no es un UUID válido.' })
  @ApiNotFoundResponse({ description: 'Pago de estacionamiento no encontrado.' })
  getStatus(@Param('id', ParseUUIDPipe) id: string) {
    return this.paymentsService.getStatus(id);
  }
}
