import { Column, Entity, Index, ManyToOne, OneToMany, OneToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { VehicleType } from '../../../common/enums/vehicle-type.enum.js';
import { User } from '../../users/entities/users.entity.js';
import { Immobilization } from './immobilizations.entity.js';
import { InfractionPhoto } from './infraction-photos.entity.js';
import { Infraction } from './infractions.entity.js';

@Entity('infraction_tickets')
export class InfractionTicket {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  plate: string;

  @Column('enum', { enum: VehicleType })
  vehicleType: VehicleType;

  @Column('text')
  location: string;

  @Column('text', { nullable: true })
  observations: string | null;

  // TODO: Volver a exigir el funcionario emisor al integrar SIAU.
  @Index()
  @Column('integer', { nullable: true })
  issuedByUserId: number | null;

  @Column('timestamptz')
  issuedAt: Date;

  @ManyToOne(() => User)
  issuedByUser: Relation<User> | null;

  @OneToMany(() => Infraction, (infraction) => infraction.ticket)
  infractions: Relation<Infraction[]>;

  @OneToMany(() => InfractionPhoto, (photo) => photo.ticket)
  photos: Relation<InfractionPhoto[]>;

  @OneToOne(() => Immobilization, (immobilization) => immobilization.ticket)
  immobilization: Relation<Immobilization> | null;
}
