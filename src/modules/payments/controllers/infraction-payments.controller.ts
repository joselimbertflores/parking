import { Body, Controller, Get, Header, Headers, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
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
  @ApiCreatedResponse({ type: InfractionPaymentStatusDto, description: 'Pago confirmado (`confirmed`).' })
  @ApiBadRequestResponse({
    description: 'Cuerpo inválido, `Idempotency-Key` ausente o inválida, o importe total superior al máximo.',
  })
  @ApiNotFoundResponse({ description: 'Una o más infracciones no existen.' })
  @ApiConflictResponse({
    description: 'Clave de idempotencia usada para otro pago o infracciones que ya no están pendientes.',
  })
  createCash(
    @Headers('idempotency-key') key: string | undefined,
    @Body() { infractionIds }: CreateInfractionPaymentDto,
  ) {
    return this.paymentsService.create(parseIdempotencyKey(key), infractionIds, 'cash');
  }

  @Post('qr')
  @ApiOperation({ summary: 'Crear pago QR simulado' })
  @ApiHeader(idempotencyHeader)
  @ApiCreatedResponse({
    type: InfractionPaymentStatusDto,
    description: 'Un pago nuevo empieza en `pending`. Los reintentos devuelven el estado actual.',
  })
  @ApiBadRequestResponse({
    description: 'Cuerpo inválido, `Idempotency-Key` ausente o inválida, o importe total superior al máximo.',
  })
  @ApiNotFoundResponse({ description: 'Una o más infracciones no existen.' })
  @ApiConflictResponse({
    description: 'Clave de idempotencia usada para otro pago o infracciones que ya no están pendientes.',
  })
  createQr(@Headers('idempotency-key') key: string | undefined, @Body() { infractionIds }: CreateInfractionPaymentDto) {
    return this.paymentsService.create(parseIdempotencyKey(key), infractionIds, 'qr');
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Consultar pago de infracciones' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOkResponse({
    type: InfractionPaymentStatusDto,
    description:
      'El campo `status` indica si el pago está pendiente (`pending`), confirmado (`confirmed`) o fallido (`failed`).',
  })
  @ApiBadRequestResponse({ description: 'El `id` del pago no es un UUID válido.' })
  @ApiNotFoundResponse({ description: 'Pago de infracciones no encontrado.' })
  getStatus(@Param('id', ParseUUIDPipe) id: string) {
    return this.paymentsService.getStatus(id);
  }
}
