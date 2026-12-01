import { Column, Entity, Index, JoinColumn, ManyToOne, OneToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { User } from '../../users/entities/users.entity.js';
import { InfractionTicket } from './infraction-tickets.entity.js';

@Entity('immobilizations')
export class Immobilization {
  @PrimaryGeneratedColumn()
  id: number;

  @Column('integer')
  ticketId: number;

  @Column('timestamptz')
  immobilizedAt: Date;

  @Index()
  @Column('integer')
  recordedByUserId: number;

  @Column('timestamptz', { nullable: true })
  releasedAt: Date | null;

  @Index()
  @Column('integer', { nullable: true })
  releasedByUserId: number | null;

  @OneToOne(() => InfractionTicket, (ticket) => ticket.immobilization, { nullable: false })
  @JoinColumn()
  ticket: Relation<InfractionTicket>;

  @ManyToOne(() => User, { nullable: false })
  recordedByUser: Relation<User>;

  @ManyToOne(() => User)
  releasedByUser: Relation<User> | null;
}
