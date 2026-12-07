import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DataSource, MoreThan } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Infraction } from '../../infractions/entities/infractions.entity.js';
import type { CreateParkingPaymentDto } from '../../payments/dto/payment.dto.js';
import { ParkingRate } from '../entities/parking-rates.entity.js';
import { ParkingSession } from '../entities/parking-sessions.entity.js';
import { calculateParkingAmount, parkingWindows } from '../parking-purchase.js';
import { getPurchaseTime } from '../parking-schedule.js';
import type { ChargeableInterval } from '../parking-schedule.js';
import { ParkingSegmentsService } from './parking-segments.service.js';

@Injectable()
export class ParkingPurchaseService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly parkingSegmentsService: ParkingSegmentsService,
  ) {}

  async getOptions(parkingSegmentId: number, plate?: string) {
    await this.parkingSegmentsService.requireActive(parkingSegmentId);
    const manager = this.dataSource.manager;
    const { intervals, nextStartsAt } = await this.getAvailability(manager, plate);

    if (!intervals.length) return [];

    const { amount: blockAmount, intervalMinutes } = await this.requireRate(manager);
    const options = [];
    for (const { durationMinutes, expiresAt } of parkingWindows(intervals, intervalMinutes)) {
      if (nextStartsAt && expiresAt > nextStartsAt) break;
      options.push({ durationMinutes, amount: calculateParkingAmount(blockAmount, durationMinutes / intervalMinutes) });
    }
    return options;
  }

  async lockForSessionPurchase(plate: string, manager: EntityManager) {
    // Serializa las compras de una placa aunque todavía no exista una sesión.
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`parking:${plate}`]);
  }

  async getQuote({ plate, durationMinutes }: CreateParkingPaymentDto, manager: EntityManager) {
    const { purchasedAt, intervals, session, nextStartsAt } = await this.getPurchaseAvailability(plate, manager);
    if (!intervals.length && !session) {
      throw new ConflictException('En este momento no hay horario de cobro.');
    }
    const { amount: blockAmount, intervalMinutes } = await this.requireRate(manager);
    if (durationMinutes % intervalMinutes !== 0) {
      throw new BadRequestException('La duración debe ser un múltiplo de los minutos por bloque.');
    }
    const window = this.requireWindow(intervals, intervalMinutes, durationMinutes, nextStartsAt);
    const amount = calculateParkingAmount(blockAmount, durationMinutes / intervalMinutes);
    return { purchasedAt, session, ...window, amount, intervalMinutes };
  }

  async getSessionWindow(
    { plate, durationMinutes }: CreateParkingPaymentDto,
    intervalMinutes: number,
    manager: EntityManager,
  ) {
    const { purchasedAt, intervals, session, nextStartsAt } = await this.getPurchaseAvailability(plate, manager);
    return { purchasedAt, session, ...this.requireWindow(intervals, intervalMinutes, durationMinutes, nextStartsAt) };
  }

  private async getPurchaseAvailability(plate: string, manager: EntityManager) {
    // Restricción provisional, sujeta a la definición de la normativa municipal.
    if (await manager.existsBy(Infraction, { status: 'pending', ticket: { plate } })) {
      throw new ConflictException('El vehículo tiene infracciones pendientes de pago');
    }
    return this.getAvailability(manager, plate);
  }

  private async getAvailability(manager: EntityManager, plate?: string) {
    const { startsAt: purchasedAt, intervals } = await getPurchaseTime(manager);
    if (!plate || !intervals.length) {
      return { purchasedAt, intervals, session: null, nextStartsAt: undefined };
    }

    const [firstSession, secondSession] = await manager.find(ParkingSession, {
      where: { plate, expiresAt: MoreThan(purchasedAt) },
      order: { startsAt: 'ASC' },
      take: 2,
    });
    const session = firstSession && firstSession.startsAt <= purchasedAt ? firstSession : null;
    const nextStartsAt = (session ? secondSession : firstSession)?.startsAt;
    const availableIntervals = session
      ? intervals
          .filter(({ endsAt }) => endsAt > session.expiresAt)
          .map((interval) =>
            interval.startsAt < session.expiresAt ? { ...interval, startsAt: session.expiresAt } : interval,
          )
      : intervals;
    return { purchasedAt, intervals: availableIntervals, session, nextStartsAt };
  }

  private requireWindow(
    intervals: ChargeableInterval[],
    intervalMinutes: number,
    durationMinutes: number,
    nextStartsAt?: Date,
  ) {
    const { value: window } = parkingWindows(intervals, intervalMinutes, durationMinutes).next();
    if (!window) {
      throw new ConflictException('La duración solicitada no cabe en el horario de cobro disponible.');
    }
    const { expiresAt, truncatedAtClose } = window;
    if (nextStartsAt && nextStartsAt < expiresAt) {
      throw new ConflictException('La placa ya tiene una sesión que se solapa con la vigencia solicitada.');
    }
    return { expiresAt, quotedExpiresAt: truncatedAtClose ? expiresAt : null };
  }

  private async requireRate(manager: EntityManager) {
    const rate = await manager.findOneBy(ParkingRate, { id: 1 });
    if (!rate) throw new ServiceUnavailableException('No se configuró la tarifa general de parqueo.');
    return rate;
  }
}
