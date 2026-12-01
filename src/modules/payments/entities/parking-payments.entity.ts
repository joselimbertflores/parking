import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { VehicleType } from '../../../common/enums/vehicle-type.enum.js';
import { ParkingSegment } from '../../parking/entities/parking-segments.entity.js';
import { ParkingSession } from '../../parking/entities/parking-sessions.entity.js';
import { Payment } from './payments.entity.js';

@Entity('parking_payments')
@Check('"durationMinutes" > 0')
@Check('"intervalMinutes" > 0')
export class ParkingPayment {
  @PrimaryColumn('uuid')
  paymentId: string;

  @Column()
  plate: string;

  @Column('enum', { enum: VehicleType })
  vehicleType: VehicleType;

  @Index()
  @Column('integer')
  parkingSegmentId: number;

  @Index()
  @Column('integer', { nullable: true })
  parkingSessionId: number | null;

  @Column('integer')
  durationMinutes: number;

  @Column('integer')
  intervalMinutes: number;

  // Fija el cierre cotizado cuando se recorta la vigencia del último bloque.
  @Column('timestamptz', { nullable: true })
  quotedExpiresAt: Date | null;

  @OneToOne(() => Payment, { nullable: false })
  @JoinColumn()
  payment: Relation<Payment>;

  @ManyToOne(() => ParkingSegment, { nullable: false })
  parkingSegment: Relation<ParkingSegment>;

  @ManyToOne(() => ParkingSession, (session) => session.payments)
  parkingSession: Relation<ParkingSession> | null;
}
