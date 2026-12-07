import { Check, Column, CreateDateColumn, Entity, Exclusion, Index, OneToMany, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { VehicleType } from '../../../common/enums/vehicle-type.enum.js';
import { ParkingPayment } from '../../payments/entities/parking-payments.entity.js';

@Entity('parking_sessions')
@Index(['plate', 'expiresAt'])
@Check('"expiresAt" > "startsAt"')
@Exclusion(`USING gist ("plate" WITH =, tstzrange("startsAt", "expiresAt", '[)') WITH &&)`)
export class ParkingSession {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  plate: string;

  @Column('enum', { enum: VehicleType })
  vehicleType: VehicleType;

  @Column('timestamptz')
  startsAt: Date;

  @Column('timestamptz')
  expiresAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @OneToMany(() => ParkingPayment, (payment) => payment.parkingSession)
  payments: Relation<ParkingPayment[]>;
}
