import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ArrayContains, DataSource, QueryFailedError } from 'typeorm';
import type { EntityManager } from 'typeorm';
import type { EnvironmentVariables } from '../../../config/env.validation.js';
import { ParkingSession } from '../../parking/entities/parking-sessions.entity.js';
import { isSameParkingDay } from '../../parking/parking-schedule.js';
import { ParkingPurchaseService } from '../../parking/services/parking-purchase.service.js';
import { ParkingSegmentsService } from '../../parking/services/parking-segments.service.js';
import { User } from '../../users/entities/users.entity.js';
import { CreateParkingPaymentDto } from '../dto/payment.dto.js';
import type { CashPaymentDto } from '../dto/payment.dto.js';
import { ParkingPayment } from '../entities/parking-payments.entity.js';
import { Payment } from '../entities/payments.entity.js';
import { lockPaymentAttempt } from './payment-attempt.js';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly parkingPurchaseService: ParkingPurchaseService,
    private readonly parkingSegmentsService: ParkingSegmentsService,
    private readonly config: ConfigService<EnvironmentVariables>,
  ) {}

  async createQr(input: CreateParkingPaymentDto, idempotencyKey: string) {
    const { plate, vehicleType, parkingSegmentId, durationMinutes } = input;
    const { payment, quotedExpiresAt, session, created } = await this.dataSource
      .transaction('READ COMMITTED', async (manager) => {
        const existing = await this.lockPurchaseAttempt(manager, idempotencyKey, 'qr', input);
        if (existing) {
          return {
            payment: existing.payment,
            quotedExpiresAt: existing.quotedExpiresAt,
            session: existing.parkingSession,
            created: false,
          };
        }

        await this.parkingSegmentsService.requireActive(parkingSegmentId, manager);
        const { purchasedAt, amount, intervalMinutes, quotedExpiresAt } = await this.parkingPurchaseService.getQuote(
          input,
          manager,
        );
        const payment = await manager.save(
          manager.create(Payment, {
            idempotencyKey,
            purpose: 'parking',
            amount,
            method: 'qr',
            status: 'pending',
            recordedByUserId: null,
            // La intención queda vinculada a la fecha en que se calculó la cotización.
            createdAt: purchasedAt,
          }),
        );
        await manager.save(
          manager.create(ParkingPayment, {
            paymentId: payment.id,
            plate,
            vehicleType,
            parkingSegmentId,
            durationMinutes,
            intervalMinutes,
            quotedExpiresAt,
            parkingSessionId: null,
          }),
        );
        return { payment, quotedExpiresAt, session: null, created: true };
      })
      .catch((error: unknown) => {
        if (error instanceof QueryFailedError && (error.driverError as { code?: string }).code === '23503') {
          throw new NotFoundException(`No existe el tramo ${parkingSegmentId}.`);
        }
        throw error;
      });

    if (
      created &&
      this.config.get('NODE_ENV', { infer: true }) === 'development' &&
      this.config.get('SIMULATE_QR_PAYMENTS', { infer: true }) === 'true'
    ) {
      setTimeout(() => {
        void this.confirmQrPayment(payment.id).catch((error: unknown) => {
          this.logger.warn(`La simulación no pudo confirmar el pago QR ${payment.id}.`, error);
        });
      }, 3000).unref();
    }

    return Object.assign(this.toStatus(payment, quotedExpiresAt, session), { qr: null });
  }

  async createCash(input: CreateParkingPaymentDto, controllerId: number | null, idempotencyKey: string) {
    // TODO: Exigir el controlador autenticado de SIAU y volver a rechazar controllerId nulo en todos los entornos.
    if (controllerId === null && this.config.get('NODE_ENV', { infer: true }) !== 'development') {
      throw new ForbiddenException('El registro en efectivo sin autenticación solo está habilitado en desarrollo.');
    }
    if (controllerId !== null && (!Number.isInteger(controllerId) || controllerId < 1 || controllerId > 2147483647)) {
      throw new ForbiddenException('Se requiere un controlador autorizado.');
    }
    const dto = plainToInstance(CreateParkingPaymentDto, input);
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length) {
      throw new BadRequestException('Datos del pago inválidos.');
    }
    const { plate, vehicleType, parkingSegmentId, durationMinutes } = dto;

    if (controllerId !== null) {
      const isController = await this.dataSource.manager.existsBy(User, {
        id: controllerId,
        roles: ArrayContains(['controller']),
      });
      if (!isController) {
        throw new ForbiddenException('Se requiere un controlador autorizado.');
      }
    }
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const existing = await this.lockPurchaseAttempt(manager, idempotencyKey, 'cash', dto, controllerId);
      if (existing) {
        return this.toCashPayment(existing.payment, existing.parkingSession);
      }

      await this.parkingSegmentsService.requireActive(parkingSegmentId, manager, { mode: 'pessimistic_read' });
      await this.parkingPurchaseService.lockForSessionPurchase(plate, manager);
      const quote = await this.parkingPurchaseService.getQuote(dto, manager);
      const { purchasedAt, amount, intervalMinutes, quotedExpiresAt } = quote;

      const session = await this.saveSession(manager, dto, quote);
      const payment = await manager.save(
        manager.create(Payment, {
          idempotencyKey,
          purpose: 'parking',
          amount,
          method: 'cash',
          status: 'confirmed',
          recordedByUserId: controllerId,
          paidAt: purchasedAt,
        }),
      );
      await manager.save(
        manager.create(ParkingPayment, {
          paymentId: payment.id,
          plate,
          vehicleType,
          parkingSegmentId,
          durationMinutes,
          intervalMinutes,
          quotedExpiresAt,
          parkingSessionId: session.id,
        }),
      );

      return this.toCashPayment(payment, session);
    });
  }

  private async lockPurchaseAttempt(
    manager: EntityManager,
    idempotencyKey: string,
    method: Payment['method'],
    input: CreateParkingPaymentDto,
    controllerId: number | null = null,
  ) {
    const existing = await lockPaymentAttempt(manager, idempotencyKey);
    if (!existing) return null;

    if (existing.purpose !== 'parking' || existing.method !== method || existing.recordedByUserId !== controllerId) {
      throw new ConflictException('La clave de idempotencia ya se usó para otro pago.');
    }
    const parkingPayment = await manager.findOne(ParkingPayment, {
      where: { paymentId: existing.id },
      relations: { payment: true, parkingSession: true },
    });
    if (
      !parkingPayment ||
      parkingPayment.plate !== input.plate ||
      parkingPayment.vehicleType !== input.vehicleType ||
      parkingPayment.parkingSegmentId !== input.parkingSegmentId ||
      parkingPayment.durationMinutes !== input.durationMinutes
    ) {
      throw new ConflictException('La clave de idempotencia ya se usó para otro pago.');
    }
    return parkingPayment;
  }

  async getStatus(id: string) {
    const parkingPayment = await this.dataSource.manager.findOne(ParkingPayment, {
      where: { paymentId: id, payment: { purpose: 'parking' } },
      relations: { payment: true, parkingSession: true },
    });
    if (!parkingPayment) {
      throw new NotFoundException('No existe el pago solicitado.');
    }
    return this.toStatus(parkingPayment.payment, parkingPayment.quotedExpiresAt, parkingPayment.parkingSession);
  }

  confirmQrPayment(id: string) {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const payment = await manager.findOne(Payment, {
        where: { id, purpose: 'parking' },
        lock: { mode: 'pessimistic_write' },
      });
      const parkingPayment = payment && (await manager.findOneBy(ParkingPayment, { paymentId: id }));
      if (!payment || !parkingPayment) {
        throw new NotFoundException('No existe el pago solicitado.');
      }
      if (payment.method !== 'qr' || payment.status === 'failed') {
        throw new ConflictException('Solo se pueden confirmar pagos QR pendientes.');
      }
      if (payment.status === 'confirmed') {
        const session =
          parkingPayment.parkingSessionId === null
            ? null
            : await manager.findOneBy(ParkingSession, { id: parkingPayment.parkingSessionId });
        return this.toStatus(payment, parkingPayment.quotedExpiresAt, session);
      }

      await this.parkingPurchaseService.lockForSessionPurchase(parkingPayment.plate, manager);
      const window = await this.parkingPurchaseService.getSessionWindow(
        parkingPayment,
        parkingPayment.intervalMinutes,
        manager,
      );
      const { purchasedAt, quotedExpiresAt } = window;
      if (!isSameParkingDay(payment.createdAt, purchasedAt)) {
        throw new ConflictException('El pago QR solo se puede confirmar en la fecha local de su cotización.');
      }
      // El QR mantiene el cierre pactado para un bloque parcial.
      if (quotedExpiresAt?.getTime() !== parkingPayment.quotedExpiresAt?.getTime()) {
        throw new ConflictException('La vigencia del estacionamiento ya no coincide con la cotización del pago QR.');
      }
      const session = await this.saveSession(manager, parkingPayment, window);
      await manager.update(Payment, id, {
        status: 'confirmed',
        paidAt: purchasedAt,
      });
      await manager.update(ParkingPayment, id, {
        parkingSessionId: session.id,
      });

      payment.status = 'confirmed';
      return this.toStatus(payment, parkingPayment.quotedExpiresAt, session);
    });
  }

  private saveSession(
    manager: EntityManager,
    { plate, vehicleType }: CreateParkingPaymentDto,
    { session, purchasedAt, expiresAt }: { session: ParkingSession | null; purchasedAt: Date; expiresAt: Date },
  ) {
    const parkingSession = session ?? manager.create(ParkingSession, { plate, vehicleType, startsAt: purchasedAt });
    parkingSession.expiresAt = expiresAt;
    return manager.save(parkingSession);
  }

  private toStatus({ id, amount, status }: Payment, quotedExpiresAt: Date | null, session: ParkingSession | null) {
    return {
      id,
      amount,
      status,
      quotedExpiresAt,
      session: session && {
        id: session.id,
        startsAt: session.startsAt,
        expiresAt: session.expiresAt,
      },
    };
  }

  private toCashPayment(payment: Payment, session: ParkingSession | null): CashPaymentDto {
    if (!payment.paidAt || !session) {
      throw new InternalServerErrorException('El pago en efectivo no tiene fecha de pago o sesión.');
    }
    return {
      id: payment.id,
      amount: payment.amount,
      method: 'cash',
      status: 'confirmed',
      paidAt: payment.paidAt,
      session: { id: session.id, startsAt: session.startsAt, expiresAt: session.expiresAt },
    };
  }
}
