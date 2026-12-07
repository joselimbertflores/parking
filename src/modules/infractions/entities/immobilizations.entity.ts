import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { User } from '../../users/entities/users.entity.js';
import { InfractionTicket } from './infraction-tickets.entity.js';

const immobilizationStatuses = ['pending', 'immobilized', 'released', 'not_located', 'cancelled'] as const;

@Entity('immobilizations')
@Check(`("immobilizedAt" IS NOT NULL) = ("status" IN ('immobilized', 'released'))`)
@Check(`("releasedAt" IS NOT NULL) = ("status" = 'released')`)
export class Immobilization {
  @PrimaryGeneratedColumn()
  id: number;

  @Column('integer')
  ticketId: number;

  @Column('enum', { enum: immobilizationStatuses })
  status: (typeof immobilizationStatuses)[number];

  @Column('timestamptz', { nullable: true })
  immobilizedAt: Date | null;

  // TODO: Exigir el funcionario al registrar la inmovilización y la liberación con SIAU.
  @Index()
  @Column('integer', { nullable: true })
  immobilizedByUserId: number | null;

  @Column('timestamptz', { nullable: true })
  releasedAt: Date | null;

  @Index()
  @Column('integer', { nullable: true })
  releasedByUserId: number | null;

  @OneToOne(() => InfractionTicket, (ticket) => ticket.immobilization, { nullable: false })
  @JoinColumn()
  ticket: Relation<InfractionTicket>;

  @ManyToOne(() => User)
  immobilizedByUser: Relation<User> | null;

  @ManyToOne(() => User)
  releasedByUser: Relation<User> | null;
}
