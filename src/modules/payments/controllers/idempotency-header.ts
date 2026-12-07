import { BadRequestException } from '@nestjs/common';
import { isUUID } from 'class-validator';

export const idempotencyHeader = {
  name: 'Idempotency-Key',
  required: true,
  schema: { type: 'string', format: 'uuid' },
  description: 'UUID v4 por intento de pago. Reutilízalo solo en sus reintentos.',
};

export function parseIdempotencyKey(key: string | undefined) {
  if (!key || !isUUID(key, '4')) {
    throw new BadRequestException('Idempotency-Key debe contener un UUID v4.');
  }
  return key;
}
