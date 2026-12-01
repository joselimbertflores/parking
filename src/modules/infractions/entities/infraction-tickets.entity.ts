import { Column, Entity, Index, ManyToOne, OneToMany, OneToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { VehicleType } from '../../../common/enums/vehicle-type.enum.js';
import { ParkingSegment } from '../../parking/entities/parking-segments.entity.js';
import { User } from '../../users/entities/users.entity.js';
import { Immobilization } from './immobilizations.entity.js';
import { InfractionPhoto } from './infraction-photos.entity.js';
import { Infraction } from './infractions.entity.js';

@Entity('infraction_tickets')
export class InfractionTicket {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  number: string;

  @Index()
  @Column()
  plate: string;

  @Column('enum', { enum: VehicleType })
  vehicleType: VehicleType;

  @Index()
  @Column('integer', { nullable: true })
  parkingSegmentId: number | null;

  @Column()
  location: string;

  @Column('text', { nullable: true })
  observations: string | null;

  @Index()
  @Column('integer')
  issuedByUserId: number;

  @Column('timestamptz')
  issuedAt: Date;

  @ManyToOne(() => ParkingSegment)
  parkingSegment: Relation<ParkingSegment> | null;

  @ManyToOne(() => User, { nullable: false })
  issuedByUser: Relation<User>;

  @OneToMany(() => Infraction, (infraction) => infraction.ticket)
  infractions: Relation<Infraction[]>;

  @OneToMany(() => InfractionPhoto, (photo) => photo.ticket)
  photos: Relation<InfractionPhoto[]>;

  @OneToOne(() => Immobilization, (immobilization) => immobilization.ticket)
  immobilization: Relation<Immobilization> | null;
}
