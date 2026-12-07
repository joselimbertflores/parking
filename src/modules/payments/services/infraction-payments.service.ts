import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Infraction } from '../../infractions/entities/infractions.entity.js';
import { cancelSettledImmobilizations } from '../../infractions/services/immobilization-settlement.js';
import { InfractionPaymentItem } from '../entities/infraction-payment-items.entity.js';
import { Payment } from '../entities/payments.entity.js';
import { lockPaymentAttempt } from './payment-attempt.js';

@Injectable()
export class InfractionPaymentsService {
  private readonly logger = new Logger(InfractionPaymentsService.name);

  constructor(private readonly dataSource: DataSource) {}

  async create(idempotencyKey: string, infractionIds: number[], method: Payment['method']) {
    const { payment, ids, created } = await this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const existing = await lockPaymentAttempt(manager, idempotencyKey);
      if (existing) {
        if (existing.purpose !== 'infraction' || existing.method !== method) {
          throw new ConflictException('La clave de idempotencia ya se usó para otro pago.');
        }
        const ids = await this.getInfractionIds(manager, existing.id);
        const requestedIds = infractionIds.toSorted((a, b) => a - b);
        if (ids.length !== requestedIds.length || ids.some((id, index) => id !== requestedIds[index])) {
          throw new ConflictException('La clave de idempotencia ya se usó para otro pago.');
        }
        return { payment: existing, ids, created: false };
      }

      const infractions = await this.lockInfractions(manager, infractionIds);
      if (infractions.length !== infractionIds.length) {
        throw new NotFoundException('Una o más infracciones no existen.');
      }
      if (infractions.some(({ status }) => status !== 'pending')) {
        throw new ConflictException('Solo se pueden pagar infracciones pendientes.');
      }

      const cents = infractions.reduce((total, { amount }) => total + BigInt(amount.replace('.', '')), 0n);
      if (cents > 99_999_999_999_999n) {
        throw new BadRequestException('El importe total excede el máximo de un pago.');
      }
      const amount = `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
      const now = new Date();
      const payment = await manager.save(
        manager.create(Payment, {
          idempotencyKey,
          purpose: 'infraction',
          amount,
          method,
          status: method === 'cash' ? 'confirmed' : 'pending',
          recordedByUserId: null,
          createdAt: now,
          paidAt: method === 'cash' ? now : null,
        }),
      );
      await manager.insert(
        InfractionPaymentItem,
        infractions.map(({ id: infractionId, amount }) => ({ paymentId: payment.id, infractionId, amount })),
      );
      if (method === 'cash') {
        await manager.update(Infraction, { id: In(infractionIds) }, { status: 'paid' });
        await cancelSettledImmobilizations(
          manager,
          infractions.map(({ ticketId }) => ticketId),
        );
      }
      return { payment, ids: infractions.map(({ id }) => id), created: true };
    });

    if (created && payment.status === 'pending') {
      setTimeout(() => {
        void this.confirmQrPayment(payment.id).catch((error: unknown) => {
          this.logger.warn(`La simulación no pudo confirmar el pago QR ${payment.id}.`, error);
        });
      }, 3000).unref();
    }
    return this.toStatus(payment, ids);
  }

  async getStatus(id: string) {
    const { manager } = this.dataSource;
    const payment = await manager.findOneBy(Payment, { id, purpose: 'infraction' });
    if (!payment) {
      throw new NotFoundException('No existe el pago solicitado.');
    }
    return this.toStatus(payment, await this.getInfractionIds(manager, id));
  }

  confirmQrPayment(id: string) {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const payment = await manager.findOne(Payment, {
        where: { id, purpose: 'infraction' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!payment) {
        throw new NotFoundException('No existe el pago solicitado.');
      }
      if (payment.method !== 'qr') {
        throw new ConflictException('Solo se pueden confirmar pagos QR.');
      }
      const ids = await this.getInfractionIds(manager, id);
      if (payment.status !== 'pending') {
        return this.toStatus(payment, ids);
      }

      const infractions = await this.lockInfractions(manager, ids);
      if (!ids.length || infractions.length !== ids.length || infractions.some(({ status }) => status !== 'pending')) {
        payment.status = 'failed';
      } else {
        await manager.update(Infraction, { id: In(ids) }, { status: 'paid' });
        await cancelSettledImmobilizations(
          manager,
          infractions.map(({ ticketId }) => ticketId),
        );
        payment.status = 'confirmed';
        payment.paidAt = new Date();
      }
      await manager.update(Payment, id, { status: payment.status, paidAt: payment.paidAt });
      return this.toStatus(payment, ids);
    });
  }

  private lockInfractions(manager: EntityManager, ids: number[]) {
    // Orden fijo para evitar interbloqueos entre pagos que se solapan.
    return manager.find(Infraction, {
      where: { id: In(ids) },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
  }

  private async getInfractionIds(manager: EntityManager, paymentId: string) {
    const items = await manager.find(InfractionPaymentItem, {
      where: { paymentId },
      select: { infractionId: true },
      order: { infractionId: 'ASC' },
    });
    return items.map(({ infractionId }) => infractionId);
  }

  private toStatus({ id, amount, method, status, createdAt, paidAt }: Payment, infractionIds: number[]) {
    return { id, amount, method, status, createdAt, paidAt, infractionIds };
  }
}
