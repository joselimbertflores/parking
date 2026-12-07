import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, MoreThan } from 'typeorm';
import type { Repository } from 'typeorm';
import { ParkingSession } from '../entities/parking-sessions.entity.js';

@Injectable()
export class ParkingControlService {
  constructor(
    @InjectRepository(ParkingSession)
    private readonly sessions: Repository<ParkingSession>,
  ) {}

  async verify(plate: string) {
    const now = new Date();
    const session = await this.sessions.findOneBy({
      plate,
      startsAt: LessThanOrEqual(now),
      expiresAt: MoreThan(now),
    });
    return {
      plate,
      session: session
        ? {
            id: session.id,
            plate: session.plate,
            vehicleType: session.vehicleType,
            startsAt: session.startsAt,
            expiresAt: session.expiresAt,
            remainingSeconds: Math.ceil((session.expiresAt.getTime() - now.getTime()) / 1000),
          }
        : null,
    };
  }
}
