import type { EntityManager } from 'typeorm';
import { Payment } from '../entities/payments.entity.js';

export async function lockPaymentAttempt(manager: EntityManager, idempotencyKey: string) {
  // El bloqueo serializa la clave incluso antes de que exista el pago.
  await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `payment:${idempotencyKey.toLowerCase()}`,
  ]);
  return manager.findOneBy(Payment, { idempotencyKey });
}
